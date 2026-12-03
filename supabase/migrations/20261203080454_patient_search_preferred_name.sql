-- Patient search finds the preferred name too.
--
-- preferred_name (20261127110640) is what the clinic calls someone -- often
-- the only name the front desk knows them by -- and PracticeHub hands it over
-- on import. Typed into any search box it found nobody, because every search
-- that folds accents matches patients.search_name, and search_name was only
-- first + last name (0074).
--
-- So it goes into search_name, after the surname. One column, and with it
-- every search that reads it: the patient list, the command palette, the
-- calendar and class pickers, invoices, the waitlist, the inbox (through
-- inbox_conversations), family and tutor pickers, and the app's own. Each
-- folds accents on both sides already, so "jose" still finds "José" and an
-- apodo typed without its accent is found as well.
--
-- SET EXPRESSION (Postgres 17) rewrites the column in place: the trigram
-- index on it and the views that select it stay as they are, and no row
-- trigger fires, so neither the activity log nor the read-only guard sees a
-- rewrite (search_name is also on the audit trigger's ignore list). No
-- trailing space when there is no preferred name, so the value is exactly
-- what it was for everyone without one.

alter table public.patients
  alter column search_name set expression as (
    unaccent_lower(
      coalesce(first_name, '') || ' ' || coalesce(last_name, '')
      || case when nullif(btrim(preferred_name), '') is null then '' else ' ' || btrim(preferred_name) end
    )
  );

-- Recalls searches its two views, which carried first and last name only, so
-- it matched them with a raw ilike: no accents folded, no preferred name. Both
-- now end with search_name (appended, so CREATE OR REPLACE keeps every column
-- and grant as it was) and pages/recalls.vue searches that. Otherwise exactly
-- as in 20261115172804.

create or replace view public.recall_candidates
  with (security_invoker = true)
as
select f.patient_id,
       p.account_id,
       p.first_name,
       p.last_name,
       p.email,
       p.tags,
       lb.balance_cents,
       p.recall_priority,
       p.default_practitioner_id,
       f.last_appointment_at,
       current_date - coalesce(f.last_appointment_at, p.first_visit_deferred_at)::date as days_since_last_appointment,
       p.preferred_language,
       p.clinic_id,
       f.last_no_show_at,
       (
         select tm.id from team_members tm
         where tm.deleted_at is null
           and tm.id = case
             when ra.id is not null then ra.team_member_id
             when acc.recall_assignee_default = 'practitioner' then p.default_practitioner_id
             when acc.recall_assignee_default = 'member' then acc.recall_assignee_member_id
           end
       ) as assigned_to,
       case when f.last_appointment_at is null then p.first_visit_deferred_at end as first_visit_deferred_at,
       p.search_name
from patient_visit_facts() f
cross join lateral (select p1.* from patients p1 where p1.id = f.patient_id offset 0) p
left join patient_live_balances lb on lb.patient_id = p.id
left join recall_assignments ra on ra.patient_id = p.id and ra.assigned_at > coalesce(f.last_appointment_at, p.first_visit_deferred_at)
left join accounts acc on acc.id = p.account_id
where (f.last_appointment_at is not null or p.first_visit_deferred_at is not null)
  and not f.has_future_appointment
  and p.status = 'active'
  and not p.do_not_contact
  and not p.is_minor
  and (p.recall_snoozed_until is null or p.recall_snoozed_until <= current_date)
  and (
    p.recall_status = 'active'
    or (p.recall_status = 'dismissed' and p.recall_dismissed_at is not null and f.last_appointment_at > p.recall_dismissed_at)
  );

create or replace view public.recall_parked
  with (security_invoker = true)
as
select f.patient_id,
       p.account_id,
       p.clinic_id,
       p.first_name,
       p.last_name,
       p.default_practitioner_id,
       f.last_appointment_at,
       current_date - coalesce(f.last_appointment_at, p.first_visit_deferred_at)::date as days_since_last_appointment,
       p.recall_snoozed_until,
       p.recall_dismissed_at,
       case when p.recall_status = 'dismissed' then 'dismissed' else 'snoozed' end as parked_as,
       p.search_name
from patient_visit_facts() f
cross join lateral (select p1.* from patients p1 where p1.id = f.patient_id offset 0) p
where (f.last_appointment_at is not null or p.first_visit_deferred_at is not null)
  and not f.has_future_appointment
  and p.status = 'active'
  and not p.do_not_contact
  and not p.is_minor
  and (
    (p.recall_status = 'dismissed' and (p.recall_dismissed_at is null or f.last_appointment_at is null or f.last_appointment_at <= p.recall_dismissed_at))
    or (p.recall_status = 'active' and p.recall_snoozed_until > current_date)
  );
