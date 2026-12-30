-- When Meta cuts a clinic's WhatsApp number off QuiroFlow, and why.
--
-- On 28 Dec 2026 a clinic's number stopped working at Meta's end. Settings
-- kept saying "Connected", every confirmation failed, no message arrived, and
-- nobody was told for two days. Meta does say so (the account_update webhook,
-- with its reason), but the webhook dropped anything without a phone number.
--
-- One row per disconnection. The open one (resolved_at null) is what
-- Settings > Integrations shows and what the notice is sent from; closed ones
-- stay as history. The connection itself is left on `accounts`: Meta restores
-- it by itself after a change of phone, with the same ids.
create table public.whatsapp_disconnections (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  phone_number_id text not null,
  -- Meta's account_update event, or SEND_REFUSED when what told us was a send
  -- Meta refused because the number is no longer ours to use.
  event text not null,
  -- Meta's own words, kept as they came: disconnection_info.reason and
  -- initiated_by, or the error of the refused send.
  reason text,
  initiated_by text,
  detail jsonb not null default '{}'::jsonb,
  detected_at timestamptz not null default now(),
  -- When the clinic and QuiroFlow were told.
  notified_at timestamptz,
  resolved_at timestamptz
);

create unique index whatsapp_disconnections_one_open_idx on public.whatsapp_disconnections (account_id) where resolved_at is null;
create index whatsapp_disconnections_account_idx on public.whatsapp_disconnections (account_id, detected_at desc);

comment on table public.whatsapp_disconnections is 'Each time Meta cut a clinic''s WhatsApp number off QuiroFlow, with the reason it gave. Written and read by the server only.';

-- No policies: only the server reads or writes it (GET /api/whatsapp/connection).
alter table public.whatsapp_disconnections enable row level security;
select public.require_two_factor_on('public.whatsapp_disconnections');
select public.grant_data_api('public.whatsapp_disconnections');
