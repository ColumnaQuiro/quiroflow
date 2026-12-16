-- Mindbody imports run on the server like QuiroHiro's, PracticeHub's and
-- Quirocitas' (server/utils/importJobs.ts).
--
-- A job reads Mindbody's Public API v6 with QuiroFlow's developer key (from
-- the environment, NUXT_MINDBODY_API_KEY) and the clinic's site id and staff
-- login, saved in account_secrets as mindbody_site_id, mindbody_username and
-- mindbody_password, into import_snapshots; the steps then plan and write
-- from that copy in slices. No new table and no new column: only the source
-- each of the two tables accepts.

alter table public.import_jobs drop constraint import_jobs_source_check;
alter table public.import_jobs add constraint import_jobs_source_check
  check (source in ('quirocitas', 'practicehub', 'quirohiro', 'mindbody'));

alter table public.import_snapshots drop constraint import_snapshots_source_check;
alter table public.import_snapshots add constraint import_snapshots_source_check
  check (source in ('quirocitas', 'practicehub', 'quirohiro', 'mindbody'));
