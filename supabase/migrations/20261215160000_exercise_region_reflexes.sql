-- Primitive-reflex exercises in the QuiroFlow catalogue
-- (utils/exerciseCatalog.ts): a zone of their own, 'reflexes', so the
-- library can filter by it and a clinic's copy keeps it.
--
-- Only the check on exercises.region changes: every value it allowed before
-- is still allowed.

alter table public.exercises
  drop constraint if exists exercises_region_check,
  add constraint exercises_region_check
    check (region is null or region in ('neck', 'shoulder', 'back', 'hip', 'leg', 'breathing', 'reflexes', 'sleep'));
