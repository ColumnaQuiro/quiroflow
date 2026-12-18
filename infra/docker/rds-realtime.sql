-- What Realtime needs in RDS before it can start. Run as the RDS master user,
-- AFTER every dump-db restore and before the Realtime container starts:
--
--   psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -f infra/docker/rds-realtime.sql
--
-- then set the user's password from quiroflow/prod/app-env
-- (REALTIME_DB_PASSWORD) if it has none yet. Idempotent.
--
-- Realtime creates its tenant schema (`realtime`: subscription, list_changes,
-- apply_rls ...) on first start, the way it does on Supabase, and on Supabase
-- it does that as a superuser. On RDS nobody is one, so the 18 Dec 2026 dress
-- rehearsal found every step it takes refused in turn: creating
-- supabase_realtime_admin, granting it, setting log_min_messages in a function,
-- and granting to dashboard_user and supabase_admin, which do not exist here.
-- Until all of it was in place Realtime still started and still answered
-- broadcast channels, but postgres_changes -- which the Inbox and team chat
-- live on -- failed with `schema "realtime" does not exist`, 781 times an hour.
--
-- The realtime schema is not one dump-db restores (lib.mjs SCHEMAS), so a
-- later restore leaves it, and Realtime's record of its migrations, alone.

do $$
begin
  if not exists (select from pg_roles where rolname = 'realtime_admin') then
    create role realtime_admin login;
  end if;
  if not exists (select from pg_roles where rolname = 'supabase_realtime_admin') then
    create role supabase_realtime_admin nologin noinherit;
  end if;
  -- Stand-ins for two Supabase roles that Realtime's migrations grant to.
  -- They own nothing here. Marked as dump-db's placeholders, so that the next
  -- restore folds what Supabase's supabase_admin and dashboard_user owned
  -- into the master user and drops them, exactly as it does when they are
  -- absent, instead of handing those objects to a role that cannot log in.
  -- Running this file again after that restore puts them back.
  if not exists (select from pg_roles where rolname = 'supabase_admin') then
    create role supabase_admin nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'dashboard_user') then
    create role dashboard_user nologin;
  end if;
end $$;

comment on role supabase_admin is 'quiroflow aws-migration placeholder: dropped after the restore';
comment on role dashboard_user is 'quiroflow aws-migration placeholder: dropped after the restore';

-- Logical replication (rds.logical_replication=1 in the parameter group).
grant rds_replication to realtime_admin;
-- Its migrations create a role and alter it.
alter role realtime_admin createrole;
grant supabase_realtime_admin, supabase_admin, dashboard_user to realtime_admin with admin option;
grant anon, authenticated, service_role to realtime_admin;
grant anon, authenticated, service_role to supabase_realtime_admin;
-- list_changes() is created with `SET log_min_messages TO 'fatal'`.
grant set on parameter log_min_messages to realtime_admin;
-- The master user can then create schemas owned by it.
grant realtime_admin to postgres;
grant create on database postgres to realtime_admin;

-- _realtime holds its tenant table (DB_AFTER_CONNECT_QUERY in compose.yaml);
-- realtime is the tenant schema it migrates. Ecto does not create a schema,
-- so it must exist first.
create schema if not exists _realtime authorization realtime_admin;
create schema if not exists realtime authorization realtime_admin;
grant usage on schema realtime to anon, authenticated, service_role;
