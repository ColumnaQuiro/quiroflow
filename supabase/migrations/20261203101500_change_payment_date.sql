-- Correcting the date of a payment recorded on the wrong day.
--
-- A payment taken on Monday and typed in on Tuesday had no fix but removing
-- it and taking it again -- which reopens its receipt in between, dates the
-- new one to the day of the correction (the very thing being fixed) and
-- leaves a factura issued for it pointing at a payment that no longer exists.
-- change_payment_date() moves the payment to another day and nothing else:
-- same amount, method, receipt and factura. Every report that sums money by
-- day reads payments.paid_at, so the day it left loses it and the day it
-- arrives on gains it, with nothing to recompute.
--
-- What it deliberately leaves alone:
--   * The factura. Its issue date (FechaExpedicionFactura) is in its hash and
--     in the VeriFactu chain, and none of it is read from the payment, so a
--     payment can change day without a fiscal record changing. A factura says
--     when it was issued, not when the money arrived; one issued on a later
--     day than the payment is as valid as one issued the same day.
--   * A closed cash count. cash_shifts keeps the expected and counted cash
--     written when the day was closed; moving cash into or out of that day
--     does not rewrite them. The ledger says so before saving.
--
-- Which payments: what the desk recorded by hand. Not:
--   * a Stripe or GoCardless charge (or a GoCardless refund): the processor
--     dated it, and that date is what its dashboard, the payout and the
--     bank statement all show;
--   * 'credit': it spends a balance and is not shown as money at all;
--   * a top-up of account credit: its account_credits row keeps its own date,
--     which this would leave behind.
-- And a refund cannot end up dated before the payment it sends back, nor a
-- payment after a refund of it.
--
-- The change is audited by trg_audit_payments (20261008070424) like any other
-- update of payments: who, when, paid_at from and to.

create or replace function public.change_payment_date(
  p_payment_id uuid,
  p_paid_on date
)
returns timestamptz
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  p payments;
  v_tz text;
  v_old_day date;
  v_new timestamptz;
  v_refunded_payment payments;
  v_first_refund_day date;
begin
  select * into p from payments where id = p_payment_id for update;
  if not found then
    raise exception 'Payment % not found', p_payment_id using errcode = 'no_data_found';
  end if;

  -- Security definer: the caller's rights are checked here, the same pair
  -- changing a payment's method or removing it needs in the ledger. The
  -- service role (no auth.uid()) passes.
  if auth.uid() is not null then
    if not is_account_member(p.account_id) then
      raise exception 'not a member of account %', p.account_id using errcode = '42501';
    end if;
    if not mfa_satisfied() then
      raise exception 'Two-factor verification is required' using errcode = '42501';
    end if;
    if not (has_permission(p.account_id, 'financials_edit_all') and has_permission(p.account_id, 'payments_allocate')) then
      raise exception 'You do not have permission to change payments' using errcode = '42501';
    end if;
  end if;

  v_tz := account_timezone(p.account_id);
  v_old_day := (p.paid_at at time zone v_tz)::date;

  if p_paid_on is null then
    raise exception 'Choose the day the payment was made.' using errcode = 'check_violation';
  end if;
  if p_paid_on = v_old_day then
    raise exception 'The date is unchanged.' using errcode = 'check_violation';
  end if;
  if p_paid_on > (now() at time zone v_tz)::date then
    raise exception 'A payment cannot be dated in the future.' using errcode = 'check_violation';
  end if;
  if p.stripe_payment_intent_id is not null or p.stripe_invoice_id is not null
     or p.gocardless_payment_id is not null or p.gocardless_refund_id is not null then
    raise exception 'This payment went through a payment processor, which dated it; its date cannot be changed.' using errcode = 'check_violation';
  end if;
  if p.method = 'credit' then
    raise exception 'Spending account credit is not a payment of money; its date cannot be changed.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from account_credits c where c.payment_id = p.id) then
    raise exception 'This payment topped up account credit, which keeps its own date. Remove it and record it again on the right day.' using errcode = 'check_violation';
  end if;

  -- Not before the payment a refund sends back...
  if p.amount_cents < 0 then
    select rp.* into v_refunded_payment
    from invoices ri
    join payments rp on rp.id = ri.refunds_payment_id
    where ri.id = p.invoice_id;
    if found and p_paid_on < (v_refunded_payment.paid_at at time zone v_tz)::date then
      raise exception 'A refund cannot be dated before the payment it refunds (%).', to_char(v_refunded_payment.paid_at at time zone v_tz, 'DD/MM/YYYY')
        using errcode = 'check_violation';
    end if;
  end if;

  -- ...nor a payment after a refund of it.
  select min((r.paid_at at time zone v_tz)::date) into v_first_refund_day
  from invoices ri
  join payments r on r.invoice_id = ri.id and r.amount_cents < 0
  where ri.refunds_payment_id = p.id;
  if v_first_refund_day is not null and p_paid_on > v_first_refund_day then
    raise exception 'Part of this payment was refunded on %, so it cannot be dated after that.', to_char(v_first_refund_day, 'DD/MM/YYYY')
      using errcode = 'check_violation';
  end if;

  -- The new day at the same clinic wall-clock time, so the payment keeps its
  -- place among the others of the day it moves to.
  v_new := (p_paid_on + (p.paid_at at time zone v_tz)::time) at time zone v_tz;

  perform set_config('quiroflow.changing_payment_date', 'on', true);
  update payments set paid_at = v_new where id = p.id;
  perform set_config('quiroflow.changing_payment_date', 'off', true);

  return v_new;
end;
$$;

revoke all on function public.change_payment_date(uuid, date) from public, anon;
grant execute on function public.change_payment_date(uuid, date) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- The guard: staff change a payment's date only through the function above.
--
-- The staff write policy on payments does not look at columns, so without
-- this a REST call could re-date a Stripe charge or push a payment past its
-- own refund. Nothing in the app writes paid_at on an existing payment; the
-- importers and processor webhooks only insert, and they run as the service
-- role, which has no auth.uid() and passes.
create or replace function public.payments_date_change()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
begin
  if new.paid_at is not distinct from old.paid_at then
    return new;
  end if;
  if auth.uid() is null then
    return new;
  end if;
  if coalesce(current_setting('quiroflow.changing_payment_date', true), '') = 'on' then
    return new;
  end if;
  raise exception 'A payment''s date can only be changed through change_payment_date().'
    using errcode = 'check_violation';
end;
$$;

revoke all on function public.payments_date_change() from public, anon, authenticated;

drop trigger if exists payments_date_change on payments;
create trigger payments_date_change
  before update of paid_at on payments
  for each row execute function public.payments_date_change();
