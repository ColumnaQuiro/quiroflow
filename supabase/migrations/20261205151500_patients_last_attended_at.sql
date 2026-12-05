-- The last visit each of several patients attended, for ordering the new-visit
-- panel's patient search: the patients who come most are the ones the front
-- desk is booking, so they go first instead of whoever sorts first by name.
--
-- Same rule as patient_last_attended_at (20261022171626): not cancelled, not
-- missed, not deleted, not in the future. Unlike that one this is SECURITY
-- INVOKER: it only orders a list the caller can already see, so row-level
-- security (and the two-factor policy with it) decides which visits count. An
-- 'own'-calendar practitioner's order follows the visits they can read, which
-- is fine for a sort.
create or replace function public.patients_last_attended_at(p_patient_ids uuid[])
returns table (patient_id uuid, last_attended timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select a.patient_id, max(a.starts_at)
  from public.appointments a
  where a.patient_id = any (p_patient_ids)
    and a.status not in ('cancelled', 'no_show')
    and a.deleted_at is null
    and a.starts_at <= now()
  group by a.patient_id;
$$;

revoke all on function public.patients_last_attended_at(uuid[]) from public, anon;
grant execute on function public.patients_last_attended_at(uuid[]) to authenticated, service_role;
