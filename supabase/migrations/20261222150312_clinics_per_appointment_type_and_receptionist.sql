-- Which clinics an appointment type is offered at, and which the AI
-- receptionist works for.
--
-- An account with several clinics could only say who does a type
-- (appointment_types.practitioner_ids), never where. A practitioner who sees
-- first visits at the main clinic and follow-ups at two others had first
-- visits offered at all three -- on the booking page, in the app and by the
-- receptionist -- and nothing in Settings could stop it. And the receptionist
-- was all of an account's clinics or none.
--
-- Two columns, both a list of clinic ids where EMPTY MEANS EVERY CLINIC, which
-- is every row today: nothing changes until somebody chooses. The shape is
-- practitioner_ids', so it reads and saves the same way.
--
-- As with practitioner_ids and online_booking_windows, only what is offered to
-- patients is restricted: the booking page, the patient app, the public API's
-- availability and the receptionist. The team books any type at any clinic
-- from the calendar.
--
-- ENFORCED HERE for the booking functions, which take whatever clinic a caller
-- hands them, and by the way 20261122184746 chose for the windows: a trigger
-- on appointments that acts only on the row assert_booking_slot_open has just
-- let through. No booking function is restated. It is a second trigger rather
-- than a line in that one's function so that neither has to be copied to
-- change the other.
--
-- No new table (so no two-factor or grants line), no patient_id, nothing on
-- accounts. trg_audit_appointment_types already records changes to the type,
-- and the read-only guard covers both tables.

alter table public.appointment_types
  add column if not exists clinic_ids uuid[] not null default '{}';

comment on column public.appointment_types.clinic_ids is
  'The clinics this type is offered to patients at (booking page, app, public API, AI receptionist). Empty: every clinic. The team can book it anywhere.';

alter table public.receptionist_config
  add column if not exists clinic_ids uuid[] not null default '{}';

comment on column public.receptionist_config.clinic_ids is
  'The clinics whose visits the AI receptionist offers, books, moves and cancels. Empty: every clinic.';

-- Security definer for the reason appointments_obey_type_booking_windows is:
-- the statement may be anybody's. For every write but an online booking's it
-- returns before reading anything.
create or replace function public.appointments_obey_type_clinics()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_clinic_ids uuid[];
begin
  if new.appointment_type_id is null
     or coalesce(current_setting('quiroflow.online_booking_slot', true), '') = ''
     or current_setting('quiroflow.online_booking_slot', true) <> online_booking_slot_key(new.practitioner_id, new.starts_at) then
    return new;
  end if;
  -- A patient moving a visit the desk booked at a clinic the type is no longer
  -- (or never was) offered at keeps both: only the time is theirs to change.
  if tg_op = 'UPDATE'
     and new.appointment_type_id is not distinct from old.appointment_type_id
     and new.clinic_id is not distinct from old.clinic_id then
    return new;
  end if;
  select t.clinic_ids into v_clinic_ids from appointment_types t where t.id = new.appointment_type_id;
  if cardinality(v_clinic_ids) > 0 and not (new.clinic_id = any(v_clinic_ids)) then
    raise exception 'That appointment type is not available at this clinic';
  end if;
  return new;
end;
$function$;

revoke all on function public.appointments_obey_type_clinics() from public, anon, authenticated;

drop trigger if exists trg_appointments_obey_type_clinics on public.appointments;
create trigger trg_appointments_obey_type_clinics
  before insert or update of starts_at, practitioner_id, appointment_type_id, clinic_id
  on public.appointments
  for each row execute function public.appointments_obey_type_clinics();

-- What the booking page and the patient app read, beside their own info
-- function rather than by restating it (as get_appointment_type_booking_windows
-- does). Anon's, like the page: clinic ids it already has, only for types
-- booked online, and only the ones that are restricted.
create or replace function public.get_appointment_type_clinics(p_type_ids uuid[])
returns table(appointment_type_id uuid, clinic_ids uuid[])
language sql
stable
security definer
set search_path to 'public'
as $function$
  select t.id, t.clinic_ids
  from appointment_types t
  where t.id = any(p_type_ids)
    and t.online_booking_enabled
    and t.archived_at is null
    and cardinality(t.clinic_ids) > 0;
$function$;

revoke all on function public.get_appointment_type_clinics(uuid[]) from public;
grant execute on function public.get_appointment_type_clinics(uuid[]) to anon, authenticated, service_role;
