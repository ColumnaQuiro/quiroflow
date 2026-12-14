-- Bonos that expire.
--
-- A clinic can now say, on a bono in Settings › Bonos, that it expires: N
-- days, weeks, months or years, counted from the sale or from the first
-- session (canvas "Bonos que caducan", 14 Dec 2026). Before this nothing in
-- QuiroFlow had a date on a bono, so a ten-session bono bought in 2022 could
-- still be drawn on today.
--
-- The rule lives on the template (packages) and is COPIED onto each sale
-- (package_purchases), the way name, sessions and price already are: changing
-- the rule changes what is sold from then on and nothing already sold. That
-- is also why packages.expiry_since exists. A sale only takes the rule when it
-- was made after the rule was set, so an importer writing a 2023 bono against
-- a template that gained an expiry yesterday does not hand it a date that
-- has long passed.
--
-- An expired bono is CLOSED (is_closed = true), not a new state. Everything
-- that asks "what can this patient draw on?" -- the checkout, the calendar,
-- the care plan, the patient app, the automations, the receptionist -- already
-- leaves closed bonos out, in some twenty places across web, mobile and SQL,
-- so closing it is what makes "it cannot be used" true everywhere at once.
-- The screens tell "Caducado" from PracticeHub's "Cerrado" by expires_at.
-- Extending the date (the Billing tab's "Cambiar caducidad") reopens it.
--
-- Closing happens three ways, so that no path depends on another:
--   * close_expired_bonos(), every fifteen minutes, for bonos nobody touches;
--   * the update trigger, on any write to a bono whose date has come;
--   * a guard that refuses taking a session from an expired bono, for the
--     minutes between midnight and the next run.
-- expires_at is the first day the bono can NOT be used ("caduca el 14 dic"):
-- it is expired once the clinic's date reaches it.

alter table public.packages
  add column if not exists expires_after_count integer,
  add column if not exists expires_after_unit text,
  add column if not exists expires_from text not null default 'purchase',
  add column if not exists expiry_since timestamptz;

alter table public.packages drop constraint if exists packages_expiry_rule;
alter table public.packages add constraint packages_expiry_rule check (
  (expires_after_count is null and expires_after_unit is null)
  or (expires_after_count between 1 and 1000 and expires_after_unit in ('day', 'week', 'month', 'year'))
);
alter table public.packages drop constraint if exists packages_expires_from;
alter table public.packages add constraint packages_expires_from check (expires_from in ('purchase', 'first_session'));

comment on column public.packages.expires_after_count is
  'How long a bono sold from this template lasts, with expires_after_unit. Null: it does not expire.';
comment on column public.packages.expires_from is
  'purchase: the date is fixed at the sale. first_session: it is fixed when the first session is taken.';
comment on column public.packages.expiry_since is
  'When the expiry rule last changed. Only sales made after it take the rule, so imported history is not dated.';

alter table public.package_purchases
  add column if not exists expires_at date,
  add column if not exists expires_after_count integer,
  add column if not exists expires_after_unit text,
  add column if not exists expires_from text;

alter table public.package_purchases drop constraint if exists package_purchases_expiry_rule;
alter table public.package_purchases add constraint package_purchases_expiry_rule check (
  (expires_after_count is null and expires_after_unit is null)
  or (expires_after_count between 1 and 1000 and expires_after_unit in ('day', 'week', 'month', 'year')
      and expires_from in ('purchase', 'first_session'))
);

comment on column public.package_purchases.expires_at is
  'The first day this bono can no longer be used, in the clinic''s calendar. Null: no date (yet, for one that counts from its first session).';
comment on column public.package_purchases.expires_after_count is
  'The expiry rule copied from the template at the sale; with expires_from = first_session, what expires_at is set from when the first session is taken.';

create index if not exists package_purchases_expiring_idx
  on public.package_purchases (expires_at)
  where expires_at is not null and not is_closed;

-- The clinic's today for an account. A bono belongs to an account, not a
-- clinic; an account's clinics share a country, so its first clinic's zone
-- stands for all of them.
create or replace function public.bono_today(p_account_id uuid)
returns date
language sql
stable
security definer
set search_path to 'public'
as $$
  select (now() at time zone coalesce(
    (select nullif(c.timezone, '') from clinics c where c.account_id = p_account_id order by c.created_at limit 1),
    'Europe/Madrid'))::date;
$$;
revoke all on function public.bono_today(uuid) from public, anon;
grant execute on function public.bono_today(uuid) to authenticated, service_role;

create or replace function public.bono_expiry_interval(p_count integer, p_unit text)
returns interval
language sql
immutable
as $$
  select case p_unit
    when 'day' then make_interval(days => p_count)
    when 'week' then make_interval(weeks => p_count)
    when 'month' then make_interval(months => p_count)
    when 'year' then make_interval(years => p_count)
  end;
$$;

-- packages: stamp when the rule changes.
create or replace function public.packages_stamp_expiry_since()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if tg_op = 'INSERT'
     or new.expires_after_count is distinct from old.expires_after_count
     or new.expires_after_unit is distinct from old.expires_after_unit
     or new.expires_from is distinct from old.expires_from then
    new.expiry_since := case when new.expires_after_count is null then null else now() end;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_packages_expiry_since on public.packages;
create trigger trg_packages_expiry_since before insert or update on public.packages
  for each row execute function public.packages_stamp_expiry_since();

-- A sale copies its template's rule, and, counted from the sale, its date.
create or replace function public.package_purchases_take_expiry()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_pkg record;
begin
  if new.package_id is not null and new.expires_at is null and new.expires_after_count is null then
    select expires_after_count, expires_after_unit, expires_from, expiry_since
      into v_pkg
      from packages where id = new.package_id;
    if v_pkg.expires_after_count is not null and v_pkg.expiry_since is not null
       and new.purchased_at >= v_pkg.expiry_since - interval '1 minute' then
      new.expires_after_count := v_pkg.expires_after_count;
      new.expires_after_unit := v_pkg.expires_after_unit;
      new.expires_from := v_pkg.expires_from;
      if v_pkg.expires_from = 'purchase' then
        new.expires_at := (public.bono_today(new.account_id) + public.bono_expiry_interval(v_pkg.expires_after_count, v_pkg.expires_after_unit))::date;
      end if;
    end if;
  end if;
  -- Written with a date already come (an import, a hand-made row): closed
  -- from the start rather than open until the next cron run.
  if new.expires_at is not null and new.expires_at <= public.bono_today(new.account_id) then
    new.is_closed := true;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_package_purchases_take_expiry on public.package_purchases;
create trigger trg_package_purchases_take_expiry before insert on public.package_purchases
  for each row execute function public.package_purchases_take_expiry();

-- On every write: date a first-session bono when its first session is taken,
-- refuse a session from an expired bono, close one whose date has come, and
-- reopen one whose date was moved past today.
create or replace function public.package_purchases_keep_expiry()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_today date;
begin
  if new.expires_at is null and old.expires_at is null
     and new.expires_after_count is null then
    return new;
  end if;
  v_today := public.bono_today(new.account_id);

  -- Staff draw on an expired bono. The service role (importers, crons) is let
  -- through, as every other guard here lets it through.
  if new.sessions_used > old.sessions_used
     and old.expires_at is not null and old.expires_at <= v_today
     and new.expires_at is not distinct from old.expires_at
     and auth.uid() is not null then
    raise exception 'bono_expired: este bono caducó el %', to_char(old.expires_at, 'DD/MM/YYYY')
      using errcode = 'P0001', hint = 'bono_expired';
  end if;

  if new.expires_at is null and new.expires_after_count is not null
     and new.expires_from = 'first_session'
     and old.sessions_used = 0 and new.sessions_used > 0 then
    new.expires_at := (v_today + public.bono_expiry_interval(new.expires_after_count, new.expires_after_unit))::date;
  end if;

  if new.expires_at is distinct from old.expires_at and old.is_closed
     and old.expires_at is not null and old.expires_at <= v_today
     and (new.expires_at is null or new.expires_at > v_today) then
    -- Extended: it was closed by its date, and the date has moved.
    new.is_closed := false;
  elsif new.expires_at is not null and new.expires_at <= v_today then
    new.is_closed := true;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_package_purchases_keep_expiry on public.package_purchases;
create trigger trg_package_purchases_keep_expiry before update on public.package_purchases
  for each row execute function public.package_purchases_keep_expiry();

-- What the cron runs. Touching the row is enough: the trigger above closes it.
create or replace function public.close_expired_bonos()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_closed integer;
begin
  update package_purchases pp
     set is_closed = true
   where not pp.is_closed
     and pp.expires_at is not null
     and pp.expires_at <= public.bono_today(pp.account_id);
  get diagnostics v_closed = row_count;
  return v_closed;
end;
$$;
revoke all on function public.close_expired_bonos() from public, anon, authenticated;

-- Pure SQL, no URL or secret, so it is scheduled here (as 0153 and the
-- segment refresh are), and off the :00/:15 marks the HTTP crons use.
do $$
begin
  perform cron.unschedule('close-expired-bonos');
exception when others then
  null;
end $$;
select cron.schedule('close-expired-bonos', '3,18,33,48 * * * *', $$select public.close_expired_bonos()$$);

-- patient_ledger, restated from 20261210104150 with each bono's expiry date and
-- rule, so the Billing tab can tell an expired bono from a closed one.
create or replace function public.patient_ledger(p_patient_id uuid, p_detail boolean default false)
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  select jsonb_build_object(
    'invoices', coalesce((
      select jsonb_agg(to_jsonb(i) order by i.created_at desc) from (
        select id, invoice_number, status, total_cents, created_at, is_refund, refunds_invoice_id, refunds_payment_id, appointment_id
        from invoices
        where patient_id = p_patient_id
      ) i
    ), '[]'::jsonb),
    -- By patient, not through their invoices: money on account has no
    -- invoice. team_members is who recorded it, as the embed returned it.
    'payments', coalesce((
      select jsonb_agg(to_jsonb(p)) from (
        select pay.id, pay.invoice_id, pay.amount_cents, pay.method, pay.paid_at, pay.package_purchase_id,
               pay.external_reference, pay.purpose, pay.created_by, pay.stripe_payment_intent_id,
               (select jsonb_build_object('full_name', tm.full_name) from team_members tm where tm.id = pay.created_by) as team_members
        from payments pay
        where pay.patient_id = p_patient_id
      ) p
    ), '[]'::jsonb),
    'account_credits', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.created_at) from (
        select id, amount_cents, reason, method, invoice_id, payment_id, created_at, external_reference, is_spend
        from account_credits
        where patient_id = p_patient_id
      ) c
    ), '[]'::jsonb),
    -- Unordered, as the summary's own select was: it shows the first.
    'active_memberships', coalesce((
      select jsonb_agg(to_jsonb(m)) from (
        select id, membership_name, status
        from patient_memberships
        where patient_id = p_patient_id and status = 'active'
      ) m
    ), '[]'::jsonb),
    -- Each bono with every payment linked to it, whoever's record it was
    -- taken on (utils/bonoOwed, BONO_PAYMENTS_EMBED).
    'package_purchases', coalesce((
      select jsonb_agg(to_jsonb(b) order by b.purchased_at desc) from (
        select pp.id, pp.package_name, pp.sessions_total, pp.sessions_used, pp.price_cents, pp.purchased_at,
               pp.invoice_id, pp.owed_cents, pp.installments, pp.installment_cents, pp.installment_amounts, pp.is_closed, pp.expires_at, pp.expires_after_count, pp.expires_after_unit, pp.expires_from, pp.charged_at_purchase,
               coalesce((
                 select jsonb_agg(jsonb_build_object(
                   'id', bp.id,
                   'invoice_id', bp.invoice_id,
                   'amount_cents', bp.amount_cents,
                   'method', bp.method,
                   'paid_at', bp.paid_at,
                   'package_purchase_id', bp.package_purchase_id,
                   'external_reference', bp.external_reference,
                   'purpose', bp.purpose,
                   'patient_id', bp.patient_id,
                   'patients', (select jsonb_build_object('first_name', payer.first_name, 'last_name', payer.last_name) from patients payer where payer.id = bp.patient_id)
                 ))
                 from payments bp
                 where bp.package_purchase_id = pp.id
               ), '[]'::jsonb) as payments
        from package_purchases pp
        where pp.patient_id = p_patient_id
      ) b
    ), '[]'::jsonb),
    -- Bonos shared TO this patient, read through the shares table as staff
    -- read them. Null where the bono itself is not the caller's to see.
    'package_shares', coalesce((
      select jsonb_agg(to_jsonb(s)) from (
        select (
          select jsonb_build_object(
            'id', pp.id,
            'package_name', pp.package_name,
            'sessions_total', pp.sessions_total,
            'sessions_used', pp.sessions_used,
            'price_cents', pp.price_cents,
            'purchased_at', pp.purchased_at,
            'invoice_id', pp.invoice_id,
            'owed_cents', pp.owed_cents,
            'installments', pp.installments,
            'installment_cents', pp.installment_cents,
            'installment_amounts', pp.installment_amounts,
            'is_closed', pp.is_closed,
            'expires_at', pp.expires_at,
            'expires_after_count', pp.expires_after_count,
            'expires_after_unit', pp.expires_after_unit,
            'expires_from', pp.expires_from,
            'charged_at_purchase', pp.charged_at_purchase,
            'patients', (select jsonb_build_object('first_name', o.first_name, 'last_name', o.last_name) from patients o where o.id = pp.patient_id)
          )
          from package_purchases pp
          where pp.id = sh.package_purchase_id
        ) as package_purchases
        from package_purchase_shares sh
        where sh.patient_id = p_patient_id
      ) s
    ), '[]'::jsonb),
    -- A patient cannot read the shares table (it has only a staff policy), so
    -- when it shows them nothing get_my_shared_packages answers instead, as
    -- it did in a second request. Null when the table did answer.
    'my_shared_packages', case
      when not exists (select 1 from package_purchase_shares sh where sh.patient_id = p_patient_id)
      then coalesce((select jsonb_agg(to_jsonb(g)) from get_my_shared_packages(p_patient_id) g), '[]'::jsonb)
    end,

    -- Visits drawn on someone else's bono, from either side: this patient had
    -- the visit (patient_id) or owns the bono (owner_patient_id). other_patient
    -- is the other side, as far as the caller may read them.
    'shared_bono_draws', coalesce((
      select jsonb_agg(to_jsonb(d) order by d.created_at) from (
        select sd.invoice_id, sd.invoice_number, sd.created_at, sd.patient_id, sd.owner_patient_id, sd.package_name, sd.amount_cents,
               (select jsonb_build_object('first_name', o.first_name, 'last_name', o.last_name) from patients o where o.id = sd.owner_patient_id) as other_patient
        from shared_bono_draws sd
        where sd.patient_id = p_patient_id
        union all
        select sd.invoice_id, sd.invoice_number, sd.created_at, sd.patient_id, sd.owner_patient_id, sd.package_name, sd.amount_cents,
               (select jsonb_build_object('first_name', o.first_name, 'last_name', o.last_name) from patients o where o.id = sd.patient_id) as other_patient
        from shared_bono_draws sd
        where sd.owner_patient_id = p_patient_id
      ) d
    ), '[]'::jsonb),

    -- From here down: the Billing tab's own cards.
    'line_items', case when p_detail then coalesce((
      select jsonb_agg(to_jsonb(l)) from (
        select li.invoice_id, li.description, li.package_purchase_id
        from invoice_line_items li
        join invoices i on i.id = li.invoice_id
        where i.patient_id = p_patient_id
      ) l
    ), '[]'::jsonb) end,
    'package_sessions', case when p_detail then coalesce((
      select jsonb_agg(to_jsonb(s) order by s.used_at) from (
        select ps.id, ps.amount_cents, ps.used_at, ps.appointment_id, ps.package_purchase_id,
               (select count(*) from package_sessions later
                 where later.package_purchase_id = ps.package_purchase_id
                   and (later.used_at, later.id) > (ps.used_at, ps.id)) as sessions_after,
               (select jsonb_build_object('package_name', pp.package_name, 'sessions_total', pp.sessions_total, 'sessions_used', pp.sessions_used)
                from package_purchases pp where pp.id = ps.package_purchase_id) as package_purchases
        from package_sessions ps
        where ps.patient_id = p_patient_id
      ) s
    ), '[]'::jsonb) end,
    'payment_schedules', case when p_detail then coalesce((
      select jsonb_agg(to_jsonb(s)) from (
        select id, package_purchase_id, patient_membership_id, "interval", interval_count, installments_total, installments_paid, status
        from payment_schedules
        where patient_id = p_patient_id
      ) s
    ), '[]'::jsonb) end,
    'stripe_payment_events', case when p_detail then coalesce((
      select jsonb_agg(to_jsonb(e) order by e.period_start desc) from (
        select id, payment_schedule_id, period_start, amount_cents, status
        from stripe_payment_events
        where payment_schedule_id in (select id from payment_schedules where patient_id = p_patient_id)
      ) e
    ), '[]'::jsonb) end,
    'memberships', case when p_detail then coalesce((
      select jsonb_agg(to_jsonb(m) order by m.started_at desc) from (
        select pm.id, pm.membership_name, pm.price_cents, pm.status, pm.started_at, pm.billing_interval, pm.billing_interval_count,
               (select jsonb_build_object('billing_interval', pl.billing_interval, 'billing_interval_count', pl.billing_interval_count) from memberships pl where pl.id = pm.membership_id) as memberships
        from patient_memberships pm
        where pm.patient_id = p_patient_id
      ) m
    ), '[]'::jsonb) end,
    'membership_payments', case when p_detail then coalesce((
      select jsonb_agg(to_jsonb(mp) order by mp.period_start desc) from (
        select pay.id, pay.patient_membership_id, pay.period_start, pay.amount_cents, pay.status
        from membership_payments pay
        join patient_memberships pm on pm.id = pay.patient_membership_id
        where pm.patient_id = p_patient_id
      ) mp
    ), '[]'::jsonb) end,
    -- An array, not the one row: the old read was a maybeSingle(), which
    -- answers null for two rows, and a scalar subquery would raise instead
    -- and take the whole ledger with it.
    'stripe_customers', case when p_detail then coalesce((
      select jsonb_agg(to_jsonb(c)) from (
        select stripe_customer_id, default_payment_method_id
        from patient_stripe_customers
        where patient_id = p_patient_id
      ) c
    ), '[]'::jsonb) end
  );
$function$;

revoke all on function public.patient_ledger(uuid, boolean) from public, anon;
grant execute on function public.patient_ledger(uuid, boolean) to authenticated, service_role;
