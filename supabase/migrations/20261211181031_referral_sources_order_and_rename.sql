-- Settings › Ficha del paciente › Origen (canvas «Ajustes 6», 11 Dec 2026).
--
-- 1. The options of a patient's «Origen» are put in order by dragging them,
--    and that order is the order of the dropdown in Añadir paciente and on
--    the patient's record. Both sorted by name until now.
--
--    sort_order is nullable and has no default, so nothing already deployed
--    has to know about it: whatever inserts without it (the importers, an
--    older release) gets null, and every reader orders nulls last and then
--    by name -- which is exactly the old order for those rows. Existing rows
--    are numbered alphabetically per account, so no clinic sees its list
--    move on the day this ships.
--
-- 2. An option can be renamed. patients.referral_source holds the option's
--    NAME, not its id, so a rename has to carry everyone who has the old
--    name with it, or they would be left on a name the dropdown no longer
--    offers. rename_referral_source does both in one transaction.
--
-- Both functions are SECURITY INVOKER, like rewrite_patient_tags: the
-- referral_sources and patients RLS policies, two-factor,
-- read_only_while_unpaid and trg_audit_patients (one audit row per patient
-- whose source changed, under the person who renamed it) all apply unchanged.

alter table public.referral_sources add column if not exists sort_order integer;

update public.referral_sources r
set sort_order = o.n
from (
  select id, row_number() over (partition by account_id order by name, id) as n
  from public.referral_sources
) o
where o.id = r.id
  and r.sort_order is null;

-- The ids in the order they should be shown: each gets its position.
create or replace function public.reorder_referral_sources(p_ids uuid[])
returns void
language sql
security invoker
set search_path = ''
as $function$
  update public.referral_sources
  set sort_order = array_position(p_ids, id)
  where id = any(p_ids);
$function$;

revoke all on function public.reorder_referral_sources(uuid[]) from public, anon;
grant execute on function public.reorder_referral_sources(uuid[]) to authenticated, service_role;

-- Renames one option and moves every patient of its account who has the old
-- name onto the new one. Returns how many patients changed. A name another
-- option of the account already has is refused by the table's unique
-- (account_id, name), before any patient is touched.
create or replace function public.rename_referral_source(p_id uuid, p_name text)
returns integer
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_old text;
  v_account uuid;
  v_count integer;
begin
  if v_name is null then
    raise exception 'An option needs a name';
  end if;

  select name, account_id into v_old, v_account
  from public.referral_sources
  where id = p_id;
  if v_account is null then
    raise exception 'No such option' using errcode = 'P0002';
  end if;

  if (select auth.uid()) is not null
     and not (public.has_permission(v_account, 'settings_access') and public.has_permission(v_account, 'clinic_config')) then
    raise exception 'Your role cannot manage the Origen options' using errcode = '42501';
  end if;

  if v_old = v_name then
    return 0;
  end if;

  update public.referral_sources set name = v_name where id = p_id;

  with changed as (
    update public.patients p
    set referral_source = v_name
    where p.account_id = v_account
      and p.referral_source = v_old
    returning 1
  )
  select count(*)::integer into v_count from changed;

  return v_count;
end;
$function$;

revoke all on function public.rename_referral_source(uuid, text) from public, anon;
grant execute on function public.rename_referral_source(uuid, text) to authenticated, service_role;
