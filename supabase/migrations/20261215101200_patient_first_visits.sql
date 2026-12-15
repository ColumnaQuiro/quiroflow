-- When each patient first came: the start of their earliest completed visit.
--
-- Informes › Exportar datos › Pacientes adds it as a column, and can filter
-- the export by it instead of by the date the record was created. The created
-- date says nothing about who is new for a clinic that imported its history:
-- one clinic's November showed 227 patients "created" that month, all of them
-- the import, against 7 who came for the first time.
--
-- Computed here because the browser cannot: one clinic holds 53,000
-- appointments. SECURITY INVOKER, so RLS scopes it to the appointments the
-- caller can already read. Ordered by patient so it pages with .range().
create or replace function public.patient_first_visits()
returns table (patient_id uuid, first_visit_at timestamptz)
language sql
stable
security invoker
set search_path = public
as $$
  select a.patient_id, min(a.starts_at)
  from appointments a
  where a.status = 'completed'
    and a.patient_id is not null
  group by a.patient_id
  order by a.patient_id
$$;

revoke all on function public.patient_first_visits() from public, anon;
grant execute on function public.patient_first_visits() to authenticated, service_role;
