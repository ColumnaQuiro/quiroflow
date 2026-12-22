-- Tap to Pay: a card taken in person on the practitioner's phone, through
-- Stripe Terminal, on the clinic's own Stripe account (server/utils/
-- stripeTerminal.ts, server/api/terminal/*, mobile/composables/useTapToPay.ts).
--
-- Two tables, both keyed by account and none by patient: nothing for
-- merge_patients or anonymize_patient to move or remove.

-- Where a clinic takes cards in person. Stripe wants every in-person payment
-- tied to a Terminal Location (an address it shows on the statement and uses
-- for tax and compliance); one per clinic, created on the clinic's Stripe
-- account when Tap to Pay is switched on in Settings > Payments. A clinic
-- with a row here has Tap to Pay on; deleting the row switches it off.
--
-- stripe_account says WHICH Stripe account the location lives on (the
-- Connect account id, or 'own_keys' for a clinic that pasted its own keys):
-- a clinic that reconnects to a different account has to create it again,
-- since a location is not visible from another account.
create table public.stripe_terminal_locations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  stripe_account text not null,
  location_id text not null,
  -- Whether that account is in live mode. A test-mode location charges
  -- through Stripe's simulated reader, so the app can be tried end to end
  -- without a card; the app reads this to tell the Terminal SDK which.
  livemode boolean not null,
  -- When someone allowed to change the payment settings accepted Apple's Tap
  -- to Pay on iPhone terms for this Stripe account, from the app
  -- (/api/terminal/apple-terms). Apple asks once per Stripe account, on
  -- whichever iPhone connects first, and only such a person may accept: the
  -- app tells everyone else to ask them (App Requirements 3.8). Null until
  -- then; Android needs no such step.
  apple_terms_accepted_at timestamptz,
  created_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (clinic_id)
);

create index stripe_terminal_locations_account_idx on public.stripe_terminal_locations (account_id);
create index stripe_terminal_locations_created_by_idx on public.stripe_terminal_locations (created_by);

comment on table public.stripe_terminal_locations is
  'Tap to Pay per clinic (Settings > Payments): the Stripe Terminal Location it charges under. Written only by /api/terminal/location.';

alter table public.stripe_terminal_locations enable row level security;

-- Everyone in the clinic reads it (the app offers Tap to Pay when there is
-- one). Written only by the server, which creates the location on Stripe in
-- the same request, so a row never names a location that does not exist.
create policy "staff read stripe_terminal_locations" on public.stripe_terminal_locations for select
  using (account_id in (select public.my_member_account_ids()));

select public.require_two_factor_on('public.stripe_terminal_locations');
select public.grant_data_api('public.stripe_terminal_locations');

-- QuiroFlow's own fee on a card taken in person, per clinic. Set by
-- QuiroFlow, never by the clinic: no write policy, so only the service role
-- writes it. No row is no fee. Taken as a Stripe application fee, which only
-- a clinic connected through Stripe Connect can be charged; a clinic on its
-- own keys pays none whatever this says (server/utils/stripeTerminal.ts).
create table public.platform_payment_fees (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  -- Basis points of each in-person charge: 50 = 0.5 %.
  in_person_bps integer not null default 0 check (in_person_bps between 0 and 1000),
  -- Plus a fixed amount per charge, in the clinic's currency's minor unit.
  in_person_fixed_cents integer not null default 0 check (in_person_fixed_cents between 0 and 500),
  updated_at timestamptz not null default now()
);

comment on table public.platform_payment_fees is
  'QuiroFlow''s fee on in-person card payments (Tap to Pay), per clinic. Set by QuiroFlow only; the clinic reads it in Settings > Payments.';

alter table public.platform_payment_fees enable row level security;

-- The clinic sees what it is charged, and nothing else may change it.
create policy "staff read platform_payment_fees" on public.platform_payment_fees for select
  using (account_id in (select public.my_member_account_ids()));

select public.require_two_factor_on('public.platform_payment_fees');
select public.grant_data_api('public.platform_payment_fees');

-- Audit trail: both are payment settings.
do $$
declare
  v_types text[];
begin
  select array_agg(distinct m[1]) into v_types
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '([a-z][a-z_]*)', 'g') m
  where c.conname = 'audit_logs_entity_type_check' and c.conrelid = 'public.audit_logs'::regclass
    and m[1] not in ('entity_type', 'text');
  v_types := array(select distinct x from unnest(coalesce(v_types, '{}') || array['stripe_terminal_location', 'platform_payment_fee']) x order by 1);

  alter table public.audit_logs drop constraint audit_logs_entity_type_check;
  execute format('alter table public.audit_logs add constraint audit_logs_entity_type_check check (entity_type = any (%L::text[]))', v_types);
end;
$$;
create trigger trg_audit_stripe_terminal_locations after insert or update or delete on public.stripe_terminal_locations
  for each row execute function public.fn_audit_log('stripe_terminal_location', '');
create trigger trg_audit_platform_payment_fees after insert or update or delete on public.platform_payment_fees
  for each row execute function public.fn_audit_log('platform_payment_fee', 'updated_at');
