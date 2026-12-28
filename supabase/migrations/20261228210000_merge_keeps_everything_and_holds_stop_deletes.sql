-- Merging two records of a patient lost things, or refused to merge at all;
-- and a record kept on purpose could still be deleted.
--
-- merge_patients is restated in full by whichever migration touches it next.
-- 20261109181443 started from a copy older than 20261106053857 and dropped the
-- family access block; a later one dropped the patient types the same way.
-- Since then a merge has taken a parent's access to their child, and the
-- person's types, with the duplicate, and reported success. Both blocks come
-- back here.
--
-- Patched in place, as 20261228131500 did, so that nothing else is restated
-- from a copy. A definition without the line expected stops the migration.
do $$
declare
  v_def text;
  v_old text;
begin
  select pg_get_functiondef('public.merge_patients(uuid, uuid)'::regprocedure) into v_def;

  -- Both records booked in the same class: one place per person
  -- (appointments_one_place_per_patient), so the merge was refused. The place
  -- given up is cancelled, not deleted, and never the one that was attended.
  v_old := 'update appointments set patient_id = p_survivor_id where patient_id = p_duplicate_id;';
  if position(v_old in v_def) = 0 then
    raise exception 'merge_patients no longer moves appointments the way this migration expects';
  end if;
  v_def := replace(v_def, v_old, $new$update appointments a set status = 'cancelled'
   where a.class_session_id is not null and a.status <> 'cancelled' and a.deleted_at is null
     and a.patient_id in (p_survivor_id, p_duplicate_id)
     and exists (
       select 1 from appointments o
        where o.class_session_id = a.class_session_id and o.status <> 'cancelled' and o.deleted_at is null
          and o.patient_id in (p_survivor_id, p_duplicate_id) and o.patient_id <> a.patient_id
          and case when (o.status = 'completed') = (a.status = 'completed') then o.patient_id = p_survivor_id
                   else o.status = 'completed' end);
  $new$ || v_old);

  -- The same for a place in the class's waiting list.
  v_old := 'update waitlist_entries set patient_id = p_survivor_id where patient_id = p_duplicate_id;';
  if position(v_old in v_def) = 0 then
    raise exception 'merge_patients no longer moves waitlist_entries the way this migration expects';
  end if;
  v_def := replace(v_def, v_old, $new$delete from waitlist_entries d
   where d.patient_id = p_duplicate_id and d.class_session_id is not null and d.status in ('waiting', 'offered')
     and exists (select 1 from waitlist_entries s where s.patient_id = p_survivor_id and s.class_session_id = d.class_session_id and s.status in ('waiting', 'offered'));
  $new$ || v_old);

  -- An article both opened in the library is recorded once per person
  -- (learn_sends_one_library_open).
  v_old := 'if to_regclass(''public.learn_sends'') is not null then';
  if position(v_old in v_def) = 0 then
    raise exception 'merge_patients no longer moves learn_sends the way this migration expects';
  end if;
  v_def := replace(v_def, v_old, $new$delete from learn_sends d
   where d.patient_id = p_duplicate_id and d.channel = 'library'
     and exists (select 1 from learn_sends s where s.patient_id = p_survivor_id and s.article_id = d.article_id and s.channel = 'library');
  $new$ || v_old);

  -- Patient types (patient_type_members, 20261109181443): the survivor has
  -- every type either record had. And the WhatsApp links to the calendar.
  v_old := 'update habit_checkins set patient_id = p_survivor_id where patient_id = p_duplicate_id;';
  if position(v_old in v_def) = 0 then
    raise exception 'merge_patients no longer moves habit_checkins the way this migration expects';
  end if;
  v_def := replace(v_def, v_old, $new$delete from patient_type_members d
   where d.patient_id = p_duplicate_id
     and exists (select 1 from patient_type_members s where s.patient_id = p_survivor_id and s.type_id = d.type_id);
  update patient_type_members set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('patient_type_members', v_count);
  update whatsapp_calendar_links set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update whatsapp_calendar_links set sent_to_patient_id = p_survivor_id where sent_to_patient_id = p_duplicate_id;
  $new$ || v_old);

  -- Columns added to patients after the field merge was written. Consent and
  -- pregnancy are each taken whole from one record, never mixed. A record kept
  -- past its retention period stays kept, for the longer of the two.
  v_old := 'app_push_opted_out     = s.app_push_opted_out or d.app_push_opted_out,';
  if position(v_old in v_def) = 0 then
    raise exception 'merge_patients no longer merges app_push_opted_out the way this migration expects';
  end if;
  v_def := replace(v_def, v_old, v_old || $new$
    sms_consent_at         = coalesce(s.sms_consent_at, d.sms_consent_at),
    sms_consent_source     = case when s.sms_consent_at is null then d.sms_consent_source else s.sms_consent_source end,
    pregnancy_due_date     = coalesce(s.pregnancy_due_date, d.pregnancy_due_date),
    pregnancy_multiples    = case when s.pregnancy_due_date is null then coalesce(d.pregnancy_multiples, s.pregnancy_multiples) else s.pregnancy_multiples end,
    pregnancy_notes        = case when s.pregnancy_due_date is null then coalesce(nullif(d.pregnancy_notes, ''), s.pregnancy_notes) else s.pregnancy_notes end,
    diagnosis_codes        = (select coalesce(array_agg(distinct x), '{}') from unnest(s.diagnosis_codes || d.diagnosis_codes) x),
    default_practitioner_name = coalesce(nullif(s.default_practitioner_name, ''), d.default_practitioner_name),
    bill_to_tutor          = s.bill_to_tutor or d.bill_to_tutor,
    invoice_reminders_paused = s.invoice_reminders_paused or d.invoice_reminders_paused,
    metadata               = d.metadata || s.metadata,
    retention_kept_until   = greatest(s.retention_kept_until, d.retention_kept_until),
    retention_kept_reason  = case when d.retention_kept_until is not null and (s.retention_kept_until is null or d.retention_kept_until > s.retention_kept_until)
                                  then d.retention_kept_reason else s.retention_kept_reason end,$new$);

  -- Who may act for whom in the app (patient_managers, 20261106053857), in
  -- both directions: never for themselves, and a pair the survivor already has
  -- stays as it is. After the field merge, because patient_managers_check
  -- reads the survivor's date of birth. A guardian link that lapsed at 16
  -- grants nothing, and that check would refuse to move it: it goes.
  v_old := 'if exists (select 1 from payments where patient_id = p_duplicate_id) then';
  if position(v_old in v_def) = 0 then
    raise exception 'merge_patients no longer guards payments the way this migration expects';
  end if;
  v_def := replace(v_def, v_old, $new$delete from patient_managers
   where (manager_patient_id = p_duplicate_id and patient_id = p_survivor_id)
      or (manager_patient_id = p_survivor_id and patient_id = p_duplicate_id);
  delete from patient_managers d
   where d.manager_patient_id = p_duplicate_id
     and exists (select 1 from patient_managers s where s.manager_patient_id = p_survivor_id and s.patient_id = d.patient_id);
  delete from patient_managers d
   where d.patient_id = p_duplicate_id
     and exists (select 1 from patient_managers s where s.patient_id = p_survivor_id and s.manager_patient_id = d.manager_patient_id);
  delete from patient_managers d using patients p
   where d.basis = 'guardian' and p_duplicate_id in (d.patient_id, d.manager_patient_id)
     and p.id = case when d.patient_id = p_duplicate_id then p_survivor_id else d.patient_id end
     and not patient_is_guardian_age(p.date_of_birth, p.is_minor);
  update patient_managers set manager_patient_id = p_survivor_id where manager_patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('patient_managers', v_count);
  update patient_managers set patient_id = p_survivor_id where patient_id = p_duplicate_id;

  -- The survivor holds it now, and patients_held_are_not_deleted would refuse
  -- the delete below.
  update patients set retention_kept_until = null, retention_kept_reason = null
   where id = p_duplicate_id and retention_kept_until is not null;

  $new$ || v_old);

  execute v_def;
end;
$$;

-- -- A record kept on purpose is not deleted ---------------------------------------
-- keep_patient_record stops a record being anonymised until a date an owner
-- chose (a claim, a request from a judge). Deleting it went through.
create or replace function public.patients_held_are_not_deleted()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  -- The whole clinic going takes its patients with it.
  if old.retention_kept_until >= current_date and exists (select 1 from public.accounts where id = old.account_id) then
    raise exception 'This record is being kept until %', old.retention_kept_until using errcode = 'check_violation';
  end if;
  return old;
end;
$$;
revoke execute on function public.patients_held_are_not_deleted() from public, anon, authenticated;

create trigger patients_held_are_not_deleted before delete on public.patients
  for each row when (old.retention_kept_until is not null)
  execute function public.patients_held_are_not_deleted();
