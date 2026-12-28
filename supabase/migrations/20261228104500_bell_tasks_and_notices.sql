-- The bell in the top bar (canvas «Avisos y tareas en la barra», option B,
-- 28 Dec 2026). Tasks leave Mi día, which the front desk and the owner never
-- open, for a panel every screen can reach, with two lists:
--
--   Por hacer   staff_tasks, plus leave requests waiting for an owner and
--               patients a colleague assigned on Recalls. It is what the
--               bell counts.
--   Avisos      staff_notices, new here: things to know and nothing to do.
--               Only a dot.
--
-- staff_tasks gains: who asked for it, snoozing, deleting (for everybody
-- who had it, and it can be undone), and the kinds the screen names.

-- ---------------------------------------------------------------- staff_tasks
alter table public.staff_tasks
  -- created_by and deleted_by are not foreign keys, as appointment_id is not:
  -- a second one to team_members makes PostgREST refuse every embed between
  -- it and the tables staff_tasks already joins it to.
  add column if not exists created_by uuid,
  add column if not exists snoozed_until timestamptz,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid,
  add column if not exists kind text check (kind in ('chat', 'review', 'payment')),
  add column if not exists conversation_key text;

comment on column public.staff_tasks.created_by is 'The colleague who asked for it: who hears when it is done. Null for an automation, the receptionist or the system.';
comment on column public.staff_tasks.deleted_at is 'Taken off the list without doing it. done_at is set with it, so everything that reads open tasks already leaves it out.';
comment on column public.staff_tasks.kind is 'chat: an Inbox conversation a colleague assigned. review: a low rating. payment: a returned or failed one. Otherwise null, and the screen tells from the other columns.';
comment on column public.staff_tasks.conversation_key is 'kind = chat: the Inbox conversation, keyed as inbox_assignments keys it.';

create index if not exists staff_tasks_open_chat_idx on public.staff_tasks (account_id)
  where done_at is null and (kind = 'chat' or receptionist_handover);

-- What an assignee may change: done, put off, deleted. Who did each is
-- stamped here, never taken from the client. done_by only moves when done_at
-- does, so putting a finished task off, or merge_patients moving it, no
-- longer rewrites who finished it.
create or replace function public.staff_tasks_guard_update()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if (to_jsonb(new) - 'done_at' - 'done_by' - 'snoozed_until' - 'deleted_at' - 'deleted_by')
       is distinct from (to_jsonb(old) - 'done_at' - 'done_by' - 'snoozed_until' - 'deleted_at' - 'deleted_by') then
      raise exception 'permission denied: a task can only be done, put off or deleted'
        using errcode = 'insufficient_privilege';
    end if;
  end if;
  if new.done_at is null then
    new.done_by := null;
  elsif old.done_at is null then
    new.done_by := coalesce(current_team_member_id(new.account_id), new.done_by);
  else
    new.done_by := old.done_by;
  end if;
  if new.deleted_at is null then
    new.deleted_by := null;
  elsif old.deleted_at is null then
    new.deleted_by := coalesce(current_team_member_id(new.account_id), new.deleted_by);
  else
    new.deleted_by := old.deleted_by;
  end if;
  return new;
end;
$$;

-- Who asked, stamped on the way in for a task a person adds. Invoker, so
-- current_user is the caller: the engine and the triggers below say it
-- themselves.
create or replace function public.staff_tasks_stamp_creator()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.created_by := current_team_member_id(new.account_id);
  end if;
  return new;
end;
$$;
create trigger staff_tasks_stamp_creator before insert on public.staff_tasks
  for each row execute function public.staff_tasks_stamp_creator();

-- A task no longer has to be about a patient ("Pedir toallas"): the panel's
-- «Nueva tarea» makes the patient optional.
create or replace function public.can_add_staff_task(
  p_account_id uuid, p_patient_id uuid, p_team_member_id uuid, p_role_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
      select 1 from team_members me
      where me.account_id = p_account_id
        and me.user_id = (select auth.uid())
        and me.deleted_at is null
    )
    and (p_patient_id is null or exists (select 1 from patients p where p.id = p_patient_id and p.account_id = p_account_id))
    and (p_team_member_id is null or exists (
      select 1 from team_members tm where tm.id = p_team_member_id and tm.account_id = p_account_id and tm.deleted_at is null))
    and (p_role_id is null or exists (
      select 1 from account_roles r where r.id = p_role_id and r.account_id = p_account_id));
