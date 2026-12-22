-- «Sala abierta»: visits booked at the clinic, seen by whoever is on duty.
--
-- Some clinics do not book an adjustment with a person: the patient books
-- 17:00, sits in the open room, and whichever chiropractor is on duty sees
-- them. Until now every visit needed somebody's diary, so those clinics put
-- everybody under one name, and lost who had really attended
-- (design canvas WKR1feYffPRc38wdWyRzSv, option 2A, approved 22 Dec 2026).
--
--   * clinics.open_room        the location's switch (Ajustes > Clínicas >
--                              Horario y calendario). Off everywhere to start.
--   * appointment_types.on_duty         «Con quien esté de turno», which only
--                              counts at a location with the switch on; at the
--                              others the type goes with a practitioner as ever.
--   * appointment_types.on_duty_choice  the patient may ask for somebody.
--   * appointments.practitioner_by_flow «Atender» is what put the
--                              practitioner on the visit (see the trigger).
--
-- Whether a visit is on duty is DERIVED -- its type's flag and its location's
-- switch -- and never stored, so turning the switch off puts every visit back
-- where it was. appointments.practitioner_id keeps its meaning: null until
-- somebody attends, or the person the patient asked for.
--
-- HOW MANY FIT. places_per_slot is what one practitioner takes at one start,
-- as before; a start takes that many times the practitioners on duty then.
-- On duty: does the type, works those minutes at this location, with no block,
-- class or visit of their own. Visits of other types and starts running then
-- take people off it too: 4 adjustments at 17:00 (3 a head) keep two of them
-- busy, whoever they turn out to be. It is worked out in ONE place,
-- open_room_slots, which the booking page, the patient app and the AI
-- receptionist read their times from and the booking functions check against.
--
-- And the other way round: a first visit WITH Ana takes Ana off duty, so it is
-- refused where the people already booked on duty need her (open_room_needs,
-- read by appointment_slot_taken and get_booking_busy_times_for_type).
--
-- No new table: no grants, two-factor, read-only or audit lines. No new
-- patient_id. clinics and appointment_types are already audited and already
-- gated by their own policies.

alter table public.clinics
  add column if not exists open_room boolean not null default false;
comment on column public.clinics.open_room is
  '«Sala abierta»: types with appointment_types.on_duty are booked at this location, not with a person, and seen by whoever is on duty.';

alter table public.appointment_types
  add column if not exists on_duty boolean not null default false,
  add column if not exists on_duty_choice boolean not null default true;
comment on column public.appointment_types.on_duty is
  'Seen by whoever is on duty at the locations with clinics.open_room; with a practitioner at the rest.';
comment on column public.appointment_types.on_duty_choice is
  'With on_duty: whether a patient booking online may ask for one practitioner instead of anybody.';

alter table public.appointments
  add column if not exists practitioner_by_flow boolean not null default false;
comment on column public.appointments.practitioner_by_flow is
  '«Atender» put practitioner_id on this visit (appointments_attended_on_duty); undoing it takes them off again.';

-- ------------------------------------------------------------ is it on duty?
create or replace function public.open_room_type(p_clinic_id uuid, p_appointment_type_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
    from clinics c
    join appointment_types t on t.account_id = c.account_id
    where c.id = p_clinic_id and c.open_room
      and t.id = p_appointment_type_id and t.on_duty
      -- A group class has its own places and its own sessions.
      and t.class_capacity is null
  );
$function$;
revoke all on function public.open_room_type(uuid, uuid) from public, anon, authenticated;
grant execute on function public.open_room_type(uuid, uuid) to service_role;

