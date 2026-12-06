-- When a visit was closed (status -> 'completed': charged, drawn from a bono,
-- or "Hecha, sin cobro"), for Informes > Flujo de pacientes.
--
-- Until 6 Dec 2026 the report measured the visit between the front desk's
-- stamps: arrival -> "En consulta" (flow_with_practitioner_at) -> "Pasa a
-- cobro" (flow_checkout_at). Those two steps are retired
-- (20261206170512_calendar_flow_arrival_only.sql): the arrival is a visit's
-- only step, as in PracticeHub, and what follows it is processing the visit.
-- So the report now measures arrival -> processed, and processed needs a time
-- of its own: nothing recorded when a visit was completed.
--
-- Set by a trigger, so every path that completes a visit (utils/completeVisit,
-- the staff app, the PracticeHub sync, undo_visit reopening one) is covered
-- without touching any of them, and the time is the database's, not a
-- device's clock:
-- - an update that moves status to 'completed' stamps now(), unless the same
--   update sets completed_at itself;
-- - an update that moves it away from 'completed' (undo_visit) clears it.
-- An insert is left as it comes: a visit created already completed is an
-- import or a backfill, whose real closing time nobody knows.
--
-- Nothing is backfilled for the same reason. Visits closed before this keep
-- contributing to the report through the stamps they have.
--
-- Additive only: the code live until the next release neither reads nor
-- writes the column.

alter table public.appointments
  add column if not exists completed_at timestamptz;

create or replace function public.appointments_stamp_completed_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    if new.completed_at is not distinct from old.completed_at then
      new.completed_at := now();
    end if;
  elsif new.status is distinct from 'completed' and old.status = 'completed' then
    new.completed_at := null;
  end if;
  return new;
end;
$$;
revoke all on function public.appointments_stamp_completed_at() from public, anon, authenticated;

drop trigger if exists appointments_stamp_completed_at on public.appointments;
create trigger appointments_stamp_completed_at
  before update of status on public.appointments
  for each row execute function public.appointments_stamp_completed_at();
