-- Two background jobs that did far more work than their answer needed.
-- Measured on production, 29 Dec 2026. Neither changes what comes back.

-- ---------------------------------------------------------------------
-- 1. Which audit archives still name an anonymised patient
-- ---------------------------------------------------------------------
-- For every archive it looked up every patient in it (83,842 pages, 102 ms),
-- all day long, and grew with each new archive. Almost nobody is anonymised,
-- so start from those few people instead: 2,995 pages, 18 ms.
create or replace function public.audit_archives_needing_scrub(p_limit integer default 5)
returns table (id uuid, account_id uuid, path text, anonymized_patient_ids uuid[])
language sql
stable
security definer
set search_path to ''
as $function$
  with anonymised as materialized (
    select p.id, p.anonymized_at from public.patients p where p.anonymized_at is not null
  )
  select r.id, r.account_id, r.path,
         array(select a.id from anonymised a where a.id = any (r.patient_ids))
  from public.audit_log_archives r
  where exists (
    select 1 from anonymised a
    where a.id = any (r.patient_ids)
      and a.anonymized_at > coalesce(r.scrubbed_at, r.created_at)
  )
  order by r.created_at
  limit greatest(1, least(p_limit, 50));
$function$;

revoke all on function public.audit_archives_needing_scrub(integer) from public, anon, authenticated;
grant execute on function public.audit_archives_needing_scrub(integer) to service_role;

-- ---------------------------------------------------------------------
-- 2. The outbox without the unpaid-account guard
-- ---------------------------------------------------------------------
-- claim_http_outbox runs every second, and its five statements each fired
-- read_only_while_unpaid, which was 76% of its time. The guard refuses staff
-- of an unpaid clinic, and staff never write here: both tables have row
-- security on and no policy that lets anyone in, so only security-definer
-- functions and the service role reach them. What puts a row in the outbox
-- (a visit, a message) is a write to a table that keeps its own guard.
create or replace function public.read_only_guard_on(target regclass)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_schema text;
  v_name text;
begin
  select n.nspname, c.relname into v_schema, v_name
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.oid = target;

  if v_schema is distinct from 'public' then
    return;
  end if;

  if v_name = any (array[
    -- What a read leaves behind.
    'patient_access_log', 'audit_logs', 'auth_events', 'app_opens',
    'api_request_logs', 'api_rate_limits', 'public_rate_limits', 'ai_usage',
    'inbox_reads', 'staff_notices', 'team_message_reads', 'whatsapp_conversation_reads',
    -- The person's own preferences and devices.
    'team_members', 'device_push_tokens', 'home_widget_tokens',
    'staff_push_preferences', 'wallet_registrations',
    -- Talking to colleagues, and to us.
    'team_messages', 'support_conversations', 'support_messages',
    'help_assistant_messages',
    -- Platform bookkeeping, written by the service role anyway.
    'subscriptions', 'email_daily_usage', 'email_bulk_usage',
    'platform_status', 'webhook_deliveries', 'learn_sends',
    -- The outbox: only definer functions and the service role reach it.
    'http_outbox', 'http_outbox_worker'
  ]) then
    return;
  end if;

  execute format('drop trigger if exists read_only_while_unpaid on %s', target);
  execute format(
    'create trigger read_only_while_unpaid before insert or update or delete on %s '
    'for each statement execute function public.refuse_writes_while_read_only()',
    target
  );
end;
$$;
revoke all on function public.read_only_guard_on(regclass) from public, anon, authenticated;

drop trigger if exists read_only_while_unpaid on public.http_outbox;
drop trigger if exists read_only_while_unpaid on public.http_outbox_worker;
