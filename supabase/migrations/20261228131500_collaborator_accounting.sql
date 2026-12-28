-- Accounts with collaborators: practitioners who work in the clinic and are
-- paid a commission on what they do (canvas «Cuentas con colaboradores»,
-- 28 Dec 2026).
--
--   accounts            the switches (Ajustes › Cuentas y colaboradores). Off
--                       for every clinic: with it off nobody sees any of this.
--   pay_plans           brackets in euros, a different % for the patients the
--                       practitioner brought themselves, and their IRPF.
--   pay_plan_history    the plan each person had until a month, so changing a
--                       plan does not rewrite the months before it.
--   patient_own_claims  «Paciente propio»: a practitioner says a patient is
--                       theirs and an owner approves it. Until then, and for
--                       everyone else, a patient is the clinic's.
--   payment_receipts    the proof of a Bizum, card or bank transfer.
--   month_closings      a closed month, frozen: its figures and its payments.
--   month_accounts      the month's fixed costs, and whether the money to set
--                       aside was moved.
--   quarter_taxes       what was really paid each quarter.

-- -- Settings --------------------------------------------------------------------
-- None is in accounts_settings_permission, so only an owner can change them.
alter table public.accounts
  add column collaborators_enabled boolean not null default false,
  add column collaborator_receipts_required boolean not null default false,
  add column collaborators_see_summary boolean not null default true,
  add column tax_provision_pct numeric(5, 2) not null default 25 check (tax_provision_pct between 0 and 100),
  add column collaborator_irpf_pct numeric(5, 2) not null default 7 check (collaborator_irpf_pct between 0 and 100);

-- -- Pay plans -------------------------------------------------------------------
-- sessions_pct stays what it was: the % of the value of the sessions done. It
-- is now also the first bracket, from 0 EUR, when there are more:
--   session_brackets  [{"scope": "centro" | "all", "from_cents": n, "pct": n}]
--                     "centro" counts the clinic's patients only; "all" counts
--                     every session, and above it wins over everything else
--   own_pct           their own patients' %; null = the same as the rest
--   own_brackets      [{"from_cents": n, "pct": n}], over their own patients
--   irpf_pct          withheld from their invoice; null = none
alter table public.pay_plans
  add column session_brackets jsonb not null default '[]'::jsonb check (jsonb_typeof(session_brackets) = 'array'),
  add column own_pct numeric(5, 2) check (own_pct between 0 and 100),
  add column own_brackets jsonb not null default '[]'::jsonb check (jsonb_typeof(own_brackets) = 'array'),
  add column irpf_pct numeric(5, 2) check (irpf_pct between 0 and 100);

create table public.pay_plan_history (
  team_member_id uuid not null references public.team_members (id) on delete cascade,
  -- The first month this plan no longer applied to (its first day).
  until_month date not null check (extract(day from until_month) = 1),
  account_id uuid not null references public.accounts (id) on delete cascade,
  plan jsonb not null,
  created_at timestamptz not null default now(),
  primary key (team_member_id, until_month)
);
create index pay_plan_history_account_idx on public.pay_plan_history (account_id);
alter table public.pay_plan_history enable row level security;
create policy "owners manage pay_plan_history" on public.pay_plan_history
  for all using (public.is_account_owner(account_id)) with check (public.is_account_owner(account_id));
create policy "own pay_plan_history" on public.pay_plan_history
  for select using (team_member_id = public.current_team_member_id(account_id));
select public.require_two_factor_on('public.pay_plan_history');
select public.grant_data_api('public.pay_plan_history');

