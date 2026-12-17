-- The database stops making HTTP calls itself: an outbox, drained by a worker.
--
-- pg_net is a Supabase extension. Amazon RDS does not offer it, and the move
-- to AWS (one RDS PostgreSQL + one EC2 running the app) has to work without
-- it. Two kinds of call are made by pg_net today:
--
--   * 18 pg_cron jobs that call a *-cron endpoint on a schedule. On AWS
--     EventBridge Scheduler calls those endpoints instead; nothing here.
--   * Calls made because something happened, from inside a transaction:
--       - dispatch_receptionist_reply (20261012164054): one AI receptionist
--         conversation, or one clinic's weekly suggestions, each in its own
--         function call so the tick does not wait for them.
--       - fn_dispatch_webhook_event (0021, last restated in
--         20261214074836_sample_data.sql): a clinic's developer webhooks.
--
-- The second kind now writes a row to http_outbox in the same transaction,
-- and a worker (server/utils/httpOutbox.ts) claims due rows with FOR UPDATE
-- SKIP LOCKED, makes the call, and records how it went: done, a retry at a
-- later time, or failed after its last attempt. A webhook now has retries
-- with backoff and its outcome on webhook_deliveries, which pg_net never gave
-- it (0021: "fine for a first version, worth adding later").
--
-- The worker runs two ways:
--   * On AWS, `node scripts/outbox-worker.mjs` in the worker container calls
--     /api/platform/outbox-cron about once a second.
--   * On Supabase, the pg_cron job outbox-worker-minute calls the same
--     endpoint, and only when there is something to do (http_outbox_due()).
--
-- Where pg_net exists (Supabase), a receptionist call is still also made at
-- once by pg_net -- carrying the row's id, so the endpoint claims the row and
-- records the outcome -- and the cron only picks up rows that call never
-- claimed. A reply therefore waits no longer than it does today.
--
-- And until the worker has run at least once in the last 15 minutes, nothing
-- changes at all where pg_net exists: the calls are made exactly as before
-- and no row is written. That covers the time between this migration being
-- applied (on merge) and the code that drains the outbox being released, and
-- falls back to pg_net again if the cron ever stops. Without pg_net (RDS)
-- the outbox is the only way.

-- ---------------------------------------------------------------------
-- pg_net, only where it is installed
-- ---------------------------------------------------------------------
create or replace function public.has_pg_net()
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from pg_catalog.pg_extension where extname = 'pg_net');
$$;

-- net.http_post through EXECUTE, so nothing that calls this needs the net
-- schema to exist; null where it does not.
create or replace function public.pg_net_post(p_url text, p_body jsonb, p_headers jsonb, p_timeout_ms integer)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request_id bigint;
begin
  if not public.has_pg_net() then
    return null;
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := $4)'
    into v_request_id
    using p_url, p_body, p_headers, p_timeout_ms;
  return v_request_id;
end;
$$;

revoke all on function public.has_pg_net() from public, anon, authenticated;
revoke all on function public.pg_net_post(text, jsonb, jsonb, integer) from public, anon, authenticated;
grant execute on function public.has_pg_net() to service_role;

-- ---------------------------------------------------------------------
-- The outbox
-- ---------------------------------------------------------------------
-- kind 'app': a call to one of the app's own endpoints, behind the cron
-- secret. The worker adds the secret when it sends and only to its own
-- origin, on a path it knows (APP_PATHS in httpOutbox.ts): the secret is
-- never stored, and a row cannot send it anywhere else.
-- kind 'webhook': a clinic's endpoint. Body and headers (signature included)
-- are exactly what pg_net sent, built and signed here as before; the worker
-- sends them unchanged, so a subscriber's signature check still matches.
create table public.http_outbox (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('app', 'webhook')),
  account_id uuid not null references public.accounts(id) on delete cascade,
  url text not null,
  headers jsonb not null default '{}'::jsonb,
  body text not null,
  webhook_delivery_id uuid references public.webhook_deliveries(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed', 'expired')),
  attempts integer not null default 0,
  max_attempts integer not null check (max_attempts > 0),
  -- When the worker should take it: now, or later for a retry, or (where
  -- pg_net made the call already) once that call has had its chance.
  run_at timestamptz not null default now(),
  -- While running: past this, the attempt is taken to have died.
  locked_until timestamptz,
  -- Past this a pending row is dropped rather than sent: an answer to a
  -- WhatsApp an hour late is worse than the next tick's fresh look.
  expires_at timestamptz,
  last_status integer,
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index http_outbox_due_idx on public.http_outbox (run_at) where status in ('pending', 'running');
create index http_outbox_finished_idx on public.http_outbox (finished_at) where finished_at is not null;
create index http_outbox_account_id_idx on public.http_outbox (account_id);
create index http_outbox_webhook_delivery_id_idx on public.http_outbox (webhook_delivery_id) where webhook_delivery_id is not null;

alter table public.http_outbox enable row level security;
select public.require_two_factor_on('public.http_outbox');
-- table-grants-ok: http_outbox: written by security-definer functions and read only by the service role's worker
grant select, insert, update, delete on public.http_outbox to service_role;

-- When the worker last ran. One row.
create table public.http_outbox_worker (
  id boolean primary key default true check (id),
  seen_at timestamptz not null
);
alter table public.http_outbox_worker enable row level security;
select public.require_two_factor_on('public.http_outbox_worker');
-- table-grants-ok: http_outbox_worker: one heartbeat row, written by claim_http_outbox
grant select on public.http_outbox_worker to service_role;

-- What a webhook delivery came to. Null status: sent by pg_net, which never
-- reported back (every delivery before this migration).
alter table public.webhook_deliveries
  add column status text check (status in ('pending', 'done', 'failed')),
  add column attempts integer not null default 0,
  add column response_status integer,
  add column last_error text,
  add column delivered_at timestamptz;

-- ---------------------------------------------------------------------
-- Is a worker draining it?
-- ---------------------------------------------------------------------
create or replace function public.http_outbox_worker_live()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.http_outbox_worker where seen_at > now() - interval '15 minutes');
$$;

