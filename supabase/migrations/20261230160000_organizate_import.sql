-- Organízate imports run on the server like Mindbody's, QuiroHiro's,
-- PracticeHub's and Quirocitas' (server/utils/importJobs.ts).
--
-- A job signs in to organizate.biz with the clinic's centre code and one of
-- its logins, saved in account_secrets as organizate_centre,
-- organizate_username and organizate_password, and reads its pages into
-- import_snapshots; the steps then plan and write from that copy in slices.
-- No new table and no new column: only the source each of the two tables
-- accepts.

alter table public.import_jobs drop constraint import_jobs_source_check;
alter table public.import_jobs add constraint import_jobs_source_check
  check (source in ('quirocitas', 'practicehub', 'quirohiro', 'mindbody', 'organizate'));

alter table public.import_snapshots drop constraint import_snapshots_source_check;
alter table public.import_snapshots add constraint import_snapshots_source_check
  check (source in ('quirocitas', 'practicehub', 'quirohiro', 'mindbody', 'organizate'));
