-- Text messages (SMS) for US clinics: appointment confirmations and reminders
-- from a number of the clinic's own, the patient's answers in the Inbox, and
-- STOP.
--
-- The Twilio account is QuiroFlow's; each clinic has one toll-free number in
-- it, verified in the clinic's name. Consent is already on the patient
-- (patients.sms_consent_at, 20261217205801): nothing here texts anybody who
-- has not given it.

-- ------------------------------------------------------------- the messages
-- A text is a row of whatsapp_messages, as an Instagram message is, so it is
-- in the same conversation as everything else the clinic and the patient have
-- written. `wamid` holds Twilio's MessageSid.
alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_channel_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_channel_check
  check (channel in ('whatsapp', 'instagram', 'messenger', 'webchat', 'support', 'sms'));

-- How many texts the network charges for this one: 160 characters each, or 70
-- with an accent or an emoji in it.
alter table public.whatsapp_messages add column sms_segments smallint;
comment on column public.whatsapp_messages.sms_segments is
  'channel ''sms'' only: the segments Twilio counts and charges for this message.';

-- ------------------------------------------------------------- the number
create table public.sms_connections (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  -- With its "+", as Twilio writes it.
  phone_number text not null unique check (phone_number ~ '^\+1[0-9]{10}$'),
  -- 'pending' while the number is being verified: nothing goes out, but what
  -- comes in is kept. 'off' stops sending without losing the number.
  status text not null default 'pending' check (status in ('pending', 'active', 'off')),
  created_at timestamptz not null default now()
);
comment on table public.sms_connections is
  'The number a US clinic texts from. Filled in by QuiroFlow (service role), because the number is bought and verified by QuiroFlow.';

alter table public.sms_connections enable row level security;
-- The team reads it: Settings shows the number, and the Inbox and a patient's
-- record ask whether the clinic texts at all. No policy writes it.
create policy "staff read sms_connections" on public.sms_connections for select
  using (account_id in (select public.my_member_account_ids()));
select public.require_two_factor_on('public.sms_connections');
select public.grant_data_api('public.sms_connections');

-- ------------------------------------------------------------- STOP
-- Whoever answers STOP gets no text from that clinic until they text START.
-- Kept by phone number and not on the patient: it is the number that was
-- stopped, whichever record has it now or is given it later, and a second
-- record of the same person, or a parent's number on two children, is stopped
-- with it. It outranks consent, and the desk cannot take it off: only a START
-- from that phone does, which is also the only thing the phone network accepts.
--
-- Not tied to a patient on purpose, so merge_patients and anonymize_patient
-- have nothing to do here: a number that said STOP has to stay stopped after
-- the record it came from is gone.
create table public.sms_opt_outs (
  account_id uuid not null references public.accounts(id) on delete cascade,
  -- Digits with the country code and no "+", as whatsapp_messages.phone_number.
  phone_number text not null check (phone_number ~ '^[0-9]{8,15}$'),
  opted_out_at timestamptz not null default now(),
  -- 'reply': they texted STOP to us. 'carrier': the network refused our text
  -- because they had stopped it there.
  source text not null default 'reply' check (source in ('reply', 'carrier')),
  primary key (account_id, phone_number)
);
comment on table public.sms_opt_outs is
  'Phone numbers that answered STOP to a clinic''s texts. Removed only by a START from that phone.';

alter table public.sms_opt_outs enable row level security;
create policy "staff read sms_opt_outs" on public.sms_opt_outs for select
  using (account_id in (select public.my_member_account_ids()));
select public.require_two_factor_on('public.sms_opt_outs');
select public.grant_data_api('public.sms_opt_outs');

-- ------------------------------------------------------------- the count
/**
 * The texts of one month of the clinic's own calendar, which is what they are
 * charged for. One that failed is not counted. Read by Settings > Messages,
 * and by QuiroFlow with the service role when it bills them.
 *
 * Security definer because whatsapp_messages asks for Inbox access, and the
 * person looking at the clinic's settings may not have it. It gives numbers,
 * never a message.
 */
create or replace function public.sms_monthly_usage(p_account_id uuid, p_month date default null)
returns table (sent_messages integer, sent_segments integer, received_messages integer, received_segments integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_from timestamp;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not (
    public.is_account_member(p_account_id)
    and public.has_permission(p_account_id, 'settings_access')
    and public.has_permission(p_account_id, 'communication_config')
    and public.mfa_satisfied()
  ) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select c.timezone into v_tz from public.clinics c where c.account_id = p_account_id and c.timezone is not null order by c.created_at limit 1;
  v_tz := coalesce(v_tz, 'America/Chicago');
  v_from := date_trunc('month', coalesce(p_month::timestamp, now() at time zone v_tz));

  return query
    select (count(*) filter (where m.direction = 'outbound'))::integer,
           coalesce(sum(coalesce(m.sms_segments, 1)) filter (where m.direction = 'outbound'), 0)::integer,
           (count(*) filter (where m.direction = 'inbound'))::integer,
           coalesce(sum(coalesce(m.sms_segments, 1)) filter (where m.direction = 'inbound'), 0)::integer
    from public.whatsapp_messages m
    where m.account_id = p_account_id
      and m.channel = 'sms'
      and m.status not in ('failed', 'would_send')
      and m.created_at >= v_from at time zone v_tz
      and m.created_at < (v_from + interval '1 month') at time zone v_tz;
end;
$$;
revoke all on function public.sms_monthly_usage(uuid, date) from public, anon;
grant execute on function public.sms_monthly_usage(uuid, date) to authenticated, service_role;

create index whatsapp_messages_sms_idx on public.whatsapp_messages (account_id, created_at) where channel = 'sms';

-- ------------------------------------------------------------- audit trail
-- Who changed the clinic's number, and who was stopped and started again.
do $$
declare
  v_types text[];
begin
  select array_agg(distinct m[1]) into v_types
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '([a-z][a-z_]*)', 'g') m
  where c.conname = 'audit_logs_entity_type_check' and c.conrelid = 'public.audit_logs'::regclass
    and m[1] not in ('entity_type', 'text');
  v_types := array(select distinct x from unnest(coalesce(v_types, '{}') || array['sms_connection', 'sms_opt_out']) x order by 1);

  alter table public.audit_logs drop constraint audit_logs_entity_type_check;
  execute format('alter table public.audit_logs add constraint audit_logs_entity_type_check check (entity_type = any (%L::text[]))', v_types);
end;
$$;
create trigger trg_audit_sms_connections after insert or update or delete on public.sms_connections
  for each row execute function public.fn_audit_log('sms_connection');
create trigger trg_audit_sms_opt_outs after insert or update or delete on public.sms_opt_outs
  for each row execute function public.fn_audit_log('sms_opt_out');
