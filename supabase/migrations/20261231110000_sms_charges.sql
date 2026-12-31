-- What a clinic with its own SMS number is charged for it: a monthly fee, and
-- the texts it sent (utils/smsBilling.ts). Put on the plan's Stripe invoice on
-- the 1st by server/utils/smsCharges.ts.
--
-- One row per account and month, written BEFORE Stripe is called, so the
-- primary key is what makes a month charged once, as
-- receptionist_overage_charges does it. The Stripe ids also tell the
-- Subscription page which lines of an invoice are the texts.
create table public.sms_charges (
  account_id uuid not null references public.accounts(id) on delete cascade,
  -- The month the texts were sent in, as its first day. The fee is for the
  -- month after it.
  month date not null check (extract(day from month) = 1),
  -- Texts as the network counts them: a long one is two or more.
  sent integer not null check (sent >= 0),
  sent_cents integer not null check (sent_cents >= 0),
  -- 0 when the number was already switched off: only its last texts are due.
  fee_cents integer not null check (fee_cents >= 0),
  stripe_fee_item_id text,
  stripe_sent_item_id text,
  -- Only when the lines went on an invoice of their own (an annual plan, or
  -- one that will not renew).
  stripe_invoice_id text,
  -- Set once every line is in Stripe. Null is a charge cut off half way.
  charged_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (account_id, month)
);
comment on table public.sms_charges is
  'What each clinic was charged for its SMS number and the texts it sent, by month.';

alter table public.sms_charges enable row level security;
-- Members see what they were charged and why; only the service role writes.
create policy "staff read sms_charges" on public.sms_charges for select
  using (account_id in (select public.my_member_account_ids()));
select public.require_two_factor_on('public.sms_charges');
select public.grant_data_api('public.sms_charges');
