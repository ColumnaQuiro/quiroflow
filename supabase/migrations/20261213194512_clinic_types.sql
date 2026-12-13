-- What kind of clinic an account is: the third step of the sign-up, "What
-- kind of clinic is it?" (canvases AegJeeBE… "Tipo de clínica" and
-- XAQ97N63… "Alta y onboarding", board Tipo, approved 13 Dec 2026).
--
-- One column on accounts, an array because a clinic can be more than one
-- kind: physiotherapy and nutrition under one roof is common, and the canvas
-- decided "mark several, and everything any of them uses is switched on".
-- The keys are English and fixed; the words a clinic sees for each come from
-- utils/clinicTypes.ts.
--
-- NULL means "never asked": every account created before this step. Those
-- keep everything switched on, exactly as today -- the canvas's "the clinics
-- of today notice nothing". An empty array is not a valid answer (the step
-- cannot be passed without one), so it is refused rather than stored as a
-- second spelling of "not asked".
--
-- What the choice does at sign-up is done by the onboarding page, not here:
-- it loads the starting appointment types of the type chosen ("Primera
-- visita" and "Ajuste", or "Primera sesión" and "Sesión"...). The words used
-- across the app, and switching modules off, read this column in later
-- phases.
--
-- accounts_settings_permission is deliberately NOT given this column. A
-- column it does not list can only be changed by an owner, and the canvas
-- puts the clinic type in Settings › Clinic "for the owner only, like the
-- rest of the account's settings". The sign-up writes it as the owner, so
-- the guard lets it through.
--
-- No new table: no grant_data_api, two-factor, audit or merge_patients line
-- applies. accounts already carries its audit trigger.

alter table public.accounts add column clinic_types text[];

alter table public.accounts add constraint accounts_clinic_types_check check (
  clinic_types is null
  or (
    cardinality(clinic_types) > 0
    and clinic_types <@ array['chiropractic', 'physiotherapy', 'osteopathy', 'podiatry', 'psychology', 'nutrition', 'other']::text[]
  )
);

comment on column public.accounts.clinic_types is
  'What kind of clinic this is, from the sign-up (utils/clinicTypes.ts). NULL = never asked (accounts from before 13 Dec 2026): everything on.';
