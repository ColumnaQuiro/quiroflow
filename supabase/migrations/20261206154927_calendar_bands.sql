-- "Franja": a named, coloured stretch painted on the diary as a background,
-- the way PracticeHub's availability shows "Special" in purple behind the
-- first visits and "Ajustes" in green behind the adjustments. Visits are
-- booked on top of it; it blocks nothing.
--
-- It is made from the same "Bloquear horario" dialog (drag on the agenda,
-- Tipo › Franja), but it is a table of its own rather than one more
-- availability_blocks.kind. Everything that decides whether a time is free
-- reads availability_blocks -- online booking, the receptionist, the public
-- API, waitlist offers, the clash checks, leave counts and the mobile app --
-- and every one of them would have to learn to skip a band. The app
-- releases already on phones cannot learn it, so a band stored there would
-- block booking on every one of them. Here none of them ever sees it.
--
-- Same shape and access as availability_blocks: a practitioner and/or a
-- room, or neither for the whole clinic; a colour; repeats expanded to one
-- row per day sharing a series_id. No patient_id, so merge_patients and
-- anonymize_patient are untouched; like availability_blocks, no audit
-- trigger.

create table public.calendar_bands (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  practitioner_id uuid references public.team_members(id) on delete cascade,
  room_id uuid references public.calendar_resources(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  -- What it is for, shown on it: "Especial", "Ajustes", "Charla".
  note text,
  color text,
  series_id uuid,
  created_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint calendar_bands_valid_range check (ends_at > starts_at),
  constraint calendar_bands_color_hex check (color is null or color ~ '^#[0-9a-f]{6}$')
);

create index calendar_bands_clinic_range_idx on public.calendar_bands (clinic_id, starts_at);
create index calendar_bands_series_idx on public.calendar_bands (series_id) where series_id is not null;
create index calendar_bands_practitioner_id_idx on public.calendar_bands (practitioner_id);
create index calendar_bands_room_id_idx on public.calendar_bands (room_id);
create index calendar_bands_created_by_idx on public.calendar_bands (created_by);
create index calendar_bands_account_id_idx on public.calendar_bands (account_id);

alter table public.calendar_bands enable row level security;

-- Whoever can see and block the calendar, as availability_blocks.
create policy "staff select calendar bands"
on public.calendar_bands for select
using (public.is_account_member(account_id) and public.permission_scope(account_id, 'calendar_scope') != 'none');

create policy "staff manage calendar bands"
on public.calendar_bands for all
using (public.is_account_member(account_id) and public.permission_scope(account_id, 'calendar_scope') != 'none')
with check (public.is_account_member(account_id) and public.permission_scope(account_id, 'calendar_scope') != 'none');

select public.require_two_factor_on('public.calendar_bands');
select public.grant_data_api('public.calendar_bands');
