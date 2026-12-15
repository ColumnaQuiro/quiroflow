-- Bonos in the order the clinic chooses (Ajustes › Bonos › Orden; canvas
-- «Ordenar bonos», 15 Dec 2026).
--
-- Every list a bono is sold from read `order by name`, so a clinic with 17
-- bonos found the one it sells most 13th, under eight it never sells. The
-- clinic now picks how they are ordered, once, for everyone who sells:
--
--   custom      by hand, dragging rows in Ajustes › Bonos (packages.position)
--   sold        most sold in the last 90 days first (worked out when read)
--   name        A-Z, what every list did until now and still the default
--   price_asc   cheapest first
--   price_desc  dearest first
--   sessions    fewest sessions first
--
-- utils/bonoTemplateOrder.ts does the sorting; this stores the choice.

-- 1. The clinic's choice. A settings column, so it needs its page's
--    permission in accounts_settings_permission (below) or only an owner
--    could change it.
alter table public.accounts add column bono_sort text not null default 'name';

alter table public.accounts add constraint accounts_bono_sort_check check (
  bono_sort in ('custom', 'sold', 'name', 'price_asc', 'price_desc', 'sessions')
);

comment on column public.accounts.bono_sort is
  'How bonos are ordered wherever one is sold (Ajustes › Bonos › Orden): custom | sold | name | price_asc | price_desc | sessions. utils/bonoTemplateOrder.ts.';

-- 2. A bono's place when the order is by hand. Null until someone first
--    drags: those sort after the placed ones, by name.
alter table public.packages add column position integer;

comment on column public.packages.position is
  'Place in the clinic''s own order of bonos (accounts.bono_sort = custom). Null = not placed yet: after the placed ones, by name.';

-- 3. A drag rewrites the place of every row between where it was and where
--    it lands. That is bookkeeping, not a change to the bono, so the audit
--    trail ignores it like any other recomputed column.
drop trigger if exists trg_audit_packages on public.packages;
create trigger trg_audit_packages after insert or update or delete on public.packages
  for each row execute function public.fn_audit_log('package', 'position');

-- 4. Settings › Bonos is gated on billing_config (composables/useSettingsNavItems.ts),
--    so the order is too. Otherwise unchanged from
--    20261130100045_calendar_checkout_settings.sql.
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
