-- How much a practitioner can have on at once, across types.
--
-- places_per_slot (20261202164523) lets N patients of the SAME type share the
-- SAME start. Everything else overlapping was a clash, so a practitioner who
-- sees somebody new while two adjustments go on beside it -- several tables,
-- one chiropractor -- had no first visit to offer online or through the
-- receptionist for two weeks, while the desk booked them by hand on top of the
-- adjustments every day (24 Dec 2026).
--
-- PracticeHub, which these clinics come from, answers it with two numbers, and
-- so does this:
--
--   team_members.appointments_at_once   how much fits at once. Null, which is
--                                       every row today: no capacity, and
--                                       every rule stays exactly as it was.
--   appointment_types.capacity_units    how much of it one visit of the type
--                                       takes. 1 by default.
--
-- With a capacity, a visit fits when at no moment of it the units already on,
-- plus its own, pass the capacity -- whatever their types and starts. 5 with a
-- first visit taking 3: a first visit goes beside two adjustments, never
-- beside three, and never beside another first visit.
--
-- places_per_slot still means what it did: above 1 it is also the most of that
-- type at once, and a visit of it still joins the others at its start while a
-- place is left, whatever the capacity, so a talk for fifteen fills to
-- fifteen. first_visit_overlap_minutes keeps its exception too. Blocks,
-- closures, classes and on-duty time (Sala abierta) close the time as before.
--
-- Two functions decide it for every booking path, appointment_slot_taken and
-- get_booking_busy_times_for_type; both are restated from 20261222131000 with
-- that branch added and nothing else changed, and save_appointment_if_free
-- with the room those visits share. The second one's columns are the
-- same, so installed app builds offer the right times without an update.

alter table public.team_members
  add column if not exists appointments_at_once smallint
  constraint team_members_appointments_at_once_check check (appointments_at_once between 1 and 25);

comment on column public.team_members.appointments_at_once is
  'How much they can have on at once, in appointment_types.capacity_units. Null: no capacity, overlaps follow places_per_slot alone.';

alter table public.appointment_types
  add column if not exists capacity_units smallint not null default 1
  constraint appointment_types_capacity_units_check check (capacity_units between 1 and 25);

comment on column public.appointment_types.capacity_units is
  'How much of the practitioner''s appointments_at_once one visit of this type takes. Read only for practitioners with a capacity.';

-- The team admin's, like first_visit_overlap_minutes
-- (guard_first_visit_overlap_write, 20261210183222): the staff update policy
-- lets anyone update their own row. The service role passes.
create or replace function public.guard_appointments_at_once_write()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is not null
     and new.appointments_at_once is distinct from old.appointments_at_once
     and not has_permission(old.account_id, 'team_admin') then
    raise exception 'Only a team admin can change how many visits a practitioner takes at once' using errcode = '42501';
  end if;
  return new;
end;
$function$;

revoke execute on function public.guard_appointments_at_once_write() from public, anon, authenticated;

drop trigger if exists guard_appointments_at_once_write on public.team_members;
create trigger guard_appointments_at_once_write
  before update of appointments_at_once on public.team_members
  for each row execute function public.guard_appointments_at_once_write();

-- ------------------------------------------------------------ the rule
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
  ),
  -- Their capacity, and how much of it a visit of this type takes. No row
  -- when they have none, and then the rule below is the one it always was.
  cap as (
    select tm.appointments_at_once as total,
      coalesce((select t.capacity_units from appointment_types t where t.id = p_appointment_type_id), 1) as units
    from team_members tm
    where tm.id = p_practitioner_id and tm.appointments_at_once is not null
  ),
  -- Everything of theirs in the way, with what it takes.
  around as (
    select a.starts_at, a.ends_at,
      a.appointment_type_id is not distinct from p_appointment_type_id as same_type,
      case when a.class_session_id is not null then 1000 else coalesce(t.capacity_units, 1) end as units,
      tail.minutes > 0 and p_starts_at >= a.ends_at - make_interval(mins => tail.minutes) as in_tail
    from appointments a
    cross join tail
    left join appointment_types t on t.id = a.appointment_type_id
    where exists (select 1 from cap)
      and a.practitioner_id = p_practitioner_id
      and a.status <> 'cancelled'
      and a.deleted_at is null
      and a.starts_at < p_ends_at
      and a.ends_at > p_starts_at
      and (p_except_id is null or a.id <> p_except_id)
  ),
  -- What is on at once only grows when a visit starts, so those moments and
  -- the new visit's own start are all there is to look at.
  moments as (
    select p_starts_at as at
    union
    select starts_at from around where starts_at > p_starts_at
  ),
  over_capacity as (
    select m.at
    from moments m
    cross join cap
    cross join places
    join around v on v.starts_at <= m.at and v.ends_at > m.at
    group by m.at, cap.total, cap.units, places.n
    having (sum(v.units) + cap.units > cap.total or (places.n > 1 and count(*) filter (where v.same_type) >= places.n))
      -- What was allowed without a capacity still is: joining a visit of the
      -- same type at its start while it has a place, and a first visit in the
      -- last minutes of another.
      and not (count(*) < places.n and bool_and(v.same_type and v.starts_at = p_starts_at))
      and not bool_and(v.in_tail)
  )
  select case
      when exists (select 1 from cap) then exists (select 1 from over_capacity)
      else (exists (
          select 1 from live, places
          where places.n <= 1
             or live.appointment_type_id is distinct from p_appointment_type_id
             or live.starts_at <> p_starts_at
        )
        or (select count(*) from live) >= (select n from places))
    end
    -- Sala abierta: they are needed on duty then, by people already booked
    -- with whoever is there. A visit on duty is counted by its own places
    -- (open_room_has_place), not here.
    or (
      not coalesce((select t.on_duty from appointment_types t where t.id = p_appointment_type_id), false)
      and exists (select 1 from public.open_room_needs(p_practitioner_id, p_starts_at, p_ends_at, p_except_id))
    );
