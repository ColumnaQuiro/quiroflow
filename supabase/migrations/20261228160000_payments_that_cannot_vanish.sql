-- Four ways a payment could leave the books wrong, found reviewing the money
-- screens on 28 Dec 2026.
--
-- 1. An autopay instalment collected by Stripe carries the Stripe invoice
--    (stripe_invoice_id) and not always the payment intent. Only the payment
--    intent was checked, so its amount and its method could be changed and it
--    could be recorded as never made. change_payment_date() already checks
--    both. A GoCardless payment's method could be changed too.
-- 2. Any payment could be deleted, whoever had charged it: money that did
--    move vanished from the books. A refund is how it goes back.
-- 3. A payment with a refund against it could be deleted, leaving the refund
--    alone: money out for money that never came in.
-- 4. Deleting a bono together with its payments left the receipts of its
--    visits as paid, with nothing paying for them, so nobody saw them as owed.
--
-- Only people are held to 1-3. The service role (webhooks, imports, crons)
-- and a cascade (a patient or an account being deleted) pass.

-- Charged by Stripe or GoCardless on its own.
create or replace function public._charged_by_processor(p public.payments)
returns boolean
language sql
immutable
set search_path to 'public', 'pg_temp'
as $$
  select p.stripe_payment_intent_id is not null
      or p.stripe_invoice_id is not null
      or p.gocardless_payment_id is not null;
$$;
revoke all on function public._charged_by_processor(public.payments) from public, anon;
grant execute on function public._charged_by_processor(public.payments) to authenticated, service_role;

-- From 20261112194344. The processor check goes before the pass
-- correct_payment_amount() gives itself: that function only looks at the
-- payment intent.
create or replace function public.payments_amount_change()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
begin
  if new.amount_cents is not distinct from old.amount_cents then
    return new;
  end if;
  if auth.uid() is not null and public._charged_by_processor(old) then
    raise exception 'This payment was charged through a payment processor; its amount is a fact. Refund it instead.'
      using errcode = 'check_violation', hint = 'processor';
  end if;
  if coalesce(current_setting('quiroflow.correcting_payment', true), '') = 'on' then
    return new;
  end if;
  if exists (
    select 1 from facturas f
    where f.payment_id = old.id and f.kind <> 'rectificativa' and f.annulled_at is null
  ) then
    raise exception 'A factura was issued for this payment, so its amount can only be corrected through correct_payment_amount(), which issues the rectificativa.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- From 20261008070424.
create or replace function public.payments_method_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.method is not distinct from old.method then
    return new;
  end if;

  if old.stripe_payment_intent_id is not null then
    raise exception 'This payment was charged by card through Stripe; its method cannot be changed.'
      using errcode = 'check_violation', hint = 'processor';
  end if;
  if auth.uid() is not null and public._charged_by_processor(old) then
    raise exception 'This payment was charged through a payment processor; its method cannot be changed.'
      using errcode = 'check_violation', hint = 'processor';
  end if;
  if old.method in ('credit', 'write_off') or new.method in ('credit', 'write_off') then
    raise exception 'Account credit and write-offs are not money; a payment cannot be changed to or from one.'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

-- pg_trigger_depth() is 1 for a delete somebody made, directly or through a
-- function, and more for one a foreign key made.
create or replace function public.payments_delete_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then
    return old;
  end if;
  if public._charged_by_processor(old) then
    raise exception 'This payment was charged through a payment processor; it did happen. Refund it instead.'
      using errcode = 'check_violation', hint = 'processor';
  end if;
  if exists (select 1 from invoices i where i.refunds_payment_id = old.id and i.status <> 'void') then
    raise exception 'Part of this payment has already been refunded.'
      using errcode = 'check_violation', hint = 'refunded';
  end if;
  return old;
end;
$$;
revoke all on function public.payments_delete_guard() from public, anon, authenticated;

drop trigger if exists payments_delete_guard on payments;
create trigger payments_delete_guard
  before delete on payments
  for each row execute function public.payments_delete_guard();

-- The receipts of a bono's visits, once its payments are gone: as many of
-- them as nothing pays for any more, newest first, because money settles the
-- oldest first (settle_covered_bono_session_charges). Never for more than was
-- deleted, so a debt the clinic already carried unseen from an import is not
-- brought up by this.
create or replace function public._reopen_bono_charges(p_package_purchase_id uuid, p_patient_id uuid, p_deleted_cents bigint)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_open bigint;
  v_short bigint;
  v_rows integer;
