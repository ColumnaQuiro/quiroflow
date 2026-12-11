-- Developer API, second batch: metadata on patients and appointments, and
-- Idempotency-Key on the POST endpoints. Both are additive: nothing that runs
-- today reads or writes either.

-- ---------------------------------------------------------------------
-- 1. metadata
-- ---------------------------------------------------------------------

-- A small key/value map an integration keeps on a record of its own -- its CRM
-- id, the campaign that brought someone in -- so it does not need a lookup
-- table on its side keyed by our ids. QuiroFlow never reads it. Limits (keys,
-- lengths, string values only) are checked by the API (utils/apiContract.ts);
-- the constraint here only keeps the column an object, so no other writer can
-- turn it into something the API then fails to serialise.
alter table patients add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table appointments add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table patients add constraint patients_metadata_is_object check (jsonb_typeof(metadata) = 'object');
alter table appointments add constraint appointments_metadata_is_object check (jsonb_typeof(metadata) = 'object');

-- Webhooks publish what the API publishes (20261113140432): metadata too, so a
-- receiver can match a delivery to its own record without a second call.
-- Restated from that migration with 'metadata' added to both lists.
create or replace function public.webhook_public_fields(p_table text, p_row jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  from jsonb_each(p_row)
  where key = any (case p_table
    when 'patients' then array[
      'id', 'account_id', 'first_name', 'last_name', 'email', 'date_of_birth', 'gender', 'status',
      'clinic_id', 'default_practitioner_id', 'address', 'city', 'postal_code', 'country',
      'national_id', 'occupation', 'emergency_contact', 'referral_source', 'referred_by_patient_id',
      'tutor_patient_id', 'is_minor', 'do_not_contact', 'preferred_language', 'reminder_channel',
      'confirmation_channel', 'marketing_channels', 'tags', 'recall_status', 'recall_priority',
      'balance_cents', 'external_reference', 'metadata', 'created_at']
    when 'appointments' then array[
      'id', 'account_id', 'patient_id', 'clinic_id', 'practitioner_id', 'appointment_type_id',
      'room_id', 'starts_at', 'ends_at', 'status', 'note', 'source', 'rescheduled', 'checked_in_at',
      'confirmation_status', 'confirmation_sent_at', 'reminder_sent_at', 'external_reference',
      'metadata', 'created_at', 'deleted_at']
    when 'invoices' then array[
      'id', 'account_id', 'invoice_number', 'patient_id', 'appointment_id', 'status', 'total_cents',
      'is_refund', 'refunds_invoice_id', 'created_at']
    else array[]::text[]
  end)
$$;

revoke execute on function public.webhook_public_fields(text, jsonb) from public, anon, authenticated;

-- Anonymising a record clears metadata on the patient and on their visits:
-- an integration can put anything there, a name included. Restated from
-- 20261127110640 with those two lines added.
create or replace function public.anonymize_patient(p_patient_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_patient patients%rowtype;
  v_years int;
  v_last timestamptz;
  v_files text[];
  v_photo text;
  v_appts uuid[];
  v_posture text[];
  v_actor_name text;
begin
  select * into v_patient from patients where id = p_patient_id for update;
  if v_patient.id is null or not public.is_account_owner(v_patient.account_id) then
    raise exception 'Only an owner can anonymise a record' using errcode = 'insufficient_privilege';
  end if;
  if v_patient.anonymized_at is not null then
    raise exception 'This record is already anonymised' using errcode = 'check_violation';
  end if;
  select clinical_retention_years into v_years from accounts where id = v_patient.account_id;
  v_last := public.patient_last_activity(p_patient_id);
  if v_last >= now() - make_interval(years => v_years) then
    raise exception 'This record is still inside its retention period' using errcode = 'check_violation';
  end if;
  if v_patient.retention_kept_until is not null and v_patient.retention_kept_until >= current_date then
    raise exception 'This record is being kept until %', v_patient.retention_kept_until using errcode = 'check_violation';
  end if;

  perform set_config('quiroflow.anonymizing_patient', p_patient_id::text, true);

  select array_agg(id) into v_appts from appointments where patient_id = p_patient_id;
  select array_agg(storage_path) filter (where storage_path is not null) into v_files from patient_files where patient_id = p_patient_id;
  v_photo := v_patient.photo_storage_path;

  -- The clinical record.
  delete from visit_notes where appointment_id = any(coalesce(v_appts, '{}'));
  delete from visit_listings where appointment_id = any(coalesce(v_appts, '{}'));
  delete from visit_pain_scores where appointment_id = any(coalesce(v_appts, '{}'));
  delete from satisfaction_surveys where appointment_id = any(coalesce(v_appts, '{}'));
  update appointments set note = null where patient_id = p_patient_id and note is not null;
  -- What an integration attached through the API's metadata can name the
  -- person as well as anything typed into the note.
  update appointments set metadata = '{}'::jsonb where patient_id = p_patient_id and metadata <> '{}'::jsonb;
  delete from patient_files where patient_id = p_patient_id;
  delete from patient_docs where patient_id = p_patient_id;
  delete from patient_exercises where patient_id = p_patient_id;
  delete from patient_exercise_schedules where patient_id = p_patient_id;
  delete from patient_gocardless_mandates where patient_id = p_patient_id;
  delete from gocardless_billing_requests where patient_id = p_patient_id;
  if to_regclass('public.learn_sends') is not null then
    execute 'delete from public.learn_sends where patient_id = $1' using p_patient_id;
  end if;
  -- The practitioner's comment on a comparison is clinical too. Before the
  -- assessments, which would take these with them anyway (their foreign keys
  -- cascade): said outright, so it does not rest on that.
  delete from posture_comparisons where patient_id = p_patient_id;
  delete from blind_spot_tests where patient_id = p_patient_id;
  -- Posture photos are in storage too: their paths go back with the files.
  if to_regclass('public.posture_assessments') is not null then
    execute $q$select coalesce(array_agg(v.value ->> 'photo') filter (where v.value ->> 'photo' is not null), '{}')
      from public.posture_assessments pa, jsonb_each(pa.views) v where pa.patient_id = $1$q$
      into v_posture using p_patient_id;
    v_files := coalesce(v_files, '{}') || v_posture;
    execute 'delete from public.posture_assessments where patient_id = $1' using p_patient_id;
  end if;
  delete from staff_tasks where patient_id = p_patient_id;

  -- What was said to and by them, and how to reach them.
  delete from patient_app_messages where patient_id = p_patient_id;
  delete from whatsapp_messages where patient_id = p_patient_id;
  delete from email_messages where patient_id = p_patient_id;
  delete from contact_log where patient_id = p_patient_id;
  delete from patient_push_log where patient_id = p_patient_id;
  delete from patient_contact_numbers where patient_id = p_patient_id;
  delete from photo_upload_tokens where patient_id = p_patient_id;
  delete from waitlist_entries where patient_id = p_patient_id;
  delete from review_requests where patient_id = p_patient_id;
  delete from automation_sequence_runs where patient_id = p_patient_id;
  delete from automation_birthday_sends where patient_id = p_patient_id;
  delete from leads where patient_id = p_patient_id;

  -- The person. What stays is a nameless row the money and the visits hang on.
  update patients set
    first_name = 'Paciente',
    last_name = 'anonimizado',
    date_of_birth = null, email = null, occupation = null, emergency_contact = null,
    notes = null, sticky_note = null, address = null, postal_code = null, city = null, country = null,
    national_id = null, gender = null, external_reference = null, photo_storage_path = null,
    preferred_name = null,
    metadata = '{}'::jsonb,
    chief_complaint = null, diagnosis = null, red_flags = null, yellow_flags = null, goals = null,
    tags = '{}', user_id = null, has_phone = false, do_not_contact = true,
    marketing_channels = '{}', referral_code = null, status = 'inactive',
    retention_kept_until = null, retention_kept_reason = null,
    anonymized_at = now()
  where id = p_patient_id;

  -- The trail keeps who did what and when, not what the record said.
  update audit_logs
  set snapshot = null,
      changes = case when entity_type in ('payment', 'invoice', 'account_credit') then changes else null end,
      summary = case when entity_type in ('payment', 'invoice', 'account_credit') then summary else 'Datos anonimizados' end
  where patient_id = p_patient_id and account_id = v_patient.account_id
    and (snapshot is not null or changes is not null);

  select full_name into v_actor_name from team_members where account_id = v_patient.account_id and user_id = auth.uid() and deleted_at is null limit 1;
  insert into audit_logs (account_id, entity_type, entity_id, action, summary, actor, actor_name, patient_id, team_member_id)
  values (v_patient.account_id, 'patient', p_patient_id, 'updated', 'Historia anonimizada por plazo de conservación cumplido', 'staff', v_actor_name, p_patient_id,
    (select id from team_members where account_id = v_patient.account_id and user_id = auth.uid() and deleted_at is null limit 1));

  -- Closed again at once: nothing later in the same transaction may blank anything.
  perform set_config('quiroflow.anonymizing_patient', '', true);
  return jsonb_build_object('files', coalesce(to_jsonb(v_files), '[]'::jsonb), 'photo', v_photo);
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Idempotency keys
-- ---------------------------------------------------------------------

-- A POST sent with an Idempotency-Key header is done once per token and key.
-- The first request claims the key (status_code null while it runs); a retry
-- with the same key and body gets the stored answer back instead of creating
-- a second patient or a second booking; the same key with a different body is
-- refused. Keys last 24 hours: the API only honours rows younger than that,
-- and deletes a token's older ones as it claims new keys.
--
-- response holds what the API answered, which for a patient is the patient --
-- for one day, readable by the service role only, like api_request_logs.
create table if not exists public.api_idempotency_keys (
  token_id uuid not null references api_tokens(id) on delete cascade,
  key text not null check (char_length(key) between 1 and 255),
  account_id uuid not null references accounts(id) on delete cascade,
  method text not null,
  path text not null,
  request_hash text not null,
  status_code integer,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (token_id, key)
);

create index if not exists api_idempotency_keys_created_idx on public.api_idempotency_keys (token_id, created_at);

alter table public.api_idempotency_keys enable row level security;
select public.require_two_factor_on('public.api_idempotency_keys');
-- No policies: nothing but the service role (the API itself) reads it.
select public.grant_data_api('public.api_idempotency_keys');
