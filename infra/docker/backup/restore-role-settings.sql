-- Run AFTER pg_restore (README.md, "Full disaster recovery"). Settings made
-- with ALTER ROLE ... SET are not in a dump, and the stack depends on them:
-- without its search_path GoTrue looks for its tables in public and stops,
-- and without the timeouts a slow API query runs for ever.
-- To check them against a live database: select rolname, rolconfig from pg_roles.
alter role anon set statement_timeout = '3s';
alter role authenticated set statement_timeout = '8s';
alter role authenticator set statement_timeout = '8s';
alter role authenticator set lock_timeout = '8s';
alter role supabase_auth_admin set idle_in_transaction_session_timeout = '60000';
alter role supabase_auth_admin set search_path = auth;
alter role supabase_storage_admin set search_path = storage;
alter role postgres set search_path = "$user", public, extensions;
-- Realtime sets this for its own sessions.
grant set on parameter log_min_messages to realtime_admin;
