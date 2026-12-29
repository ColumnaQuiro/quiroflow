-- Blocking ONE room closes that room, not the clinic.
--
-- availability_blocks says three things: a practitioner is away
-- (practitioner_id), a room is out of use (room_id, no practitioner), or the
-- clinic is closed (neither). Every booking path read "no practitioner" as
-- "the clinic is closed" without looking at room_id, so blocking one room for
-- a repair closed online booking, the patient app and the waitlist of the
-- whole clinic for that time. And the room given to an online visit was the
-- first with no visit in it, blocked or not.
--
-- The rule now:
--   * a block with neither still closes the clinic;
--   * a room's block takes that room away. The time stays open while the
--     clinic has another room that is not blocked, and closes when it has
--     none (a clinic with a single room, or all of them blocked at once);
--   * a room chosen for a visit is never a blocked one.
--
-- Rooms with a VISIT in them still do not close online booking: as before, a
-- visit booked when all of them are in use is saved with no room.
--
-- Nothing is dropped and no signature changes. get_booking_blocked_times
-- keeps its columns, so the page and every installed app follow the rule
-- without an update: they are simply no longer handed a single room's block.
--
-- The functions below are restated from their latest definitions with only
-- that reading changed.

-- ------------------------------------------------------------ the rule
-- A room's own block, over any part of a time.
create or replace function public.room_blocked(p_room_id uuid, p_starts_at timestamptz, p_ends_at timestamptz)
returns boolean
language sql
stable
set search_path to 'public'
as $function$
  select exists (
    select 1 from availability_blocks b
    where b.room_id = p_room_id
      and b.practitioner_id is null
      and b.starts_at < p_ends_at
      and b.ends_at > p_starts_at
  );
