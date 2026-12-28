-- The desk can now mark a visit "Quiere cambiar" by hand, and take the mark
-- off again. Two changes to the task that mark opens in Mi día
-- (20261014072728):
--
--   * It closes when the mark comes off -- the desk undid it, or the patient
--     confirmed after all. Until now only a move, a cancellation or a delete
--     closed it, so a mark made by mistake left its task behind.
--   * A person marking a visit whose time has already passed (they rang during
--     it, or the desk is closing the day) gets the task too. That visit no
--     longer holds the cash close, so without the task nothing would be left
--     to say it still needs a date. A patient's own late reply, which arrives
--     with nobody signed in, still opens none.
create or replace function public.appointment_change_request_task()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role uuid;
begin
  if tg_op = 'UPDATE'
     and (new.starts_at is distinct from old.starts_at
          or new.status is distinct from old.status
          or new.deleted_at is distinct from old.deleted_at
          or (old.confirmation_status = 'reschedule_requested'
              and new.confirmation_status is distinct from 'reschedule_requested')) then
    update staff_tasks set done_at = now() where appointment_id = new.id and done_at is null;
  end if;

  if new.confirmation_status = 'reschedule_requested'
     and (tg_op = 'INSERT' or old.confirmation_status is distinct from 'reschedule_requested')
     and new.status = 'booked'
     and new.deleted_at is null
     and (new.starts_at > now() or auth.uid() is not null)
     and not exists (select 1 from staff_tasks t where t.appointment_id = new.id and t.done_at is null) then
    v_role := inbox_task_role_id(new.account_id);
    if v_role is not null then
      insert into staff_tasks (account_id, role_id, patient_id, appointment_id, title, due_at)
      values (new.account_id, v_role, new.patient_id, new.id,
              change_request_task_title(new.starts_at, new.clinic_id),
              case when new.starts_at > now()
                   then least(new.starts_at, now() + interval '4 hours')
                   else now() + interval '4 hours' end);
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.appointment_change_request_task() from public, anon, authenticated;
