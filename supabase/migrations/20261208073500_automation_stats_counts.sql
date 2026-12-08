-- The Automations list's 30-day figures, counted in the database.
--
-- statsByRule (server/utils/automationStats.ts) used to page every outbound
-- WhatsApp and email row with a rule, and every run of the last 30 days, into
-- the server 1000 at a time, one page after another, and then look up the
-- appointments of every patient in those runs 200 ids at a time -- only to
-- count them. On the busiest account that was most of a second of the list's
-- load. These two functions return the same counts, one row per rule.
--
-- Both are SECURITY INVOKER on purpose, so each reads exactly what its caller
-- read before:
--
--   - automation_message_stats is called with the CALLER's client. RLS on
--     whatsapp_messages (inbox_access, 0164) and on email_messages (patient
--     scope) applies to it as it did to the rows it replaces: someone without
--     Inbox access gets no WhatsApp figures, and an "entered" count that
--     leans on WhatsApp rows only counts the ones they may see.
--   - automation_run_stats is called with the service role, as the run and
--     send reads were. It is not granted to anyone else.
--
-- The rules each count follows are the TypeScript's, one for one:
-- bumpWhatsApp / bumpEmail, immediateEntries and bookedAfter.

create or replace function public.automation_message_stats(p_account_id uuid, p_since timestamptz)
returns table (
  rule_id uuid,
  wa_sent integer,
  wa_delivered integer,
  wa_read integer,
  wa_failed integer,
  wa_recorded integer,
  email_sent integer,
  email_delivered integer,
  email_opened integer,
  email_clicked integer,
  email_bounced integer,
  email_failed integer,
  email_recorded integer,
  -- immediateEntries: one per person per appointment, or per (UTC) day when
  -- there is none, across WhatsApp and email together, test mode included.
  immediate_entries integer
)
language sql
stable
security invoker
set search_path to 'public'
as $function$
  with wa as (
    select w.rule_id, w.status,
           coalesce(w.patient_id::text, w.lead_id::text, 'null') || '|' ||
             coalesce(w.appointment_id::text, to_char(w.created_at at time zone 'UTC', 'YYYY-MM-DD')) as entry_key
    from whatsapp_messages w
    where w.account_id = p_account_id
      and w.direction = 'outbound'
      and w.created_at >= p_since
      and w.rule_id is not null
  ),
  em as (
    select e.rule_id, e.dry_run, e.delivered_at, e.first_opened_at, e.first_clicked_at, e.bounced_at, e.failed_at,
           coalesce(e.patient_id::text, e.lead_id::text, 'null') || '|' ||
             to_char(e.sent_at at time zone 'UTC', 'YYYY-MM-DD') as entry_key
    from email_messages e
    where e.account_id = p_account_id
      and e.sent_at >= p_since
      and e.rule_id is not null
  ),
  wa_counts as (
    select wa.rule_id,
           count(*) filter (where wa.status is distinct from 'would_send' and wa.status is distinct from 'failed')::int as sent,
           count(*) filter (where wa.status in ('delivered', 'read'))::int as delivered,
           count(*) filter (where wa.status = 'read')::int as read,
           count(*) filter (where wa.status = 'failed')::int as failed,
           count(*) filter (where wa.status = 'would_send')::int as recorded
    from wa
    group by wa.rule_id
  ),
  em_counts as (
    select em.rule_id,
           count(*) filter (where em.dry_run is not true)::int as sent,
           count(*) filter (where em.dry_run is not true and em.delivered_at is not null)::int as delivered,
           count(*) filter (where em.dry_run is not true and em.first_opened_at is not null)::int as opened,
           count(*) filter (where em.dry_run is not true and em.first_clicked_at is not null)::int as clicked,
           count(*) filter (where em.dry_run is not true and em.bounced_at is not null)::int as bounced,
           count(*) filter (where em.dry_run is not true and em.failed_at is not null)::int as failed,
           count(*) filter (where em.dry_run is true)::int as recorded
    from em
    group by em.rule_id
  ),
  -- Every rule with a row of either kind has an entry key, so this is also
  -- the list of rules to report.
  entries as (
    select k.rule_id, count(distinct k.entry_key)::int as n
    from (select wa.rule_id, wa.entry_key from wa union all select em.rule_id, em.entry_key from em) k
    group by k.rule_id
  )
  select x.rule_id,
         coalesce(w.sent, 0), coalesce(w.delivered, 0), coalesce(w.read, 0), coalesce(w.failed, 0), coalesce(w.recorded, 0),
         coalesce(m.sent, 0), coalesce(m.delivered, 0), coalesce(m.opened, 0), coalesce(m.clicked, 0),
         coalesce(m.bounced, 0), coalesce(m.failed, 0), coalesce(m.recorded, 0),
         x.n
  from entries x
  left join wa_counts w on w.rule_id = x.rule_id
  left join em_counts m on m.rule_id = x.rule_id
$function$;

create or replace function public.automation_run_stats(p_account_id uuid, p_since timestamptz, p_booked_within_days integer default 14)
returns table (
  rule_id uuid,
  -- Runs still in it (running or failed), whenever they started.
  inside integer,
  failed_runs integer,
  -- Runs started since p_since.
  runs_started integer,
  -- Lead rules: runs that ended because the lead became a patient.
  converted integer,
  -- Runs whose patient had an appointment created within
  -- p_booked_within_days of the run starting (bookedAfter). Compared at
  -- millisecond precision, as the JavaScript Dates it replaces were.
  booked integer,
  -- Sends of rules that start no runs (automation_rule_sends).
  sends integer
)
language sql
stable
security invoker
set search_path to 'public'
as $function$
  with per_rule as (
    select r.rule_id, 1 as inside, (r.status = 'failed')::int as failed_runs,
           0 as runs_started, 0 as converted, 0 as booked, 0 as sends
    from automation_sequence_runs r
    where r.account_id = p_account_id
      and r.status in ('running', 'failed')
    union all
    select r.rule_id, 0, 0, 1,
           coalesce(r.stopped_reason in ('converted', 'already_a_patient'), false)::int,
           (r.patient_id is not null and exists (
             select 1
             from appointments a
             where a.account_id = p_account_id
               and a.patient_id = r.patient_id
               and a.created_at >= p_since
               and date_trunc('milliseconds', a.created_at) >= date_trunc('milliseconds', r.started_at)
               and date_trunc('milliseconds', a.created_at) <= date_trunc('milliseconds', r.started_at) + make_interval(days => p_booked_within_days)
           ))::int,
           0
    from automation_sequence_runs r
    where r.account_id = p_account_id
      and r.started_at >= p_since
    union all
    select s.rule_id, 0, 0, 0, 0, 0, 1
    from automation_rule_sends s
    join automation_rules ar on ar.id = s.rule_id
    where ar.account_id = p_account_id
      and s.sent_at >= p_since
  )
  select p.rule_id,
         sum(p.inside)::int, sum(p.failed_runs)::int, sum(p.runs_started)::int,
         sum(p.converted)::int, sum(p.booked)::int, sum(p.sends)::int
  from per_rule p
  group by p.rule_id
$function$;

revoke all on function public.automation_message_stats(uuid, timestamptz) from public, anon;
grant execute on function public.automation_message_stats(uuid, timestamptz) to authenticated, service_role;

revoke all on function public.automation_run_stats(uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.automation_run_stats(uuid, timestamptz, integer) to service_role;
