-- Run on a new, empty RDS instance BEFORE pg_restore (README.md, "Full
-- disaster recovery"). A dump of one database carries no roles, and the
-- restore stops at the first object whose owner does not exist.
-- As the master user (postgres). No passwords here: see step 4 there.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator login noinherit;
create role supabase_auth_admin login noinherit createrole;
create role supabase_storage_admin login noinherit createrole;
create role realtime_admin login createrole;
create role supabase_realtime_admin nologin noinherit;
create role supabase_admin nologin;
create role dashboard_user nologin;

grant rds_replication to realtime_admin;
grant supabase_realtime_admin, supabase_admin, dashboard_user to realtime_admin with admin option;
grant anon, authenticated, service_role to authenticator, realtime_admin, supabase_realtime_admin;
grant authenticator to supabase_storage_admin;
-- ALTER ... OWNER TO needs the restoring user to be a member of the owner.
grant anon, authenticated, service_role, authenticator, supabase_auth_admin,
  supabase_storage_admin, realtime_admin, supabase_realtime_admin to postgres;
grant create on database postgres to realtime_admin;
