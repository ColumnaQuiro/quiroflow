-- A task added by hand from a patient's record (Resumen › Tareas, canvas
-- «Pacientes — lujo y simplicidad», 11 Dec 2026): "call to confirm the
-- report", "ask for the MRI". Until now only automations and the receptionist
-- made tasks, so staff_tasks had no insert policy and staff could only tick
-- their own off (20260926143012_automation_tasks_birthday_guard.sql).
--
-- A member of the clinic may add one for a patient of the same clinic,
-- assigned to a colleague or a role of that clinic. It is born open and
-- unattached to any automation: done_at, done_by, rule_id, run_id and the
-- receptionist fields stay empty, so a hand-made task cannot pass for one an
-- automation or the receptionist raised. Reading stays as it was -- assignees
-- only -- so a task for a colleague is theirs to see.

create or replace function public.can_add_staff_task(
  p_account_id uuid, p_patient_id uuid, p_team_member_id uuid, p_role_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
      select 1 from team_members me
      where me.account_id = p_account_id
        and me.user_id = (select auth.uid())
        and me.deleted_at is null
    )
    and p_patient_id is not null
    and exists (select 1 from patients p where p.id = p_patient_id and p.account_id = p_account_id)
    and (p_team_member_id is null or exists (
      select 1 from team_members tm where tm.id = p_team_member_id and tm.account_id = p_account_id and tm.deleted_at is null))
    and (p_role_id is null or exists (
      select 1 from account_roles r where r.id = p_role_id and r.account_id = p_account_id));
$$;

revoke execute on function public.can_add_staff_task(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.can_add_staff_task(uuid, uuid, uuid, uuid) to authenticated, service_role;

create policy "staff add patient tasks" on public.staff_tasks
  for insert to authenticated
  with check (
    public.can_add_staff_task(account_id, patient_id, team_member_id, role_id)
    and done_at is null
    and done_by is null
    and rule_id is null
    and run_id is null
    and lead_id is null
    and appointment_id is null
    and receptionist_handover = false
  );
