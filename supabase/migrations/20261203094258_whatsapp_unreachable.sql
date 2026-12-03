-- Since when a patient's WhatsApp messages stop reaching them, so the clinic
-- phones them instead of finding out from a no-show.
--
-- Why this exists: once a number is on the Cloud API (every clinic connected
-- through Coexistence is), WhatsApp stops delivering to a recipient who has
-- not accepted its updated terms, or whose app is too old to receive from a
-- business. The person sees nothing -- no message, no notification -- until
-- they open WhatsApp and accept. A clinic had a patient miss a visit exactly
-- like that on 3 Dec 2026, with every reminder since the clinic connected its
-- number sitting on one grey tick, and nothing in QuiroFlow said so.
--
-- Two kinds of evidence, of very different strength:
--
--   1. A message QuiroFlow sent came back `failed` with 131026, "Message
--      undeliverable" (recipient not on WhatsApp, terms not accepted, or app
--      too old). Meta says so outright: one is enough.
--
--   2. Messages the clinic typed on the phone (origin 'business_app', the
--      Coexistence echoes) stay at 'sent'. Meta sends no failure for those;
--      the only sign is that 'delivered' never comes. That is weak on its
--      own: measured over 12 Nov - 3 Dec, at the clinic with the worst
--      record 789 of 976 echoes stuck at 'sent' were answered by the patient
--      within 48 hours -- Meta simply had not sent that clinic the delivered
--      status (9% of its echoes ever got one, against 93-97% at others). So
--      the echo evidence only counts at a clinic whose echoes do get their
--      statuses (whatsapp_echo_statuses_reliable), and only as two or more
--      messages in a row, the oldest more than a day old.
--
-- Either way it is "since the last sign of life": any message from them, or
-- anything of ours delivered or read, wipes the slate. So the warning clears
-- on its own the moment they accept the terms and a message lands.

-- Every question below is "this clinic, this number, newest first", which no
-- existing index answers: the conversation index leads with patient_id, and
-- a number written to before it belonged to a patient has rows under both.
create index if not exists whatsapp_messages_phone_idx
  on public.whatsapp_messages (account_id, phone_number, created_at desc)
  where phone_number is not null;

-- Whether this clinic's phone-typed messages get their delivery statuses back
-- often enough for a missing one to mean anything. Over the last fortnight,
-- leaving out the last day (a status can take a while), at least 20 echoes
-- and 70% of them delivered or read.
create or replace function public.whatsapp_echo_statuses_reliable(p_account_id uuid)
returns boolean
language sql
stable
security invoker
set search_path to 'public'
as $$
  select count(*) >= 20 and avg((m.status in ('delivered', 'read'))::int) >= 0.7
  from public.whatsapp_messages m
  where m.account_id = p_account_id
    and m.origin = 'business_app'
    and m.direction = 'outbound'
    and m.created_at > now() - interval '14 days'
    and m.created_at < now() - interval '1 day'
$$;

comment on function public.whatsapp_echo_statuses_reliable(uuid) is
  'Whether this clinic''s messages typed in the WhatsApp Business app get delivery statuses back reliably (>=70% of >=20 over 14 days).';

-- The rule itself, for one number as stored on whatsapp_messages (digits, no
-- "+"). Null when there is no reason to think messages are not arriving.
--
-- SECURITY INVOKER: called directly (the Inbox, by number), it reads only
-- what the caller's own RLS on whatsapp_messages lets them read -- Inbox
-- access and two-factor included. The patient-level field below calls it from
-- a definer function, which is how a role without Inbox access still learns
-- this one fact about a patient on its own diary, and nothing else.
create or replace function public.whatsapp_number_unreachable_since(p_account_id uuid, p_phone text)
returns timestamptz
language sql
stable
security invoker
set search_path to 'public'
as $$
  with last_ok as (
    select max(m.created_at) as at
    from public.whatsapp_messages m
    where m.account_id = p_account_id
      and m.phone_number = p_phone
      and (m.direction = 'inbound' or m.status in ('delivered', 'read'))
  ),
  since as (
    select m.created_at, m.status, m.error_code, m.origin
    from public.whatsapp_messages m, last_ok
    where m.account_id = p_account_id
      and m.phone_number = p_phone
      and m.direction = 'outbound'
      and coalesce(m.channel, 'whatsapp') = 'whatsapp'
      and m.created_at > coalesce(last_ok.at, '-infinity'::timestamptz)
      -- A number nobody has written to in two months is not a live problem.
      and m.created_at > now() - interval '60 days'
  ),
  refused as (
    select min(created_at) as at from since where status = 'failed' and error_code = '131026'
  ),
  stuck as (
    -- An hour's grace before a single tick counts: a phone can be off for
    -- the length of a visit.
    select count(*) as n, min(created_at) as first
    from since
    where status = 'sent' and origin = 'business_app' and created_at < now() - interval '1 hour'
  )
  select case
    when refused.at is not null then refused.at
    when stuck.n >= 2
      and stuck.first < now() - interval '24 hours'
      and public.whatsapp_echo_statuses_reliable(p_account_id)
      then stuck.first
  end
  from refused, stuck
$$;

comment on function public.whatsapp_number_unreachable_since(uuid, text) is
  'Since when WhatsApp messages to this number have not been arriving (131026, or phone-typed messages never delivered); null if no sign of it.';

-- The same, as a computed field on patients: `patients(whatsapp_unreachable_since)`
-- in a read the screen already makes, as pending_forms is. The number is the
-- one we last wrote to them on, which is where the next reminder goes too.
--
-- SECURITY DEFINER so the front desk's "Por confirmar" and the calendar get
-- it whatever the role's Inbox access -- it is a fact about whether reminders
-- reach the patient, not anything they said. That is also why it checks for
-- itself what RLS would have: the caller belongs to the patient's clinic and
-- has passed two-factor where it applies. The row is re-read by id, because
-- a computed field can also be called as an RPC with any row the caller
-- cares to make up.
create or replace function public.whatsapp_unreachable_since(p public.patients)
returns timestamptz
language sql
stable
security definer
set search_path to 'public'
as $$
  select public.whatsapp_number_unreachable_since(pt.account_id, last.phone_number)
  from public.patients pt
  cross join lateral (
    select m.phone_number
    from public.whatsapp_messages m
    where m.account_id = pt.account_id
      and m.patient_id = pt.id
      and m.direction = 'outbound'
      and m.phone_number is not null
      and coalesce(m.channel, 'whatsapp') = 'whatsapp'
    order by m.created_at desc
    limit 1
  ) last
  where pt.id = p.id
    and pt.account_id in (select public.my_member_account_ids())
    and public.mfa_satisfied()
$$;

comment on function public.whatsapp_unreachable_since(public.patients) is
  'Since when WhatsApp messages to this patient have not been arriving; null if no sign of it. Selected as a computed column: patients(whatsapp_unreachable_since).';

revoke all on function public.whatsapp_echo_statuses_reliable(uuid) from public, anon;
revoke all on function public.whatsapp_number_unreachable_since(uuid, text) from public, anon;
revoke all on function public.whatsapp_unreachable_since(public.patients) from public, anon;
grant execute on function public.whatsapp_echo_statuses_reliable(uuid) to authenticated, service_role;
grant execute on function public.whatsapp_number_unreachable_since(uuid, text) to authenticated, service_role;
grant execute on function public.whatsapp_unreachable_since(public.patients) to authenticated, service_role;