$function$;
revoke all on function public.room_blocked(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.room_blocked(uuid, timestamptz, timestamptz) to service_role;

-- Whether a visit cannot be had at the clinic then, whoever it is with: the
-- clinic is closed, or none of its rooms is unblocked for the whole visit.
-- A clinic with no rooms set up has no room to block.
create or replace function public.clinic_closed_for(p_clinic_id uuid, p_starts_at timestamptz, p_ends_at timestamptz)
returns boolean
language sql
stable
set search_path to 'public'
as $function$
  select exists (
      select 1 from availability_blocks b
      where b.clinic_id = p_clinic_id
        and b.practitioner_id is null
        and b.room_id is null
        and b.starts_at < p_ends_at
        and b.ends_at > p_starts_at
    )
    or (
      exists (select 1 from calendar_resources r where r.clinic_id = p_clinic_id)
      and not exists (
        select 1 from calendar_resources r
        where r.clinic_id = p_clinic_id and not public.room_blocked(r.id, p_starts_at, p_ends_at)
      )
    );
$function$;
revoke all on function public.clinic_closed_for(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.clinic_closed_for(uuid, timestamptz, timestamptz) to service_role;

-- When every room of the clinic is blocked at once, for the paths that list
-- free times. The write asks clinic_closed_for, which also catches a visit
-- that would need one room before a block and another after it.
create or replace function public.clinic_rooms_closed(p_clinic_id uuid, p_from timestamptz, p_to timestamptz)
returns table(starts_at timestamptz, ends_at timestamptz)
language sql
stable
set search_path to 'public'
as $function$
  with per_room as (
    select coalesce(range_agg(tstzrange(b.starts_at, b.ends_at)) filter (where b.id is not null), '{}'::tstzmultirange) as blocked
    from calendar_resources r
    left join availability_blocks b on b.room_id = r.id
      and b.practitioner_id is null
      and b.starts_at < p_to
      and b.ends_at > p_from
    where r.clinic_id = p_clinic_id
    group by r.id
  )
  select lower(x), upper(x)
  from unnest((select range_intersect_agg(blocked) from per_room)) x;
$function$;
revoke all on function public.clinic_rooms_closed(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.clinic_rooms_closed(uuid, timestamptz, timestamptz) to service_role;

-- The room a visit is given when nobody chose one: the first by name with no
-- visit and no block over it. Null when there is none.
create or replace function public.booking_room_for(
  p_clinic_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_except_id uuid default null
)
returns uuid
language sql
stable
set search_path to 'public'
as $function$
  select cr.id
  from calendar_resources cr
  where cr.clinic_id = p_clinic_id
    and not public.room_blocked(cr.id, p_starts_at, p_ends_at)
    and not exists (
      select 1 from appointments a
      where a.room_id = cr.id
        and (p_except_id is null or a.id <> p_except_id)
        and a.status <> 'cancelled'
        and a.deleted_at is null
        and a.starts_at < p_ends_at
        and a.ends_at > p_starts_at
    )
  order by cr.name
  limit 1;
$function$;
revoke all on function public.booking_room_for(uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.booking_room_for(uuid, timestamptz, timestamptz, uuid) to service_role;

-- ----------------------------------------------------- what is offered
-- From 20261003154500.
create or replace function public.get_booking_blocked_times(
  p_clinic_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (starts_at timestamptz, ends_at timestamptz, practitioner_id uuid)
language sql
security definer
set search_path = public
as $$
  -- This clinic's blocks, as before, plus each block another clinic of the
  -- account holds for a practitioner who also works here. The clinic being
  -- booked is what opens the door: it has to take online bookings.
  select b.starts_at, b.ends_at, b.practitioner_id
  from clinics c
  join availability_blocks b on b.account_id = c.account_id
  where c.id = p_clinic_id
    and c.online_booking_enabled = true
    and (
      -- A room's own block closes that room, not the clinic: left out here,
      -- since a row with no practitioner reads as everybody's.
      (b.clinic_id = p_clinic_id and (b.practitioner_id is not null or b.room_id is null))
      or (
        b.practitioner_id is not null
        and exists (
          select 1 from team_member_clinics tmc
          where tmc.team_member_id = b.practitioner_id and tmc.clinic_id = p_clinic_id
        )
      )
    )
    and b.starts_at < p_to
    and b.ends_at > p_from
  union all
  -- With every room blocked at once there is nowhere to be seen.
  select r.starts_at, r.ends_at, null::uuid
  from clinics c
  cross join lateral public.clinic_rooms_closed(c.id, p_from, p_to) r
  where c.id = p_clinic_id
    and c.online_booking_enabled = true;
$$;

-- From 20261222131000 («Sala abierta»: who is on duty, and when).
create or replace function public.open_room_staff(
  p_clinic_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_except_id uuid default null
)
returns table(team_member_id uuid, working tstzmultirange, free tstzmultirange)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with cfg as (
    select c.id, c.account_id, c.business_hours, coalesce(nullif(c.timezone, ''), 'Europe/Madrid') as tz
    from clinics c where c.id = p_clinic_id
  ),
  days as (
    select d::date as day,
           (array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'])[extract(dow from d)::int + 1] as weekday
    from cfg, generate_series((p_from at time zone cfg.tz)::date::timestamp, (p_to at time zone cfg.tz)::date::timestamp, interval '1 day') d
  ),
  members as (
    select tm.id,
           coalesce(business_hours_configured(tmc.business_hours), false) as here_set,
           case
             when coalesce(business_hours_configured(tmc.business_hours), false) then tmc.business_hours
             when coalesce(business_hours_configured(tm.business_hours), false) then tm.business_hours
             else cfg.business_hours
           end as hours
    from cfg
    join team_member_clinics tmc on tmc.clinic_id = cfg.id
    join team_members tm on tm.id = tmc.team_member_id and tm.account_id = cfg.account_id
    where tm.is_practitioner and tm.deleted_at is null
  ),
  working as (
    select m.id, range_agg(tstzrange((d.day + (w ->> 0)::time) at time zone cfg.tz, (d.day + (w ->> 1)::time) at time zone cfg.tz)) as hrs
    from members m
    cross join cfg
    cross join days d
    left join shift_days sd on sd.team_member_id = m.id and sd.day = d.day
    cross join lateral jsonb_array_elements(
      case
        when sd.team_member_id is not null then sd.ranges
        when jsonb_typeof(m.hours -> d.weekday) = 'array' then m.hours -> d.weekday
        else '[]'::jsonb
      end
    ) w
    where (w ->> 0)::time < (w ->> 1)::time
    group by m.id
  ),
  taken as (
    -- A visit of their own: anything but a visit on duty at this location,
    -- which is counted by its places instead.
    select m.id, tstzrange(a.starts_at, a.ends_at) as r
    from members m
    join appointments a on a.practitioner_id = m.id
    where a.status <> 'cancelled' and a.deleted_at is null
      and a.starts_at < p_to and a.ends_at > p_from and a.ends_at > a.starts_at
      and a.id is distinct from p_except_id
      and not (a.clinic_id = p_clinic_id and a.class_session_id is null and public.open_room_type(p_clinic_id, a.appointment_type_id))
    union all
    select m.id, tstzrange(s.starts_at, s.ends_at)
    from members m
    join class_sessions s on s.practitioner_id = m.id
    where s.cancelled_at is null and s.starts_at < p_to and s.ends_at > p_from and s.ends_at > s.starts_at
    union all
    select m.id, tstzrange(b.starts_at, b.ends_at)
    from members m
    cross join cfg
    join availability_blocks b on b.account_id = cfg.account_id
      and ((b.clinic_id = cfg.id and b.practitioner_id is null and b.room_id is null) or b.practitioner_id = m.id)
    where b.starts_at < p_to and b.ends_at > p_from and b.ends_at > b.starts_at
    union all
    -- Every room blocked at once: nobody can see anybody here.
    select m.id, tstzrange(r.starts_at, r.ends_at)
    from members m
    cross join public.clinic_rooms_closed(p_clinic_id, p_from, p_to) r
    union all
    -- With no hours of their own for this location, the time they are down to
    -- be at another one is not theirs to give here.
    select m.id, tstzrange((d.day + (w ->> 0)::time) at time zone cfg.tz, (d.day + (w ->> 1)::time) at time zone cfg.tz)
    from members m
    cross join cfg
    join team_member_clinics o on o.team_member_id = m.id and o.clinic_id <> cfg.id
    join clinics oc on oc.id = o.clinic_id and oc.archived_at is null
    cross join days d
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(o.business_hours -> d.weekday) = 'array' then o.business_hours -> d.weekday else '[]'::jsonb end
    ) w
    where not m.here_set and business_hours_configured(o.business_hours)
      and (w ->> 0)::time < (w ->> 1)::time
  )
  select k.id, k.hrs, k.hrs - coalesce((select range_agg(t.r) from taken t where t.id = k.id), '{}'::tstzmultirange)
  from working k;
$function$;

-- ----------------------------------------------------- what is refused
-- From 20261125125008.
create or replace function public.assert_booking_slot_open(
  p_clinic_id uuid,
  p_team_member_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns void
language plpgsql
volatile
set search_path to 'public'
as $function$
declare
  v_timezone text;
  v_clinic_hours jsonb;
  v_member_hours jsonb;
  v_here_hours jsonb;
  v_here_set boolean;
  v_hours jsonb;
  v_date date;
  v_day text;
  v_windows jsonb;
  v_day_ranges jsonb;
begin
  select coalesce(nullif(c.timezone, ''), 'Europe/Madrid'), c.business_hours
    into v_timezone, v_clinic_hours
  from clinics c
  where c.id = p_clinic_id;

  select tm.business_hours into v_member_hours
  from team_members tm
  where tm.id = p_team_member_id;

  select tmc.business_hours into v_here_hours
  from team_member_clinics tmc
  where tmc.team_member_id = p_team_member_id and tmc.clinic_id = p_clinic_id;

  v_here_set := coalesce(business_hours_configured(v_here_hours), false);

  if v_here_set then
    v_hours := v_here_hours;
  elsif coalesce(business_hours_configured(v_member_hours), false) then
    v_hours := v_member_hours;
  else
    v_hours := v_clinic_hours;
  end if;

  v_date := (p_starts_at at time zone v_timezone)::date;
  v_day := (array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'])[extract(dow from v_date)::int + 1];
  v_windows := case when jsonb_typeof(v_hours -> v_day) = 'array' then v_hours -> v_day else '[]'::jsonb end;

  -- This person's hours on this date, when somebody set them: instead of the
  -- week's, whatever the week says ([] = not working that day).
  select sd.ranges into v_day_ranges
  from shift_days sd
  where sd.team_member_id = p_team_member_id and sd.day = v_date;
  if found then
    v_windows := v_day_ranges;
  end if;

  -- The whole visit inside one window, as the page builds slots: a slot is
  -- only offered when it ends by the window's close.
  if not exists (
    select 1 from jsonb_array_elements(v_windows) w
    where p_starts_at >= ((v_date + (w ->> 0)::time) at time zone v_timezone)
      and p_ends_at <= ((v_date + (w ->> 1)::time) at time zone v_timezone)
  ) then
    raise exception 'That time is not available for booking';
  end if;

  -- With no hours of their own for THIS location, the time they are down to
  -- be at another one is not theirs to give here. Read on this location's
  -- clock: two locations of one account in different time zones is not a
  -- case this tries to be exact about.
  if not v_here_set and exists (
    select 1
    from team_member_clinics o
    join clinics oc on oc.id = o.clinic_id and oc.archived_at is null
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(o.business_hours -> v_day) = 'array' then o.business_hours -> v_day else '[]'::jsonb end
    ) w
    where o.team_member_id = p_team_member_id
      and o.clinic_id <> p_clinic_id
      and business_hours_configured(o.business_hours)
      and p_starts_at < ((v_date + (w ->> 1)::time) at time zone v_timezone)
      and p_ends_at > ((v_date + (w ->> 0)::time) at time zone v_timezone)
  ) then
    raise exception 'That time is not available for booking';
  end if;

  -- A block naming nobody and no room closes this clinic for everyone, and so
  -- do rooms' blocks once no room is left (clinic_closed_for); one naming this
  -- practitioner keeps them away wherever it was entered -- somebody who
  -- works at two clinics is one person, and a morning blocked off at the
  -- other one is a morning they are not here either.
  if public.clinic_closed_for(p_clinic_id, p_starts_at, p_ends_at) or exists (
    select 1 from availability_blocks b
    where b.practitioner_id = p_team_member_id
      and b.starts_at < p_ends_at
      and b.ends_at > p_starts_at
  ) then
    raise exception 'That time is not available for booking';
  end if;

  -- An online booking of this slot is about to be written: the trigger on
  -- appointments holds it to its type's windows (see 20261122184746).
  -- Transaction-local, so it ends with the booking function's own call.
  perform set_config('quiroflow.online_booking_slot', online_booking_slot_key(p_team_member_id, p_starts_at), true);
end;
$function$;

-- From 20261222131000.
create or replace function public.assert_open_room_place(
  p_clinic_id uuid,
  p_appointment_type_id uuid,
  p_team_member_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_except_id uuid default null
)
returns void
language plpgsql
volatile
security definer
set search_path to 'public'
as $function$
begin
  perform public.open_room_lock(p_clinic_id);
  if public.clinic_closed_for(p_clinic_id, p_starts_at, p_ends_at)
     or not public.open_room_has_place(p_clinic_id, p_appointment_type_id, p_team_member_id, p_starts_at, p_ends_at, p_except_id) then
    raise exception 'That time is no longer available';
  end if;
  -- As assert_booking_slot_open leaves it: the trigger on appointments then
  -- holds the row to the type's online windows and the minimum notice.
  perform set_config('quiroflow.online_booking_slot', online_booking_slot_key(p_team_member_id, p_starts_at), true);
end;
$function$;

-- From 20261224101500.
create or replace function public.save_appointment_if_free(
  p_account_id uuid,
  p_appointment_id uuid,
  p_values jsonb,
  p_check_overlap boolean default true,
  p_check_room boolean default false,
  p_check_blocks boolean default false
)
returns uuid
language plpgsql
volatile
set search_path to 'public'
as $function$
declare
  v_allowed text[] := array[
    'patient_id', 'clinic_id', 'practitioner_id', 'practitioner_name', 'appointment_type_id', 'room_id',
    'starts_at', 'ends_at', 'status', 'note', 'external_reference', 'source', 'rescheduled'
  ];
  v_unknown text;
  v_existing appointments%rowtype;
  v_row appointments%rowtype;
  v_cols text;
  v_clash record;
  v_id uuid;
  v_places int;
begin
  select k into v_unknown from jsonb_object_keys(p_values) k where k <> all (v_allowed) limit 1;
  if v_unknown is not null then
    raise exception 'save_appointment_if_free cannot set %', v_unknown;
  end if;

  -- The row as it will be once written: the values given over what is there
  -- now, or over nothing for a new one. Every check reads this, so a PATCH
  -- that moves only the practitioner is checked at the time the visit keeps.
  if p_appointment_id is not null then
    select * into v_existing from appointments
    where id = p_appointment_id and account_id = p_account_id and deleted_at is null;
    if not found then
      raise exception 'appointment_not_found';
    end if;
    v_row := jsonb_populate_record(v_existing, p_values);
  else
    v_row := jsonb_populate_record(null::appointments, p_values || jsonb_build_object('account_id', p_account_id));
  end if;

  if p_check_overlap or p_check_room or p_check_blocks then
    -- Before the practitioner's, where a clinic books by who is on duty: a
    -- first visit with one of them takes places from everybody (open_room_lock).
    perform public.open_room_lock(v_row.clinic_id);
    -- The key create_public_booking, create_patient_booking and
    -- reschedule_patient_appointment take (20260930141539), unassigned time
    -- queued per clinic as they queue it.
    perform pg_advisory_xact_lock(hashtext('appointment_slot'), hashtext(coalesce(v_row.practitioner_id, v_row.clinic_id)::text));
  end if;

  -- The visit's room is blocked then. Named by the caller, that is their
  -- answer; carried over from where the visit was, it takes another one, as
  -- reschedule_patient_appointment does.
  if (p_check_room or p_check_blocks) and v_row.room_id is not null
     and public.room_blocked(v_row.room_id, v_row.starts_at, v_row.ends_at) then
    if p_values ? 'room_id' then
      raise exception 'room_taken';
    end if;
    v_row.room_id := public.booking_room_for(v_row.clinic_id, v_row.starts_at, v_row.ends_at, p_appointment_id);
    if v_row.room_id is null and p_check_room then
      raise exception 'room_taken';
    end if;
    p_values := p_values || jsonb_build_object('room_id', v_row.room_id);
  end if;

  select coalesce(t.places_per_slot, 1) into v_places from appointment_types t where t.id = v_row.appointment_type_id;
  v_places := coalesce(v_places, 1);

  -- Anything else of theirs at that time, unless it is a visit of this same
  -- type at this same start with a place left (places_per_slot). The first
  -- clash is still what the error names.
  if p_check_overlap and v_row.practitioner_id is not null
     and public.appointment_slot_taken(v_row.practitioner_id, v_row.appointment_type_id, v_row.starts_at, v_row.ends_at, p_appointment_id) then
    select a.starts_at, a.ends_at into v_clash
    from appointments a
    where a.account_id = p_account_id
      and a.practitioner_id = v_row.practitioner_id
      -- A deleted appointment keeps status 'booked'; it holds no time.
      and a.deleted_at is null
      and a.status <> 'cancelled'
      -- Half-open: back-to-back visits do not clash.
      and a.starts_at < v_row.ends_at
      and a.ends_at > v_row.starts_at
      and (p_appointment_id is null or a.id <> p_appointment_id)
    order by a.starts_at
    limit 1;
    raise exception 'appointment_overlap'
      using detail = jsonb_build_object('starts_at', v_clash.starts_at, 'ends_at', v_clash.ends_at)::text;
  end if;

  -- Sala abierta: a type seen by whoever is on duty needs a place at the
  -- clinic at that start, with or without somebody's name on it.
  if p_check_overlap and public.open_room_type(v_row.clinic_id, v_row.appointment_type_id)
     and not public.open_room_has_place(v_row.clinic_id, v_row.appointment_type_id, v_row.practitioner_id, v_row.starts_at, v_row.ends_at, p_appointment_id) then
    raise exception 'appointment_overlap'
      using detail = jsonb_build_object('starts_at', v_row.starts_at, 'ends_at', v_row.ends_at)::text;
  end if;

  if p_check_room and v_row.room_id is not null and exists (
    select 1 from appointments a
    where a.room_id = v_row.room_id
      and a.deleted_at is null
      and a.status <> 'cancelled'
      and a.starts_at < v_row.ends_at
      and a.ends_at > v_row.starts_at
      and (p_appointment_id is null or a.id <> p_appointment_id)
      -- The other places of the same slot share its room.
      and not (v_places > 1 and a.appointment_type_id = v_row.appointment_type_id and a.starts_at = v_row.starts_at)
      -- And so do the visits a practitioner with a capacity has on at once
      -- (team_members.appointments_at_once): theirs is judged above.
      and not (
        a.practitioner_id is not distinct from v_row.practitioner_id
        and exists (select 1 from team_members tm where tm.id = v_row.practitioner_id and tm.appointments_at_once is not null)
      )
  ) then
    raise exception 'room_taken';
  end if;

  -- Blocks as the booking page reads them: the clinic closed for everyone
  -- (clinic_closed_for), or one for this practitioner at ANY clinic of
  -- the account -- their own blocked time follows them.
  if p_check_blocks and (
    public.clinic_closed_for(v_row.clinic_id, v_row.starts_at, v_row.ends_at)
    or exists (
      select 1 from availability_blocks b
      where b.practitioner_id = v_row.practitioner_id
        and b.account_id = p_account_id
        and b.starts_at < v_row.ends_at
        and b.ends_at > v_row.starts_at
    )
  ) then
    raise exception 'slot_blocked';
  end if;

  select string_agg(quote_ident(k), ', ') into v_cols from jsonb_object_keys(p_values) k;

  if p_appointment_id is null then
    execute format(
      'insert into public.appointments (%1$s) select %1$s from (select ($1).*) r returning id',
      'account_id' || coalesce(', ' || v_cols, '')
    ) using v_row into v_id;
    return v_id;
  end if;

  if v_cols is not null then
    execute format(
      'update public.appointments a set (%1$s) = (select %1$s from (select ($1).*) r) where a.id = $2 and a.account_id = $3',
      v_cols
    ) using v_row, p_appointment_id, p_account_id;
  end if;
  return p_appointment_id;
end;
$function$;

-- ------------------------------------------------------ the room given
-- The patient app books with a room; the public page leaves it to the desk.
-- From 20261222131000.
CREATE OR REPLACE FUNCTION public.create_patient_booking(p_clinic_id uuid, p_team_member_id uuid, p_appointment_type_id uuid, p_starts_at timestamp with time zone, p_note text, p_patient_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_account_id uuid;
  v_patient_id uuid;
  v_duration int;
  v_override_duration int;
  v_type_price int;
  v_override_price int;
  v_effective_price int;
  v_payment_required boolean;
  v_bookable_by text;
  v_max_days_ahead int;
  v_type_max_days_ahead int;
  v_deposit_cents int;
  v_bypass_practitioner boolean;
  v_assigned_practitioner uuid;
  v_ends_at timestamptz;
  v_appointment_id uuid;
  v_room_id uuid;
  v_on_duty boolean := false;
begin
  -- p_patient_id: who the visit is for -- my own record when null, or somebody
  -- I may act for (acting_patient, 20261106053857).
  select r.id, r.account_id into v_patient_id, v_account_id from public.acting_patient(p_patient_id) r;
  if v_patient_id is null then
    raise exception 'Not found';
  end if;

  -- The gate 0162 added.
  if not exists (select 1 from accounts where id = v_account_id and patient_app_booking_enabled = true) then
    raise exception 'Booking from the app is not enabled for this clinic';
  end if;

  select online_booking_max_days_ahead into v_max_days_ahead from accounts where id = v_account_id;

  if not exists (
    select 1 from clinics
    where id = p_clinic_id and account_id = v_account_id and online_booking_enabled = true
  ) then
    raise exception 'Clinic not available for online booking';
  end if;

  select duration_minutes, default_price_cents, online_payment_required,
         online_bookable_by, online_max_days_ahead, online_deposit_cents,
         online_bypass_practitioner
    into v_duration, v_type_price, v_payment_required,
         v_bookable_by, v_type_max_days_ahead, v_deposit_cents,
         v_bypass_practitioner
  from appointment_types
  where id = p_appointment_type_id and account_id = v_account_id and online_booking_enabled = true
    and archived_at is null;
  if v_duration is null then
    raise exception 'Appointment type not available';
  end if;

  -- Who may book it, as create_public_booking decides it: a patient record
  -- already exists (it is the one this booking is for), so this is never a
  -- new patient, and 'existing_patients' always passes.
  if v_bookable_by = 'new_patients' then
    raise exception 'This appointment type is only available to new patients';
  end if;

  -- How far ahead, as create_public_booking checks it.
  if v_type_max_days_ahead is not null then
    v_max_days_ahead := v_type_max_days_ahead;
  end if;
  if p_starts_at > now() + (v_max_days_ahead || ' days')::interval then
    raise exception 'That date is too far in advance to book online';
  end if;

  -- Sala abierta: booked at the clinic, with nobody's name unless the patient
  -- may ask for one and did (create_public_booking does the same).
  v_on_duty := public.open_room_type(p_clinic_id, p_appointment_type_id);
  if v_on_duty and not exists (select 1 from appointment_types t where t.id = p_appointment_type_id and t.on_duty_choice) then
    p_team_member_id := null;
  end if;

  -- The practitioner's own length and price for this type, as
  -- create_public_booking has applied them since 0072.
  select duration_minutes, price_cents into v_override_duration, v_override_price
  from appointment_type_overrides
  where appointment_type_id = p_appointment_type_id and team_member_id = p_team_member_id;
  if v_override_duration is not null and not v_on_duty then
    v_duration := v_override_duration;
  end if;
  v_effective_price := coalesce(v_override_price, v_type_price);

  -- The web page would charge for this booking; the app cannot take the
  -- payment, so it does not book it unpaid.
  if v_payment_required and v_effective_price > 0 and coalesce(v_deposit_cents, v_effective_price) > 0 then
    raise exception 'This appointment type has to be paid online when booking, which the app cannot do yet. Book it on the clinic''s booking page or contact the clinic.';
  end if;

  -- Somebody who sees patients, as create_public_booking requires, and who
  -- is still with the clinic.
  if not (v_on_duty and p_team_member_id is null) and not exists (
    select 1 from team_members tm
    join team_member_clinics tmc on tmc.team_member_id = tm.id
    where tm.id = p_team_member_id and tm.account_id = v_account_id
      and tm.online_booking_enabled = true and tm.is_practitioner = true and tm.deleted_at is null
      and tmc.clinic_id = p_clinic_id
  ) then
    raise exception 'Practitioner not available';
  end if;

  -- "Patient doesn't choose a practitioner": the one the web page would
  -- book, and nobody else. Named, so an app that still shows a picker can
  -- be answered by choosing them.
  if v_bypass_practitioner and not v_on_duty then
    v_assigned_practitioner := public.patient_app_assigned_practitioner(v_account_id, p_clinic_id);
    if p_team_member_id is distinct from v_assigned_practitioner then
      raise exception 'For this appointment type the clinic assigns the practitioner: please choose %',
        (select full_name from team_members where id = v_assigned_practitioner);
    end if;
  end if;

  if p_starts_at < now() then
    raise exception 'Cannot book a time in the past';
  end if;

  v_ends_at := p_starts_at + (v_duration || ' minutes')::interval;

  -- Inside the hours this practitioner works and clear of every closure, as
  -- create_public_booking checks it. The app offered a practitioner's days
  -- off and blocked time, and this booked them.
  if v_on_duty then
    perform public.assert_open_room_place(p_clinic_id, p_appointment_type_id, p_team_member_id, p_starts_at, v_ends_at);
  else
    perform public.open_room_lock(p_clinic_id);
    perform public.assert_booking_slot_open(p_clinic_id, p_team_member_id, p_starts_at, v_ends_at);
  end if;

  -- One booking at a time per practitioner. The overlap check below and the
  -- insert after it are two statements, and two patients picking the same
  -- free slot a moment apart both passed the check before either insert was
  -- visible, so both got the appointment. The lock is held to the end of the
  -- transaction, so whoever takes it second re-runs the check against the
  -- first one's committed row and is refused. Same key in create_public_booking,
  -- create_patient_booking and reschedule_patient_appointment.
  perform pg_advisory_xact_lock(hashtext('appointment_slot'), hashtext(p_team_member_id::text));

  -- Anything else of theirs at that time, unless it is a visit of this same
  -- type at this same start with a place left (places_per_slot).
  if public.appointment_slot_taken(p_team_member_id, p_appointment_type_id, p_starts_at, v_ends_at) then
    raise exception 'That time is no longer available';
  end if;

  v_room_id := public.booking_room_for(p_clinic_id, p_starts_at, v_ends_at);

  insert into appointments (
    account_id, clinic_id, room_id, practitioner_id, patient_id, appointment_type_id,
    starts_at, ends_at, status, source
  )
  values (
    v_account_id, p_clinic_id, v_room_id, p_team_member_id, v_patient_id, p_appointment_type_id,
    p_starts_at, v_ends_at, 'booked', 'online'
  )
  returning id into v_appointment_id;

  if p_note is not null and trim(p_note) <> '' then
    insert into visit_notes (account_id, appointment_id, body, created_by)
    values (v_account_id, v_appointment_id, trim(p_note), null);
  end if;

  return jsonb_build_object('appointment_id', v_appointment_id, 'starts_at', p_starts_at, 'ends_at', v_ends_at);
end;
$function$;

-- From 20261222131000.
CREATE OR REPLACE FUNCTION public.reschedule_patient_appointment(p_appointment_id uuid, p_starts_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_patient_id uuid;
  v_account_id uuid;
  v_enabled boolean;
  v_notice_hours int;
  v_max_days_ahead int;
  v_type_max_days_ahead int;
  v_starts_at timestamptz;
  v_ends_at timestamptz;
  v_status text;
  v_checked_in_at timestamptz;
  v_practitioner_id uuid;
  v_clinic_id uuid;
  v_appointment_type_id uuid;
  v_duration interval;
  v_new_ends_at timestamptz;
  v_room_id uuid;
begin
  -- The visit's own patient, when it is somebody this login may act for
  -- (patients_i_can_act_for, 20261106053857); before, the caller's own record.
  select a.patient_id, a.account_id into v_patient_id, v_account_id
  from appointments a
  where a.id = p_appointment_id and a.deleted_at is null
    and a.patient_id in (select public.patients_i_can_act_for());
  if v_patient_id is null then
    raise exception 'Appointment not found';
  end if;

  select patient_app_reschedule_enabled, patient_app_change_notice_hours, online_booking_max_days_ahead
    into v_enabled, v_notice_hours, v_max_days_ahead
  from accounts where id = v_account_id;
  if not coalesce(v_enabled, false) then
    raise exception 'Rescheduling from the app is not enabled for this clinic';
  end if;

  select starts_at, ends_at, status, checked_in_at, practitioner_id, clinic_id, appointment_type_id
    into v_starts_at, v_ends_at, v_status, v_checked_in_at, v_practitioner_id, v_clinic_id, v_appointment_type_id
  from appointments
  where id = p_appointment_id and patient_id = v_patient_id and deleted_at is null;
  if v_starts_at is null then
    raise exception 'Appointment not found';
  end if;
  if v_status in ('completed', 'no_show', 'cancelled') or v_checked_in_at is not null then
    raise exception 'This appointment can no longer be changed';
  end if;

  -- Moving a visit books its practitioner at the new time, so it cannot be
  -- somebody who has left: they would never turn up. The visit they left
  -- behind is the clinic's to hand to somebody else.
  if v_practitioner_id is not null and exists (
    select 1 from team_members where id = v_practitioner_id and deleted_at is not null
  ) then
    raise exception 'Practitioner not available';
  end if;

  -- The notice window applies to BOTH ends: a patient cannot move a visit
  -- that is hours away (the slot can no longer be refilled), and cannot
  -- move one INTO that window either, which would otherwise be a way to
  -- get the same effect in two steps.
  if v_starts_at < now() + (v_notice_hours || ' hours')::interval then
    raise exception 'Too close to the appointment -- please contact the clinic';
  end if;
  if p_starts_at < now() + (v_notice_hours || ' hours')::interval then
    raise exception 'Please choose a time further ahead, or contact the clinic';
  end if;

  -- How far ahead, as create_patient_booking checks it: the appointment's
  -- own type's horizon, else the clinic's.
  select online_max_days_ahead into v_type_max_days_ahead
  from appointment_types where id = v_appointment_type_id;
  if v_type_max_days_ahead is not null then
    v_max_days_ahead := v_type_max_days_ahead;
  end if;
  if p_starts_at > now() + (v_max_days_ahead || ' days')::interval then
    raise exception 'That date is too far in advance to book online';
  end if;

  v_duration := v_ends_at - v_starts_at;
  v_new_ends_at := p_starts_at + v_duration;

  -- Inside the hours the practitioner works and clear of every closure, as a
  -- new booking is.
  --
  -- Sala abierta: a visit seen by whoever is on duty needs a place at the
  -- clinic at the new time, not one person's diary.
  if public.open_room_type(v_clinic_id, v_appointment_type_id) then
    perform public.assert_open_room_place(v_clinic_id, v_appointment_type_id, v_practitioner_id, p_starts_at, v_new_ends_at, p_appointment_id);
  else
    perform public.open_room_lock(v_clinic_id);
    perform public.assert_booking_slot_open(v_clinic_id, v_practitioner_id, p_starts_at, v_new_ends_at);
  end if;

  -- One booking at a time per practitioner. The overlap check below and the
  -- insert after it are two statements, and two patients picking the same
  -- free slot a moment apart both passed the check before either insert was
  -- visible, so both got the appointment. The lock is held to the end of the
  -- transaction, so whoever takes it second re-runs the check against the
  -- first one's committed row and is refused. Same key in create_public_booking,
  -- create_patient_booking and reschedule_patient_appointment.
  perform pg_advisory_xact_lock(hashtext('appointment_slot'), hashtext(coalesce(v_practitioner_id, v_clinic_id)::text));

  -- Anything else of theirs at the new time, unless it is a visit of this
  -- same type at this same start with a place left (places_per_slot).
  if public.appointment_slot_taken(v_practitioner_id, v_appointment_type_id, p_starts_at, v_new_ends_at, p_appointment_id) then
    raise exception 'That time is no longer available';
  end if;

  -- The old room may be taken at the new time; re-pick rather than
  -- carrying a booking into an occupied room.
  v_room_id := public.booking_room_for(v_clinic_id, p_starts_at, v_new_ends_at, p_appointment_id);

  -- rescheduled = true is what the staff calendar reads to show the row as
  -- moved. Unlike the bulk PracticeHub re-sync (which moves times silently
  -- on purpose), a patient moving their own appointment is exactly the
  -- case the flag exists to surface.
  update appointments
  set starts_at = p_starts_at,
      ends_at = v_new_ends_at,
      room_id = v_room_id,
      rescheduled = true
  where id = p_appointment_id;

  return jsonb_build_object('appointment_id', p_appointment_id, 'starts_at', p_starts_at, 'ends_at', v_new_ends_at);
end;
$function$;
