-- Calendar → checkout redesign: the clinic-wide half of the calendar's
-- settings (the gear's "De la clínica" section).
--
-- 1. calendar_flow_steps: which of the in-clinic steps this clinic marks.
--    Taking the money is not a step: it is always there, and charging a visit
--    is what says the patient came (completeVisit stamps checked_in_at when
--    nobody did). Some clinics mark arrival and nothing else; others walk every
--    visit through "en consulta" and "pasa a cobro". Every step stays on for
--    existing clinics, so nothing changes until someone turns one off.
--
-- 2. cash_close_requires_processed: closing the cash is refused while a visit
--    of the day is still unprocessed (ended, not a no-show, and not completed
--    with its charge recorded), the way PracticeHub will not close a shift
--    with visits left to process. On by default: an unprocessed visit at the
--    end of the day is a charge someone forgot, and the close is the last
--    moment anyone looks.
--
-- 3. cash_close_count_cash: the person closing counts the cash TAKEN TODAY
--    and is told what is missing or over. Off by default -- most clinics take
--    card and bono and count nothing. Only today's takings are counted, never
--    the change left in the drawer: nobody knows reliably how much was there,
--    so the opening float (cash_shifts.opening_float_cents) is no longer asked
--    for or shown. The column stays; the shifts already closed used it.
--
-- 4. cash_shifts.counted_cash_cents / expected_cash_cents: what was counted at
--    the close and what QuiroFlow expected then, kept with the shift so the
--    difference can be looked at later without recomputing a past day.

alter table public.accounts
  add column if not exists calendar_flow_steps text[] not null default array['arrived', 'withp', 'checkout']::text[],
  add column if not exists cash_close_requires_processed boolean not null default true,
  add column if not exists cash_close_count_cash boolean not null default false;

alter table public.accounts
  drop constraint if exists accounts_calendar_flow_steps_check;
alter table public.accounts
  add constraint accounts_calendar_flow_steps_check
  check (calendar_flow_steps <@ array['arrived', 'withp', 'checkout']::text[]);

alter table public.cash_shifts
  add column if not exists counted_cash_cents integer check (counted_cash_cents is null or counted_cash_cents >= 0),
  add column if not exists expected_cash_cents integer;

-- The new account columns need their Settings permission, or only an owner
-- could change them (accounts_guard_settings). Restated from
-- 20261121193000_settings_regroup_permissions.sql with two additions:
-- calendar_flow_steps under clinic_config (how a visit runs), cash_close_*
-- under billing_config (the Payments side of the clinic).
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
      then 'billing_config'
    -- Settings > Messages, WhatsApp, Team alerts, Leads, Reviews (and the Meta/Instagram connections)
    when p_column like 'appointment\_confirmation\_%' or p_column like 'appointment\_reminder\_%' or p_column like 'email\_%'
      or p_column like 'whatsapp\_%' or p_column like 'instagram\_%' or p_column like 'meta\_ads\_%' or p_column like 'lead\_%' or p_column like 'new_lead_notify\_%'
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
