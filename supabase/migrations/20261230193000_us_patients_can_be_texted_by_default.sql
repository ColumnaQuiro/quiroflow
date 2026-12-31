-- In a US clinic a patient can be texted about their visits unless they say
-- otherwise. Until now nobody could be until a box was ticked one record at
-- a time, so a clinic that brought its patients from another program texted
-- none of them.
--
-- The patient gave the clinic their number; what goes to it is about their
-- own appointments, never advertising (/sms/<slug>/terms says both). STOP
-- outranks this, as it outranks a ticked box (sms_opt_outs).
--
-- Where it came from is recorded as what it is, never as an agreement the
-- patient gave:
--   import   the record was brought from another program
--   default  the clinic's team created the record
-- Somebody who books online is asked there, and a box left unticked is their
-- answer: those records are not touched. Nor are the ones the receptionist
-- makes, from a WhatsApp conversation.

alter table public.patients drop constraint patients_sms_consent_source_check;
alter table public.patients add constraint patients_sms_consent_source_check
  check (sms_consent_source in ('booking', 'form', 'desk', 'import', 'default'));

create or replace function public.patients_sms_default()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.sms_consent_at is not null
     or not exists (select 1 from public.accounts a where a.id = new.account_id and a.region = 'us') then
    return new;
  end if;
  if new.external_reference is not null then
    new.sms_consent_at := now();
    new.sms_consent_source := 'import';
  elsif auth.uid() is not null and public.is_account_member(new.account_id) then
    new.sms_consent_at := now();
    new.sms_consent_source := 'default';
  end if;
  return new;
end;
$$;
revoke execute on function public.patients_sms_default() from public, anon, authenticated;

-- Only on insert: unticking the box on a record is final, also when the same
-- file is imported again.
create trigger patients_sms_default before insert on public.patients
  for each row execute function public.patients_sms_default();

-- The patients already there, by the same rule.
update public.patients p
   set sms_consent_at = now(),
       sms_consent_source = case when p.external_reference is not null then 'import' else 'default' end
  from public.accounts a
 where a.id = p.account_id
   and a.region = 'us'
   and p.sms_consent_at is null
   and p.anonymized_at is null
   and (p.external_reference is not null
        or not exists (select 1 from public.appointments ap where ap.patient_id = p.id and ap.source = 'online'));
