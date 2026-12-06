-- "Bloquear horario" gets PracticeHub's "Type": what the blocked time is
-- for -- a block, a break, training or a meeting. The calendar shows the
-- type's name on a block that has no note ("Descanso" instead of
-- "Bloqueado"), and the colour still says nothing about it: the two are
-- chosen separately, as in PracticeHub.
--
-- Null reads as 'block', so every block written before this -- and every
-- writer that does not know the column (staff absences, public holidays,
-- the mobile app's "Bloquear horario") -- stays a plain block. Nothing that
-- decides whether a slot is free reads it: a break blocks booking exactly
-- as a block does.
--
-- No new table, so no grants, two-factor or read-only lines; availability_blocks
-- has no audit trigger, and no patient_id, so merge_patients and
-- anonymize_patient are untouched. Nothing is removed, so the code already
-- live keeps working against it.

alter table public.availability_blocks
  add column if not exists kind text;

alter table public.availability_blocks
  drop constraint if exists availability_blocks_kind_check;
alter table public.availability_blocks
  add constraint availability_blocks_kind_check check (kind is null or kind in ('block', 'break', 'training', 'meeting'));