-- What the Supabase cron asks before calling the worker: something is due,
-- or the heartbeat is getting old (so a quiet outbox stays "live" and the
-- next event goes through it rather than falling back to pg_net).
create or replace function public.http_outbox_due()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
      select 1 from public.http_outbox
      where (status = 'pending' and run_at <= now())
         or (status = 'running' and locked_until < now())
    )
    or not exists (select 1 from public.http_outbox_worker where seen_at > now() - interval '5 minutes');
$$;

revoke all on function public.http_outbox_worker_live() from public, anon, authenticated;
revoke all on function public.http_outbox_due() from public, anon, authenticated;
grant execute on function public.http_outbox_worker_live() to service_role;
grant execute on function public.http_outbox_due() to service_role;

-- ---------------------------------------------------------------------
-- Claiming and finishing
-- ---------------------------------------------------------------------
-- Up to p_limit due rows, each claimed by exactly one caller however many
-- run at once (SKIP LOCKED): status running, one more attempt, and a lock
-- the attempt must finish inside. A row whose lock ran out is due again --
-- its worker died -- unless that was its last attempt. Also records the
-- heartbeat, drops pending rows past their expiry, and prunes finished rows
-- after a week.
create or replace function public.claim_http_outbox(p_limit integer, p_lock_seconds integer)
returns setof public.http_outbox
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.http_outbox_worker as w (id, seen_at)
  values (true, now())
  on conflict (id) do update set seen_at = excluded.seen_at
    where w.seen_at < now() - interval '30 seconds';

  update public.http_outbox
  set status = 'expired', locked_until = null, finished_at = now()
  where status in ('pending', 'running')
    and expires_at < now()
    and (status = 'pending' or locked_until < now());

  with gone as (
    update public.http_outbox
    set status = 'failed', locked_until = null, finished_at = now(),
        last_error = coalesce(last_error, 'The worker stopped before this attempt finished')
    where status = 'running' and locked_until < now() and attempts >= max_attempts
    returning webhook_delivery_id, attempts, last_error
  )
  update public.webhook_deliveries d
  set status = 'failed', attempts = gone.attempts, last_error = gone.last_error
  from gone where d.id = gone.webhook_delivery_id;

  delete from public.http_outbox
  where id in (
    select id from public.http_outbox
    where finished_at < now() - interval '7 days'
    limit 500
  );

  return query
  with due as (
    select o.id
    from public.http_outbox o
    where (o.status = 'pending' and o.run_at <= now())
       or (o.status = 'running' and o.locked_until < now())
    order by o.run_at, o.id
    limit greatest(p_limit, 0)
    for update skip locked
  )
  update public.http_outbox o
  set status = 'running',
      attempts = o.attempts + 1,
      locked_until = now() + make_interval(secs => p_lock_seconds)
  from due
  where o.id = due.id
  returning o.*;
end;
$$;

-- One row, by id: what the endpoint pg_net called does first. Returns the
-- attempt number it now holds, or null when the worker (or a repeated call)
-- has it already, or it expired.
create or replace function public.claim_http_outbox_job(p_id bigint, p_lock_seconds integer)
returns integer
language sql
security definer
set search_path = ''
as $$
  update public.http_outbox
  set status = 'running',
      attempts = attempts + 1,
      locked_until = now() + make_interval(secs => p_lock_seconds)
  where id = p_id
    and status = 'pending'
    and (expires_at is null or expires_at > now())
  returning attempts;
$$;