$function$;

-- ------------------------------------------------- what the pages offer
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
  ),
  cap as (
    select tm.appointments_at_once as total,
      coalesce((select t.capacity_units from appointment_types t where t.id = p_appointment_type_id and t.account_id = c.account_id), 1) as units
    from clinics c
    join team_members tm on tm.id = p_team_member_id and tm.account_id = c.account_id
    where c.id = p_clinic_id and tm.appointments_at_once is not null
  ),
  around as (
    select a.starts_at, a.ends_at,
      a.appointment_type_id is not distinct from p_appointment_type_id as same_type,
      case when a.class_session_id is not null then 1000 else coalesce(t.capacity_units, 1) end as units
    from clinics c
    join team_members tm on tm.id = p_team_member_id and tm.account_id = c.account_id
    join appointments a on a.practitioner_id = tm.id and a.account_id = c.account_id
    left join appointment_types t on t.id = a.appointment_type_id
    where exists (select 1 from cap)
      and c.id = p_clinic_id
      and c.online_booking_enabled = true
      and a.status <> 'cancelled'
      and a.deleted_at is null
      and a.starts_at < p_to
      and a.ends_at > p_from
  ),
  -- With a capacity, what is busy is not each visit but each stretch with no
  -- room left for one more of this type. The pages and the app builds
  -- already installed read them as any other busy time.
  bounds as (
    select b.at, lead(b.at) over (order by b.at) as next_at
    from (select starts_at as at from around union select ends_at from around) b
  ),
  stretches as (
    select b.at as starts_at, b.next_at as ends_at,
      count(*) < places.n and bool_and(v.same_type and v.starts_at = b.at) as joinable,
      -- Minutes before the END of the last visit in it, given here as minutes
      -- before the end of the stretch.
      greatest(0, tail.minutes - ceil(extract(epoch from max(v.ends_at) - b.next_at) / 60))::integer as tail_minutes
    from bounds b
    cross join cap
    cross join places
    cross join tail
    join around v on v.starts_at <= b.at and v.ends_at > b.at
    where b.next_at is not null
    group by b.at, b.next_at, cap.total, cap.units, places.n, tail.minutes
    having sum(v.units) + cap.units > cap.total or (places.n > 1 and count(*) filter (where v.same_type) >= places.n)
  )
  select s.starts_at, s.ends_at, s.joinable, s.tail_minutes
  from stretches s
  union all
  select v.starts_at, v.ends_at,
         (p.n > 1 and v.appointment_type_id = p_appointment_type_id and v.taken < p.n) as joinable,
         tl.minutes as tail_minutes
  from visits v cross join places p cross join tail tl
  where not exists (select 1 from cap)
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

-- ---------------------------------------------------------------- the room
-- Restated from 20261222131000 with one exception added to the room check:
-- visits a practitioner has on at once are in the same room.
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
      -- And so do the visits a practitioner with a capacity has on at once
      -- (team_members.appointments_at_once): theirs is judged above.
      and not (
        a.practitioner_id is not distinct from v_row.practitioner_id
        and exists (select 1 from team_members tm where tm.id = v_row.practitioner_id and tm.appointments_at_once is not null)
      )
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