$$;

drop policy "staff add patient tasks" on public.staff_tasks;
create policy "staff add tasks" on public.staff_tasks
  for insert to authenticated
  with check (
    public.can_add_staff_task(account_id, patient_id, team_member_id, role_id)
    and done_at is null
    and done_by is null
    and rule_id is null
    and run_id is null
    and lead_id is null
    and appointment_id is null
    and kind is null
    and conversation_key is null
    and snoozed_until is null
    and deleted_at is null
    and deleted_by is null
    and receptionist_handover = false
  );

-- «Pasar a otra persona». Definer: once it is somebody else's the caller can
-- no longer see it, so their own update would be refused. A conversation is
-- passed on in the Inbox itself, and its task follows (below).
create or replace function public.reassign_staff_task(p_task_id uuid, p_team_member_id uuid default null, p_role_id uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task staff_tasks;
  v_me uuid;
begin
  if not public.mfa_satisfied() then
    raise exception 'Two-factor verification required' using errcode = '42501';
  end if;
  select * into v_task from staff_tasks where id = p_task_id for update;
  if v_task.id is null or not is_my_staff_task(v_task.account_id, v_task.team_member_id, v_task.role_id) then
    raise exception 'No such task' using errcode = '42501';
  end if;
  if (p_team_member_id is null) = (p_role_id is null) then
    raise exception 'Choose one person or one role' using errcode = '22023';
  end if;
  if not can_add_staff_task(v_task.account_id, null, p_team_member_id, p_role_id) then
    raise exception 'Not in this clinic' using errcode = '42501';
  end if;
  v_me := current_team_member_id(v_task.account_id);
  if v_task.kind = 'chat' then
    if p_team_member_id is null then
      raise exception 'A conversation is passed to a person' using errcode = '22023';
    end if;
    update inbox_assignments set team_member_id = p_team_member_id, assigned_by = v_me, assigned_at = now()
     where account_id = v_task.account_id and conversation_key = v_task.conversation_key;
    if found then return; end if;
  end if;
  update staff_tasks
     set team_member_id = p_team_member_id, role_id = p_role_id, snoozed_until = null, created_by = coalesce(created_by, v_me)
   where id = v_task.id;
end;
$$;
revoke all on function public.reassign_staff_task(uuid, uuid, uuid) from public, anon;
grant execute on function public.reassign_staff_task(uuid, uuid, uuid) to authenticated;

-- ------------------------------------------------- a conversation assigned
-- Assigning a conversation told nobody. It is now a task for whoever it was
-- given to by somebody else; it closes when a person answers, or when the
-- conversation goes to another colleague.
create or replace function public.inbox_assignment_task()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_patient uuid;
  v_lead uuid;
  v_name text;
begin
  if tg_op = 'UPDATE' and new.team_member_id = old.team_member_id and new.conversation_key = old.conversation_key then
    return new;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    update staff_tasks set done_at = now()
     where account_id = old.account_id and kind = 'chat' and done_at is null
       and conversation_key = old.conversation_key and team_member_id = old.team_member_id;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.assigned_by is null or new.assigned_by = new.team_member_id then return new; end if;

  if new.conversation_key ~ '^[0-9a-f]{8}-[0-9a-f-]{27}$' then
    select id, btrim(concat_ws(' ', first_name, last_name)) into v_patient, v_name
      from patients where id = new.conversation_key::uuid and account_id = new.account_id;
  elsif new.conversation_key ~ '^lead:[0-9a-f]{8}-[0-9a-f-]{27}$' then
    select id, full_name into v_lead, v_name
      from leads where id = substr(new.conversation_key, 6)::uuid and account_id = new.account_id;
  end if;
  insert into staff_tasks (account_id, team_member_id, patient_id, lead_id, title, kind, conversation_key, created_by)
  values (new.account_id, new.team_member_id, v_patient, v_lead,
          'Contestar a ' || coalesce(nullif(v_name, ''), new.conversation_key), 'chat', new.conversation_key, new.assigned_by);
  return new;
end;
$$;
revoke all on function public.inbox_assignment_task() from public, anon, authenticated;
create trigger inbox_assignments_task after insert or update or delete on public.inbox_assignments
  for each row execute function public.inbox_assignment_task();

-- A person answered: the conversation's tasks are done, the receptionist's
-- handovers included (handover-reminder-cron ticks those off too, up to
-- fifteen minutes later). What counts as a person is what that cron counts:
-- not the receptionist, a template, an automation or the away message.
create or replace function public.close_chat_tasks_on_reply()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := to_jsonb(new);
  v_lead uuid := (v ->> 'lead_id')::uuid;
  v_key text := coalesce(v ->> 'patient_id', v ->> 'phone_number', v ->> 'external_contact_id');
begin
  update staff_tasks t set done_at = now()
   where t.account_id = new.account_id
     and t.done_at is null
     and (t.kind = 'chat' or t.receptionist_handover)
     and t.created_at < new.created_at
     and (t.lead_id = v_lead or t.patient_id = new.patient_id or t.conversation_key = v_key);
  return new;
end;
$$;
revoke all on function public.close_chat_tasks_on_reply() from public, anon, authenticated;
create trigger whatsapp_messages_close_chat_tasks after insert on public.whatsapp_messages
  for each row when (
    new.direction = 'outbound' and new.sent_by_ai is not true and new.template_name is null
    and new.rule_id is null and new.automation_action_id is null
    and new.origin is distinct from 'auto_reply')
  execute function public.close_chat_tasks_on_reply();
create trigger patient_app_messages_close_chat_tasks after insert on public.patient_app_messages
  for each row when (new.direction = 'outbound' and new.sent_by_ai is not true)
  execute function public.close_chat_tasks_on_reply();

-- --------------------------------------------------------------- staff_notices
-- One row per person told. `data` holds what the sentence needs (who, which
-- days, how much) and the screen writes it in the reader's language; the
-- patient's name is read from the patient, never copied here.
create table public.staff_notices (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  team_member_id uuid not null references public.team_members(id) on delete cascade,
  kind text not null check (kind in ('absence_decided', 'mention', 'task_done', 'task_deleted', 'document', 'visit', 'patient_action')),
  data jsonb not null default '{}'::jsonb,
  patient_id uuid references public.patients(id) on delete cascade,
  -- Not foreign keys: see staff_tasks.appointment_id.
  appointment_id uuid,
  task_id uuid,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index staff_notices_member_idx on public.staff_notices (team_member_id, created_at desc);
create index staff_notices_patient_idx on public.staff_notices (patient_id) where patient_id is not null;
create index staff_notices_account_idx on public.staff_notices (account_id);
create index staff_notices_task_idx on public.staff_notices (task_id) where task_id is not null;

alter table public.staff_notices enable row level security;
create policy "own staff_notices" on public.staff_notices
  for select using (team_member_id = current_team_member_id(account_id));
create policy "own staff_notices read" on public.staff_notices
  for update using (team_member_id = current_team_member_id(account_id))
  with check (team_member_id = current_team_member_id(account_id));
create policy "own staff_notices delete" on public.staff_notices
  for delete using (team_member_id = current_team_member_id(account_id));

-- Marking a notice read is read-state, which a read-only clinic keeps.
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
    'platform_status', 'webhook_deliveries', 'learn_sends'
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

select public.require_two_factor_on('public.staff_notices');
select public.grant_data_api('public.staff_notices');

-- Ninety days of them and no more, swept as new ones arrive rather than by a
-- cron somebody has to schedule.
create or replace function public.staff_notices_sweep()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from staff_notices where team_member_id = new.team_member_id and created_at < now() - interval '90 days';
  return new;
end;
$$;
revoke all on function public.staff_notices_sweep() from public, anon, authenticated;
create trigger staff_notices_sweep after insert on public.staff_notices
  for each row execute function public.staff_notices_sweep();

-- A record anonymised past its retention period takes them with it.
create or replace function public.patients_drop_staff_notices_on_anonymize()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.anonymized_at is null and new.anonymized_at is not null then
    delete from public.staff_notices where patient_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.patients_drop_staff_notices_on_anonymize() from public, anon, authenticated;
create trigger patients_drop_staff_notices_on_anonymize
  after update of anonymized_at on public.patients
  for each row execute function public.patients_drop_staff_notices_on_anonymize();

-- Your task was done, or taken off the list. Undone, the notice goes too.
create or replace function public.staff_task_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.created_by is null or new.kind is not null then return new; end if;
  if new.done_at is null and old.done_at is not null then
    delete from staff_notices where task_id = new.id and read_at is null;
  elsif new.done_at is not null and old.done_at is null and new.done_by is not null and new.done_by <> new.created_by then
    insert into staff_notices (account_id, team_member_id, kind, data, patient_id, task_id)
    select new.account_id, new.created_by, case when new.deleted_at is null then 'task_done' else 'task_deleted' end,
            jsonb_build_object('by', (select full_name from team_members where id = new.done_by), 'title', new.title),
            new.patient_id, new.id
    where exists (select 1 from team_members tm where tm.id = new.created_by and tm.deleted_at is null);
  end if;
  return new;
end;
$$;
revoke all on function public.staff_task_notice() from public, anon, authenticated;
create trigger staff_tasks_notice after update of done_at on public.staff_tasks
  for each row execute function public.staff_task_notice();

create or replace function public.staff_absence_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'pending' and new.status in ('approved', 'rejected') and new.decided_by is distinct from new.team_member_id then
    insert into staff_notices (account_id, team_member_id, kind, data)
    values (new.account_id, new.team_member_id, 'absence_decided', jsonb_build_object(
      'approved', new.status = 'approved', 'absence', new.kind, 'starts_on', new.starts_on, 'ends_on', new.ends_on,
      'half_day', new.half_day, 'by', (select full_name from team_members where id = new.decided_by)));
  end if;
  return new;
end;
$$;
revoke all on function public.staff_absence_notice() from public, anon, authenticated;
create trigger staff_absences_notice after update of status on public.staff_absences
  for each row execute function public.staff_absence_notice();

create or replace function public.inbox_mention_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into staff_notices (account_id, team_member_id, kind, data, patient_id)
  select new.account_id, tm.id, 'mention',
         jsonb_build_object('by', (select full_name from team_members where id = new.author_id), 'body', left(new.body, 200), 'key', new.conversation_key),
         (select p.id from patients p where p.id::text = new.conversation_key and p.account_id = new.account_id)
    from team_members tm
   where tm.id = any(new.mentions) and tm.account_id = new.account_id and tm.deleted_at is null and tm.id is distinct from new.author_id;
  return new;
end;
$$;
revoke all on function public.inbox_mention_notice() from public, anon, authenticated;
create trigger inbox_notes_mention_notice after insert on public.inbox_notes
  for each row when (cardinality(new.mentions) > 0) execute function public.inbox_mention_notice();

-- ----------------------------------------------------------- what the bell says
-- Patients a colleague assigned to the caller on Recalls that still have
-- nothing booked. Not recall_candidates, which works out every patient of
-- the clinic: this is asked every minute.
create or replace function public.my_assigned_recalls(p_account_id uuid)
returns integer
language sql
stable
security invoker
set search_path = public
as $$
  select count(*)::int
    from recall_assignments ra
    join patients p on p.id = ra.patient_id
   where ra.account_id = p_account_id
     and ra.team_member_id = current_team_member_id(p_account_id)
     and ra.assigned_by is distinct from ra.team_member_id
     and ra.assigned_at > now() - interval '30 days'
     and p.status = 'active'
     and not p.do_not_contact
     and p.recall_status = 'active'
     and (p.recall_snoozed_until is null or p.recall_snoozed_until <= current_date)
     and not exists (
       select 1 from appointments a
        where a.patient_id = ra.patient_id and a.deleted_at is null and a.status in ('booked', 'completed') and a.starts_at > ra.assigned_at);
$$;
revoke all on function public.my_assigned_recalls(uuid) from public, anon;
grant execute on function public.my_assigned_recalls(uuid) to authenticated;

-- The number, and whether there is a dot. A task nobody has touched for a
-- month stays in the list, under its own heading, and is not counted: some
-- people start with ninety of them and a number that high says nothing.
create or replace function public.my_bell(p_account_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with me as (
    select id, role_id, is_owner from team_members where id = current_team_member_id(p_account_id)
  )
  select jsonb_build_object(
    'todo',
      (select count(*) from staff_tasks t, me
        where t.account_id = p_account_id and (t.team_member_id = me.id or t.role_id = me.role_id)
          and t.done_at is null
          and (t.snoozed_until is null or t.snoozed_until <= now())
          and greatest(t.created_at, t.due_at, t.snoozed_until) > now() - interval '30 days')
      + (select count(*) from staff_absences a, me where me.is_owner and a.account_id = p_account_id and a.status = 'pending')
      + least(my_assigned_recalls(p_account_id), 1),
    'unread',
      exists (select 1 from staff_notices n, me where n.team_member_id = me.id and n.read_at is null)
  );
$$;
revoke all on function public.my_bell(uuid) from public, anon;
grant execute on function public.my_bell(uuid) to authenticated;

-- --------------------------------------------------------------- merge_patients
-- staff_notices carries a patient_id (CLAUDE.md). Copied from
-- 20261127110640_patient_preferred_name.sql; the staff_notices line is the
-- only change.
create or replace function merge_patients(p_survivor_id uuid, p_duplicate_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account_id uuid;
  v_dup_account_id uuid;
  v_moved jsonb := '{}'::jsonb;
  v_count int;
  v_dup_external_reference text;
begin
  if p_survivor_id = p_duplicate_id then
    raise exception 'Cannot merge a patient into itself';
  end if;

  select account_id into v_account_id from patients where id = p_survivor_id;
  select account_id into v_dup_account_id from patients where id = p_duplicate_id;

  if v_account_id is null or v_dup_account_id is null then
    raise exception 'Both patients must exist';
  end if;
  -- Never merge across accounts: that would move one clinic's clinical and
  -- financial records into another's.
  if v_account_id <> v_dup_account_id then
    raise exception 'Both patients must belong to the same account';
  end if;
  if not is_account_member(v_account_id) then
    raise exception 'Not a member of this account';
  end if;
  if not has_permission(v_account_id, 'patients_delete_merge') then
    raise exception 'Missing permission: patients_delete_merge';
  end if;

  -- Ownership of bonos moves first, so the share cleanup below can see which
  -- bonos the survivor ends up owning.
  update package_purchases set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('package_purchases', v_count);

  -- `package_purchase_shares` is unique on (package_purchase_id, patient_id),
  -- and two rows of the duplicate's would now violate it or be meaningless:
  -- a bono the survivor already shares, and a bono the survivor now owns
  -- outright (you do not share a bono with yourself). Drop those, move the
  -- rest.
  delete from package_purchase_shares s
  where s.patient_id = p_duplicate_id
    and (
      exists (select 1 from package_purchase_shares o
               where o.package_purchase_id = s.package_purchase_id and o.patient_id = p_survivor_id)
      or exists (select 1 from package_purchases pp
                  where pp.id = s.package_purchase_id and pp.patient_id = p_survivor_id)
    );
  update package_purchase_shares set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('package_purchase_shares', v_count);

  -- Stripe allows one customer per patient per account. If the survivor
  -- already has one, keep it -- it is the one any saved card and active
  -- payment schedule is attached to -- and let the duplicate's row go.
  if exists (select 1 from patient_stripe_customers where patient_id = p_survivor_id and account_id = v_account_id) then
    delete from patient_stripe_customers where patient_id = p_duplicate_id;
  else
    update patient_stripe_customers set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  end if;

  update account_credits set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('account_credits', v_count);

  update appointments set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('appointments', v_count);

  update invoices set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('invoices', v_count);

  -- The money itself. `payments.patient_id` is `on delete cascade`, so before
  -- this line the delete at the end of the function destroyed every payment
  -- the duplicate held -- silently, and after reporting the merge a success.
  update payments set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('payments', v_count);

  -- Facturas follow their payments onto the survivor. No huella is affected:
  -- the patient is not one of the hashed fields, and factura_records is keyed
  -- by factura, not by patient.
  update facturas set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('facturas', v_count);

  update package_sessions set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('package_sessions', v_count);

  update care_plans set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update patient_exercises set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  -- One active exercise schedule per person: the survivor's carries on, the
  -- duplicate's ends (and is kept, ended, with its history).
  if exists (select 1 from patient_exercise_schedules where patient_id = p_survivor_id and ended_at is null) then
    update patient_exercise_schedules set ended_at = now() where patient_id = p_duplicate_id and ended_at is null;
  end if;
  update patient_exercise_schedules set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update patient_push_log set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update contact_log set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update patient_app_messages set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update patient_contact_numbers set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update patient_memberships set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update payment_schedules set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update patient_gocardless_mandates set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update gocardless_billing_requests set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update photo_upload_tokens set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update waitlist_entries set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update whatsapp_messages set patient_id = p_survivor_id where patient_id = p_duplicate_id;

  -- Automation runs follow the person: a patient halfway through a follow-up
  -- sequence carries on from where they were, on the surviving record, rather
  -- than having the run (and its history) cascade away with the duplicate.
  update automation_sequence_runs set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('automation_sequence_runs', v_count);

  -- Mi día tasks an automation left about this person stay with the person.
  update staff_tasks set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('staff_tasks', v_count);

  -- The birthday guard is unique per (rule, patient, day). A day both records
  -- were already greeted on keeps the survivor's row; the rest move, so a
  -- merge on someone's birthday does not greet them a second time.
  delete from automation_birthday_sends d
   where d.patient_id = p_duplicate_id
     and exists (select 1 from automation_birthday_sends s
                  where s.patient_id = p_survivor_id and s.rule_id = d.rule_id and s.local_date = d.local_date);
  update automation_birthday_sends set patient_id = p_survivor_id where patient_id = p_duplicate_id;

  -- These three are `on delete set null`, so they outlive the duplicate
  -- either way -- but with the link to the person cut. A lead that converted
  -- would stop knowing which patient it became, and a review request would
  -- stop knowing who it was sent to. Same reasoning as whatsapp_messages
  -- above, which has always been moved despite being set null too.
  update email_messages set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update leads set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  update review_requests set patient_id = p_survivor_id where patient_id = p_duplicate_id;

  update patient_docs set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('patient_docs', v_count);

  update patient_files set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('patient_files', v_count);

  -- Letters (patient_letters, 20261022185121) arrive in their own branch,
  -- which restates this function too; named only once the table exists, so
  -- whichever of the two applies second keeps both.
  if to_regclass('public.patient_letters') is not null then
    execute 'update public.patient_letters set patient_id = $1 where patient_id = $2' using p_survivor_id, p_duplicate_id;
    get diagnostics v_count = row_count;
    v_moved := v_moved || jsonb_build_object('patient_letters', v_count);
  end if;

  update posture_assessments set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('posture_assessments', v_count);

  -- The comparisons of those assessments the practitioner sent the patient.
  update posture_comparisons set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('posture_comparisons', v_count);

  -- Blind Spot tests (20261126082211_blind_spot.sql).
  update blind_spot_tests set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('blind_spot_tests', v_count);

  -- learn_sends arrives in its own migration, which redefines this function
  -- too; whichever lands second keeps both by naming the other's table only
  -- once it exists.
  if to_regclass('public.learn_sends') is not null then
    execute 'update public.learn_sends set patient_id = $1 where patient_id = $2' using p_survivor_id, p_duplicate_id;
    get diagnostics v_count = row_count;
    v_moved := v_moved || jsonb_build_object('learn_sends', v_count);
  end if;

  -- Lists (patient_list_members, 20261105143740): the survivor is on every
  -- list either record was on. Where both were, the survivor's own entry is
  -- kept -- it is the earlier added_at only by accident, but it is the one
  -- an automation may already have acted on.
  delete from patient_list_members d
   where d.patient_id = p_duplicate_id
     and exists (select 1 from patient_list_members s where s.patient_id = p_survivor_id and s.list_id = d.list_id);
  update patient_list_members set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('patient_list_members', v_count);

  -- Segment stays (patient_segment_members): the history moves, except a
  -- current stay where the survivor has one of its own, which would be two
  -- at once. The next refresh settles whether the merged record still
  -- matches.
  delete from patient_segment_members d
   where d.patient_id = p_duplicate_id and d.left_at is null
     and exists (select 1 from patient_segment_members s where s.patient_id = p_survivor_id and s.segment_id = d.segment_id and s.left_at is null);
  update patient_segment_members set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('patient_segment_members', v_count);

  -- Habit check-ins (Cuidarme › Mis hábitos, 20261105162805): the person's own
  -- record of looking after themselves, and their streak with it.
  update habit_checkins set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('habit_checkins', v_count);

  -- Other patients pointing AT the duplicate -- a child whose tutor is the
  -- duplicate record, someone the duplicate referred. These FKs are
  -- `on delete set null`, so leaving them would silently orphan a minor's
  -- tutor link. Repoint them, except where that would make the survivor its
  -- own tutor or its own referrer.
  update patients set tutor_patient_id = p_survivor_id
   where tutor_patient_id = p_duplicate_id and id <> p_survivor_id;
  update patients set tutor_patient_id = null
   where id = p_survivor_id and tutor_patient_id = p_duplicate_id;
  update patients set referred_by_patient_id = p_survivor_id
   where referred_by_patient_id = p_duplicate_id and id <> p_survivor_id;
  update patients set referred_by_patient_id = null
   where id = p_survivor_id and referred_by_patient_id = p_duplicate_id;

  -- Family links (patient_relations, 20261021171628), stored both ways. The
  -- duplicate's become the survivor's: a link between the two records
  -- themselves goes, and so does one the survivor already has to the same
  -- person, which the unique pair would refuse.
  delete from patient_relations
   where (patient_id = p_duplicate_id and related_patient_id = p_survivor_id)
      or (patient_id = p_survivor_id and related_patient_id = p_duplicate_id);
  delete from patient_relations d
   where d.patient_id = p_duplicate_id
     and exists (select 1 from patient_relations s where s.patient_id = p_survivor_id and s.related_patient_id = d.related_patient_id);
  delete from patient_relations d
   where d.related_patient_id = p_duplicate_id
     and exists (select 1 from patient_relations s where s.related_patient_id = p_survivor_id and s.patient_id = d.patient_id);
  update patient_relations set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('patient_relations', v_count);
  update patient_relations set related_patient_id = p_survivor_id where related_patient_id = p_duplicate_id;

  -- Facturas addressed to the duplicate as a minor's tutor (recipient_patient_id,
  -- 20261021173018) are addressed to the survivor. Not a foreign key, so
  -- nothing would have stopped the delete below from leaving them pointing at
  -- a record that no longer exists.
  update facturas set recipient_patient_id = p_survivor_id where recipient_patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('facturas_addressed', v_count);

  -- Third-party cover and what third parties owe for the duplicate's visits
  -- (20261023093754). The charges are RESTRICT, so leaving them here would
  -- fail the delete below rather than lose them; the cover would cascade.
  update patient_third_parties set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('patient_third_parties', v_count);
  update third_party_charges set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('third_party_charges', v_count);

  -- Reasons for stopping care (patient_care_stops, 20261022171626) are the
  -- person's history: the duplicate's join the survivor's.
  update patient_care_stops set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('patient_care_stops', v_count);

  -- Who follows up the patient on Recalls (recall_assignments,
  -- 20261022185125): one row per patient, so of the two records' choices
  -- the more recent one is kept and becomes the survivor's.
  delete from recall_assignments d
   where d.patient_id = p_duplicate_id
     and exists (select 1 from recall_assignments s where s.patient_id = p_survivor_id and s.assigned_at >= d.assigned_at);
  delete from recall_assignments s
   where s.patient_id = p_survivor_id
     and exists (select 1 from recall_assignments d where d.patient_id = p_duplicate_id);
  update recall_assignments set patient_id = p_survivor_id where patient_id = p_duplicate_id;

  -- What the bell told people about this person stays with the person.
  update staff_notices set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('recall_assignments', v_count);

  -- Custom fields (patient_attribute_values, 20261023053614), one answer per
  -- patient and field. As for the columns below, the survivor keeps the
  -- answers it already has and only its blanks are filled from the
  -- duplicate's.
  delete from patient_attribute_values d
   where d.patient_id = p_duplicate_id
     and exists (select 1 from patient_attribute_values s where s.patient_id = p_survivor_id and s.attribute_id = d.attribute_id);
  update patient_attribute_values set patient_id = p_survivor_id where patient_id = p_duplicate_id;
  get diagnostics v_count = row_count;
  v_moved := v_moved || jsonb_build_object('patient_attribute_values', v_count);

  -- external_reference is unique per account (patients_external_reference_uniq)
  -- and the duplicate is only deleted at the end, so copying its reference
  -- onto the survivor below collided with the duplicate's own copy. That is
  -- the commonest pair there is -- a record made at the front desk and the
  -- PracticeHub import of the same person -- and the merge refused it with
  -- "duplicate key value". Take the reference off the duplicate first; the
  -- field merge reads it from here instead.
  select external_reference into v_dup_external_reference from patients where id = p_duplicate_id;
  if v_dup_external_reference is not null then
    update patients set external_reference = null where id = p_duplicate_id;
  end if;

  -- Field-level merge: the survivor keeps everything it already has, and only
  -- its blanks are filled from the duplicate. That is the direction that can
  -- never lose data the front desk deliberately typed -- picking the
  -- duplicate's value over a populated one would.
  --
  -- Arrays are unioned rather than replaced: a VIP tag or a marketing opt-in
  -- on either record belongs to the person, not to the row.
  --
  -- balance_cents is summed. It is not a live ledger -- it is the account
  -- balance written once at PracticeHub import (patient_live_balances is the
  -- computed one) -- so for two halves of one person the snapshot is the sum.
  update patients s set
    last_name              = coalesce(nullif(s.last_name, ''), d.last_name),
    date_of_birth          = coalesce(s.date_of_birth, d.date_of_birth),
    email                  = coalesce(nullif(s.email, ''), d.email),
    occupation             = coalesce(nullif(s.occupation, ''), d.occupation),
    emergency_contact      = coalesce(nullif(s.emergency_contact, ''), d.emergency_contact),
    referral_source        = coalesce(nullif(s.referral_source, ''), d.referral_source),
    notes                  = coalesce(nullif(s.notes, ''), d.notes),
    external_reference     = coalesce(nullif(s.external_reference, ''), v_dup_external_reference),
    address                = coalesce(nullif(s.address, ''), d.address),
    national_id            = coalesce(nullif(s.national_id, ''), d.national_id),
    sticky_note            = coalesce(nullif(s.sticky_note, ''), d.sticky_note),
    gender                 = coalesce(nullif(s.gender, ''), d.gender),
    preferred_name         = coalesce(nullif(s.preferred_name, ''), d.preferred_name),
    chief_complaint        = coalesce(nullif(s.chief_complaint, ''), d.chief_complaint),
    red_flags              = coalesce(nullif(s.red_flags, ''), d.red_flags),
    yellow_flags           = coalesce(nullif(s.yellow_flags, ''), d.yellow_flags),
    diagnosis              = coalesce(nullif(s.diagnosis, ''), d.diagnosis),
    goals                  = coalesce(nullif(s.goals, ''), d.goals),
    postal_code            = coalesce(nullif(s.postal_code, ''), d.postal_code),
    city                   = coalesce(nullif(s.city, ''), d.city),
    country                = coalesce(nullif(s.country, ''), d.country),
    photo_storage_path     = coalesce(nullif(s.photo_storage_path, ''), d.photo_storage_path),
    clinic_id              = coalesce(s.clinic_id, d.clinic_id),
    default_practitioner_id = coalesce(s.default_practitioner_id, d.default_practitioner_id),
    user_id                = coalesce(s.user_id, d.user_id),
    tags                   = (select coalesce(array_agg(distinct x), '{}') from unnest(s.tags || d.tags) x),
    marketing_channels     = (select coalesce(array_agg(distinct x), '{}') from unnest(s.marketing_channels || d.marketing_channels) x),
    -- Who may be contacted, and through whom, belongs to the person: if
    -- either record says minor, the merged one does, and keeps the tutor its
    -- messages go to. Before this a child flagged minor on the record that
    -- was deleted became directly contactable. Never the patient's own tutor
    -- or referrer: the duplicate may point at the survivor.
    is_minor               = s.is_minor or d.is_minor,
    tutor_patient_id       = coalesce(s.tutor_patient_id,
                                      nullif(nullif(d.tutor_patient_id, p_survivor_id), p_duplicate_id)),
    referred_by_patient_id = coalesce(s.referred_by_patient_id,
                                      nullif(nullif(d.referred_by_patient_id, p_survivor_id), p_duplicate_id)),
    app_push_opted_out     = s.app_push_opted_out or d.app_push_opted_out,
    has_phone              = s.has_phone or d.has_phone,
    do_not_contact         = s.do_not_contact or d.do_not_contact,
    balance_cents          = s.balance_cents + d.balance_cents
  from patients d
  where s.id = p_survivor_id and d.id = p_duplicate_id;

  -- Every table keyed off the duplicate has been moved above, so the cascade
  -- has nothing left to take. That sentence was already here and was wrong
  -- for payments; the guard below is what makes it checkable rather than
  -- merely intended.
  --
  -- A table added to `patients` in future and forgotten here lands in exactly
  -- the same trap, and the next one may be as quiet as payments was. RESTRICT
  -- on facturas turns the fiscal case into a loud failure; this turns the
  -- money case into one too, at the cost of one count.
  if exists (select 1 from payments where patient_id = p_duplicate_id) then
    raise exception 'merge_patients would have deleted payments still on the duplicate record (patient %)', p_duplicate_id
      using errcode = 'restrict_violation';
  end if;

  delete from patients where id = p_duplicate_id;

  return v_moved;
end;
$$;
