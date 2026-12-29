-- Anonymising a record left part of the person in it. Found testing on
-- 29 Dec 2026, before any clinic had anonymised anybody: the reason written
-- beside a credit or a free bono, the care plan's name, the note on a moved
-- visit, the team's notes in the Inbox, the name on a redeemed gift voucher,
-- who recommended them, their Stripe customer, their video visits' rooms, and
-- the names of their files in the access log.
--
-- Not removed, on purpose: facturas, which are fiscal records.

-- From 20261008070424, letting the access log's detail be blanked too.
CREATE OR REPLACE FUNCTION public.audit_logs_are_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if TG_OP = 'DELETE' and not exists (select 1 from public.accounts a where a.id = OLD.account_id) then
    return OLD;
  end if;
  if TG_OP = 'UPDATE'
     and NEW.team_member_id is null
     and (to_jsonb(NEW) - 'team_member_id') = (to_jsonb(OLD) - 'team_member_id') then
    return NEW;
  end if;
  -- anonymize_patient, for the one patient it is anonymising: the content
  -- may be blanked, nothing else about the row may change.
  if TG_OP = 'UPDATE'
     and OLD.patient_id is not null
     and current_setting('quiroflow.anonymizing_patient', true) = OLD.patient_id::text
     and (to_jsonb(NEW) - 'snapshot' - 'changes' - 'summary' - 'detail') = (to_jsonb(OLD) - 'snapshot' - 'changes' - 'summary' - 'detail') then
    return NEW;
  end if;
  -- audit_logs_archive_commit, for rows of the account it is archiving,
  -- which it has just recorded as being in a file.
  if TG_OP = 'DELETE'
     and TG_TABLE_NAME = 'audit_logs'
     and current_setting('quiroflow.archiving_audit_for', true) = OLD.account_id::text then
    return OLD;
  end if;
  raise exception '% is append-only', TG_TABLE_NAME using errcode = 'insufficient_privilege';
end;
$function$;

-- From 20261228220000's version.
CREATE OR REPLACE FUNCTION public.anonymize_patient(p_patient_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if not public.mfa_satisfied() then
    raise exception 'Two-factor login is required' using errcode = '42501';
  end if;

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
  delete from patient_own_claims where patient_id = p_patient_id;
  v_files := coalesce(v_files, '{}') || coalesce((
    select array_agg(r.storage_path) from payment_receipts r join payments p on p.id = r.payment_id where p.patient_id = p_patient_id), '{}');
  delete from payment_receipts r using payments p where p.id = r.payment_id and p.patient_id = p_patient_id;
  delete from staff_tasks where patient_id = p_patient_id;
  -- Letters, own fields, policies, family links and the rest of what hangs on
  -- the patient go with the patients_*_on_anonymize triggers.
  delete from staff_notices where appointment_id = any(coalesce(v_appts, '{}'));
  delete from video_visits where appointment_id = any(coalesce(v_appts, '{}'));
  delete from patient_stripe_customers where patient_id = p_patient_id;
  update appointment_reschedules set note = null where appointment_id = any(coalesce(v_appts, '{}')) and note is not null;
  update booking_attribution set click_id = null where appointment_id = any(coalesce(v_appts, '{}')) and click_id is not null;
  update care_plans set name = 'Plan de cuidados', visit_markers = '[]'::jsonb, next_phases = '[]'::jsonb
  where patient_id = p_patient_id;

  -- The money stays, without the words somebody typed beside it.
  update account_credits set reason = null where patient_id = p_patient_id and reason is not null;
  update package_purchases set gift_reason = null where patient_id = p_patient_id and gift_reason is not null;
  -- A gift voucher they redeemed was made out to them. Its buyer is somebody
  -- else, and stays.
  update gift_vouchers g set to_name = 'Anonimizado', message = null, recipient_email = null, deliver_to = 'buyer'
  from payments p where p.id = g.redeemed_payment_id and p.patient_id = p_patient_id;

  -- What was said to and by them, and how to reach them.
  -- The team's notes in the Inbox hang on the conversation, not on the
  -- patient: read which ones were theirs before the messages go.
  delete from inbox_notes n using inbox_conversation_heads h
  where h.patient_id = p_patient_id and n.account_id = h.account_id and n.conversation_key = h.conversation_key;
  delete from patient_app_messages where patient_id = p_patient_id;
  delete from whatsapp_messages where patient_id = p_patient_id;
  delete from whatsapp_calendar_links where patient_id = p_patient_id or sent_to_patient_id = p_patient_id;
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
    referral_source = null, referred_by_patient_id = null, sms_consent_at = null, sms_consent_source = null,
    chief_complaint = null, diagnosis = null, red_flags = null, yellow_flags = null, goals = null,
    tags = '{}', user_id = null, has_phone = false, do_not_contact = true,
    marketing_channels = '{}', referral_code = null, status = 'inactive',
    retention_kept_until = null, retention_kept_reason = null,
    anonymized_at = now()
  where id = p_patient_id;

  -- The trail keeps who did what and when, not what the record said.
  update audit_logs
  set snapshot = null,
      changes = case when entity_type in ('payment', 'invoice', 'account_credit') then nullif(changes - 'reason', '{}'::jsonb) else null end,
      summary = case when entity_type in ('payment', 'invoice', 'account_credit') then summary else 'Datos anonimizados' end
  where patient_id = p_patient_id and account_id = v_patient.account_id
    and (snapshot is not null or changes is not null);

  -- Who opened the record and when stays; the name of the file does not.
  update patient_access_log set detail = null
  where patient_id = p_patient_id and account_id = v_patient.account_id and detail is not null;

  select full_name into v_actor_name from team_members where account_id = v_patient.account_id and user_id = auth.uid() and deleted_at is null limit 1;
  insert into audit_logs (account_id, entity_type, entity_id, action, summary, actor, actor_name, patient_id, team_member_id)
  values (v_patient.account_id, 'patient', p_patient_id, 'updated', 'Historia anonimizada por plazo de conservación cumplido', 'staff', v_actor_name, p_patient_id,
    (select id from team_members where account_id = v_patient.account_id and user_id = auth.uid() and deleted_at is null limit 1));

  -- Closed again at once: nothing later in the same transaction may blank anything.
  perform set_config('quiroflow.anonymizing_patient', '', true);
  return jsonb_build_object('files', coalesce(to_jsonb(v_files), '[]'::jsonb), 'photo', v_photo);
end;
$function$;
