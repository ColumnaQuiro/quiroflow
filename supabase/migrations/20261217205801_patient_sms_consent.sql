-- A patient's agreement to receive appointment text messages (SMS).
--
-- US carriers only deliver texts from a toll-free number that has been
-- verified (Twilio toll-free verification), and the verification asks how
-- each recipient agreed. So the agreement is recorded per patient, with when
-- and where it was given, before QuiroFlow sends a single text:
--
--   booking  the box on the public booking page (pages/book/[slug].vue,
--            recorded by server/api/public-booking/book.post.ts)
--   form     a tick box on a patient form linked to "SMS consent"
--            (the trigger below)
--   desk     ticked by staff on the patient record, for consent given on
--            paper or in person
--
-- Unticking it on the record clears both columns. Nothing sends an SMS yet;
-- the sending, and STOP replies, come with the Twilio integration and will
-- read sms_consent_at.

alter table patients
  add column sms_consent_at timestamptz,
  add column sms_consent_source text
    constraint patients_sms_consent_source_check check (sms_consent_source in ('booking', 'form', 'desk'));

-- A completed patient form with a ticked box linked to "sms_consent" records
-- the agreement. A trigger rather than a branch in save_public_patient_doc so
-- that a form completed in the app, not only through its public link, counts
-- as well. The link is read from the stored blocks, then from the template
-- the document came from, exactly as save_public_patient_doc reads it
-- (20260914181550): staff-written data, never the caller's.
--
-- Only ever records: an unticked box on a later form leaves an earlier
-- agreement in place. Withdrawing is the record's checkbox, or STOP.
create or replace function public.patient_docs_record_sms_consent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agreed boolean;
begin
  if new.completed_at is null or new.patient_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.completed_at is not null then
    return new;
  end if;

  select exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(new.fields) = 'array' then new.fields else '[]'::jsonb end) f
    where f->>'type' = 'checkbox'
      and f->'value' = 'true'::jsonb
      and coalesce(
            f->>'patientField',
            (select tf->>'patientField'
               from doc_templates t
               cross join lateral jsonb_array_elements(t.fields) tf
              where t.id = new.template_id
                and tf->>'id' = f->>'id'
              limit 1)
          ) = 'sms_consent'
  ) into v_agreed;

  if v_agreed then
    update patients
       set sms_consent_at = now(),
           sms_consent_source = 'form'
     where id = new.patient_id
       and sms_consent_at is null;
  end if;
  return new;
end;
$$;

revoke execute on function public.patient_docs_record_sms_consent() from public, anon, authenticated;

create trigger trg_patient_docs_sms_consent
  after insert or update of completed_at on patient_docs
  for each row execute function public.patient_docs_record_sms_consent();
