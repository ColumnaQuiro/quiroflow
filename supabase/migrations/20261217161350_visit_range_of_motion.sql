-- Range of motion: the chiropractor's cross (FLEX / EXT, SBL / SBR, RL / RR)
-- for one visit, marked in quarters from the centre (no movement) to the tip
-- (the normal range), with a circle where the movement hurts. Canvas
-- Fyh9H8Xf… ("Rango de movimiento"), decided 17 Dec 2026: a clinic-type
-- module like posture and squat, beside the note on My Day and compared in
-- Ficha › Progreso. One row per visit and zone:
--
--   region   'cx' | 'dx' | 'lx'  (cervical, thoracic, lumbar)
--   ranges   {"flex": 0.5, "ext": 1, "rl": 0.75, ...}  only what was marked
--   painful  {"rl"}                                     movements that hurt
--
-- Keyed by appointment like visit_listings, so the patient comes from the
-- visit and there is no patient_id here (merge_patients moves appointments,
-- which carries these). Access mirrors visit_listings: read with
-- visit_notes_access, change with visit_notes_edit, remove with
-- visit_notes_delete. Audited as part of the visit note.
create table public.visit_range_of_motion (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  region text not null default 'cx' check (region in ('cx', 'dx', 'lx')),
  ranges jsonb not null default '{}'::jsonb check (jsonb_typeof(ranges) = 'object'),
  painful text[] not null default '{}' check (painful <@ array['flex', 'ext', 'sbl', 'sbr', 'rl', 'rr']::text[]),
  updated_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (appointment_id, region)
);
create index visit_range_of_motion_account_id_idx on public.visit_range_of_motion (account_id);
create index visit_range_of_motion_updated_by_idx on public.visit_range_of_motion (updated_by);

alter table public.visit_range_of_motion enable row level security;

create policy "staff select visit_range_of_motion" on public.visit_range_of_motion for select
  using (public.is_account_member(account_id) and public.has_permission(account_id, 'visit_notes_access'));
create policy "staff insert visit_range_of_motion" on public.visit_range_of_motion for insert
  with check (public.is_account_member(account_id) and public.has_permission(account_id, 'visit_notes_access'));
create policy "staff update visit_range_of_motion" on public.visit_range_of_motion for update
  using (public.is_account_member(account_id) and public.has_permission(account_id, 'visit_notes_edit'))
  with check (public.is_account_member(account_id) and public.has_permission(account_id, 'visit_notes_edit'));
create policy "staff delete visit_range_of_motion" on public.visit_range_of_motion for delete
  using (public.is_account_member(account_id) and public.has_permission(account_id, 'visit_notes_delete'));

select public.require_two_factor_on('public.visit_range_of_motion');
select public.grant_data_api('public.visit_range_of_motion');

create trigger trg_audit_visit_range_of_motion
  after insert or update or delete on public.visit_range_of_motion
  for each row execute function public.fn_audit_log('visit_note');

-- The module can be switched off in Settings › Clinic type like the others
-- (utils/clinicTypes.ts CLINIC_MODULE_KEYS). Nobody has it in hidden_modules
-- yet, so it is on for every clinic until somebody switches it off.
alter table public.accounts drop constraint accounts_hidden_modules_check;
alter table public.accounts add constraint accounts_hidden_modules_check check (
  hidden_modules <@ array['pain', 'exercises', 'posture', 'listings', 'rom']::text[]
);

-- Anonymising a record removes its range of motion with its listings.
-- Restated from 20261211161402 with that one line added.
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
  delete from visit_range_of_motion where appointment_id = any(coalesce(v_appts, '{}'));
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
