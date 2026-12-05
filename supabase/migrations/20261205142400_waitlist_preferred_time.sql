-- When a waitlisted patient can come, as hours: "only at 11:00", or "between
-- 11:00 and 13:00". Until now an entry said only which practitioner and
-- which visit type (null = any), so a slot freed at 9:00 went to someone who
-- can only come from 11 to 13, and the offer was wasted on them while the
-- next person in line, who could have taken it, never heard.
--
-- Both null: any time, exactly as before. Both set and equal: the freed slot
-- has to START at that time. Both set and different: the whole visit has to
-- fit inside -- it starts at or after `from` and is over by `to` -- because
-- "de 11 a 13" is when the patient is free; a visit running past 13:00 is one
-- they cannot stay for. Read on the clinic's own clock (clinics.timezone),
-- by utils/waitlistOffer.ts, which the server's offer and the cancel step's
-- preview both use.
--
-- Wall-clock times, not instants: 11:00 is 11:00 in winter and in summer.

alter table public.waitlist_entries
  add column preferred_time_from time,
  add column preferred_time_to time,
  add constraint waitlist_entries_preferred_time_check check (
    (preferred_time_from is null and preferred_time_to is null)
    or (preferred_time_from is not null and preferred_time_to is not null and preferred_time_from <= preferred_time_to)
  );

comment on column public.waitlist_entries.preferred_time_from is
  'Earliest time (clinic wall clock) a freed slot may start for this entry. Null with preferred_time_to: any time. Equal to preferred_time_to: the slot must start exactly then.';
comment on column public.waitlist_entries.preferred_time_to is
  'Latest time (clinic wall clock) a freed slot may END for this entry, when it differs from preferred_time_from. Null with preferred_time_from: any time.';

-- The cancel step's "who gets this slot" (CancelStep.vue, the app's
-- CancelVisitSheet.vue) matches the queue on screen with the same rule as the
-- server, so it needs the window too. Redefined from
-- 20261003155000_contact_data_follows_patient_scope with the two columns
-- added; a changed result type cannot be replaced in place, hence the drop.
--
-- It now also leaves out entries waiting for a group class: the server never
-- offers an ordinary freed slot to those (offerNextWaitlistEntry takes
-- class_session_id is null), so the step should not name one as next in line.
drop function if exists public.waitlist_waiting_in_clinic(uuid);

create function public.waitlist_waiting_in_clinic(p_clinic_id uuid)
returns table (
  id uuid,
  created_at timestamptz,
  appointment_type_id uuid,
  practitioner_id uuid,
  appointment_type_name text,
  practitioner_name text,
  preferred_time_from time,
  preferred_time_to time
)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select w.id, w.created_at, w.appointment_type_id, w.practitioner_id, at.name, tm.full_name, w.preferred_time_from, w.preferred_time_to
  from waitlist_entries w
  left join appointment_types at on at.id = w.appointment_type_id
  left join team_members tm on tm.id = w.practitioner_id
  where w.clinic_id = p_clinic_id
    and w.status = 'waiting'
    and w.class_session_id is null
    and w.account_id in (select my_member_account_ids())
    and (select mfa_satisfied())
  order by w.created_at;
$function$;

revoke all on function public.waitlist_waiting_in_clinic(uuid) from public, anon;
grant execute on function public.waitlist_waiting_in_clinic(uuid) to authenticated;
