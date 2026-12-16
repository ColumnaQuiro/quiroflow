-- Every clinic has one fixed «Origen» that means "another patient sent them",
-- and choosing it is what asks WHICH patient (patients.referred_by_patient_id,
-- the list behind Informes › Recomendaciones).
--
-- Until now that question appeared only for an option whose NAME was on a
-- list in utils/referralSource.ts ("Patient", "Paciente", "Referido"...). Each
-- clinic names its options freely, so the ones that had a patient option
-- mostly had it under a name the list did not know ("Otro paciente",
-- "referido por un paciente de la consulta"), and the clinics created after
-- 0095 seeded "Patient" had no options at all. Either way there was no way to
-- say who recommended someone, and nobody ever appeared in the report.
--
-- So the option is a flag, not a name: is_patient_referral marks it, one per
-- account. It can be renamed and moved like any other, but it cannot be
-- switched off or deleted from the app, because then the question goes too.
--
-- patients.referral_source still holds the option's NAME (rename_referral_source
-- carries patients along), so the app asks "which patient" when the patient's
-- source equals the flagged option's name.

alter table public.referral_sources
  add column if not exists is_patient_referral boolean not null default false;

create unique index if not exists referral_sources_one_patient_referral
  on public.referral_sources (account_id) where is_patient_referral;

-- The same reading as normalise() in utils/referralSource.ts: no case, no
-- accents, single spaces.
create or replace function public.referral_source_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    lower(translate(btrim(coalesce(p_name, '')), 'ÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑÇáàäâéèëêíìïîóòöôúùüûñç', 'AAAAEEEEIIIIOOOOUUUUNCaaaaeeeeiiiioooouuuunc')),
    '\s+', ' ', 'g'
  );
$$;

-- Whether an existing option already means "a patient sent them": a name the
-- app already recognised, or one that says patient in it.
create or replace function public.referral_source_means_patient(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select public.referral_source_key(p_name) in (
           'patient', 'paciente', 'referral', 'referred', 'referido', 'referida',
           'referido por paciente', 'recommendation', 'recomendacion',
           'recomendacion de paciente', 'word of mouth', 'boca a boca')
      or public.referral_source_key(p_name) like '%pacient%'
      or public.referral_source_key(p_name) like '%patient%';
$$;

-- Flags the account's patient option: an existing one that means it if there
-- is one (switched back on if it was off), else a new «Paciente» («Patient»
-- for an English-speaking country) at the top of the list.
create or replace function public.ensure_patient_referral_source(p_account_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text;
begin
  if exists (select 1 from public.referral_sources where account_id = p_account_id and is_patient_referral) then
    return;
  end if;

  select id into v_id
  from public.referral_sources
  where account_id = p_account_id
    and public.referral_source_means_patient(name)
  order by
    -- "Patient" over "Referral" when a clinic has both.
    (public.referral_source_key(name) like '%pacient%' or public.referral_source_key(name) like '%patient%') desc,
    (status = 'active') desc,
    sort_order nulls last,
    name
  limit 1;

  if v_id is not null then
    update public.referral_sources set is_patient_referral = true, status = 'active' where id = v_id;
    return;
  end if;

  select case when default_phone_country in ('GB', 'US', 'IE', 'AU', 'CA', 'NZ') then 'Patient' else 'Paciente' end
  into v_name
  from public.accounts where id = p_account_id;

  insert into public.referral_sources (account_id, name, status, is_patient_referral, sort_order)
  values (
    p_account_id,
    coalesce(v_name, 'Paciente'),
    'active',
    true,
    (select coalesce(min(sort_order), 1) - 1 from public.referral_sources where account_id = p_account_id)
  )
  on conflict (account_id, name) do update set is_patient_referral = true, status = 'active';
end;
$$;
revoke all on function public.ensure_patient_referral_source(uuid) from public, anon, authenticated;

select public.ensure_patient_referral_source(id) from public.accounts;

-- A trigger rather than an edit to create_account_with_owner: signup is not
-- the only thing that makes an account (same reasoning as care_stop_reasons).
create or replace function public.ensure_patient_referral_source_for_new_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.ensure_patient_referral_source(new.id);
  return new;
end;
$$;
create trigger accounts_ensure_patient_referral_source
  after insert on public.accounts
  for each row execute function public.ensure_patient_referral_source_for_new_account();

-- Staff cannot switch the option off, unflag it or delete it. The service
-- role (no auth.uid()) can, which is also what lets an account's own delete
-- cascade through it.
create or replace function public.referral_sources_keep_patient_option()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not old.is_patient_referral then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    raise exception 'The patient option of Origen cannot be deleted'
      using errcode = '42501', hint = 'patient_referral_fixed';
  end if;
  if not new.is_patient_referral or new.status <> 'active' then
    raise exception 'The patient option of Origen cannot be switched off'
      using errcode = '42501', hint = 'patient_referral_fixed';
  end if;
  return new;
end;
$$;
create trigger referral_sources_keep_patient_option
  before update or delete on public.referral_sources
  for each row execute function public.referral_sources_keep_patient_option();