begin
  -- What the family already shows as owed is part of its balance.
  select coalesce(sum(greatest(0, i.total_cents - coalesce((
           select sum(p.amount_cents) from payments p where p.invoice_id = i.id
         ), 0))), 0)
  into v_open
  from invoices i
  where i.patient_id in (select m from public.patient_family_members(p_patient_id) m)
    and i.status = 'unpaid' and not i.is_refund;

  v_short := least(p_deleted_cents, -public.patient_family_balance_cents(p_patient_id)::bigint - v_open);
  if v_short <= 0 then
    return 0;
  end if;

  with charges as (
    select i.id, i.created_at,
           i.total_cents - coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = i.id), 0) as unpaid_cents
    from invoices i
    where i.status = 'paid' and not i.is_refund
      and exists (select 1 from invoice_line_items li where li.invoice_id = i.id and li.package_purchase_id = p_package_purchase_id)
      and not exists (select 1 from invoice_line_items li where li.invoice_id = i.id and li.package_purchase_id is distinct from p_package_purchase_id)
  ),
  running as (
    select id, sum(unpaid_cents) over (order by created_at desc, id desc rows between unbounded preceding and current row) - unpaid_cents as before_cents
    from charges
    where unpaid_cents > 0
  )
  update invoices i set status = 'unpaid'
  from running r
  where i.id = r.id and r.before_cents < v_short;
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;
revoke all on function public._reopen_bono_charges(uuid, uuid, bigint) from public, anon, authenticated;

