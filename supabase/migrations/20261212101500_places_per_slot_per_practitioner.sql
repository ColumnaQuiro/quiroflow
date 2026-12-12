-- Places per slot per practitioner, like their duration and price.
--
-- places_per_slot (20261202164523_places_per_slot.sql) is the type's: N
-- visits of the SAME type at the SAME start with the SAME practitioner. At
-- Columnaquiro one chiropractor takes two "Oferta Primera visita" at one start
-- (both fill in the forms with the desk before going in) while the other takes
-- one, so the number belongs to the practitioner as much as to the type
-- (12 Dec 2026).
--
-- appointment_type_overrides.places_per_slot, null by default (every row
-- today, which changes nothing): null uses the type's own. With N, the type
-- takes N at one start with that practitioner. Nothing else changes: any other
-- type, or another start, overlapping still clashes.
--
-- The rule (appointment_slot_taken) and what the pages offer
-- (get_booking_busy_times_for_type) read it, each restated from
-- 20261210183222_first_visit_in_last_minutes.sql with only the places
-- changed. calendar_reference gains the column on its overrides, so rows mode
-- draws that practitioner's places; restated from 20261205184207 with nothing
-- else changed. Older builds ignore the extra key.

alter table public.appointment_type_overrides
  add column if not exists places_per_slot integer
  constraint appointment_type_overrides_places_per_slot_check check (places_per_slot between 1 and 50);

comment on column public.appointment_type_overrides.places_per_slot is
  'Patients this practitioner takes at one start for the type; null for the type''s own places_per_slot.';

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
  )
  select exists (
      select 1 from live, places
      where places.n <= 1
         or live.appointment_type_id is distinct from p_appointment_type_id
         or live.starts_at <> p_starts_at
    )
    or (select count(*) from live) >= (select n from places);
$function$;

revoke all on function public.appointment_slot_taken(uuid, uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.appointment_slot_taken(uuid, uuid, timestamptz, timestamptz, uuid) to service_role;

-- ------------------------------------------------------------ what pages offer
-- Same return type as 20261210183222, so replaced in place; its grants stay.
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
    and s.ends_at > p_from;
$function$;

-- ------------------------------------------------------------ the calendar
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
               online_booking_enabled, online_booking_windows, practitioner_ids, places_per_slot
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
        select team_member_id, day, ranges from shift_days
        where day between current_date - 120 and current_date + 400
      ) d
    ), '[]'::jsonb)
  );
$function$;

revoke all on function public.calendar_reference(uuid) from public, anon;
grant execute on function public.calendar_reference(uuid) to authenticated;