-- How an attempt ended. Only the attempt that holds the row can finish it:
-- one whose lock ran out and was claimed again by someone else changes
-- nothing (returns null). p_retry_at, when the caller judges the failure
-- worth retrying, is honoured only with attempts left and before expiry.
-- Returns the status the row ended in.
create or replace function public.finish_http_outbox_job(
  p_id bigint,
  p_attempt integer,
  p_ok boolean,
  p_status integer,
  p_error text,
  p_retry_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.http_outbox;
  v_status text;
  v_error text := left(p_error, 1000);
begin
  select * into v_row from public.http_outbox
  where id = p_id and status = 'running' and attempts = p_attempt
  for update;
  if not found then
    return null;
  end if;

  v_status := case
    when p_ok then 'done'
    when p_retry_at is not null
      and v_row.attempts < v_row.max_attempts
      and (v_row.expires_at is null or p_retry_at < v_row.expires_at) then 'pending'
    else 'failed'
  end;

  update public.http_outbox
  set status = v_status,
      run_at = case when v_status = 'pending' then p_retry_at else run_at end,
      locked_until = null,
      last_status = p_status,
      last_error = case when p_ok then null else v_error end,
      finished_at = case when v_status in ('done', 'failed') then now() end
  where id = p_id;

  if v_row.webhook_delivery_id is not null then
    update public.webhook_deliveries
    set status = v_status,
        attempts = v_row.attempts,
        response_status = p_status,
        last_error = case when p_ok then null else v_error end,
        delivered_at = case when p_ok then now() end
    where id = v_row.webhook_delivery_id;
  end if;

  return v_status;
end;
$$;

revoke all on function public.claim_http_outbox(integer, integer) from public, anon, authenticated;
revoke all on function public.claim_http_outbox_job(bigint, integer) from public, anon, authenticated;
revoke all on function public.finish_http_outbox_job(bigint, integer, boolean, integer, text, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_http_outbox(integer, integer) to service_role;
grant execute on function public.claim_http_outbox_job(bigint, integer) to service_role;
grant execute on function public.finish_http_outbox_job(bigint, integer, boolean, integer, text, timestamptz) to service_role;

-- ---------------------------------------------------------------------
-- The receptionist's calls
-- ---------------------------------------------------------------------
-- Same signature and callers as 20261012164054 (receptionist-draft-cron,
-- resumeHeldReplies, dispatchDueReceptionistSuggestions). Returns the
-- outbox row's id now, or pg_net's request id while the worker is not live
-- -- callers only look at the error.
--
-- Where pg_net exists the call is still made at once, with the row's id in
-- the body (outboxId) so the endpoint claims and finishes the row; the row
-- waits 90 seconds before the worker may take it instead. Without pg_net
-- the worker takes it on its next pass (about a second on AWS).
create or replace function public.dispatch_receptionist_reply(p_url text, p_secret text, p_body jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pg_net boolean := public.has_pg_net();
  v_headers jsonb := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', p_secret);
  v_id bigint;
begin
  if v_pg_net and not public.http_outbox_worker_live() then
    return public.pg_net_post(p_url, p_body, v_headers, 60000);
  end if;

  insert into public.http_outbox (kind, account_id, url, headers, body, max_attempts, run_at, expires_at)
  values (
    'app',
    (p_body ->> 'accountId')::uuid,
    p_url,
    jsonb_build_object('Content-Type', 'application/json'),
    p_body::text,
    3,
    now() + case when v_pg_net then interval '90 seconds' else interval '0 seconds' end,
    now() + interval '10 minutes'
  )
  returning id into v_id;

  if v_pg_net then
    perform public.pg_net_post(p_url, p_body || jsonb_build_object('outboxId', v_id), v_headers, 60000);
  end if;
  return v_id;
end;
$$;

revoke all on function public.dispatch_receptionist_reply(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.dispatch_receptionist_reply(text, text, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- Developer webhooks
-- ---------------------------------------------------------------------
-- 20261214074836_sample_data.sql's function, unchanged up to the send: each
-- subscriber's delivery is now a webhook_deliveries row plus an outbox row,
-- retried up to 8 times over about an hour, unless pg_net is there and the
-- worker is not (the call made as before).
create or replace function public.fn_dispatch_webhook_event()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_event_type text := TG_ARGV[0];
  v_account_id uuid;
  v_row jsonb;
  v_payload jsonb;
  v_webhook record;
  v_signature text;
  v_headers jsonb;
  v_request_id bigint;
  v_delivery_id uuid;
  v_direct boolean;
  v_raw jsonb;
begin
  if TG_OP = 'DELETE' then
    v_raw := to_jsonb(OLD);
    v_row := public.webhook_public_fields(TG_TABLE_NAME, v_raw);
    v_account_id := (OLD).account_id;
  else
    v_raw := to_jsonb(NEW);
    v_row := public.webhook_public_fields(TG_TABLE_NAME, v_raw);
    v_account_id := (NEW).account_id;
  end if;

  -- invoice.paid only fires on the transition into 'paid', not every edit.
  if v_event_type = 'invoice.paid' then
    if TG_OP <> 'UPDATE' then
      return NEW;
    end if;
    if NEW.status <> 'paid' or OLD.status = 'paid' then
      return NEW;
    end if;
  end if;

  -- appointment.checked_in only fires on the null -> not-null transition.
  if v_event_type = 'appointment.checked_in' then
    if TG_OP <> 'UPDATE' then
      return NEW;
    end if;
    if NEW.checked_in_at is null or OLD.checked_in_at is not null then
      return NEW;
    end if;
  end if;

  -- *.updated: skip saves that change nothing a subscriber can see.
  if TG_OP = 'UPDATE' then
    if v_row = public.webhook_public_fields(TG_TABLE_NAME, to_jsonb(OLD)) then
      return NEW;
    end if;
  end if;

  -- Nobody subscribed: nothing to build or sign. Most accounts have no
  -- webhook at all, and this runs on every patient and appointment write.
  if not exists (
    select 1 from webhooks
    where account_id = v_account_id and enabled = true and v_event_type = any(events)
  ) then
    if TG_OP = 'DELETE' then
      return OLD;
    end if;
    return NEW;
  end if;

  -- Sample data (20261214074836_sample_data.sql) is invented: a subscriber's
  -- flow must not book, message or bill anyone because of it. The patient row
  -- says so itself; a visit or a receipt is sample when its patient is.
  -- clear_sample_data deletes the visits before their patients, so the
  -- patient is still there to be asked about here.
  if coalesce((v_raw ->> 'is_sample')::boolean, false)
     or (TG_TABLE_NAME <> 'patients' and exists (
       select 1 from patients where id = (v_raw ->> 'patient_id')::uuid and is_sample
     )) then
    if TG_OP = 'DELETE' then
      return OLD;
    end if;
    return NEW;
  end if;

  v_payload := jsonb_build_object('event', v_event_type, 'created_at', now(), 'data', v_row);
  v_direct := public.has_pg_net() and not public.http_outbox_worker_live();

  for v_webhook in
    select * from webhooks
    where account_id = v_account_id and enabled = true and v_event_type = any(events)
  loop
    v_signature := encode(hmac(v_payload::text, v_webhook.secret, 'sha256'), 'hex');
    v_headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-QuiroFlow-Event', v_event_type,
      'X-QuiroFlow-Signature', v_signature
    );
    if v_direct then
      v_request_id := public.pg_net_post(v_webhook.url, v_payload, v_headers, 5000);
      insert into webhook_deliveries (account_id, webhook_id, event_type, payload, request_id)
      values (v_account_id, v_webhook.id, v_event_type, v_payload, v_request_id);
    else
      insert into webhook_deliveries (account_id, webhook_id, event_type, payload, status)
      values (v_account_id, v_webhook.id, v_event_type, v_payload, 'pending')
      returning id into v_delivery_id;
      -- The body is the text the signature was computed over, sent as is.
      insert into http_outbox (kind, account_id, url, headers, body, webhook_delivery_id, max_attempts)
      values ('webhook', v_account_id, v_webhook.url, v_headers, v_payload::text, v_delivery_id, 8);
    end if;
  end loop;

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end;
$$;

revoke execute on function public.fn_dispatch_webhook_event() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- The Supabase cron that drains it
-- ---------------------------------------------------------------------
-- Cloned from appointment-same-day-15min so the URL and the secret header
-- stay exactly that job's and appear nowhere in the repo (CLAUDE.md,
-- "Scheduling a cron"), with a condition so a quiet minute costs no
-- function call. Every minute: a webhook waits at most about a minute, and
-- a receptionist call pg_net could not make is picked up 90 seconds after
-- it was written. Where that job does not exist (local, CI, RDS) nothing is
-- scheduled: on AWS the worker container drains the outbox.
do $$
declare
  v_command text;
begin
  if not exists (select 1 from pg_catalog.pg_namespace where nspname = 'cron') then
    return;
  end if;
  select command into v_command from cron.job where jobname = 'appointment-same-day-15min';
  if v_command is null or position('/api/automations/same-day-cron' in v_command) = 0 then
    raise notice 'appointment-same-day-15min not found: outbox-worker-minute not scheduled';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'outbox-worker-minute') then
    perform cron.unschedule('outbox-worker-minute');
  end if;
  perform cron.schedule(
    'outbox-worker-minute',
    '* * * * *',
    regexp_replace(replace(v_command, '/api/automations/same-day-cron', '/api/platform/outbox-cron'), ';\s*$', '')
      || E'\n  where public.http_outbox_due();'
  );
end;
$$;