-- Bookings at a location that books by duty take turns: a place on duty and a
-- first visit with one of the people on duty draw on the same capacity. Taken
-- before the practitioner's own lock, everywhere, so two bookings cannot wait
-- for each other. Nothing at the locations without it.
create or replace function public.open_room_lock(p_clinic_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path to 'public'
as $function$
begin
  if exists (select 1 from clinics c where c.id = p_clinic_id and c.open_room) then
    perform pg_advisory_xact_lock(hashtext('open_room'), hashtext(p_clinic_id::text));
  end if;
end;
$function$;
revoke all on function public.open_room_lock(uuid) from public, anon, authenticated;
grant execute on function public.open_room_lock(uuid) to service_role;

-- The weekday a location's special day stands in for (shift_days.like_weekday).
create or replace function public.open_room_like_weekday(p_clinic_id uuid, p_day date)
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select min(sd.like_weekday)
  from shift_days sd
  join team_member_clinics tmc on tmc.team_member_id = sd.team_member_id
  where tmc.clinic_id = p_clinic_id and sd.day = p_day and jsonb_array_length(sd.ranges) > 0;
$function$;
revoke all on function public.open_room_like_weekday(uuid, date) from public, anon, authenticated;
grant execute on function public.open_room_like_weekday(uuid, date) to service_role;

-- ------------------------------------------------------------ who is on duty
-- Each practitioner of a location, the hours they work there (assert_booking_slot_open's
-- reading of them) and the part of those hours nothing of their own takes up.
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
      and ((b.clinic_id = cfg.id and b.practitioner_id is null) or b.practitioner_id = m.id)
    where b.starts_at < p_to and b.ends_at > p_from and b.ends_at > b.starts_at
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
revoke all on function public.open_room_staff(uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.open_room_staff(uuid, timestamptz, timestamptz, uuid) to service_role;

-- The visits on duty in a range, one row per type and start, with how many
-- practitioners they keep busy.
create or replace function public.open_room_visits(
  p_clinic_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_except_id uuid default null
)
returns table(appointment_type_id uuid, starts_at timestamptz, ends_at timestamptz, taken integer, persons integer)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select a.appointment_type_id, a.starts_at, max(a.ends_at), count(*)::int,
         ceil(count(*)::numeric / greatest(1, max(t.places_per_slot)))::int
  from clinics c
  join appointment_types t on t.account_id = c.account_id and t.on_duty and t.class_capacity is null
  join appointments a on a.clinic_id = c.id and a.appointment_type_id = t.id
  where c.id = p_clinic_id and c.open_room
    and a.status <> 'cancelled' and a.deleted_at is null and a.class_session_id is null
    and a.starts_at < p_to and a.ends_at > p_from
    and a.id is distinct from p_except_id
  group by a.appointment_type_id, a.starts_at;
$function$;
revoke all on function public.open_room_visits(uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.open_room_visits(uuid, timestamptz, timestamptz, uuid) to service_role;

-- ------------------------------------------------------------ the places
-- The starts of a type on duty, the places each one has and how many are taken.
--
-- p_starts null: the location's own grid, every visit's length from the start
-- of the hours anybody works -- one grid for everybody, not one per person,
-- so people booked with whoever is on duty land on the same starts and share
-- them. With p_online, only inside the type's online windows.
-- p_starts given: those starts, whatever they are (a time being checked).
--
-- p_team_member_id: `free` is then also whether THEY have a place there.
create or replace function public.open_room_slots(
  p_clinic_id uuid,
  p_appointment_type_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_team_member_id uuid default null,
  p_starts timestamptz[] default null,
  p_minutes integer default null,
  p_except_id uuid default null,
  p_online boolean default false
)
returns table(starts_at timestamptz, ends_at timestamptz, places integer, taken integer, free boolean)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with cfg as (
    select coalesce(nullif(c.timezone, ''), 'Europe/Madrid') as tz,
           make_interval(mins => coalesce(p_minutes, t.duration_minutes)) as len,
           greatest(1, coalesce(t.places_per_slot, 1)) as places,
           coalesce(t.practitioner_ids, '{}') as only_these,
           t.online_booking_windows as windows
    from clinics c
    join appointment_types t on t.account_id = c.account_id and t.id = p_appointment_type_id
    where c.id = p_clinic_id and coalesce(p_minutes, t.duration_minutes) > 0
      and public.open_room_type(p_clinic_id, p_appointment_type_id)
  ),
  staff as materialized (
    select s.team_member_id, s.working, s.free, greatest(1, coalesce(o.places_per_slot, cfg.places)) as places
    from cfg
    cross join lateral public.open_room_staff(p_clinic_id, p_from, p_to + cfg.len, p_except_id) s
    left join appointment_type_overrides o on o.appointment_type_id = p_appointment_type_id and o.team_member_id = s.team_member_id
    where cardinality(cfg.only_these) = 0 or s.team_member_id = any(cfg.only_these)
  ),
  -- Wide enough for what runs past the last start.
  visits as materialized (
    select v.* from cfg cross join lateral public.open_room_visits(p_clinic_id, p_from, p_to + cfg.len, p_except_id) v
  ),
  online as (
    select range_agg(tstzrange((d.day + (w ->> 0)::time) at time zone cfg.tz, (d.day + (w ->> 1)::time) at time zone cfg.tz)) as hrs
    from cfg
    cross join lateral (
      select g::date as day,
             (array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'])[extract(dow from g)::int + 1] as weekday
      from generate_series((p_from at time zone cfg.tz)::date::timestamp, (p_to at time zone cfg.tz)::date::timestamp, interval '1 day') g
    ) d
    cross join lateral jsonb_array_elements(
      online_booking_windows_on(cfg.windows, null, coalesce(public.open_room_like_weekday(p_clinic_id, d.day), d.weekday))
    ) w
    where p_online and cfg.windows is not null and (w ->> 0)::time < (w ->> 1)::time
  ),
  hours as (
    select unnest(
      case when p_online and (select windows from cfg) is not null
        then range_agg(u.r) * coalesce((select hrs from online), '{}'::tstzmultirange)
        else range_agg(u.r)
      end
    ) as r
    from (select unnest(working) as r from staff) u
  ),
  starts as (
    select unnest(p_starts) as s
    union
    select g from hours cross join cfg cross join lateral generate_series(lower(hours.r), upper(hours.r) - cfg.len, cfg.len) g
    where p_starts is null
  ),
  counted as (
    select st.s, st.s + cfg.len as e,
      coalesce((select v.taken from visits v where v.appointment_type_id = p_appointment_type_id and v.starts_at = st.s), 0) as taken,
      -- The most practitioners the other visits running in it keep busy at once.
      coalesce((
        select max(at_once.n)
        from (select st.s as t union select v.starts_at from visits v where v.starts_at > st.s and v.starts_at < st.s + cfg.len) moments
        cross join lateral (
          select coalesce(sum(v.persons), 0)::int as n from visits v
          where v.starts_at <= moments.t and v.ends_at > moments.t
            and not (v.appointment_type_id = p_appointment_type_id and v.starts_at = st.s)
        ) at_once
      ), 0) as busy,
      -- Fewest places first: whoever the others take, it never promises more.
      coalesce((select array_agg(f.places order by f.places) from staff f where f.free @> tstzrange(st.s, st.s + cfg.len)), '{}'::int[]) as heads
    from starts st cross join cfg
    where st.s >= p_from and st.s < p_to
  ),
  summed as (
    select k.s, k.e, k.taken,
           coalesce((select sum(x) from unnest(k.heads[1:greatest(cardinality(k.heads) - k.busy, 0)]) x), 0)::int as places
    from counted k
  )
  select m.s, m.e, m.places, m.taken,
    m.taken < m.places
    and (
      p_team_member_id is null
      or exists (
        select 1 from staff f
        where f.team_member_id = p_team_member_id
          and f.free @> tstzrange(m.s, m.e)
          -- Theirs at that start, and nothing else of theirs on duty across it.
          and f.places > (
            select count(*) from appointments a
            where a.practitioner_id = p_team_member_id and a.clinic_id = p_clinic_id
              and a.appointment_type_id = p_appointment_type_id and a.starts_at = m.s
              and a.status <> 'cancelled' and a.deleted_at is null and a.id is distinct from p_except_id
          )
          and not exists (
            select 1 from appointments a
            where a.practitioner_id = p_team_member_id and a.clinic_id = p_clinic_id
              and a.starts_at < m.e and a.ends_at > m.s
              and not (a.appointment_type_id is not distinct from p_appointment_type_id and a.starts_at = m.s)
              and a.status <> 'cancelled' and a.deleted_at is null and a.id is distinct from p_except_id
          )
      )
    )
  from summed m
  order by m.s;
$function$;
revoke all on function public.open_room_slots(uuid, uuid, timestamptz, timestamptz, uuid, timestamptz[], integer, uuid, boolean) from public, anon, authenticated;
grant execute on function public.open_room_slots(uuid, uuid, timestamptz, timestamptz, uuid, timestamptz[], integer, uuid, boolean) to service_role;

create or replace function public.open_room_has_place(
  p_clinic_id uuid,
  p_appointment_type_id uuid,
  p_team_member_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_except_id uuid default null
)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(bool_or(s.free), false)
  from public.open_room_slots(
    p_clinic_id, p_appointment_type_id, p_starts_at, p_ends_at, p_team_member_id, array[p_starts_at],
    greatest(1, round(extract(epoch from p_ends_at - p_starts_at) / 60)::int), p_except_id
  ) s;
$function$;
revoke all on function public.open_room_has_place(uuid, uuid, uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.open_room_has_place(uuid, uuid, uuid, timestamptz, timestamptz, uuid) to service_role;

-- What the online bookings ask instead of assert_booking_slot_open.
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
  if not public.open_room_has_place(p_clinic_id, p_appointment_type_id, p_team_member_id, p_starts_at, p_ends_at, p_except_id) then
    raise exception 'That time is no longer available';
  end if;
  -- As assert_booking_slot_open leaves it: the trigger on appointments then
  -- holds the row to the type's online windows and the minimum notice.
  perform set_config('quiroflow.online_booking_slot', online_booking_slot_key(p_team_member_id, p_starts_at), true);
end;
$function$;
revoke all on function public.assert_open_room_place(uuid, uuid, uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.assert_open_room_place(uuid, uuid, uuid, timestamptz, timestamptz, uuid) to service_role;

-- When the people already booked on duty need this practitioner there: as many
-- practitioners busy as there are free. Empty, at once, for somebody who works
-- at no location with «Sala abierta».
create or replace function public.open_room_needs(
  p_team_member_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_except_id uuid default null
)
returns table(starts_at timestamptz, ends_at timestamptz)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_clinic uuid;
begin
  for v_clinic in
    select c.id from team_member_clinics tmc join clinics c on c.id = tmc.clinic_id
    where tmc.team_member_id = p_team_member_id and c.open_room and c.archived_at is null
  loop
    return query
      with visits as materialized (
        select * from public.open_room_visits(v_clinic, p_from, p_to, p_except_id)
      ),
      staff as materialized (
        select * from public.open_room_staff(
          v_clinic,
          least(p_from, (select min(v.starts_at) from visits v)),
          greatest(p_to, (select max(v.ends_at) from visits v)),
          p_except_id
        )
      )
      select v.starts_at, v.ends_at
      from visits v
      join appointment_types t on t.id = v.appointment_type_id
      where exists (
          select 1 from staff f
          where f.team_member_id = p_team_member_id and f.free @> tstzrange(v.starts_at, v.ends_at)
            and (cardinality(coalesce(t.practitioner_ids, '{}')) = 0 or f.team_member_id = any(t.practitioner_ids))
        )
        and (select sum(o.persons) from visits o where o.starts_at <= v.starts_at and o.ends_at > v.starts_at)
          >= (
            select count(*) from staff f
            where f.free @> tstzrange(v.starts_at, v.ends_at)
              and (cardinality(coalesce(t.practitioner_ids, '{}')) = 0 or f.team_member_id = any(t.practitioner_ids))
          );
  end loop;
end;
$function$;
revoke all on function public.open_room_needs(uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.open_room_needs(uuid, timestamptz, timestamptz, uuid) to service_role;

-- ------------------------------------------------------------ what a patient's screen reads
-- Which types are booked with whoever is on duty, and where. Read beside
-- get_public_booking_info and get_patient_booking_info rather than by
-- restating those two (as get_appointment_type_booking_windows is).
create or replace function public.get_open_room_types(p_clinic_ids uuid[])
returns table(clinic_id uuid, appointment_type_id uuid, patient_may_choose boolean)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select c.id, t.id, t.on_duty_choice
  from clinics c
  join appointment_types t on t.account_id = c.account_id
  where c.id = any(p_clinic_ids)
    and c.open_room and c.online_booking_enabled and c.archived_at is null
    and t.on_duty and t.online_booking_enabled and t.archived_at is null and t.class_capacity is null;
$function$;
revoke all on function public.get_open_room_types(uuid[]) from public;
grant execute on function public.get_open_room_types(uuid[]) to anon, authenticated, service_role;

-- The starts with a place left. Only times come back: not how many, nor who.
-- p_team_member_id: with them. p_moving_id: the visit being moved, which does
-- not hold a place against itself -- only for whoever may act for its patient.
create or replace function public.get_open_room_times(
  p_clinic_id uuid,
  p_appointment_type_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_team_member_id uuid default null,
  p_moving_id uuid default null
)
returns table(starts_at timestamptz, ends_at timestamptz)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with moving as (
    select a.id, round(extract(epoch from a.ends_at - a.starts_at) / 60)::int as minutes
    from appointments a
    where a.id = p_moving_id and a.patient_id in (select public.patients_i_can_act_for())
  )
  select s.starts_at, s.ends_at
  from clinics c
  join appointment_types t on t.account_id = c.account_id and t.id = p_appointment_type_id
  cross join lateral public.open_room_slots(
    c.id, t.id, greatest(p_from, now()), least(p_to, greatest(p_from, now()) + interval '62 days'),
    p_team_member_id, null, (select m.minutes from moving m), (select m.id from moving m), true
  ) s
  where c.id = p_clinic_id and c.online_booking_enabled
    and (t.online_booking_enabled or exists (select 1 from moving))
    and s.free;
$function$;
revoke all on function public.get_open_room_times(uuid, uuid, timestamptz, timestamptz, uuid, uuid) from public;
grant execute on function public.get_open_room_times(uuid, uuid, timestamptz, timestamptz, uuid, uuid) to anon, authenticated, service_role;

-- The desk's own reading, for the calendar's «De turno» column: every start of
-- every type on duty with its places and how many are taken, booked starts off
-- the grid included, and who of the people working then is free for it
-- (free_ids) or on something of their own (busy_ids). Read from here rather
-- than worked out again in the browser, which may have only one practitioner's
-- visits loaded.
create or replace function public.get_open_room_calendar(
  p_clinic_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table(appointment_type_id uuid, starts_at timestamptz, ends_at timestamptz, places integer, taken integer, free_ids uuid[], busy_ids uuid[])
language sql
stable
security definer
set search_path to 'public'
as $function$
  with here as (
    select c.id, c.account_id, least(p_to, p_from + interval '45 days') as until
    from clinics c
    where c.id = p_clinic_id and c.open_room
      and is_account_member(c.account_id) and mfa_satisfied()
  ),
  types as (
    select t.id, coalesce(t.practitioner_ids, '{}') as only_these
    from here join appointment_types t on t.account_id = here.account_id
    where t.on_duty and t.class_capacity is null and t.archived_at is null
  ),
  staff as materialized (
    select s.* from here cross join lateral public.open_room_staff(here.id, p_from, here.until + interval '1 day') s
  ),
  booked as (
    select v.appointment_type_id as type_id, array_agg(v.starts_at) as starts
    from here cross join lateral public.open_room_visits(here.id, p_from, here.until) v
    where v.starts_at >= p_from
    group by v.appointment_type_id
  ),
  slots as (
    select ty.id as type_id, s.starts_at, s.ends_at, s.places, s.taken
    from here cross join types ty
    cross join lateral public.open_room_slots(here.id, ty.id, p_from, here.until) s
    union
    select b.type_id, s.starts_at, s.ends_at, s.places, s.taken
    from here cross join booked b
    cross join lateral public.open_room_slots(here.id, b.type_id, p_from, here.until, null, b.starts) s
  )
  select k.type_id, k.starts_at, k.ends_at, k.places, k.taken,
    array(select f.team_member_id from staff f where f.free @> tstzrange(k.starts_at, k.ends_at) and (cardinality(ty.only_these) = 0 or f.team_member_id = any(ty.only_these))),
    array(select f.team_member_id from staff f where f.working @> tstzrange(k.starts_at, k.ends_at) and not f.free @> tstzrange(k.starts_at, k.ends_at) and (cardinality(ty.only_these) = 0 or f.team_member_id = any(ty.only_these)))
  from slots k
  left join types ty on ty.id = k.type_id
  order by k.starts_at, k.type_id;
$function$;
revoke all on function public.get_open_room_calendar(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.get_open_room_calendar(uuid, timestamptz, timestamptz) to authenticated, service_role;


-- ------------------------------------------------- one practitioner, by name
-- 20261212101500's definitions, with the times they are needed on duty.
create or replace function public.appointment_slot_taken(
  p_practitioner_id uuid,
  p_appointment_type_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_except_id uuid default null
)
returns boolean
language sql
stable
set search_path to 'public'
as $function$
  with places as (
    -- The practitioner's own, where they have one; otherwise the type's.
    select coalesce(
      (select o.places_per_slot from appointment_type_overrides o
        where o.appointment_type_id = p_appointment_type_id and o.team_member_id = p_practitioner_id),
      (select t.places_per_slot from appointment_types t where t.id = p_appointment_type_id),
      1
    ) as n
  ),
  -- How many minutes at the end of another visit of theirs a first visit may
  -- start in; 0 for any other type, or a practitioner who does not.
  tail as (
    select coalesce((
      select tm.first_visit_overlap_minutes
      from team_members tm
      join appointment_types t on t.id = p_appointment_type_id and t.account_id = tm.account_id
      where tm.id = p_practitioner_id
        and t.stage in ('first_visit', 'first_visit_offer')
    ), 0)::integer as minutes
  ),
  live as (
    select a.appointment_type_id, a.starts_at
    from appointments a cross join tail
    where a.practitioner_id = p_practitioner_id
      and a.status <> 'cancelled'
      -- A deleted appointment keeps status 'booked'; it holds no time.
      and a.deleted_at is null
      -- Half-open: back-to-back visits do not clash.
      and a.starts_at < p_ends_at
      and a.ends_at > p_starts_at
      and (p_except_id is null or a.id <> p_except_id)
      -- Starting in its last minutes, for a first visit that may.
      and not (tail.minutes > 0 and p_starts_at >= a.ends_at - make_interval(mins => tail.minutes))
  )
  select exists (
      select 1 from live, places
      where places.n <= 1
         or live.appointment_type_id is distinct from p_appointment_type_id
         or live.starts_at <> p_starts_at
    )
    or (select count(*) from live) >= (select n from places)
    -- Sala abierta: they are needed on duty then, by people already booked
    -- with whoever is there. A visit on duty is counted by its own places
    -- (open_room_has_place), not here.
    or (
      not coalesce((select t.on_duty from appointment_types t where t.id = p_appointment_type_id), false)
      and exists (select 1 from public.open_room_needs(p_practitioner_id, p_starts_at, p_ends_at, p_except_id))
    );
$function$;

create or replace function public.get_booking_busy_times_for_type(
  p_clinic_id uuid,
  p_team_member_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_appointment_type_id uuid
)
returns table(starts_at timestamptz, ends_at timestamptz, joinable boolean, tail_minutes integer)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with places as (
    select coalesce(
      (select o.places_per_slot
         from appointment_type_overrides o
         join clinics c on c.account_id = o.account_id
        where o.appointment_type_id = p_appointment_type_id and o.team_member_id = p_team_member_id and c.id = p_clinic_id),
      (select t.places_per_slot
         from appointment_types t
         join clinics c on c.account_id = t.account_id
        where t.id = p_appointment_type_id and c.id = p_clinic_id),
      1
    ) as n
  ),
  tail as (
    select coalesce((
      select tm.first_visit_overlap_minutes
      from clinics c
      join team_members tm on tm.id = p_team_member_id and tm.account_id = c.account_id
      join appointment_types t on t.id = p_appointment_type_id and t.account_id = c.account_id
      where c.id = p_clinic_id
        and t.stage in ('first_visit', 'first_visit_offer')
    ), 0)::integer as minutes
  ),
  visits as (
    select a.starts_at, max(a.ends_at) as ends_at, a.appointment_type_id, count(*) as taken
    from clinics c
    join team_members tm on tm.id = p_team_member_id and tm.account_id = c.account_id
    join appointments a on a.practitioner_id = tm.id and a.account_id = c.account_id
    where c.id = p_clinic_id
      and c.online_booking_enabled = true
      and a.status <> 'cancelled'
      and a.deleted_at is null
      and a.starts_at < p_to
      and a.ends_at > p_from
    group by a.starts_at, a.appointment_type_id
  )
  select v.starts_at, v.ends_at,
         (p.n > 1 and v.appointment_type_id = p_appointment_type_id and v.taken < p.n) as joinable,
         tl.minutes as tail_minutes
  from visits v cross join places p cross join tail tl
  union all
  -- The classes they give, booked into or not yet: never joined this way,
  -- and never started into.
  select s.starts_at, s.ends_at, false, 0
  from clinics c
  join team_members tm on tm.id = p_team_member_id and tm.account_id = c.account_id
  join class_sessions s on s.practitioner_id = tm.id and s.account_id = c.account_id
  where c.id = p_clinic_id
    and c.online_booking_enabled = true
    and s.cancelled_at is null
    and s.starts_at < p_to
    and s.ends_at > p_from
  union all
  -- Sala abierta: when they are needed on duty, they cannot be booked by name
  -- for something else (appointment_slot_taken refuses it too).
  select n.starts_at, n.ends_at, false, 0
  from clinics c
  join team_members tm on tm.id = p_team_member_id and tm.account_id = c.account_id
  cross join lateral public.open_room_needs(tm.id, p_from, p_to) n
  where c.id = p_clinic_id
    and c.online_booking_enabled = true
    and not public.open_room_type(p_clinic_id, p_appointment_type_id);
$function$;

-- ------------------------------------------------- the type's online windows
-- 20261221115204's definition, for a booking with nobody's name on it.
create or replace function public.assert_booking_type_window(
  p_appointment_type_id uuid,
  p_clinic_id uuid,
  p_team_member_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns void
language plpgsql
stable
set search_path to 'public'
as $function$
declare
  v_windows jsonb;
  v_timezone text;
  v_date date;
  v_day text;
  v_like text;
  v_today jsonb;
begin
  select t.online_booking_windows into v_windows
  from appointment_types t
  where t.id = p_appointment_type_id;
  if v_windows is null then
    return;
  end if;

  select coalesce(nullif(c.timezone, ''), 'Europe/Madrid') into v_timezone
  from clinics c where c.id = p_clinic_id;
  v_timezone := coalesce(v_timezone, 'Europe/Madrid');

  v_date := (p_starts_at at time zone v_timezone)::date;
  v_day := (array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'])[extract(dow from v_date)::int + 1];

  -- A day they work that was set to stand in for another weekday takes that
  -- weekday's windows.
  if p_team_member_id is not null then
    select sd.like_weekday into v_like
    from shift_days sd
    where sd.team_member_id = p_team_member_id
      and sd.day = v_date
      and jsonb_array_length(sd.ranges) > 0;
    v_day := coalesce(v_like, v_day);
  elsif public.open_room_type(p_clinic_id, p_appointment_type_id) then
    -- Booked with whoever is on duty: the weekday the clinic's day stands in for.
    v_day := coalesce(public.open_room_like_weekday(p_clinic_id, v_date), v_day);
  end if;

  v_today := online_booking_windows_on(v_windows, p_team_member_id, v_day);

  if jsonb_typeof(v_today) <> 'array' or not exists (
    select 1 from jsonb_array_elements(v_today) w
    where p_starts_at >= ((v_date + (w ->> 0)::time) at time zone v_timezone)
      and p_ends_at <= ((v_date + (w ->> 1)::time) at time zone v_timezone)
  ) then
    raise exception 'That time is not available for booking';
  end if;
end;
$function$;

-- ----------------------------------------------------- the booking functions
-- 20261220180722's and 20261202164523's definitions, booking a place at the
-- clinic when the type is seen by whoever is on duty there.
CREATE OR REPLACE FUNCTION public.create_public_booking(p_account_slug text, p_clinic_id uuid, p_team_member_id uuid, p_appointment_type_id uuid, p_starts_at timestamp with time zone, p_first_name text, p_last_name text, p_email text, p_phone text, p_note text, p_country_code text DEFAULT 'ES'::text, p_discount_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_class_capacity int;
  v_session_id uuid;
  v_session_ends timestamptz;
  v_account_id uuid;
  v_duration int;
  v_override_duration int;
  v_type_price int;
  v_override_price int;
  v_effective_price int;
  v_payment_required boolean;
  v_bookable_by text;
  v_type_stage text;
  v_max_days_ahead int;
  v_type_max_days_ahead int;
  v_deposit_cents int;
  v_charge_amount int;
  v_discount_id uuid;
  v_percent_off int;
  v_amount_off_cents int;
  v_max_uses int;
  v_times_used int;
  v_discount_applied_cents int := 0;
  v_ends_at timestamptz;
  v_patient_id uuid;
  v_appointment_id uuid;
  v_invoice_id uuid;
  v_invoice_number text;
  v_phone_raw text;
  v_phone_digits text;
  v_phone_country text;
  v_phone_key text;
  v_first_name_key text;
  v_phone_on_file boolean := false;
  v_number_kept_off_record boolean := false;
  v_on_duty boolean := false;
begin

  -- A booking the clinic cannot answer is worth less than no booking, and
  -- both ways of reaching the patient were optional here. The form marked
  -- only the email required, and this function accepted a blank phone in
  -- silence:
  --
  --   if p_phone is not null and trim(p_phone) <> '' then ... insert ...
  --
  -- Three of the first twenty-six online bookings arrived with no number,
  -- and nobody found out until reception tried to ring them.
  --
  -- Enforced HERE and not only in the form, because this function is
  -- security definer and anon can call it directly: `required` on an input
  -- is a courtesy to whoever is typing, never a rule.
  if p_email is null or trim(p_email) = '' or position('@' in p_email) = 0 then
    raise exception 'An email address is required to book';
  end if;
  if p_phone is null or trim(p_phone) = '' then
    raise exception 'A phone number is required to book';
  end if;

  -- ...and it has to look like one, not merely be non-empty. On 24 Sep 2026 a
  -- patient booked having picked +34 from the dropdown and typed "6" into the
  -- number field: `required` and type="tel" between them accept one
  -- character, so the clinic got a confirmed appointment and no way to ring
  -- the person who made it. Nothing downstream can recover from that -- the
  -- E.164 builder happily produces "346", WhatsApp accepts the send, and it
  -- goes nowhere.
  --
  -- These are the same three rules as looksLikePhoneNumber in utils/phone.ts,
  -- restated here for the same reason the guard above is: this function is
  -- security definer and anon can call it without going near the form. Keep
  -- the two in step by hand.
  v_phone_raw := btrim(p_phone);
  v_phone_digits := regexp_replace(v_phone_raw, '\D', '', 'g');
  v_phone_country := coalesce(p_country_code, 'ES');

  -- A number written with its own "+34" is the same number as one without it.
  -- Only Spain's prefix is recognised here: COUNTRIES lives in the app, and
  -- guessing at any other dial code is the mistake utils/countries.ts was
  -- written to stop -- a Belgian number read as a Spanish one belonging to
  -- somebody else.
  if v_phone_country = 'ES' and left(v_phone_raw, 1) = '+' and left(v_phone_digits, 2) = '34' then
    v_phone_digits := substr(v_phone_digits, 3);
    v_phone_raw := v_phone_digits;
  end if;

  if v_phone_country = 'ES' and left(v_phone_raw, 1) <> '+' then
    -- Spain gets an exact length because it is where these patients are and
    -- the rule is unambiguous: every Spanish number, mobile or landline, is
    -- nine digits. The leading digit is deliberately not checked -- the form
    -- says "movil", but someone who only has a landline still wants the
    -- appointment.
    if length(v_phone_digits) <> 9 then
      raise exception 'That phone number does not look right';
    end if;
  -- Everywhere else, and any number carrying a foreign prefix, gets a floor
  -- and an E.164 ceiling rather than a per-country length. Ninety numbering
  -- plans is not a list this repo can keep honest, and a wrong guess refuses
  -- a real patient at the last step of a booking.
  elsif length(v_phone_digits) < 6 or length(v_phone_digits) > 15 then
    raise exception 'That phone number does not look right';
  end if;
  -- What two numbers are compared by, here and against leads: digits only,
  -- the last nine when there are that many. A lead from a Meta form carries
  -- '34612345678', a record imported from PracticeHub '612 345 678', and the
  -- form a bare '612345678' with the country in its own field.
  v_phone_key := case when length(v_phone_digits) >= 9 then right(v_phone_digits, 9) else v_phone_digits end;
  -- And a first name by its first word, accents and case aside: "Ramón" on
  -- the form is "Ramon Anuncio" on the lead.
  v_first_name_key := split_part(regexp_replace(public.unaccent_lower(btrim(p_first_name)), '\s+', ' ', 'g'), ' ', 1);

  -- The email guard also closes a way onto a stranger's record: the lookup
  -- below matches on lower(email) = lower(trim(p_email)), and an empty email
  -- matches the first patient who has none -- of which 670 arrived from
  -- PracticeHub. An empty email could book onto somebody else entirely and
  -- file a phone number against them.

  select id, online_booking_max_days_ahead into v_account_id, v_max_days_ahead
  from accounts where slug = p_account_slug;
  if v_account_id is null then
    raise exception 'Not found';
  end if;

  if not exists (
    select 1 from clinics
    where id = p_clinic_id and account_id = v_account_id and online_booking_enabled = true
      -- An archived clinic is closed. get_public_booking_info stopped listing
      -- one, but this still booked it for anybody holding its id.
      and archived_at is null
  ) then
    raise exception 'Clinic not available for online booking';
  end if;

  select duration_minutes, default_price_cents, online_payment_required,
         online_bookable_by, online_max_days_ahead, online_deposit_cents, stage
    into v_duration, v_type_price, v_payment_required,
         v_bookable_by, v_type_max_days_ahead, v_deposit_cents, v_type_stage
  from appointment_types
  where id = p_appointment_type_id and account_id = v_account_id and online_booking_enabled = true
    and archived_at is null;
  if v_duration is null then
    raise exception 'Appointment type not available';
  end if;

  if v_type_max_days_ahead is not null then
    v_max_days_ahead := v_type_max_days_ahead;
  end if;
  if p_starts_at > now() + (v_max_days_ahead || ' days')::interval then
    raise exception 'That date is too far in advance to book online';
  end if;

  -- Sala abierta: a type seen by whoever is on duty is booked at the clinic,
  -- with nobody's name unless the patient may ask for one and did.
  v_on_duty := public.open_room_type(p_clinic_id, p_appointment_type_id);
  if v_on_duty and not exists (select 1 from appointment_types t where t.id = p_appointment_type_id and t.on_duty_choice) then
    p_team_member_id := null;
  end if;

  select duration_minutes, price_cents into v_override_duration, v_override_price
  from appointment_type_overrides
  where appointment_type_id = p_appointment_type_id and team_member_id = p_team_member_id;
  -- On duty, every place at one start is the type's own length.
  if v_override_duration is not null and not v_on_duty then
    v_duration := v_override_duration;
  end if;
  v_effective_price := coalesce(v_override_price, v_type_price);

  if not (v_on_duty and p_team_member_id is null) and not exists (
    select 1 from team_members tm
    join team_member_clinics tmc on tmc.team_member_id = tm.id
    where tm.id = p_team_member_id and tm.account_id = v_account_id
      and tm.online_booking_enabled = true and tm.is_practitioner = true and tmc.clinic_id = p_clinic_id
      -- Somebody who has left. Leaving switches online booking off, but the
      -- switch stays on their settings page and can be ticked again.
      and tm.deleted_at is null
  ) then
    raise exception 'Practitioner not available';
  end if;

  if p_first_name is null or trim(p_first_name) = '' then
    raise exception 'First name required';
  end if;
  if p_email is null or trim(p_email) = '' then
    raise exception 'Email required';
  end if;
  if p_starts_at < now() then
    raise exception 'Cannot book a time in the past';
  end if;

  v_ends_at := p_starts_at + (v_duration || ' minutes')::interval;

  -- Inside the hours this practitioner works and clear of every closure --
  -- what the page offers, restated because anon can call this directly.
  -- A class (appointment_types.class_capacity) is booked into one of its
  -- sessions: the time and the practitioner are the session's, and it is
  -- the clinic that put it on, at whatever hour, so the working-hours check
  -- is not asked of it. Whether a place is left is the appointments
  -- trigger's question (appointments_class_place), under the session's lock.
  select class_capacity into v_class_capacity from appointment_types where id = p_appointment_type_id;
  if v_class_capacity is not null then
    select cs.id, cs.ends_at into v_session_id, v_session_ends
    from class_sessions cs
    where cs.clinic_id = p_clinic_id
      and cs.practitioner_id = p_team_member_id
      and cs.appointment_type_id = p_appointment_type_id
      and cs.starts_at = p_starts_at
      and cs.cancelled_at is null;
    if v_session_id is null then
      raise exception 'That class is not on at that time';
    end if;
    v_ends_at := v_session_ends;
  elsif v_on_duty then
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

  if (
    -- Anything else of theirs at that time, unless it is a visit of this same
    -- type at this same start with a place left (places_per_slot).
    v_session_id is null
    and public.appointment_slot_taken(p_team_member_id, p_appointment_type_id, p_starts_at, v_ends_at)
  ) or exists (
    select 1 from appointments
    where v_session_id is not null
      and practitioner_id = p_team_member_id
      and status <> 'cancelled'
      -- A deleted appointment keeps status 'booked'; it holds no time.
      and deleted_at is null
      and starts_at < v_ends_at
      and ends_at > p_starts_at
      -- The other places in the same class are not a clash.
      and class_session_id is distinct from v_session_id
  ) or (
    -- A class on at that time keeps its practitioner busy for anything else,
    -- even before anyone has booked a place in it.
    v_session_id is null and exists (
      select 1 from class_sessions cs
      where cs.practitioner_id = p_team_member_id
        and cs.cancelled_at is null
        and cs.starts_at < v_ends_at
        and cs.ends_at > p_starts_at
    )
  ) then
    raise exception 'That time is no longer available';
  end if;

  -- Who this booking is for. Everything the caller sent is a claim: anon
  -- calls this function, so an email address is something anybody can type.
  --
  -- The email still finds the record, as it always has -- it is what a
  -- returning patient books with, and the confirmation goes to the address on
  -- that record, so somebody booking under another person's email tells that
  -- person rather than hiding it from them. What changed (20261003134946) is
  -- what the email alone is allowed to do:
  --
  --   - Among records sharing the address -- a family booked under one
  --     parent's email is common -- the one whose number was given wins, then
  --     the one whose first name was given, then the oldest. It used to be
  --     `limit 1`, i.e. whichever the planner found first.
  --   - "Existing patients only" needs the email AND a number on file for
  --     that record. The email alone opened it to anybody who knew the
  --     address of one patient of the clinic. The refusal reads the same
  --     whichever half failed, so it cannot be used to test addresses.
  --   - A number is added to the record only when the record is new. An
  --     existing record keeps its numbers -- they are where confirmations,
  --     reminders and WhatsApp go -- and a number it has not got is written
  --     on the appointment as a visit note instead, for reception to check
  --     and add to the record by hand if it is really theirs.
  select p.id,
         exists (
           select 1 from patient_contact_numbers c
           where c.patient_id = p.id
             and v_phone_key <> ''
             and (case when length(regexp_replace(c.number, '\D', '', 'g')) >= 9
                       then right(regexp_replace(c.number, '\D', '', 'g'), 9)
                       else regexp_replace(c.number, '\D', '', 'g') end) = v_phone_key
         )
    into v_patient_id, v_phone_on_file
  from patients p
  where p.account_id = v_account_id and lower(p.email) = lower(trim(p_email))
  order by
    exists (
      select 1 from patient_contact_numbers c
      where c.patient_id = p.id
        and v_phone_key <> ''
        and (case when length(regexp_replace(c.number, '\D', '', 'g')) >= 9
                  then right(regexp_replace(c.number, '\D', '', 'g'), 9)
                  else regexp_replace(c.number, '\D', '', 'g') end) = v_phone_key
    ) desc,
    (split_part(regexp_replace(public.unaccent_lower(btrim(p.first_name)), '\s+', ' ', 'g'), ' ', 1) = v_first_name_key) desc,
    p.created_at,
    p.id
  limit 1;
  -- No record at all leaves both targets null.
  v_phone_on_file := coalesce(v_phone_on_file, false);

  if v_bookable_by = 'new_patients' and v_patient_id is not null then
    raise exception 'This appointment type is only available to new patients';
  elsif v_bookable_by = 'existing_patients' and (v_patient_id is null or not v_phone_on_file) then
    raise exception 'This appointment type is only available to existing patients';
  end if;

  -- A first visit is for somebody who has not been yet, whatever the type's
  -- "who can book" says (see the top of this migration). "Been" is what the
  -- receptionist counts: a completed visit. A record with none -- a lead, a
  -- cancelled or missed first visit -- can still book one.
  if v_patient_id is not null
     and v_type_stage in ('first_visit', 'first_visit_offer')
     and exists (
       select 1 from patients p
       where p.id = v_patient_id
         and split_part(regexp_replace(public.unaccent_lower(btrim(p.first_name)), '\s+', ' ', 'g'), ' ', 1) = v_first_name_key
     )
     and exists (
       select 1 from appointments a
       where a.patient_id = v_patient_id
         and a.status = 'completed'
         and a.deleted_at is null
     )
  then
    raise exception 'A first visit is only for patients who have not been before';
  end if;

  if v_patient_id is null then
    insert into patients (account_id, clinic_id, first_name, last_name, email)
    values (
      v_account_id, p_clinic_id, trim(p_first_name),
      nullif(trim(coalesce(p_last_name, '')), ''),
      lower(trim(p_email))
    )
    returning id into v_patient_id;

    -- A record made by this booking is the caller's own, so their number is
    -- its number.
    insert into patient_contact_numbers (account_id, patient_id, number, country_code)
    values (v_account_id, v_patient_id, trim(p_phone), coalesce(p_country_code, 'ES'));
  elsif not v_phone_on_file then
    -- An existing record, and a number it has not got: kept on the
    -- appointment (below), not filed against the patient.
    v_number_kept_off_record := true;
  end if;

  -- Somebody who books has converted themselves, and the lead they came from
  -- should stop being chased.
  --
  -- Conversion was a staff action only -- POST /api/growth/leads/:id/convert,
  -- clicked by a person -- so a lead who books online stayed at 'new' with no
  -- patient_id, and the drip sequence kept running. sequenceStopReason() is a
  -- backstop rather than a link: it compares lead.email to patients.email on
  -- the next cron pass, which is both late and email-only.
  --
  -- Both of those cost something real. One lead booked on 14 Sep and
  -- received a seven-step sequence between the 16th and the 18th, because
  -- the email on their lead and the one on their patient record differ by
  -- one letter, and the backstop never fired. Another booked four minutes
  -- after their sequence started and it ran for another day before the cron
  -- noticed.
  --
  -- So: match on email OR phone, here, at the moment of booking.
  --
  -- The phone together with the first name, since 20261003134946. A number on
  -- its own is something anybody can type, and a last-nine-digit match moved
  -- somebody else's lead to booked and linked it to whoever was booking. The
  -- email is matched alone as before: it is what the lead's own form sent.
  --
  -- 'booked' rather than 'converted': they have an appointment, they have not
  -- attended it. Setting patient_id is what stops the sequence either way.
  -- A lead already further along keeps its stage -- this can only move
  -- somebody forward, never back.
  update leads l
  set patient_id = v_patient_id,
      stage = case when l.stage in ('new', 'contacted', 'qualified') then 'booked' else l.stage end,
      stage_changed_at = now()
  where l.account_id = v_account_id
    and l.deleted_at is null
    and l.patient_id is null
    and (
      lower(l.email) = lower(trim(p_email))
      -- Digits only, last nine compared: a lead from a Meta form carries
      -- '34612345678' while the booking sends a bare '612345678' with the
      -- country in its own field, and a patient typing their own number puts
      -- spaces wherever they like.
      or (
        l.phone is not null
        and length(regexp_replace(l.phone, '\D', '', 'g')) >= 9
        and length(regexp_replace(trim(p_phone), '\D', '', 'g')) >= 9
        and right(regexp_replace(l.phone, '\D', '', 'g'), 9)
            = right(regexp_replace(trim(p_phone), '\D', '', 'g'), 9)
        and v_first_name_key <> ''
        and split_part(regexp_replace(public.unaccent_lower(btrim(l.full_name)), '\s+', ' ', 'g'), ' ', 1) = v_first_name_key
      )
    );

  insert into appointments (
    account_id, clinic_id, practitioner_id, patient_id, appointment_type_id,
    starts_at, ends_at, status, source, class_session_id
  )
  values (
    v_account_id, p_clinic_id, p_team_member_id, v_patient_id, p_appointment_type_id,
    p_starts_at, v_ends_at, 'booked', 'online', v_session_id
  )
  returning id into v_appointment_id;

  if p_note is not null and trim(p_note) <> '' then
    insert into visit_notes (account_id, appointment_id, body, created_by)
    values (v_account_id, v_appointment_id, trim(p_note), null);
  end if;

  if v_number_kept_off_record then
    -- In Spanish: it is read by reception at a Spanish clinic, on the visit.
    insert into visit_notes (account_id, appointment_id, body, created_by)
    values (
      v_account_id, v_appointment_id,
      format(
        'Reserva online: el teléfono indicado (%s, %s) no coincide con los de la ficha, así que no se ha añadido. Compruébelo antes de usarlo.',
        trim(p_phone), coalesce(p_country_code, 'ES')
      ),
      null
    );
  end if;

  if v_payment_required and v_effective_price > 0 then
    v_charge_amount := coalesce(v_deposit_cents, v_effective_price);

    if p_discount_code is not null and trim(p_discount_code) <> '' then
      select id, percent_off, amount_off_cents, max_uses, times_used
        into v_discount_id, v_percent_off, v_amount_off_cents, v_max_uses, v_times_used
      from online_booking_discount_codes
      where account_id = v_account_id and code = trim(p_discount_code) and active = true
        and (expires_at is null or expires_at > now())
      for update;

      if v_discount_id is null then
        raise exception 'Invalid or expired discount code';
      end if;
      if v_max_uses is not null and v_times_used >= v_max_uses then
        raise exception 'This discount code has reached its usage limit';
      end if;

      if v_percent_off is not null then
        v_discount_applied_cents := v_discount_applied_cents + (v_charge_amount * v_percent_off / 100);
      end if;
      if v_amount_off_cents is not null then
        v_discount_applied_cents := v_discount_applied_cents + v_amount_off_cents;
      end if;
      v_discount_applied_cents := least(v_discount_applied_cents, v_charge_amount);
      v_charge_amount := v_charge_amount - v_discount_applied_cents;

      update online_booking_discount_codes set times_used = times_used + 1 where id = v_discount_id;
    end if;

    if v_charge_amount > 0 then
      -- The account's own receipt series, as every other invoice is numbered
      -- (0168). This used to be
      --
      --   select 'INV-' || lpad((count(*) + 1)::text, 4, '0') from invoices
      --
      -- which, in a security definer function, counts EVERY clinic's invoices:
      -- a deposit invoice got a number from nobody's series, colliding with
      -- or skipping past the clinic's own, and moved by other clinics' billing.
      --
      -- The statement next_invoice_number() runs, rather than a call to it:
      -- that function refuses a signed-in caller who is not a member of the
      -- account, and a patient signed in to the portal who books on this page
      -- is exactly that. Both go through the same row, so they serialise.
      insert into invoice_number_sequences (account_id, prefix, next_number)
      values (v_account_id, 'INV-', 2)
      on conflict (account_id, prefix) do update
        set next_number = invoice_number_sequences.next_number + 1,
            updated_at = now()
      returning 'INV-' || lpad((next_number - 1)::text, 4, '0') into v_invoice_number;

      insert into invoices (account_id, patient_id, appointment_id, invoice_number, status, total_cents)
      values (v_account_id, v_patient_id, v_appointment_id, v_invoice_number, 'unpaid', v_charge_amount)
      returning id into v_invoice_id;

      insert into invoice_line_items (account_id, invoice_id, description, quantity, price_cents)
      select v_account_id, v_invoice_id,
             at.name || case when v_deposit_cents is not null then ' (deposit)' else '' end,
             1, v_charge_amount
      from appointment_types at where at.id = p_appointment_type_id;
    end if;
  end if;

  return jsonb_build_object(
    'appointment_id', v_appointment_id,
    'starts_at', p_starts_at,
    'ends_at', v_ends_at,
    'invoice_id', v_invoice_id,
    'payment_required_cents', case when v_invoice_id is not null then v_charge_amount else 0 end,
    'discount_applied_cents', v_discount_applied_cents
  );
end;
$function$;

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

  select cr.id into v_room_id
  from calendar_resources cr
  where cr.clinic_id = p_clinic_id
    and not exists (
      select 1 from appointments a
      where a.room_id = cr.id
        and a.status <> 'cancelled'
        and a.deleted_at is null
        and a.starts_at < v_ends_at
        and a.ends_at > p_starts_at
    )
  order by cr.name
  limit 1;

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
  select cr.id into v_room_id
  from calendar_resources cr
  where cr.clinic_id = v_clinic_id
    and not exists (
      select 1 from appointments a
      where a.room_id = cr.id
        and a.id <> p_appointment_id
        and a.status <> 'cancelled'
        and a.deleted_at is null
        and a.starts_at < v_new_ends_at
        and a.ends_at > p_starts_at
    )
  order by cr.name
  limit 1;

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
  ) then
    raise exception 'room_taken';
  end if;

  -- Blocks as the booking page reads them: one naming nobody, which closes
  -- this clinic for everyone, or one for this practitioner at ANY clinic of
  -- the account -- their own blocked time follows them.
  if p_check_blocks and exists (
    select 1 from availability_blocks b
    where (
        (b.clinic_id = v_row.clinic_id and b.practitioner_id is null)
        or (b.practitioner_id = v_row.practitioner_id and b.account_id = p_account_id)
      )
      and b.starts_at < v_row.ends_at
      and b.ends_at > v_row.starts_at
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

-- -------------------------------------------------------------- the calendar
-- 20261221115204's definition, with who books by duty and where.
create or replace function public.calendar_reference(p_clinic_id uuid)
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  select jsonb_build_object(
    'appointment_types', coalesce((
      select jsonb_agg(to_jsonb(t)) from (
        select id, name, duration_minutes, color, default_price_cents, sort_order, archived_at, class_capacity,
               online_booking_enabled, online_booking_windows, practitioner_ids, places_per_slot,
               on_duty, on_duty_choice
        from appointment_types
      ) t
    ), '[]'::jsonb),
    'team_members', coalesce((
      select jsonb_agg(to_jsonb(m)) from (
        select id, full_name, color, business_hours
        from team_members
        where deleted_at is null and is_practitioner
        order by full_name
      ) m
    ), '[]'::jsonb),
    -- The locations with «Sala abierta» on: there, a type with on_duty is
    -- drawn in the «De turno» column.
    'open_room_clinic_ids', coalesce((
      select jsonb_agg(c.id) from clinics c where c.open_room
    ), '[]'::jsonb),
    'overrides', coalesce((
      select jsonb_agg(to_jsonb(o)) from (
        select appointment_type_id, team_member_id, duration_minutes, price_cents, places_per_slot
        from appointment_type_overrides
      ) o
    ), '[]'::jsonb),
    'team_member_clinics', coalesce((
      select jsonb_agg(to_jsonb(c)) from (
        select team_member_id, clinic_id, business_hours from team_member_clinics
      ) c
    ), '[]'::jsonb),
    'rooms', coalesce((
      select jsonb_agg(to_jsonb(r)) from (
        select id, name from calendar_resources
        where p_clinic_id is not null and clinic_id = p_clinic_id
        order by name
      ) r
    ), '[]'::jsonb),
    'day_hours', coalesce((
      select jsonb_agg(to_jsonb(d)) from (
        select team_member_id, day, ranges, like_weekday from shift_days
        where day between current_date - 120 and current_date + 400
      ) d
    ), '[]'::jsonb)
  );
$function$;

-- ------------------------------------ a practitioner who sees only their own
-- With «Solo lo suyo» in the calendar or the patients, a visit waiting for
-- whoever is on duty is nobody's, so nobody on duty could see or attend it.
-- They now see the visits on duty at the locations where they work, from
-- yesterday on: not the history of everybody else's patients.
create or replace function public.my_on_duty_slots()
returns table(clinic_id uuid, appointment_type_id uuid)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select c.id, t.id
  from team_members tm
  join team_member_clinics tmc on tmc.team_member_id = tm.id
  join clinics c on c.id = tmc.clinic_id and c.account_id = tm.account_id and c.open_room
  join appointment_types t on t.account_id = c.account_id and t.on_duty and t.class_capacity is null
  where tm.user_id = auth.uid() and tm.deleted_at is null and tm.is_practitioner;
$function$;
revoke all on function public.my_on_duty_slots() from public, anon;
grant execute on function public.my_on_duty_slots() to authenticated, service_role;

create or replace function public.my_on_duty_patients()
returns table(account_id uuid, patient_id uuid)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select a.account_id, a.patient_id
  from my_on_duty_slots() s
  join appointments a on a.clinic_id = s.clinic_id and a.appointment_type_id = s.appointment_type_id
  where a.practitioner_id is null and a.status <> 'cancelled' and a.deleted_at is null
    and a.starts_at >= now() - interval '1 day';
$function$;
revoke all on function public.my_on_duty_patients() from public, anon;
grant execute on function public.my_on_duty_patients() to authenticated, service_role;

create policy "staff select on duty appointments" on public.appointments
  for select to authenticated
  using (
    account_id in (select my_member_account_ids())
    and starts_at >= now() - interval '1 day'
    and (clinic_id, appointment_type_id) in (select s.clinic_id, s.appointment_type_id from my_on_duty_slots() s)
  );

-- Only one nobody has taken, and it stays unassigned or becomes theirs.
create policy "staff update on duty appointments" on public.appointments
  for update to authenticated
  using (
    account_id in (select my_member_account_ids())
    and practitioner_id is null
    and starts_at >= now() - interval '1 day'
    and (clinic_id, appointment_type_id) in (select s.clinic_id, s.appointment_type_id from my_on_duty_slots() s)
    and not has_restriction(account_id, 'calendar_read_only')
  )
  with check (
    account_id in (select my_member_account_ids())
    and (practitioner_id is null or practitioner_id = current_team_member_id(account_id))
    and (clinic_id, appointment_type_id) in (select s.clinic_id, s.appointment_type_id from my_on_duty_slots() s)
    and not has_restriction(account_id, 'calendar_read_only')
  );

create or replace function public.my_own_patient_ids()
returns setof uuid
language sql
stable security definer
set search_path to 'public'
as $function$
  select p.id from patients p where p.default_practitioner_id = my_team_member_id()
  union
  select a.patient_id from appointments a where a.practitioner_id = my_team_member_id()
  union
  select d.patient_id from my_on_duty_patients() d;
$function$;

create or replace function public.my_own_patient_access()
returns table(account_id uuid, patient_id uuid)
language sql
stable security definer
set search_path to 'public'
as $function$
  with own_accounts as (
    select tm.id as team_member_id, tm.account_id
    from team_members tm
    where tm.user_id = auth.uid()
      and tm.deleted_at is null
      and permission_scope(tm.account_id, 'patients_scope') = 'own'
  )
  select oa.account_id, p.id
  from own_accounts oa
  join patients p on p.default_practitioner_id = oa.team_member_id
  union
  select oa.account_id, a.patient_id
  from own_accounts oa
  join appointments a on a.practitioner_id = oa.team_member_id
  union
  select d.account_id, d.patient_id
  from own_accounts oa
  join my_on_duty_patients() d on d.account_id = oa.account_id;
$function$;

create or replace function public.can_access_patient(target_account_id uuid, target_patient_id uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select case permission_scope(target_account_id, 'patients_scope')
    when 'all' then true
    when 'own' then (
      exists (
        select 1 from appointments a
        where a.patient_id = target_patient_id and a.practitioner_id = current_team_member_id(target_account_id)
      )
      or exists (
        select 1 from patients p
        where p.id = target_patient_id and p.default_practitioner_id = current_team_member_id(target_account_id)
      )
      -- Waiting for whoever is on duty at a location where they work.
      or exists (
        select 1 from my_on_duty_patients() d
        where d.account_id = target_account_id and d.patient_id = target_patient_id
      )
    )
    else false
  end;
$function$;

-- ------------------------------------------------------------ who attended
-- «Atender» says who: the practitioner who presses it becomes the visit's, so
-- its note, the reports and the commissions are theirs from then on, from any
-- screen and any version of the app. Only for a visit on duty that is still
-- nobody's -- one asked for by name stays that person's -- and undoing it
-- (flow_with_practitioner_at back to null) leaves it to whoever presses next.
-- Somebody at the desk who is not a practitioner changes nothing: the checkout
-- asks who attended.
create or replace function public.appointments_attended_on_duty()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_member uuid;
begin
  -- Somebody named by hand is not «Atender»'s to take off again.
  if new.practitioner_id is distinct from old.practitioner_id then
    new.practitioner_by_flow := false;
  end if;

  if new.flow_with_practitioner_at is null then
    if old.flow_with_practitioner_at is not null and new.practitioner_by_flow
       and new.practitioner_id is not distinct from old.practitioner_id and new.status <> 'completed' then
      new.practitioner_id := null;
      new.practitioner_by_flow := false;
    end if;
    return new;
  end if;

  if old.flow_with_practitioner_at is null and new.practitioner_id is null and auth.uid() is not null
     and public.open_room_type(new.clinic_id, new.appointment_type_id) then
    select tm.id into v_member
    from team_members tm
    where tm.user_id = auth.uid() and tm.account_id = new.account_id
      and tm.is_practitioner and tm.deleted_at is null
    limit 1;
    if v_member is not null then
      new.practitioner_id := v_member;
      new.practitioner_by_flow := true;
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function public.appointments_attended_on_duty() from public, anon, authenticated;

drop trigger if exists appointments_attended_on_duty on public.appointments;
create trigger appointments_attended_on_duty
  before update of flow_with_practitioner_at, practitioner_id on public.appointments
  for each row execute function public.appointments_attended_on_duty();
