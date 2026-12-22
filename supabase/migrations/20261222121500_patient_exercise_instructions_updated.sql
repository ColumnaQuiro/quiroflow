-- Editing a home exercise that is already assigned: the practitioner changes
-- its note ("hazlo de pie, no a cuatro patas") or its dose on the record, the
-- patient gets a push, and their card says "Actualizado" with the date.
--
-- Before this, the note could only be typed when assigning, so changing it
-- meant removing the exercise and assigning it again -- which lost the ticks,
-- because patient_exercise_logs hangs off the patient_exercises row.
--
-- instructions_updated_at is set here, by the database, only when what the
-- patient is told to do actually changes: the note or the dose. Ending it,
-- or anything else touching the row, leaves it alone. The push endpoint
-- (server/api/exercises/notify-updated.post.ts) reads it back and sends only
-- for a change made in the last few minutes, so a push cannot be raised for
-- an exercise nobody edited.

alter table public.patient_exercises add column instructions_updated_at timestamptz;

create or replace function public.patient_exercises_stamp_instructions()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.notes is distinct from old.notes
     or new.sets is distinct from old.sets
     or new.reps is distinct from old.reps
     or new.frequency is distinct from old.frequency
     or new.progressive is distinct from old.progressive then
    new.instructions_updated_at := now();
  else
    new.instructions_updated_at := old.instructions_updated_at;
  end if;
  return new;
end;
$$;

create trigger trg_patient_exercises_stamp_instructions
  before update on public.patient_exercises
  for each row execute function public.patient_exercises_stamp_instructions();
