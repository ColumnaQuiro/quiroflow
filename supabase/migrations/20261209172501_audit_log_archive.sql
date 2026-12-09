-- The activity log moves what no one reads day to day out of the database
-- and into files, and keeps those files.
--
-- On 9 Dec 2026 audit_logs was 671 MB of a 1.6 GB database on a machine with
-- 1.9 GB of memory, and Supabase was warning about memory. 95% of it was
-- imports: every appointment, charge, patient and file an import wrote left a
-- "created" row holding a full copy of itself (Kulumna on 5 Nov, Castellón
-- on 6 Nov, Jerez on 16 Nov, Vilanova's 104,503 appointments on 24 Nov...).
-- 20261124105403_import_writes_skip_row_audit.sql stopped that for import
-- jobs; what they had already written stayed. The clinics' own day-to-day
-- trail is ~350 rows a day.
--
-- server/api/platform/audit-archive-cron.post.ts moves two kinds of row:
--
--   imported    a "created" row whose copy carries an external_reference,
--               i.e. a record some import brought in, once it is a week old;
--   retention   anything older than twelve months.
--
-- Each batch is written as gzipped JSON lines to the private `audit-archive`
-- bucket, read back and checked, and only then recorded here and deleted
-- from audit_logs -- in one transaction, by audit_logs_archive_commit. The
-- nightly Storage backup (.github/workflows/backup-storage.yml) copies the
-- bucket to S3 like every other, versioned and undeletable.
--
-- Owners download the files from Settings > Activity log. Nothing here makes
-- the trail editable: the only delete audit_logs accepts is the one that
-- function makes, for rows it has just seen recorded in a file.

-- -- Where the files live -------------------------------------------------------
-- <account_id>/<kind>/<first day>_<archive id>.jsonl.gz. Private; the server
-- writes with the service role. Owners read their own account's folder.
insert into storage.buckets (id, name, public)
values ('audit-archive', 'audit-archive', false)
on conflict (id) do nothing;

-- CASE, not AND: policies on storage.objects are tried against every
-- bucket's objects, and the order of an AND is the planner's to choose -- a
-- folder name from another bucket must never reach the ::uuid.
create policy "owners read their audit archive" on storage.objects
  for select using (
    case when bucket_id = 'audit-archive'
      then public.is_account_owner((storage.foldername(name))[1]::uuid) and (select public.mfa_satisfied())
      else false
    end
  );

-- -- What has been archived -----------------------------------------------------
create table public.audit_log_archives (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  kind text not null check (kind in ('imported', 'retention')),
  path text not null unique,
  row_count integer not null check (row_count > 0),
  first_at timestamptz not null,
  last_at timestamptz not null,
  -- The patients the file mentions: anonymising one of them has to reach
  -- the file too (audit_archives_needing_scrub).
  patient_ids uuid[] not null default '{}',
  -- When the file was last rewritten to blank an anonymised patient.
  scrubbed_at timestamptz,
  created_at timestamptz not null default now()
);

create index audit_log_archives_account_idx on public.audit_log_archives (account_id, first_at desc);
create index audit_log_archives_patients_idx on public.audit_log_archives using gin (patient_ids);

alter table public.audit_log_archives enable row level security;

-- Owners read; nobody writes through the API. The cron writes with the
-- service role, through audit_logs_archive_commit.
create policy "owners read audit_log_archives" on public.audit_log_archives
  for select using (public.is_account_owner(account_id));

select public.require_two_factor_on('public.audit_log_archives');
select public.grant_data_api('public.audit_log_archives');
revoke insert, update, delete on public.audit_log_archives from authenticated;

-- -- The one delete audit_logs accepts --------------------------------------------
-- Same function as before (20261008070424_audit_trail.sql, then
-- 20261017182107_record_retention.sql for anonymising), plus one way
-- through: a delete made inside audit_logs_archive_commit, for the account
-- it is archiving. The setting alone is not enough to delete anything --
-- clients have no delete on audit_logs, by grant or by policy -- it only
-- tells this trigger that the delete coming through is that function's.
create or replace function public.audit_logs_are_append_only()
returns trigger
language plpgsql
set search_path to ''
as $function$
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
     and (to_jsonb(NEW) - 'snapshot' - 'changes' - 'summary') = (to_jsonb(OLD) - 'snapshot' - 'changes' - 'summary') then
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

revoke execute on function public.audit_logs_are_append_only() from public, anon, authenticated;

-- -- The cron's three calls ---------------------------------------------------------

-- The next batch of one kind: up to p_limit whole rows of one account, oldest
-- first. Accounts are tried in turn on (account_id, created_at), so nothing
-- here reads the whole table at once.
create or replace function public.audit_logs_archive_batch(p_kind text, p_limit integer default 4000)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_account uuid;
  v_rows jsonb;
begin
  if p_kind not in ('imported', 'retention') then
    raise exception 'Unknown archive kind %', p_kind using errcode = 'invalid_parameter_value';
  end if;

  for v_account in select a.id from public.accounts a order by a.id loop
    select jsonb_agg(to_jsonb(l) order by l.created_at, l.id) into v_rows
    from (
      select * from public.audit_logs l
      where l.account_id = v_account
        and case p_kind
          when 'imported' then l.action = 'created'
            and l.entity_type <> 'import_job'
            and l.snapshot ->> 'external_reference' is not null
            and l.created_at < now() - interval '7 days'
          else l.created_at < now() - interval '12 months'
        end
      order by l.created_at, l.id
      limit greatest(1, least(p_limit, 10000))
    ) l;
    if v_rows is not null then
      return jsonb_build_object('account_id', v_account, 'rows', v_rows);
    end if;
  end loop;
  return null;
end;
$function$;

-- Records a file and deletes the rows in it, together or not at all. The
-- ids are the rows the server wrote AND read back; every one must still be
-- there, in this account, or nothing is recorded and nothing deleted.
create or replace function public.audit_logs_archive_commit(p_account_id uuid, p_kind text, p_path text, p_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_archive uuid;
  v_found integer;
  v_deleted integer;
begin
  if p_kind not in ('imported', 'retention') then
    raise exception 'Unknown archive kind %', p_kind using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(cardinality(p_ids), 0) = 0 then
    raise exception 'Nothing to archive' using errcode = 'invalid_parameter_value';
  end if;
  if p_path not like p_account_id::text || '/%' then
    raise exception 'Archive path % is outside the account''s folder', p_path using errcode = 'invalid_parameter_value';
  end if;

  select count(*) into v_found from public.audit_logs l where l.id = any (p_ids) and l.account_id = p_account_id;
  if v_found <> cardinality(p_ids) then
    raise exception 'Archive %: % of % rows are still there; nothing recorded or deleted', p_path, v_found, cardinality(p_ids)
      using errcode = 'data_exception';
  end if;

  insert into public.audit_log_archives (account_id, kind, path, row_count, first_at, last_at, patient_ids)
  select p_account_id, p_kind, p_path, count(*), min(l.created_at), max(l.created_at),
         coalesce(array_agg(distinct l.patient_id) filter (where l.patient_id is not null), '{}')
  from public.audit_logs l
  where l.id = any (p_ids) and l.account_id = p_account_id
  returning id into v_archive;

  perform set_config('quiroflow.archiving_audit_for', p_account_id::text, true);
  delete from public.audit_logs l where l.id = any (p_ids) and l.account_id = p_account_id;
  get diagnostics v_deleted = row_count;
  perform set_config('quiroflow.archiving_audit_for', '', true);

  if v_deleted <> v_found then
    raise exception 'Archive %: deleted % rows, expected %', p_path, v_deleted, v_found using errcode = 'data_exception';
  end if;
  return v_archive;
end;
$function$;

-- Files that mention a patient anonymised since the file was written (or
-- last rewritten), with every anonymised patient in them: blanking one again
-- changes nothing, so the server simply applies them all.
create or replace function public.audit_archives_needing_scrub(p_limit integer default 5)
returns table (id uuid, account_id uuid, path text, anonymized_patient_ids uuid[])
language sql
stable
security definer
set search_path to ''
as $function$
  select r.id, r.account_id, r.path,
         array(select p.id from public.patients p where p.id = any (r.patient_ids) and p.anonymized_at is not null)
  from public.audit_log_archives r
  where exists (
    select 1 from public.patients p
    where p.id = any (r.patient_ids)
      and p.anonymized_at > coalesce(r.scrubbed_at, r.created_at)
  )
  order by r.created_at
  limit greatest(1, least(p_limit, 50));
$function$;

revoke all on function public.audit_logs_archive_batch(text, integer) from public, anon, authenticated;
revoke all on function public.audit_logs_archive_commit(uuid, text, text, uuid[]) from public, anon, authenticated;
revoke all on function public.audit_archives_needing_scrub(integer) from public, anon, authenticated;
grant execute on function public.audit_logs_archive_batch(text, integer) to service_role;
grant execute on function public.audit_logs_archive_commit(uuid, text, text, uuid[]) to service_role;
grant execute on function public.audit_archives_needing_scrub(integer) to service_role;
