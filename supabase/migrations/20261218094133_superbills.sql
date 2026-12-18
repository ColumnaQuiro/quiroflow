-- Superbills for clinics in the United States, and no facturas there.
--
-- A US patient who pays cash asks their insurer to reimburse them, and the
-- insurer wants an itemized statement: each visit with its CPT code, the
-- diagnosis codes (ICD-10) it treated, who rendered it with their NPI, and the
-- clinic's EIN. Nothing here stores a superbill: it is drawn from the visits,
-- their receipts and these settings whenever it is asked for
-- (server/utils/superbillData.ts), like the account statement.
--
-- 1. What a visit is billed as: a CPT code and units on its appointment type.
-- 2. Who rendered it: an individual NPI and credentials (DC, CACCP...) on each
--    team member.
-- 3. The account's own: a group NPI (optional), the place-of-service code, the
--    diagnosis codes a superbill starts from for an adult and for a child, and
--    whether one is emailed after each visit.
-- 4. The patient's own diagnosis codes, which win over the account's defaults.
-- 5. issue_factura() refuses for a US account: no Spanish facturas, nor their
--    VeriFactu records, for money taken in dollars. The app already stops
--    before calling it (utils/facturaRegion.ts); this is the floor under that.
--
-- No new table, so no grants, two-factor or audit lines: the columns join rows
-- that already have all three.

-- 1. ---------------------------------------------------------------------
alter table public.appointment_types
  add column if not exists cpt_code text,
  add column if not exists cpt_units smallint not null default 1;

alter table public.appointment_types
  drop constraint if exists appointment_types_cpt_code_check,
  add constraint appointment_types_cpt_code_check check (cpt_code is null or cpt_code ~ '^[0-9A-Z]{5}$'),
  drop constraint if exists appointment_types_cpt_units_check,
  add constraint appointment_types_cpt_units_check check (cpt_units between 1 and 99);

comment on column public.appointment_types.cpt_code is
  'CPT/HCPCS code printed on a superbill for a visit of this type (US). Null leaves the visit off the superbill.';

-- 2. ---------------------------------------------------------------------
alter table public.team_members
  add column if not exists npi text,
  add column if not exists credentials text;

alter table public.team_members
  drop constraint if exists team_members_npi_check,
  add constraint team_members_npi_check check (npi is null or npi ~ '^[0-9]{10}$');

comment on column public.team_members.npi is 'Individual NPI (US), printed as the rendering provider on a superbill.';
comment on column public.team_members.credentials is 'Letters after the name on a superbill, e.g. "DC, CACCP".';

-- guard_team_member_write lets any member edit another's row outside the
-- columns it lists. What a superbill certifies is not a personal preference:
-- your own, or someone with Settings › Superbills (billing_config).
create or replace function public.guard_team_member_billing_ids()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then
    return new;
  end if;
  if (new.npi, new.credentials) is distinct from (old.npi, old.credentials)
     and old.user_id is distinct from auth.uid()
     and not has_permission(old.account_id, 'billing_config') then
    raise exception 'Only someone with billing settings can change another team member''s NPI' using errcode = '42501';
  end if;
  return new;
end;
$function$;

revoke execute on function public.guard_team_member_billing_ids() from public, anon, authenticated;

drop trigger if exists guard_team_member_billing_ids on public.team_members;
create trigger guard_team_member_billing_ids
  before update of npi, credentials on public.team_members
  for each row execute function public.guard_team_member_billing_ids();

-- 3. ---------------------------------------------------------------------
alter table public.accounts
  add column if not exists superbill_group_npi text,
  add column if not exists superbill_place_of_service text not null default '11',
  add column if not exists superbill_diagnoses_adult text[] not null default '{}',
  add column if not exists superbill_diagnoses_child text[] not null default '{}',
  add column if not exists superbill_email_after_visit boolean not null default true;

alter table public.accounts
  drop constraint if exists accounts_superbill_group_npi_check,
  add constraint accounts_superbill_group_npi_check check (superbill_group_npi is null or superbill_group_npi ~ '^[0-9]{10}$'),
  drop constraint if exists accounts_superbill_place_of_service_check,
  add constraint accounts_superbill_place_of_service_check check (superbill_place_of_service ~ '^[0-9]{2}$');

-- The segmental-dysfunction codes a chiropractic visit is most often billed
-- under: cervical, thoracic and sacral for an adult, cervical for a child.
-- Every superbill shows them and they can be changed there, per patient, or
-- in Settings › Superbills.
update public.accounts
set superbill_diagnoses_adult = '{M99.01,M99.02,M99.04}',
    superbill_diagnoses_child = '{M99.01}'
where region = 'us'
  and superbill_diagnoses_adult = '{}' and superbill_diagnoses_child = '{}';

-- Settings › Superbills is gated on billing_config, so its columns are too.
-- Otherwise unchanged from 20261215163826_bono_sort_order.sql.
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

-- 4. ---------------------------------------------------------------------
alter table public.patients
  add column if not exists diagnosis_codes text[] not null default '{}';

comment on column public.patients.diagnosis_codes is
  'ICD-10 codes printed on this patient''s superbills (US). Empty: the account''s defaults for an adult or a child.';

-- anonymize_patient blanks the clinical columns one by one; this one is
-- clinical too. A trigger rather than another copy of that long function: it
-- fires on the update that sets anonymized_at, whoever runs it.
create or replace function public.patients_clear_diagnosis_codes_on_anonymize()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if new.anonymized_at is not null and old.anonymized_at is null then
    new.diagnosis_codes := '{}';
  end if;
  return new;
end;
$function$;

drop trigger if exists patients_clear_diagnosis_codes_on_anonymize on public.patients;
create trigger patients_clear_diagnosis_codes_on_anonymize
  before update of anonymized_at on public.patients
  for each row execute function public.patients_clear_diagnosis_codes_on_anonymize();

-- 5. ---------------------------------------------------------------------
-- Unchanged from 20261003135743_issue_factura_atomically.sql but for the
-- region check before a number is taken.
create or replace function public.issue_factura(
  p_account_id uuid,
  p_patient_id uuid,
  p_payment_id uuid,
  p_kind text,
  p_description text,
  p_amount_cents integer,
  p_tax_base_cents integer,
  p_tax_rate_bp integer,
  p_tax_amount_cents integer,
  p_tax_exemption_code text default null,
  p_rectifies_factura_id uuid default null
)
returns table (id uuid, number text)
language plpgsql
security invoker
set search_path to 'public'
as $function$
#variable_conflict use_column
declare
  v_number text;
begin
  if exists (select 1 from accounts a where a.id = p_account_id and a.region = 'us') then
    raise exception 'A clinic in the United States does not issue facturas' using errcode = '22023', detail = 'us_no_facturas';
  end if;

  v_number := next_factura_number(
    p_account_id,
    case when p_kind = 'rectificativa' then 'R' else 'F' end
  );

  return query
  insert into facturas as f (
    account_id, patient_id, payment_id, number, kind, description, amount_cents,
    tax_base_cents, tax_rate_bp, tax_amount_cents, tax_exemption_code,
    rectifies_factura_id
  ) values (
    p_account_id, p_patient_id, p_payment_id, v_number, p_kind, p_description, p_amount_cents,
    p_tax_base_cents, p_tax_rate_bp, p_tax_amount_cents, p_tax_exemption_code,
    p_rectifies_factura_id
  )
  returning f.id, f.number;
end;
$function$;
