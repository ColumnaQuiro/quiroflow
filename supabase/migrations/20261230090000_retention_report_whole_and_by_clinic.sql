-- Reports -> Retention: every overdue plan, and one clinic when one is asked.
--
-- report_retention_rows() (20261111192300_dashboard_aggregates.sql) had three
-- faults:
--
--   * the overdue plans stopped at 200, and the page showed that as the total
--     ("200 plans overdue"). With a practitioner chosen it counted theirs
--     among those 200 only. The page still lists 50 at a time.
--   * choosing a clinic narrowed the visits and the care stops, but not the
--     plans nor the contacts of Win-back: both now follow the patient's clinic.
--     A contact also says whose patient it is, so Win-back can follow the
--     practitioner filter as the plans do.
--   * the visits were read without naming the account, leaving row-level
--     security to throw away every other clinic's one by one
--     (20261208071419_report_statistics_rows_by_account.sql, the same fix).
--
-- care_plan_continuity_alerts gains the patient's clinic_id, last, so the
-- report blocks can follow the clinic filter too. Nothing else in it changes
-- (re-created from 20261214133151).
create or replace view public.care_plan_continuity_alerts
  with (security_invoker = true)
as
select cf.patient_id,
       p.account_id,
       p.first_name,
       p.last_name,
       p.email,
       p.default_practitioner_id,
       p.preferred_language,
       cp.id as care_plan_id,
       cp.name as care_plan_name,
       cp.frequency_value,
       cp.frequency_unit,
       cp.total_visits,
       cf.last_completed_at as last_appointment_at,
       cf.completed_in_plan,
       cp.total_visits - cf.completed_in_plan as visits_remaining,
       cf.last_completed_at::date + g.gap_days as due_date,
       current_date - (cf.last_completed_at::date + g.gap_days) as days_overdue,
       cp.visits_per_period,
       p.clinic_id
from care_plan_visit_facts() cf
cross join lateral (select p1.* from patients p1 where p1.id = cf.patient_id offset 0) p
cross join lateral (select cp1.* from care_plans cp1 where cp1.id = cf.care_plan_id offset 0) cp
cross join lateral (
  select ceil((cp.frequency_value * case when cp.frequency_unit = 'month' then 30 else 7 end)::numeric / greatest(cp.visits_per_period, 1))::integer as gap_days
) g
where cf.last_completed_at is not null
  and not cf.has_future_appointment
  and (cf.last_completed_at::date + g.gap_days) < current_date
  and (cp.total_visits is null or (cp.total_visits - cf.completed_in_plan) > 0)
  and cp.ended_at is null
  and p.status = 'active'
  and not p.do_not_contact
  and not p.is_minor;

create or replace function public.report_retention_rows(p_clinic_id uuid default null)
returns jsonb
language plpgsql
stable
set search_path to 'public'
as $function$
declare
  v_visits jsonb;
  v_plans jsonb;
  v_contacts jsonb;
  v_stops jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(v)), '[]'::jsonb) into v_visits from (
    select patient_id, practitioner_id, starts_at, ends_at, status, created_at
    from appointments
    where account_id = any (array(select public.my_member_account_ids()))
      and deleted_at is null and patient_id is not null
      and (p_clinic_id is null or clinic_id = p_clinic_id)
    order by starts_at, id
  ) v;

  begin
    select coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb) into v_plans from (
      select patient_id, default_practitioner_id, first_name, last_name, care_plan_name, total_visits,
             completed_in_plan, last_appointment_at, days_overdue
      from care_plan_continuity_alerts
      where days_overdue > 0
        and (p_clinic_id is null or clinic_id = p_clinic_id)
      order by days_overdue desc, patient_id
    ) a;
  exception when others then
    v_plans := null;
  end;

  -- Reaching out, not appointment reminders: those carry the appointment.
  begin
    select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) into v_contacts from (
      select l.patient_id, l.created_at, p.default_practitioner_id
      from contact_log l
      left join patients p on p.id = l.patient_id
      where l.appointment_id is null
        and (p_clinic_id is null or p.clinic_id = p_clinic_id)
      order by l.created_at
    ) c;
  exception when others then
    v_contacts := null;
  end;

  begin
    select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) into v_stops from (
      select reason_id, practitioner_id, clinic_id, recorded_at
      from patient_care_stops
      order by recorded_at
    ) s;
  exception when others then
    v_stops := null;
  end;

  return jsonb_build_object('visits', v_visits, 'plans', v_plans, 'contacts', v_contacts, 'stops', v_stops);
end;
$function$;

revoke all on function public.report_retention_rows(uuid) from public, anon;
grant execute on function public.report_retention_rows(uuid) to authenticated, service_role;
