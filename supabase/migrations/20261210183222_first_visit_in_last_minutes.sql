-- A first visit in the last minutes of another visit, for a practitioner who
-- works that way.
--
-- At Columnaquiro one chiropractor starts a first visit while finishing the
-- previous patient: the first minutes of a first visit are the history and
-- the questionnaire, so the last 15 minutes of whatever she has before it --
-- an adjustment, a review, anything -- can overlap it. The desk has been
-- booking it so by hand (16 first visits in four months started with another
-- visit of hers), while the receptionist, the booking page and the app saw
-- the time as taken and never offered it (10 Dec 2026).
--
-- team_members.first_visit_overlap_minutes, 0 by default (every row today,
-- which changes nothing). With N, a FIRST visit (appointment_types.stage
-- first_visit or first_visit_offer) with them may start in the last N minutes
-- of another visit of theirs. Nothing else changes: it may not cover the start
-- or the middle of another visit, or a second visit, other types are booked as
-- before, and blocked time is still blocked (blocks are checked apart).
--
-- appointment_slot_taken (20261202164523_places_per_slot.sql) is the one rule
-- every booking path asks -- the booking page, the patient app, moving a visit
-- in the app, and save_appointment_if_free for the receptionist, the public
-- API, the waitlist and earlier-visit offers -- so it is restated here with
-- that one exception. get_booking_busy_times_for_type gains tail_minutes, so
-- the pages offer those times too (utils/bookingSlots.ts); an app build
-- already installed ignores the column and offers them as before (taken), the
-- safe side.

alter table public.team_members
  add column if not exists first_visit_overlap_minutes smallint not null default 0
  constraint team_members_first_visit_overlap_minutes_check check (first_visit_overlap_minutes between 0 and 60);

comment on column public.team_members.first_visit_overlap_minutes is
  'A first visit with them may start this many minutes before another visit of theirs ends. 0: never.';

-- How a practitioner is booked is the team admin's, like their hours and
-- online booking (guard_team_member_write, 20260925073743): the staff update
-- policy lets anyone update their own row, so without this a practitioner
-- could open their own diary to overlaps. Its own small trigger rather than
-- restating that function for one column. The service role passes.
create or replace function public.guard_first_visit_overlap_write()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is not null
     and new.first_visit_overlap_minutes is distinct from old.first_visit_overlap_minutes
     and not has_permission(old.account_id, 'team_admin') then
    raise exception 'Only a team admin can change how first visits are booked with a practitioner' using errcode = '42501';
  end if;
  return new;
end;
$function$;

revoke execute on function public.guard_first_visit_overlap_write() from public, anon, authenticated;

drop trigger if exists guard_first_visit_overlap_write on public.team_members;
create trigger guard_first_visit_overlap_write
  before update of first_visit_overlap_minutes on public.team_members
  for each row execute function public.guard_first_visit_overlap_write();

-- ------------------------------------------------------------ the rule
-- 20261202164523, with visits whose last minutes a first visit may take
-- left out of what clashes.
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
    select coalesce((select t.places_per_slot from appointment_types t where t.id = p_appointment_type_id), 1) as n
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
-- 20261202164523, with tail_minutes on each visit: a slot of the type being
-- booked may start that many minutes before it ends. The return type changes,
-- so it is dropped and created again under the same name, with its grants.
drop function if exists public.get_booking_busy_times_for_type(uuid, uuid, timestamptz, timestamptz, uuid);

create function public.get_booking_busy_times_for_type(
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
    select coalesce((
      select t.places_per_slot
      from appointment_types t
      join clinics c on c.account_id = t.account_id
      where t.id = p_appointment_type_id and c.id = p_clinic_id
    ), 1) as n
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

revoke all on function public.get_booking_busy_times_for_type(uuid, uuid, timestamptz, timestamptz, uuid) from public;
grant execute on function public.get_booking_busy_times_for_type(uuid, uuid, timestamptz, timestamptz, uuid) to anon, authenticated, service_role;
