-- Developer API: writing a clinic's history in (past receipts, their
-- payments, back-dated notes and files), for an integrator migrating a clinic
-- off its previous software over REST.
--
-- No new table and no new patient_id column: the API writes the same rows the
-- in-app importers write (invoices, payments, visit_notes, contact_log,
-- patient_files), marked the same way -- external_reference set -- so the
-- ledger, reports, reminders and automations treat them as imported. What is
-- new is `metadata` on those five tables, as patients and appointments got
-- in 20261211161402. Additive: nothing that runs today reads or writes it.
--
-- None of this touches facturas or factura_records. A migrated receipt is a
-- historical record; the VeriFactu chain is written only by issue_factura().

alter table invoices add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table payments add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table visit_notes add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table contact_log add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table patient_files add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table invoices add constraint invoices_metadata_is_object check (jsonb_typeof(metadata) = 'object');
alter table payments add constraint payments_metadata_is_object check (jsonb_typeof(metadata) = 'object');
alter table visit_notes add constraint visit_notes_metadata_is_object check (jsonb_typeof(metadata) = 'object');
alter table contact_log add constraint contact_log_metadata_is_object check (jsonb_typeof(metadata) = 'object');
alter table patient_files add constraint patient_files_metadata_is_object check (jsonb_typeof(metadata) = 'object');

-- An integration's metadata is not the clinic's money: a change to it alone
-- writes no audit row on a receipt or a payment. That is also what lets an
-- anonymisation clear it (below) without leaving the old values in the
-- `changes` the trail keeps for money rows. Restated from
-- 20261008070424_audit_trail.sql with 'metadata' as the ignored column.
drop trigger if exists trg_audit_invoices on invoices;
create trigger trg_audit_invoices after insert or update or delete on invoices
  for each row execute function public.fn_audit_log('invoice', 'metadata');
drop trigger if exists trg_audit_payments on payments;
create trigger trg_audit_payments after insert or update or delete on payments
  for each row execute function public.fn_audit_log('payment', 'metadata');

-- Anonymising a record clears the metadata on its receipts and payments, which
-- stay (the money outlives the person). Its notes, history and files are
-- deleted by anonymize_patient itself, metadata and all. A trigger on the
-- anonymisation rather than a restated anonymize_patient, as
-- patients_drop_managers_on_anonymize (20261106053857) does.
create or replace function public.patients_clear_money_metadata_on_anonymize()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.anonymized_at is null and new.anonymized_at is not null then
    update public.invoices set metadata = '{}'::jsonb where patient_id = new.id and metadata <> '{}'::jsonb;
    update public.payments set metadata = '{}'::jsonb where patient_id = new.id and metadata <> '{}'::jsonb;
  end if;
  return new;
end;
$$;

revoke all on function public.patients_clear_money_metadata_on_anonymize() from public, anon, authenticated;

drop trigger if exists patients_clear_money_metadata_on_anonymize on public.patients;
create trigger patients_clear_money_metadata_on_anonymize
  after update of anonymized_at on public.patients
  for each row execute function public.patients_clear_money_metadata_on_anonymize();
