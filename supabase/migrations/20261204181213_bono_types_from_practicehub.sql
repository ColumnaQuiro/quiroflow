-- A bono type (Settings › Bonos) can say which PracticeHub package it came
-- from.
--
-- The PracticeHub import used to bring each patient's bono
-- (package_purchases) and never the clinic's bono types: a clinic moving over
-- arrived with hundreds of bonos in its patients' records and an empty
-- Settings › Bonos, so selling the same bono again meant typing it in, and
-- every imported bono stood alone with no type (package_id null), grouped by
-- name in the reports.
--
-- The import now makes one type per package PracticeHub still sells
-- (utils/practicehubImport/bonos.ts, planPracticeHubBonoTypes) and links the
-- imported bonos to it. This column is how a re-sync finds the type it made,
-- even after the clinic has renamed it here, instead of creating a second.
-- "PH-bono-type-<package id>"; null for a type made here.

alter table public.packages add column if not exists external_reference text;

create unique index if not exists packages_account_external_reference_key
  on public.packages (account_id, external_reference)
  where external_reference is not null;
