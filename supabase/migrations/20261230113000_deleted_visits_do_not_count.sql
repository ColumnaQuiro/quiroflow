-- A visit deleted from the calendar keeps its status and only gains deleted_at.
-- These three counted a completed visit that had since been deleted: the
-- dashboard's active patients and statistics, and the first-visit date the
-- data exports write.
create or replace function public.dashboard_active_patients(p_since timestamptz, p_practitioner_id uuid default null)
returns integer
language sql
stable
set search_path = public
as $$
  select count(distinct a.patient_id)::integer
  from appointments a
  where a.status = 'completed'
    and a.deleted_at is null
    and a.starts_at >= p_since
    and (p_practitioner_id is null or a.practitioner_id = p_practitioner_id);
$$;

create or replace function public.dashboard_visit_stats(p_from timestamptz, p_to timestamptz, p_practitioner_id uuid default null, p_clinic_id uuid default null)
returns jsonb
language sql
stable
set search_path = public
as $$
  with in_range as (
    select a.patient_id
    from appointments a
    where a.status = 'completed'
      and a.deleted_at is null
      and a.starts_at >= p_from and a.starts_at <= p_to
      and (p_practitioner_id is null or a.practitioner_id = p_practitioner_id)
      and (p_clinic_id is null or a.clinic_id = p_clinic_id)
  ),
  seen as (select distinct patient_id from in_range)
  select jsonb_build_object(
    'visits', (select count(*) from in_range),
    'patients', (select count(*) from seen),
    'returning', (
      select count(*) from seen s
      where exists (
        select 1 from appointments b
        where b.patient_id = s.patient_id
          and b.status = 'completed'
          and b.deleted_at is null
          and b.starts_at < p_from
          and (p_practitioner_id is null or b.practitioner_id = p_practitioner_id)
          and (p_clinic_id is null or b.clinic_id = p_clinic_id)
      )
    )
  );
$$;

create or replace function public.patient_first_visits()
returns table (patient_id uuid, first_visit_at timestamptz)
language sql
stable
set search_path = public
as $$
  select a.patient_id, min(a.starts_at)
  from appointments a
  where a.status = 'completed'
    and a.deleted_at is null
    and a.patient_id is not null
  group by a.patient_id
  order by a.patient_id
$$;
