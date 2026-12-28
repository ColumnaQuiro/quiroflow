-- A clinic's own Google Ads account, so Growth reads what it spent and the
-- conversions Google counted instead of somebody typing the month in.
--
-- The refresh token is not here: it is in account_secrets
-- ('google_ads_refresh_token'), which no member of the clinic can read.
alter table accounts
  add column google_ads_customer_id text,
  add column google_ads_login_customer_id text,
  add column google_ads_account_name text,
  add column google_ads_currency text;

comment on column accounts.google_ads_customer_id is
  'Google Ads account id, ten digits without dashes. Null: not connected, or no account chosen yet.';
comment on column accounts.google_ads_login_customer_id is
  'The manager account that ad account is reached through (an agency). Null when the connected Google user has it directly.';

-- What the ad platform itself counts as conversions that month: Google's
-- conversions, Meta's leads. Beside the clinic's own bookings, never instead
-- of them. Numeric, because Google splits the credit for one between clicks.
alter table channel_spend
  add column conversions numeric(12, 2) check (conversions >= 0);

comment on column channel_spend.conversions is
  'Conversions the ad platform reports for the month. Null where nothing read them (a hand-entered channel).';

-- google_ads_* belongs to Settings > Integrations, under the same permission
-- as meta_ads_*. Restated from 20261218094133_superbills.sql with that one
-- line added.
create or replace function public.accounts_settings_permission(p_column text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    -- Settings > Team alerts: who is told about a new online booking
    when p_column like 'online_booking\_notify\_%' then 'communication_config'
    -- Settings > Online Booking, Mobile App, Changes & cancellations, New Patient Fields
    when p_column like 'online_booking\_%' or p_column like 'patient_app\_%'
      or p_column in ('cancellation_fee_cents', 'missed_appointment_fee_cents', 'scheduling_policy_fee_cents', 'new_patient_field_config', 'default_phone_country')
      -- Waitlist > how freed slots are offered
      or p_column like 'waitlist\_%'
      -- Online Booking > referral programme
      or p_column like 'referral\_%'
      -- Settings > Care plans: maintenance, discharge and the habits pack
      or p_column like 'maintenance\_%'
      -- Calendar > settings (gear) > De la clínica: the steps a visit goes through
      or p_column = 'calendar_flow_steps'
      then 'clinic_config'
    -- Settings > Invoicing, Payments
    when p_column like 'invoice\_email\_%' or p_column like 'hide\_%' or p_column like 'show\_%\_on_invoices' or p_column like 'stripe\_%' or p_column like 'gocardless\_%' or p_column like 'factura\_%'
      or p_column in ('send_invoices_automatically_default', 'next_invoice_number', 'rectificativa_prefix')
      -- Calendar > settings (gear) > De la clínica: closing the cash
      or p_column like 'cash\_close\_%'
      -- Settings > Bonos: the order they are sold in
      or p_column = 'bono_sort'
      -- Settings > Superbills (US)
      or p_column like 'superbill\_%'
      then 'billing_config'
    -- Settings > Messages, WhatsApp, Team alerts, Leads, Reviews (and the Meta/Instagram connections)
    when p_column like 'appointment\_confirmation\_%' or p_column like 'appointment\_reminder\_%' or p_column like 'email\_%'
      or p_column like 'whatsapp\_%' or p_column like 'instagram\_%' or p_column like 'meta\_ads\_%' or p_column like 'google\_ads\_%' or p_column like 'lead\_%' or p_column like 'new_lead_notify\_%'
      or p_column = 'google_review_url'
      -- Settings > WhatsApp > Web chat, and the Messenger Page beside Instagram
      or p_column like 'webchat\_%' or p_column like 'messenger\_%'
      -- Settings > Recalls: who a new recall is assigned to
      or p_column like 'recall\_assignee\_%'
      then 'communication_config'
    -- Settings > Import (PracticeHub connection)
    when p_column like 'practicehub\_%' then 'data_admin'
    -- Settings > Team (require two-factor)
    when p_column = 'require_two_factor' then 'team_admin'
    -- Guarded by accounts_guard_verifactu, not here.
    when p_column like 'verifactu\_%' then 'verifactu'
    else null
  end
$$;
