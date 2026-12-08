-- Reports -> Statistics read every clinic's appointments to return one
-- clinic's.
--
-- report_statistics_rows() (20261111192300_dashboard_aggregates.sql) had no
-- account in its WHERE: which rows came back was left to row-level security
-- alone. RLS answers that per row, after the rows are read, and the staff
-- policy is OR'd with the patients' own one, so the planner had nothing to
-- narrow the read with. `order by id` then walked appointments_pkey across
-- every clinic in the database -- the shape 20261123153715_appointment_hot_paths
-- describes for the importers -- and the report took ~940 ms in production
-- for one clinic's rows.
--
-- Naming the caller's accounts puts the read on appointments_account_id_id_idx
-- (account_id, id), which is also the order the report wants. It can only
-- narrow: RLS still applies on top, so a practitioner limited to their own
-- patients sees what they saw before. Same signature and the same jsonb, so
-- nothing that calls it changes.
create or replace function public.report_statistics_rows()
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  select jsonb_build_object(
    'appointments', coalesce((
      select jsonb_agg(to_jsonb(a)) from (
        select patient_id, starts_at, status, appointment_type_id, practitioner_id, clinic_id
        from appointments
        where account_id = any (array(select public.my_member_account_ids()))
          and deleted_at is null
        order by id
      ) a
    ), '[]'::jsonb),
    'appointment_types', coalesce((
      select jsonb_agg(to_jsonb(t)) from (
        select id, name, stage from appointment_types
        where account_id = any (array(select public.my_member_account_ids()))
      ) t
    ), '[]'::jsonb)
  );
$function$;

revoke all on function public.report_statistics_rows() from public, anon;
grant execute on function public.report_statistics_rows() to authenticated, service_role;