-- Saves a plan from a month on. The one in force the month before is kept
-- until it, so earlier months still work out as they did. Invoker: pay_plans'
-- own policies decide who may (owners).
create or replace function public.save_pay_plan(p_team_member_id uuid, p_from_month date, p_plan jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_account uuid;
  v_before jsonb;
  v_from date := date_trunc('month', p_from_month)::date;
begin
  select account_id into v_account from team_members where id = p_team_member_id;
  if v_account is null or not is_account_owner(v_account) then
    raise exception 'Only an owner can change a pay plan' using errcode = 'insufficient_privilege';
  end if;

  select h.plan into v_before from pay_plan_history h
  where h.team_member_id = p_team_member_id and h.until_month >= v_from
  order by h.until_month limit 1;
  if v_before is null then
    select to_jsonb(p) - 'team_member_id' - 'account_id' - 'updated_at' - 'updated_by' into v_before
    from pay_plans p where p.team_member_id = p_team_member_id;
  end if;

  -- The new plan holds from v_from on: what was kept for later months goes.
  delete from pay_plan_history where team_member_id = p_team_member_id and until_month >= v_from;
  if v_before is not null then
    insert into pay_plan_history (team_member_id, until_month, account_id, plan)
    values (p_team_member_id, v_from, v_account, v_before);
  end if;

  insert into pay_plans as pp (
    team_member_id, account_id, base_cents, payments_pct, sessions_pct, visit_cents, tier_mode, tiers,
    new_patient_cents, sales_pct, session_brackets, own_pct, own_brackets, irpf_pct, updated_at, updated_by
  ) values (
    p_team_member_id, v_account,
    coalesce((p_plan ->> 'base_cents')::int, 0),
    coalesce((p_plan ->> 'payments_pct')::numeric, 0),
    coalesce((p_plan ->> 'sessions_pct')::numeric, 0),
    coalesce((p_plan ->> 'visit_cents')::int, 0),
    coalesce(p_plan ->> 'tier_mode', 'reached'),
    coalesce(p_plan -> 'tiers', '[]'::jsonb),
    coalesce((p_plan ->> 'new_patient_cents')::int, 0),
    coalesce((p_plan ->> 'sales_pct')::numeric, 0),
    coalesce(p_plan -> 'session_brackets', '[]'::jsonb),
    (p_plan ->> 'own_pct')::numeric,
    coalesce(p_plan -> 'own_brackets', '[]'::jsonb),
    (p_plan ->> 'irpf_pct')::numeric,
    now(), current_team_member_id(v_account)
  )
  on conflict (team_member_id) do update set
    base_cents = excluded.base_cents, payments_pct = excluded.payments_pct, sessions_pct = excluded.sessions_pct,
    visit_cents = excluded.visit_cents, tier_mode = excluded.tier_mode, tiers = excluded.tiers,
    new_patient_cents = excluded.new_patient_cents, sales_pct = excluded.sales_pct,
    session_brackets = excluded.session_brackets, own_pct = excluded.own_pct, own_brackets = excluded.own_brackets,
    irpf_pct = excluded.irpf_pct, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
end;
$$;
revoke execute on function public.save_pay_plan(uuid, date, jsonb) from public, anon;
grant execute on function public.save_pay_plan(uuid, date, jsonb) to authenticated;

-- -- Paciente propio ---------------------------------------------------------------
create table public.patient_own_claims (
  patient_id uuid primary key references public.patients (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  team_member_id uuid not null references public.team_members (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  note text check (length(note) <= 500),
  requested_by uuid references public.team_members (id) on delete set null,
  requested_at timestamptz not null default now(),
  decided_by uuid references public.team_members (id) on delete set null,
  decided_at timestamptz
);
create index patient_own_claims_account_idx on public.patient_own_claims (account_id, status);
create index patient_own_claims_member_idx on public.patient_own_claims (team_member_id);
alter table public.patient_own_claims enable row level security;
create policy "staff read patient_own_claims" on public.patient_own_claims
  for select using (
    account_id in (select public.my_member_account_ids())
    and (
      account_id in (select public.my_all_patient_scope_accounts())
      or (account_id, patient_id) in (select * from public.my_own_patient_access())
      or team_member_id = public.current_team_member_id(account_id)
    )
  );
select public.require_two_factor_on('public.patient_own_claims');
select public.grant_data_api('public.patient_own_claims');
-- Written by the two functions below only: who approves is the whole point.
revoke insert, update, delete on public.patient_own_claims from authenticated;

-- The task it leaves each owner in the bell (20261228104500), with its two
-- buttons.
alter table public.staff_tasks add column own_patient_claim boolean not null default false;

-- It is asked and answered by the functions below, which run as their owner:
-- nobody writes one, ticks it off, puts it off or deletes it by hand.
create or replace function public.staff_tasks_keep_own_claims()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.own_patient_claim or (tg_op = 'UPDATE' and old.own_patient_claim)) then
    raise exception 'An own-patient request is approved or refused, not closed'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger staff_tasks_keep_own_claims before insert or update on public.staff_tasks
  for each row execute function public.staff_tasks_keep_own_claims();

-- my_bell: such a request counts however old it is. Nobody can put it off.
do $patch$
declare
  v_def text;
  v_old text := 'and greatest(t.created_at, t.due_at, t.snoozed_until) > now() - interval ''30 days'')';
begin
  select pg_get_functiondef('public.my_bell(uuid)'::regprocedure) into v_def;
  if position(v_old in v_def) = 0 then
    raise exception 'my_bell no longer leaves out old tasks the way this migration expects';
  end if;
  execute replace(v_def, v_old, 'and (t.own_patient_claim or greatest(t.created_at, t.due_at, t.snoozed_until) > now() - interval ''30 days''))');
end;
$patch$;

-- Marks a patient as somebody's own (p_team_member_id), or as the clinic's
-- again (null). An owner's word is the approval; anyone else's waits for it.
create or replace function public.set_own_patient(p_patient_id uuid, p_team_member_id uuid, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account uuid;
  v_me uuid;
  v_owner boolean;
  v_status text;
  v_current patient_own_claims%rowtype;
begin
  select account_id into v_account from patients where id = p_patient_id;
  v_me := current_team_member_id(v_account);
  if v_account is null or v_me is null or not mfa_satisfied() then
    raise exception 'Not permitted' using errcode = 'insufficient_privilege';
  end if;
  v_owner := is_account_owner(v_account);
  if not v_owner
     and not (
       (has_permission(v_account, 'patients_edit') or p_team_member_id = v_me)
       and (v_account in (select my_all_patient_scope_accounts()) or (v_account, p_patient_id) in (select * from my_own_patient_access()))
     ) then
    raise exception 'Not permitted' using errcode = 'insufficient_privilege';
  end if;
  if not (select collaborators_enabled from accounts where id = v_account) then
    raise exception 'Accounts with collaborators are switched off' using errcode = 'check_violation';
  end if;

  select * into v_current from patient_own_claims where patient_id = p_patient_id for update;
  -- Only an owner undoes an approval; anyone may withdraw what is waiting.
  if v_current.status = 'approved' and not v_owner then
    raise exception 'Only an owner can change an approved patient' using errcode = 'insufficient_privilege';
  end if;

  if p_team_member_id is null then
    delete from patient_own_claims where patient_id = p_patient_id;
    delete from staff_tasks where patient_id = p_patient_id and own_patient_claim and done_at is null;
    return null;
  end if;

  if not exists (select 1 from team_members where id = p_team_member_id and account_id = v_account and deleted_at is null) then
    raise exception 'Unknown practitioner' using errcode = 'check_violation';
  end if;

  v_status := case when v_owner then 'approved' else 'pending' end;
  insert into patient_own_claims (patient_id, account_id, team_member_id, status, note, requested_by, requested_at, decided_by, decided_at)
  values (p_patient_id, v_account, p_team_member_id, v_status, nullif(btrim(p_note), ''), v_me, now(),
          case when v_owner then v_me end, case when v_owner then now() end)
  on conflict (patient_id) do update set
    team_member_id = excluded.team_member_id, status = excluded.status,
    note = coalesce(excluded.note, patient_own_claims.note),
    requested_by = excluded.requested_by, requested_at = excluded.requested_at,
    decided_by = excluded.decided_by, decided_at = excluded.decided_at;

  delete from staff_tasks where patient_id = p_patient_id and own_patient_claim and done_at is null;
  if not v_owner then
    insert into staff_tasks (account_id, team_member_id, patient_id, title, own_patient_claim)
    select v_account, o.id, p_patient_id,
           'Paciente propio de ' || (select full_name from team_members where id = p_team_member_id), true
    from team_members o
    where o.account_id = v_account and o.is_owner and o.deleted_at is null;
  end if;
  return v_status;
end;
$$;

-- The owner's answer: theirs, or the clinic's.
create or replace function public.decide_own_patient(p_patient_id uuid, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim patient_own_claims%rowtype;
begin
  select * into v_claim from patient_own_claims where patient_id = p_patient_id for update;
  if v_claim.patient_id is null then
    raise exception 'Nothing to approve' using errcode = 'no_data_found';
  end if;
  if not is_account_owner(v_claim.account_id) or not mfa_satisfied() then
    raise exception 'Only an owner can approve' using errcode = 'insufficient_privilege';
  end if;
  update patient_own_claims
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = current_team_member_id(v_claim.account_id), decided_at = now()
  where patient_id = p_patient_id;
  -- Every owner has the task: answered once, it is answered for all.
  update staff_tasks set done_at = now()
  where patient_id = p_patient_id and own_patient_claim and done_at is null;
end;
$$;

-- Both write through a definer function, so the read-only rule for an unpaid
-- account reaches them by the trigger require_two_factor_on added above.
revoke execute on function public.set_own_patient(uuid, uuid, text) from public, anon;
revoke execute on function public.decide_own_patient(uuid, boolean) from public, anon;
grant execute on function public.set_own_patient(uuid, uuid, text) to authenticated;
grant execute on function public.decide_own_patient(uuid, boolean) to authenticated;

-- -- Justificantes -------------------------------------------------------------------
-- The file is in the patient's folder of patient-files, so its policies and
-- anonymize_patient's clean-up apply to it.
create table public.payment_receipts (
  payment_id uuid primary key references public.payments (id) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  -- <account>/<patient>/receipts/<uuid>.<ext>. The name the file had is not
  -- kept: it is often the person's, and the activity log would keep it past
  -- anonymising them (this table has no patient_id for the log to go by).
  storage_path text not null,
  created_by uuid references public.team_members (id) on delete set null,
  created_at timestamptz not null default now()
);
create index payment_receipts_account_idx on public.payment_receipts (account_id);
alter table public.payment_receipts enable row level security;
-- Whoever sees the payment sees its proof, and may add it.
create policy "staff read payment_receipts" on public.payment_receipts
  for select using (
    account_id in (select public.my_member_account_ids())
    and exists (select 1 from public.payments p where p.id = payment_id)
  );
create policy "staff add payment_receipts" on public.payment_receipts
  for insert with check (
    account_id in (select public.my_member_account_ids())
    and exists (select 1 from public.payments p where p.id = payment_id and p.account_id = payment_receipts.account_id)
    and storage_path like account_id::text || '/%'
  );
create policy "staff replace payment_receipts" on public.payment_receipts
  for update using (
    account_id in (select public.my_member_account_ids())
    and exists (select 1 from public.payments p where p.id = payment_id)
  ) with check (
    account_id in (select public.my_member_account_ids())
    and exists (select 1 from public.payments p where p.id = payment_id and p.account_id = payment_receipts.account_id)
    and storage_path like account_id::text || '/%'
  );
select public.require_two_factor_on('public.payment_receipts');
select public.grant_data_api('public.payment_receipts');
revoke delete on public.payment_receipts from authenticated;

-- -- Closing a month ------------------------------------------------------------------
-- Written by the server (server/api/collaborators/close.post.ts), which works
-- the month out; owners read it. The snapshot names patients by the ids of
-- their visits and payments, never by name, so anonymising one reaches it.
create table public.month_closings (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  closed_at timestamptz not null default now(),
  closed_by uuid references public.team_members (id) on delete set null,
  snapshot jsonb not null,
  unique (account_id, month)
);
alter table public.month_closings enable row level security;
create policy "owners read month_closings" on public.month_closings
  for select using (public.is_account_owner(account_id));
select public.require_two_factor_on('public.month_closings');
select public.grant_data_api('public.month_closings');
revoke insert, update, delete on public.month_closings from authenticated;

-- A closed month's payments stay as they were: no new one dated in it, and
-- none in it changed or deleted. What a payment settles may still move, and
-- processors, imports and crons (no auth.uid()) pass.
create or replace function public.payments_month_closed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account uuid := coalesce(new.account_id, old.account_id);
  v_tz text;
begin
  if auth.uid() is null or not exists (select 1 from month_closings where account_id = v_account) then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.amount_cents = old.amount_cents and new.method = old.method and new.paid_at = old.paid_at then
    return new;
  end if;
  v_tz := account_timezone(v_account);
  if exists (
    select 1 from month_closings c
    where c.account_id = v_account
      and c.month in (
        date_trunc('month', new.paid_at at time zone v_tz)::date,
        date_trunc('month', old.paid_at at time zone v_tz)::date
      )
  ) then
    raise exception 'Ese mes está cerrado: sus cobros ya no se pueden cambiar.'
      using errcode = 'check_violation', hint = 'month_closed';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger payments_month_closed before insert or update or delete on public.payments
  for each row execute function public.payments_month_closed();

-- -- The owner's own figures --------------------------------------------------------------
create table public.month_accounts (
  account_id uuid not null references public.accounts (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  -- Null: not typed, nothing taken off.
  fixed_costs_cents integer check (fixed_costs_cents >= 0),
  set_aside_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (account_id, month)
);
alter table public.month_accounts enable row level security;
create policy "owners manage month_accounts" on public.month_accounts
  for all using (public.is_account_owner(account_id)) with check (public.is_account_owner(account_id));
select public.require_two_factor_on('public.month_accounts');
select public.grant_data_api('public.month_accounts');

create table public.quarter_taxes (
  account_id uuid not null references public.accounts (id) on delete cascade,
  year smallint not null check (year between 2020 and 2100),
  quarter smallint not null check (quarter between 1 and 4),
  paid_cents integer check (paid_cents >= 0),
  annual_reserve_cents integer check (annual_reserve_cents >= 0),
  updated_at timestamptz not null default now(),
  primary key (account_id, year, quarter)
);
alter table public.quarter_taxes enable row level security;
create policy "owners manage quarter_taxes" on public.quarter_taxes
  for all using (public.is_account_owner(account_id)) with check (public.is_account_owner(account_id));
select public.require_two_factor_on('public.quarter_taxes');
select public.grant_data_api('public.quarter_taxes');

-- -- Audit trail -----------------------------------------------------------------------------
do $$
declare
  v_types text[];
begin
  select array_agg(distinct m[1]) into v_types
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '([a-z][a-z_]*)', 'g') m
  where c.conname = 'audit_logs_entity_type_check' and c.conrelid = 'public.audit_logs'::regclass
    and m[1] not in ('entity_type', 'text');
  v_types := array(select distinct x from unnest(coalesce(v_types, '{}') || array['pay_plan', 'own_patient', 'payment_receipt', 'month_closing', 'month_accounts', 'quarter_taxes']) x order by 1);
  alter table public.audit_logs drop constraint audit_logs_entity_type_check;
  execute format('alter table public.audit_logs add constraint audit_logs_entity_type_check check (entity_type = any (%L::text[]))', v_types);
end;
$$;
create trigger trg_audit_pay_plans after insert or update or delete on public.pay_plans
  for each row execute function public.fn_audit_log('pay_plan', 'updated_by');
create trigger trg_audit_patient_own_claims after insert or update or delete on public.patient_own_claims
  for each row execute function public.fn_audit_log('own_patient', 'requested_at,decided_at');
create trigger trg_audit_payment_receipts after insert or update or delete on public.payment_receipts
  for each row execute function public.fn_audit_log('payment_receipt', '');
create trigger trg_audit_month_closings after insert or update or delete on public.month_closings
  for each row execute function public.fn_audit_log('month_closing', '');
create trigger trg_audit_month_accounts after insert or update or delete on public.month_accounts
  for each row execute function public.fn_audit_log('month_accounts', '');
create trigger trg_audit_quarter_taxes after insert or update or delete on public.quarter_taxes
  for each row execute function public.fn_audit_log('quarter_taxes', '');

-- -- The functions that go through a patient's tables ----------------------------------------------
-- Patched in place, as 20261221091533 did, rather than restated: another
-- branch open today restates merge_patients too, and a copy taken from either
-- would drop the other's lines. A definition without the line expected stops
-- the migration.
do $$
declare
  v_def text;
  v_old text;
begin
  -- merge_patients: the survivor keeps its own answer; without one, takes the
  -- duplicate's.
  select pg_get_functiondef('public.merge_patients(uuid, uuid)'::regprocedure) into v_def;
  v_old := 'update staff_tasks set patient_id = p_survivor_id where patient_id = p_duplicate_id;';
  if position(v_old in v_def) = 0 then
    raise exception 'merge_patients no longer moves staff_tasks the way this migration expects';
  end if;
  execute replace(v_def, v_old, $new$delete from patient_own_claims d
   where d.patient_id = p_duplicate_id
     and exists (select 1 from patient_own_claims s where s.patient_id = p_survivor_id);
  update patient_own_claims set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  $new$ || v_old);

  -- anonymize_patient: the practitioner's note goes, and so do the proofs of
  -- payment (a Bizum's screenshot carries the person's name). Their paths go
  -- back with the other files, for the server to delete.
  select pg_get_functiondef('public.anonymize_patient(uuid)'::regprocedure) into v_def;
  v_old := 'delete from staff_tasks where patient_id = p_patient_id;';
  if position(v_old in v_def) = 0 then
    raise exception 'anonymize_patient no longer deletes staff_tasks the way this migration expects';
  end if;
  execute replace(v_def, v_old, $new$delete from patient_own_claims where patient_id = p_patient_id;
  v_files := coalesce(v_files, '{}') || coalesce((
    select array_agg(r.storage_path) from payment_receipts r join payments p on p.id = r.payment_id where p.patient_id = p_patient_id), '{}');
  delete from payment_receipts r using payments p where p.id = r.payment_id and p.patient_id = p_patient_id;
  $new$ || v_old);

  -- storage_orphan_report: a proof of payment is not an orphan.
  select pg_get_functiondef('public.storage_orphan_report(uuid)'::regprocedure) into v_def;
  v_old := 'o.part2 = ''exports''';
  if position(v_old in v_def) = 0 then
    raise exception 'storage_orphan_report no longer reads patient-files the way this migration expects';
  end if;
  execute replace(v_def, v_old, v_old || '
          or exists (select 1 from payment_receipts pr where pr.account_id = p_account_id and pr.storage_path = o.name)');
end;
$$;

-- -- What every screen knows from the start ------------------------------------
-- get_my_bootstrap names the account's columns one by one. Patched in place
-- for the same reason as the three above.
do $$
declare
  v_def text;
  v_old text := 'clinic_types, hidden_modules, region';
  v_me text := 'tm.color, tm.is_owner,';
begin
  select pg_get_functiondef('public.get_my_bootstrap()'::regprocedure) into v_def;
  if position(v_old in v_def) = 0 or position(v_me in v_def) = 0 then
    raise exception 'get_my_bootstrap no longer lists the account the way this migration expects';
  end if;
  -- Whether they see patients: «Mi mes» is a practitioner's.
  v_def := replace(v_def, v_me, v_me || ' tm.is_practitioner,');
  execute replace(v_def, v_old, v_old || ',
                   collaborators_enabled, collaborators_see_summary, collaborator_receipts_required, collaborator_irpf_pct');
end;
$$;
