-- Two people charging the same receipt, or the same bono, in the same instant
-- were both recorded: each screen reads what is left before writing
-- (utils/receiptNow), and neither can see a payment the other has not
-- finished saving. Here the second one waits for the first and is refused.
--
-- Only what is ALREADY covered in full is refused, so an odd amount still
-- goes in as it did. In production, no payment a person had taken by
-- 29 Dec 2026 was ever on something already covered.
--
-- Not held to it: the service role (Stripe and GoCardless report money that
-- did move), and imports, which carry the old system's reference.
create or replace function public.payments_not_twice()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_invoice invoices%rowtype;
  v_bono package_purchases%rowtype;
  v_paid bigint;
  v_paid_here bigint;
begin
  if auth.uid() is null or new.amount_cents <= 0 or new.external_reference is not null then
    return new;
  end if;

  if new.invoice_id is not null then
    -- The lock is what makes the second one wait. The sum is a statement of
    -- its own, so it sees what the first one saved meanwhile.
    select * into v_invoice from invoices where id = new.invoice_id for no key update;
    if found and not v_invoice.is_refund and v_invoice.total_cents > 0 then
      select coalesce(sum(amount_cents), 0) into v_paid from payments where invoice_id = new.invoice_id;
      if v_paid >= v_invoice.total_cents then
        raise exception 'Nothing is left to pay on this receipt' using errcode = 'check_violation', hint = 'already_paid';
      end if;
    end if;
  elsif new.package_purchase_id is not null then
    select * into v_bono from package_purchases where id = new.package_purchase_id for no key update;
    if found and v_bono.price_cents > 0 then
      select coalesce(sum(amount_cents), 0), coalesce(sum(amount_cents) filter (where external_reference is null), 0)
      into v_paid, v_paid_here
      from payments where package_purchase_id = new.package_purchase_id;
      -- owed_cents is what an imported bono still owed when it came over.
      if v_paid >= v_bono.price_cents and v_paid_here >= coalesce(v_bono.owed_cents, v_bono.price_cents) then
        raise exception 'Nothing is left to pay on this bono' using errcode = 'check_violation', hint = 'already_paid';
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.payments_not_twice() from public, anon, authenticated;

drop trigger if exists payments_not_twice on payments;
create trigger payments_not_twice
  before insert on payments
  for each row execute function public.payments_not_twice();
