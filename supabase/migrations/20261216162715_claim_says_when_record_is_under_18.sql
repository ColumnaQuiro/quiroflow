-- claim_patient_profile() says so when the only record with the email is
-- under 18.
--
-- Since 20261106053857_family_accounts.sql a login is never linked to a
-- minor's record, so that a parent signing up is not handed their child's.
-- Whether a record is a minor's is read from is_minor and from the date of
-- birth. That rule is right, but when it was the only thing standing between
-- a login and its record the refusal was the same as for an email nobody
-- has: 'No matching patient record found'. The app then told the patient
-- "your clinic doesn't have <email> on your record", the clinic checked the
-- email, found it exactly right, and had nowhere to go.
--
-- It happened to an adult whose year of birth had been typed as the current
-- year: a record ten months old by its date, with her email, refused. Now
-- the refusal names the reason, and the app asks the clinic to check the
-- date of birth -- or, when it really is a child's record, to give the
-- parent access from Familia.
--
-- Same signature, same rules for what is claimed. Only the error for "no
-- adult record, but a minor's has this email" is new. Older app releases read
-- any error they do not recognise as "unmatched", which is what they showed
-- before.

create or replace function public.claim_patient_profile(p_account_slug text default null)
returns table (patient_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_patient_id uuid;
  v_account_id uuid;
  v_match_count int;
  v_distinct_accounts int;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if exists (select 1 from patients where user_id = auth.uid()) then
    return query select id from patients where user_id = auth.uid();
    return;
  end if;

  select email into v_email from auth.users where id = auth.uid();
  if v_email is null then
    raise exception 'No email on account';
  end if;

  if p_account_slug is not null then
    select id into v_account_id from accounts where slug = lower(trim(p_account_slug));
    if v_account_id is null then
      raise exception 'Unknown clinic';
    end if;
  end if;

  -- Candidates: unclaimed, not anonymised, and an adult as far as the
  -- record says.
  select count(*), count(distinct c.account_id) into v_match_count, v_distinct_accounts
  from patients c
  where lower(c.email) = lower(v_email) and c.user_id is null and c.anonymized_at is null
    and not c.is_minor
    and (c.date_of_birth is null or c.date_of_birth <= (current_date - interval '18 years')::date)
    and (v_account_id is null or c.account_id = v_account_id);

  if v_match_count = 0 then
    -- No adult's record, but a minor's has the email: a child's record with
    -- the parent's email, or an adult whose date of birth is wrong. Either
    -- way the clinic can fix it, and the app says how.
    if exists (
      select 1 from patients c
      where lower(c.email) = lower(v_email) and c.user_id is null and c.anonymized_at is null
        and (v_account_id is null or c.account_id = v_account_id)
    ) then
      raise exception 'The record with this email is under 18 -- ask the clinic to check the date of birth';
    end if;
    raise exception 'No matching patient record found';
  elsif v_distinct_accounts > 1 then
    raise exception 'Multiple clinics match this email -- specify one';
  elsif v_match_count > 1 then
    raise exception 'Several patient records share this email -- ask the clinic to link your account';
  end if;

  select c.id into v_patient_id
  from patients c
  where lower(c.email) = lower(v_email) and c.user_id is null and c.anonymized_at is null
    and not c.is_minor
    and (c.date_of_birth is null or c.date_of_birth <= (current_date - interval '18 years')::date)
    and (v_account_id is null or c.account_id = v_account_id);

  update patients set user_id = auth.uid() where id = v_patient_id;

  return query select v_patient_id;
end;
$$;

revoke execute on function public.claim_patient_profile(text) from public;
revoke execute on function public.claim_patient_profile(text) from anon;
grant execute on function public.claim_patient_profile(text) to authenticated;
