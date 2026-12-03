-- "Send it also to whoever does not accept marketing", on the entry node of an
-- automation or a one-off send, asks WHY it is a service message: a closure,
-- something about their appointment, their invoice. An offer or a promotion
-- is not one, and sending it to patients who did not accept marketing breaks
-- the LSSI (art. 21) and the GDPR. The answer is kept on the rule
-- (SERVICE_REASONS in utils/automationCatalog.ts); null on a marketing rule
-- and on every rule from before the question was asked.
alter table public.automation_rules
  add column service_reason text
  constraint automation_rules_service_reason_check check (service_reason in ('appointment', 'clinic', 'billing', 'other'));

-- ---------------------------------------------------------------------
-- Audit trail: who switched a send to reach people who did not accept
-- marketing, and why, is exactly what the activity log is for. The rule
-- was not audited until now. segment_last_run_at is bookkeeping the
-- scheduler rewrites on every run.
-- ---------------------------------------------------------------------
-- Read-and-append, as 20261125072650 does, so this keeps whatever types
-- other migrations have added whichever order they apply in.
do $$
declare
  v_types text[];
begin
  select array_agg(distinct m[1]) into v_types
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '([a-z][a-z_]*)', 'g') m
  where c.conname = 'audit_logs_entity_type_check' and c.conrelid = 'public.audit_logs'::regclass
    and m[1] not in ('entity_type', 'text');
  v_types := array(select distinct x from unnest(coalesce(v_types, '{}') || array['automation_rule']) x order by 1);

  alter table public.audit_logs drop constraint audit_logs_entity_type_check;
  execute format('alter table public.audit_logs add constraint audit_logs_entity_type_check check (entity_type = any (%L::text[]))', v_types);
end;
$$;

create trigger trg_audit_automation_rules after insert or update or delete on public.automation_rules
  for each row execute function public.fn_audit_log('automation_rule', 'segment_last_run_at');
