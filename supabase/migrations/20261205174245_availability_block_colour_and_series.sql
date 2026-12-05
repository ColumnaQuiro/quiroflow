-- "Bloquear horario" gains what PracticeHub's "Create Availability" has: a
-- colour per block and repeat rules.
--
-- Colour: one of the swatches in utils/calendarPalette.ts (BLOCK_COLORS),
-- stored as lower-case #rrggbb like appointment_types.color and
-- team_members.color. Null is the striped grey every block had until now, so
-- existing blocks look exactly as they did.
--
-- Repeats are EXPANDED: a block repeated weekly until March is one row per
-- occurrence, all sharing a series_id. Nothing that reads availability_blocks
-- -- online booking, the receptionist, the public API, the clash checks, the
-- mobile calendar -- has to learn a recurrence rule, because every one of
-- them already asks "is there a row covering this time?". series_id is only
-- what lets the dialog edit or remove "toda la serie" at once.
--
-- No new table, so no grants, two-factor or read-only lines; no patient_id,
-- so merge_patients and anonymize_patient are untouched.

alter table public.availability_blocks
  add column if not exists color text,
  add column if not exists series_id uuid;

alter table public.availability_blocks
  drop constraint if exists availability_blocks_color_hex;
alter table public.availability_blocks
  add constraint availability_blocks_color_hex check (color is null or color ~ '^#[0-9a-f]{6}$');

create index if not exists availability_blocks_series_idx
  on public.availability_blocks (series_id)
  where series_id is not null;
