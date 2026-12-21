-- A day with different hours can say which weekday it stands in for.
--
-- A clinic that opens a day it is normally closed -- the Wednesday it works
-- because Christmas moved the week around -- sets that day's hours in
-- «Días con horario especial» (shift_days, 20261125125008), and since then the
-- calendar, online booking and the receptionist all treat the day as open.
--
-- What they could not open were the special slots: the times an appointment
-- type is offered online (appointment_types.online_booking_windows,
-- 20261122184746, PracticeHub's "special" slots: first visits only at 09:00,
-- 10:30, 12:00...). Those are set per weekday, and a Wednesday the clinic never
-- opens has none, so the day came out open for the desk and closed online for
-- every type limited to set times (Vera, 21 Dec 2026). Adding Wednesday
-- windows to the types would have opened every Wednesday.
--
-- shift_days.like_weekday says "this date, take the special slots of a
-- Thursday". Null, which is every row written before this, keeps the date's
-- own weekday. It is read only where a type's windows are, and only for a day
-- the person works: on a day off there is nothing to open.
--
--   * assert_booking_type_window (below): the database's check on an online
--     booking.
--   * get_practitioner_day_hours (below): the booking page and the patient
--     app read one-off days through it, so it returns the column too.
--   * calendar_reference (below): the web calendar reads one-off days in it.
--   * The staff app and the receptionist read the table
--     directly (utils/businessHours.ts withDayHours, bookingWindowsFor).
--
-- Not a new table, so no grants, two-factor or read-only lines; no patient_id,
-- so merge_patients and anonymize_patient are untouched. shift_days has no
-- audit trigger. get_practitioner_day_hours gains a column, which means
-- dropping it to recreate it here: code already live reads the columns it
-- knows and ignores the new one.

alter table public.shift_days
  add column if not exists like_weekday text;

alter table public.shift_days
  drop constraint if exists shift_days_like_weekday_check;
alter table public.shift_days
  add constraint shift_days_like_weekday_check
  check (like_weekday is null or like_weekday in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'));

comment on column public.shift_days.like_weekday is
  'The weekday whose online booking windows (appointment_types.online_booking_windows) this date uses; null = its own weekday. Ignored on a day off (ranges = []).';

-- ------------------------------------------------------------ booking page
drop function if exists public.get_practitioner_day_hours(uuid[], date, date);
create function public.get_practitioner_day_hours(p_team_member_ids uuid[], p_from date, p_to date)
returns table(team_member_id uuid, day date, ranges jsonb, like_weekday text)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select sd.team_member_id, sd.day, sd.ranges, sd.like_weekday
  from shift_days sd
  join team_members tm on tm.id = sd.team_member_id
  where sd.team_member_id = any(p_team_member_ids)
    and tm.deleted_at is null
    and tm.online_booking_enabled
    and sd.day >= greatest(p_from, current_date - 1)
    and sd.day <= least(p_to, greatest(p_from, current_date - 1) + 400);
$function$;
revoke all on function public.get_practitioner_day_hours(uuid[], date, date) from public;
grant execute on function public.get_practitioner_day_hours(uuid[], date, date) to anon, authenticated, service_role;

-- ------------------------------------------------------------ booking check
-- 20261122184746's definition, with the weekday a one-off day stands in for.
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
revoke all on function public.assert_booking_type_window(uuid, uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- ------------------------------------------------------------ the calendar
-- 20261212101500's definition, with like_weekday in day_hours: the calendar
-- tints a day opened "like a Thursday" with a Thursday's special slots.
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
        select team_member_id, day, ranges, like_weekday from shift_days
        where day between current_date - 120 and current_date + 400
      ) d
    ), '[]'::jsonb)
  );
$function$;

revoke all on function public.calendar_reference(uuid) from public, anon;
grant execute on function public.calendar_reference(uuid) to authenticated;
