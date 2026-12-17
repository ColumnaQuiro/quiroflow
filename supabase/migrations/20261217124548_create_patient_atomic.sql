-- Creating a patient was two or three requests from the browser: the patient,
-- then their phone number, then the clinic's own fields (Settings › Patient
-- fields). Each could fail on its own, and every screen that does it -- New
-- patient, the calendar's "new patient" while booking, the Inbox's two
-- "create from this number", and New patient and the Inbox in the app -- had
-- its own paragraph for "the patient exists but the number did not save",
-- because by then a retry would have created them twice. A patient with no
-- number gets no confirmation and no reminder, and nothing on screen says so
-- for long.
--
-- create_patient does all of it in one statement, so it is all or nothing:
-- a refused number leaves no patient behind, and the form can simply be sent
-- again.
--
-- SECURITY INVOKER on purpose. It runs as the caller, so row-level security,
-- the two-factor policies, the read-only guard and the audit triggers apply
-- exactly as they did to the separate inserts: this is a transaction, not a
-- new permission. That is also why the id comes from here and the row is
-- never read back -- an 'own'-scope practitioner cannot SELECT, in the
-- inserting statement, a patient who only becomes theirs with that insert
-- (see components/patients/AddPatientModal.vue).
--
-- p_patient is a patients row as JSON. Only the keys it carries are written,
-- so every other column keeps its default; a key that is not a column fails
-- with "column ... does not exist" rather than being dropped.
-- p_phone is { country_code, number, is_whatsapp } (keys optional except
-- number); null or an empty number adds none. p_attributes is
-- [{ attribute_id, value, updated_by }].
create or replace function public.create_patient(
  p_patient jsonb,
  p_phone jsonb default null,
  p_attributes jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid := coalesce(nullif(p_patient->>'id', '')::uuid, gen_random_uuid());
  v_account uuid := nullif(p_patient->>'account_id', '')::uuid;
  v_patient jsonb := p_patient || jsonb_build_object('id', v_id);
  v_phone jsonb;
  v_columns text;
begin
  if v_account is null then
    raise exception 'create_patient: account_id is required' using errcode = '22023';
  end if;
  if coalesce(btrim(p_patient->>'first_name'), '') = '' then
    raise exception 'create_patient: first_name is required' using errcode = '22023';
  end if;

  select string_agg(quote_ident(k), ', ') into v_columns from jsonb_object_keys(v_patient) as k;
  execute format(
    'insert into public.patients (%1$s) select %1$s from jsonb_populate_record(null::public.patients, $1)',
    v_columns
  ) using v_patient;

  if p_phone is not null and coalesce(btrim(p_phone->>'number'), '') <> '' then
    -- Nulls dropped, so a missing country code or WhatsApp flag takes the
    -- column's own default rather than a copy of it here.
    v_phone := jsonb_strip_nulls(p_phone) || jsonb_build_object('account_id', v_account, 'patient_id', v_id, 'number', btrim(p_phone->>'number'));
    select string_agg(quote_ident(k), ', ') into v_columns from jsonb_object_keys(v_phone) as k;
    execute format(
      'insert into public.patient_contact_numbers (%1$s) select %1$s from jsonb_populate_record(null::public.patient_contact_numbers, $1)',
      v_columns
    ) using v_phone;
  end if;

  insert into public.patient_attribute_values (account_id, patient_id, attribute_id, value, updated_by)
  select v_account, v_id, (a->>'attribute_id')::uuid, a->>'value', nullif(a->>'updated_by', '')::uuid
  from jsonb_array_elements(coalesce(p_attributes, '[]'::jsonb)) as a;

  return v_id;
end
$$;

revoke all on function public.create_patient(jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.create_patient(jsonb, jsonb, jsonb) to authenticated, service_role;

comment on function public.create_patient(jsonb, jsonb, jsonb) is
  'A new patient with their phone number and clinic fields, in one transaction, as the caller (RLS applies). Returns the id.';
