-- Developer API: GET /api/public/v1/deleted, the feed an integration that
-- syncs reads to learn what to remove on its side.
--
-- Why a table of its own rather than audit_logs: a deletion here takes two
-- shapes. A patient row is DELETEd (the Delete dialog, a merge removing its
-- duplicate, the receptionist cleaning up a person it made by mistake), and
-- takes its appointments with it by cascade. An appointment is usually
-- soft-deleted instead -- deleted_at is set from the calendar or by an
-- importer -- which audit_logs records as an ordinary update. Reading both out
-- of audit_logs by account and time means unpacking jsonb on a table that
-- grows with every change the clinic makes; a tombstone per record is one
-- index range scan, and holds nothing but ids.
--
-- Cancelling is not deleting: a cancelled appointment stays in GET
-- /appointments with status 'cancelled' and does not appear here.

create table if not exists public.api_deleted_records (
  resource_type text not null check (resource_type in ('patient', 'appointment')),
  resource_id uuid not null,
  account_id uuid not null references accounts(id) on delete cascade,
  deleted_at timestamptz not null default now(),
  primary key (resource_type, resource_id)
);

create index if not exists api_deleted_records_account_idx
  on public.api_deleted_records (account_id, deleted_at, resource_id);

alter table public.api_deleted_records enable row level security;
select public.require_two_factor_on('public.api_deleted_records');
-- No policies: nothing but the service role (the API itself) reads it.
select public.grant_data_api('public.api_deleted_records');

-- resource_id may be a patient's id, but it is not a reference to one (the row
-- it names is gone, so it cannot be) and it is all this table holds about
-- them: there is nothing for merge_patients to move or anonymize_patient to
-- clear. A merge is recorded here by the same trigger as any other delete --
-- the duplicate no longer exists, and an integration should drop it.

-- SECURITY DEFINER because the deletes that fill it are made by staff
-- sessions, and the table has no insert policy for them. Nothing here reads
-- what the caller could not already see: it only writes the id they deleted.
create or replace function public.record_api_deletion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text := case tg_table_name when 'patients' then 'patient' else 'appointment' end;
begin
  if tg_op = 'UPDATE' then
    -- appointments only: deleted_at set, or set back to null by an undo.
    if new.deleted_at is null then
      delete from public.api_deleted_records where resource_type = v_type and resource_id = new.id;
      return null;
    end if;
    insert into public.api_deleted_records (resource_type, resource_id, account_id)
    values (v_type, new.id, new.account_id)
    on conflict (resource_type, resource_id) do nothing;
    return null;
  end if;

  -- A delete cascading from the account itself leaves nothing to tell anyone,
  -- and inserting a row that points at the account being removed would fail
  -- that delete on the foreign key.
  if not exists (select 1 from public.accounts where id = old.account_id) then
    return null;
  end if;
  -- An appointment soft-deleted earlier keeps the time it was first deleted.
  insert into public.api_deleted_records (resource_type, resource_id, account_id)
  values (v_type, old.id, old.account_id)
  on conflict (resource_type, resource_id) do nothing;
  return null;
end;
$$;

revoke all on function public.record_api_deletion() from public, anon, authenticated;

drop trigger if exists trg_api_deleted_patients on patients;
create trigger trg_api_deleted_patients
  after delete on patients
  for each row execute function public.record_api_deletion();

drop trigger if exists trg_api_deleted_appointments on appointments;
create trigger trg_api_deleted_appointments
  after delete on appointments
  for each row execute function public.record_api_deletion();

drop trigger if exists trg_api_deleted_appointments_soft on appointments;
create trigger trg_api_deleted_appointments_soft
  after update of deleted_at on appointments
  for each row
  when (old.deleted_at is distinct from new.deleted_at)
  execute function public.record_api_deletion();

-- What was deleted before this migration, as far as it can be known: every
-- soft-deleted appointment at its own deleted_at, and every patient or
-- appointment the audit trail saw deleted and that is still gone. So an
-- integration asking for ?since= a date before today is not told "nothing".
insert into public.api_deleted_records (resource_type, resource_id, account_id, deleted_at)
select 'appointment', a.id, a.account_id, a.deleted_at
from appointments a
where a.deleted_at is not null
on conflict (resource_type, resource_id) do nothing;

insert into public.api_deleted_records (resource_type, resource_id, account_id, deleted_at)
select distinct on (l.entity_type, l.entity_id) l.entity_type, l.entity_id, l.account_id, l.created_at
from audit_logs l
where l.action = 'deleted'
  and l.entity_type in ('patient', 'appointment')
  and not exists (select 1 from patients p where l.entity_type = 'patient' and p.id = l.entity_id)
  and not exists (select 1 from appointments a where l.entity_type = 'appointment' and a.id = l.entity_id)
  and exists (select 1 from accounts ac where ac.id = l.account_id)
order by l.entity_type, l.entity_id, l.created_at
on conflict (resource_type, resource_id) do nothing;
