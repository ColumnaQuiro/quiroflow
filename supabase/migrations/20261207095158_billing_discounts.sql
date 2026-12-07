-- Discounts QuiroFlow gives a clinic by hand, from the admin panel
-- (quiroflow-admin, a clinic's page > Discount): a percentage or a fixed
-- amount off the next invoice, or off the next N months of them.
--
-- A row is the instruction; Stripe is where it takes effect. Each one becomes
-- a one-use Stripe coupon added to the clinic's platform subscription, and
-- Stripe takes it off the next invoice that subscription makes:
--
--   a clinic with a Stripe subscription -- the panel attaches it at once;
--   a clinic still on its trial with no card -- it waits here as 'pending',
--     and the platform billing webhook attaches it when the subscription
--     exists (server/utils/billingDiscounts.ts), so it lands on the first
--     invoice with something to pay.
--
-- Both sides claim a row (pending -> applied) before calling Stripe, and both
-- create its coupon under the same idempotency key, so a row the panel and
-- the webhook reach at the same moment is attached once.
--
-- Not the clinic referral reward (clinic_referral_rewards, 10% of the plan,
-- granted automatically): this is whatever an admin decides, for any reason.
--
-- Only the service role reads or writes it: the panel and the webhook. RLS
-- is on with no policy, so a clinic's own session sees nothing.
create table public.billing_discounts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  -- Exactly one of the two. The amount is ex-VAT cents, like every platform
  -- price: Stripe takes it off before the 21% is added.
  percent_off numeric(5, 2) check (percent_off is null or (percent_off > 0 and percent_off <= 100)),
  amount_off_cents integer check (amount_off_cents is null or amount_off_cents > 0),
  -- How many months of invoices it covers. 1 is the next invoice only.
  months smallint not null default 1 check (months between 1 and 12),
  -- Why it was given; for us, never shown to the clinic.
  note text,
  status text not null default 'pending' check (status in ('pending', 'applied', 'canceled')),
  stripe_coupon_id text,
  stripe_subscription_id text,
  -- The admin's email; the panel has no account of its own to point at.
  created_by text,
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  canceled_at timestamptz,
  check ((percent_off is null) <> (amount_off_cents is null))
);

create index billing_discounts_account_id_idx on public.billing_discounts (account_id);

alter table public.billing_discounts enable row level security;
select public.require_two_factor_on('public.billing_discounts');
select public.grant_data_api('public.billing_discounts');

-- ---------------------------------------------------------------------
-- Audit trail: it is money
-- ---------------------------------------------------------------------
-- Read-and-append, as 20261125072650 does, so this keeps whatever types other
-- migrations have added whichever order they apply in.
do $$
declare
  v_types text[];
begin
  select array_agg(distinct m[1]) into v_types
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '([a-z][a-z_]*)', 'g') m
  where c.conname = 'audit_logs_entity_type_check' and c.conrelid = 'public.audit_logs'::regclass
    and m[1] not in ('entity_type', 'text');
  v_types := array(select distinct x from unnest(coalesce(v_types, '{}') || array['billing_discount']) x order by 1);

  alter table public.audit_logs drop constraint audit_logs_entity_type_check;
  execute format('alter table public.audit_logs add constraint audit_logs_entity_type_check check (entity_type = any (%L::text[]))', v_types);
end;
$$;
create trigger trg_audit_billing_discounts after insert or update or delete on public.billing_discounts
  for each row execute function public.fn_audit_log('billing_discount', '');