-- From 20261216063014, with the receipts reopened when its payments are
-- deleted. Same signature, so the existing grants stand.
create or replace function public.void_bono(
  p_package_purchase_id uuid,
  p_payments text default null,
  p_payments_to uuid default null,
  p_sessions text default null,
  p_sessions_to uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bono package_purchases%rowtype;
  v_target package_purchases%rowtype;
  v_family uuid[];
  v_payment_count int;
  v_payment_cents bigint;
  v_payment_on_invoice int;
  v_session_count int;
  v_session_appointments uuid[];
  v_uncounted int;
  v_rows int;
  v_reopened int := 0;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if not public.mfa_satisfied() then
    raise exception 'Two-factor verification is required' using errcode = '42501', hint = 'two_factor';
  end if;

  select * into v_bono from package_purchases where id = p_package_purchase_id for update;
  if not found then
    raise exception 'Bono not found' using errcode = 'P0002';
  end if;

  if not public.is_account_member(v_bono.account_id)
     or not (public.has_permission(v_bono.account_id, 'packages_edit') or public.has_permission(v_bono.account_id, 'billing_config')) then
    raise exception 'You are not allowed to delete bonos' using errcode = '42501', hint = 'packages';
  end if;
  if not (
    v_bono.account_id in (select public.my_all_patient_scope_accounts())
    or (v_bono.account_id, v_bono.patient_id) in (select * from public.my_own_patient_access())
  ) then
    raise exception 'You do not have access to this patient' using errcode = '42501', hint = 'patient';
  end if;

  if exists (
    select 1 from payment_schedules
    where package_purchase_id = v_bono.id and status in ('active', 'past_due')
  ) then
    raise exception 'This bono has autopay running; cancel it first' using errcode = 'P0001', hint = 'has_autopay';
  end if;

  select count(*), coalesce(sum(amount_cents), 0), count(*) filter (where invoice_id is not null)
  into v_payment_count, v_payment_cents, v_payment_on_invoice
  from payments where package_purchase_id = v_bono.id;

  select count(*), coalesce(array_agg(appointment_id) filter (where appointment_id is not null), '{}')
  into v_session_count, v_session_appointments
  from package_sessions where package_purchase_id = v_bono.id;

  -- Sessions on the counter with no row behind them: a bono imported from
  -- PracticeHub arrives with sessions_used and none of its visits.
  v_uncounted := greatest(coalesce(v_bono.sessions_used, 0) - v_session_count, 0);

  -- Whose bonos may take what this one held: the owner's own, their family's
  -- (patient_relations, either direction), whoever this bono was shared with,
  -- and the owners of any bono shared with them.
  select array_agg(distinct x) into v_family from (
    select v_bono.patient_id as x
    union all select r.related_patient_id from patient_relations r where r.patient_id = v_bono.patient_id
    union all select r.patient_id from patient_relations r where r.related_patient_id = v_bono.patient_id
    union all select s.patient_id from package_purchase_shares s where s.package_purchase_id = v_bono.id
    union all select pp.patient_id
      from package_purchase_shares s join package_purchases pp on pp.id = s.package_purchase_id
      where s.patient_id = v_bono.patient_id
  ) f;

  -- ---- the money -------------------------------------------------------
  if v_payment_count > 0 then
    if p_payments is null or p_payments not in ('move', 'keep', 'delete') then
      raise exception 'Say what to do with the payments on this bono' using errcode = 'P0001', hint = 'payments_choice';
    end if;
    if not public.has_permission(v_bono.account_id, 'payments_allocate') then
      raise exception 'You are not allowed to change payments' using errcode = '42501', hint = 'payments';
    end if;
    -- Every payment's own patient, too: one taken on a relative's record.
    if exists (
      select 1 from payments p
      where p.package_purchase_id = v_bono.id
        and not (
          p.account_id in (select public.my_all_patient_scope_accounts())
          or (p.account_id, p.patient_id) in (select * from public.my_own_patient_access())
        )
    ) then
      raise exception 'You do not have access to every patient who paid towards this bono' using errcode = '42501', hint = 'patient';
    end if;

    if p_payments = 'move' then
      select * into v_target from package_purchases where id = p_payments_to for update;
      if not found or v_target.account_id <> v_bono.account_id or v_target.id = v_bono.id
         or not (v_target.patient_id = any (v_family)) then
        raise exception 'Choose another bono of this patient or their family' using errcode = 'P0001', hint = 'payments_target';
      end if;
      if v_target.is_closed then
        raise exception 'That bono is closed' using errcode = 'P0001', hint = 'target_closed';
      end if;
      update payments set package_purchase_id = v_target.id where package_purchase_id = v_bono.id;
    elsif p_payments = 'keep' then
      update payments set package_purchase_id = null where package_purchase_id = v_bono.id;
    else
      if not public.has_permission(v_bono.account_id, 'financials_edit_all') then
        raise exception 'You are not allowed to delete payments' using errcode = '42501', hint = 'payments_delete';
      end if;
      if v_payment_on_invoice > 0 then
        raise exception 'A payment on this bono is also against a receipt; keep it or move it instead' using errcode = 'P0001', hint = 'payment_on_invoice';
      end if;
      delete from payments where package_purchase_id = v_bono.id;
    end if;
    get diagnostics v_rows = row_count;
    if v_rows <> v_payment_count then
      raise exception 'The payments on this bono changed while it was being deleted; try again' using errcode = '40001';
    end if;

    -- The visits keep their charge. With the money gone nothing pays for
    -- them, so they are owed again.
    if p_payments = 'delete' then
      v_reopened := public._reopen_bono_charges(v_bono.id, v_bono.patient_id, v_payment_cents);
    end if;
  end if;

  -- ---- the sessions ----------------------------------------------------
  -- A bono whose only used sessions are imported ones asks only when the
  -- caller says something: a client from before this passes nothing there,
  -- and those sessions go with the bono, as they always did.
  if v_session_count > 0 or (v_uncounted > 0 and p_sessions is not null) then
    if p_sessions is null or p_sessions not in ('move', 'drop') then
      raise exception 'Say what to do with the sessions used from this bono' using errcode = 'P0001', hint = 'sessions_choice';
    end if;
    if not public.has_permission(v_bono.account_id, 'billing_access') then
      raise exception 'You are not allowed to change bono sessions' using errcode = '42501', hint = 'sessions';
    end if;

    if p_sessions = 'move' then
      select * into v_target from package_purchases where id = p_sessions_to for update;
      if not found or v_target.account_id <> v_bono.account_id or v_target.id = v_bono.id
         or not (v_target.patient_id = any (v_family)) then
        raise exception 'Choose another bono of this patient or their family' using errcode = 'P0001', hint = 'sessions_target';
      end if;
      if v_target.is_closed then
        raise exception 'That bono is closed' using errcode = 'P0001', hint = 'target_closed';
      end if;
      if v_target.sessions_used + v_session_count + v_uncounted > v_target.sessions_total then
        raise exception 'That bono does not have % sessions left', v_session_count + v_uncounted using errcode = 'P0001', hint = 'target_full';
      end if;

      -- The sessions' own charges: lines that named this bono, on a visit
      -- one of these sessions covers. Any other line naming it is left to
      -- the foreign key, which empties it with the bono.
      update invoice_line_items li
      set package_purchase_id = v_target.id
      from invoices i
      where li.invoice_id = i.id
        and li.package_purchase_id = v_bono.id
        and i.appointment_id = any (v_session_appointments);

      update package_sessions set package_purchase_id = v_target.id where package_purchase_id = v_bono.id;
      get diagnostics v_rows = row_count;

      -- The imported ones have no row to move: only the counter goes.
      update package_purchases set sessions_used = sessions_used + v_rows + v_uncounted where id = v_target.id;
    else
      delete from package_sessions where package_purchase_id = v_bono.id;
      get diagnostics v_rows = row_count;
    end if;
    if v_rows <> v_session_count then
      raise exception 'The sessions on this bono changed while it was being deleted; try again' using errcode = '40001';
    end if;
  end if;

  delete from package_purchases where id = v_bono.id;

  return jsonb_build_object(
    'payments', v_payment_count,
    'payment_cents', v_payment_cents,
    'payments_action', case when v_payment_count > 0 then p_payments end,
    'sessions', v_session_count,
    'sessions_action', case when v_session_count > 0 or (v_uncounted > 0 and p_sessions is not null) then p_sessions end,
    'imported_sessions', v_uncounted,
    'reopened_receipts', v_reopened
  );
end;
$$;
