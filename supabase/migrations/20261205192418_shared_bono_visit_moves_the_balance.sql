-- A visit drawn from somebody else's bono left both balances wrong.
--
-- A bono shared within a family is paid for on the OWNER's record. When a
-- family member takes a session from it, chargeBonoVisit (utils/
-- bonoVisitInvoice) raises the session's receipt on the person who had the
-- visit and marks it paid because the FAMILY's money covers it
-- (patient_family_balance_cents, 20260923165911). No payment moves, and none
-- should: the money is already in, on the owner.
--
-- But patient_live_balances is per patient -- money in, less what was
-- charged, plus credit -- so the receipt counted against the person who had
-- the visit and the money stayed counted for the owner:
--
--   owner pays 400 EUR for a 10-session bono shared with their child;
--   the child takes 3 sessions at 40, three receipts marked paid.
--
--                 money in   charged   balance before   balance now
--   owner              400         0             +400          +280
--   child                0       120             -120             0
--   family             400       120             +280          +280
--
-- The family total was always right, which is why the charge decisions built
-- on it were. Each record on its own was not: the owner read 120 EUR of
-- credit that was really the child's sessions, and the child read 120 EUR of
-- debt for visits their family had prepaid. Spendable credit is derived from
-- the balance (utils/owing spendableCreditOf), so the desk was offered the
-- owner's phantom credit as money to spend -- one owner showed +3,374 EUR.
--
-- The fix moves the value, not the money: for every paid receipt whose bono
-- line draws on ANOTHER patient's bono, the part of it no payment covered is
-- added back to the person who had the visit and taken off the bono's owner.
-- Inside a family it nets to zero, so patient_family_balance_cents, and with
-- it every paid/unpaid decision (chargeBonoVisit,
-- settle_covered_bono_session_charges), is exactly what it was.
--
-- Only receipts that carry a bono line (invoice_line_items.package_purchase_id)
-- are looked at, so imported Quirocitas receipts, which have no lines, are
-- never reached. One clinic's split was also corrected by hand on 5 Dec 2026
-- with balance-only account_credits rows (external_reference
-- 'bono-cutover-familia-...') on both sides of each family, and that
-- correction counted the visits taken in QuiroFlow up to then as well: it
-- netted every family in that clinic as of that instant, from their
-- balances, including members whose share came to 0 and so got no row. So a
-- receipt older than the FIRST familia row IN ITS ACCOUNT is left out -- it
-- has been moved once already. Measured before writing this: without that
-- rule eleven beneficiaries there would have gone into credit by their own
-- sessions and two owners into debt. Every other account has no such rows
-- and is moved over its whole history. The cutoff is the first row, not the
-- latest, so a corrective row added later does not silently stop receipts
-- after 5 Dec from moving -- and such a row must only correct what came
-- before that cutoff, or it double counts against this term. An UNPAID receipt is left where it is -- the person who had the visit
-- does owe it until the family's money covers it, and once it does
-- (settle_covered_bono_session_charges) the receipt turns paid and moves.
-- A void or refund receipt moves nothing.
--
-- "Covered by a payment" is any payment on the receipt, money or credit:
-- that part was paid by the person who had the visit, not by the bono.

-- What the exclusion below looks up, once per candidate receipt. A handful of
-- rows, in one account.
create index if not exists account_credits_familia_correction_idx
  on public.account_credits (account_id, created_at)
  where external_reference like 'bono-cutover-familia%';

-- One row per receipt and bono owner: what that receipt drew from the owner's
-- prepayment. The single definition the balance below, patient_ledger and
-- the screens (utils/owing sharedBonoBalanceCentsOf) all read.
create or replace view public.shared_bono_draws
  with (security_invoker = true)
  as
  select
    i.id as invoice_id,
    i.account_id,
    i.patient_id,
    pp.patient_id as owner_patient_id,
    i.invoice_number,
    i.created_at,
    min(pp.package_name) as package_name,
    least(
      sum(li.price_cents * li.quantity),
      greatest(0, i.total_cents - coalesce(paid.amount_cents, 0))
    )::integer as amount_cents
  from invoices i
  join invoice_line_items li on li.invoice_id = i.id
  join package_purchases pp on pp.id = li.package_purchase_id
  left join lateral (
    select sum(pay.amount_cents) as amount_cents
    from payments pay
    where pay.invoice_id = i.id
  ) paid on true
  where i.status = 'paid'
    and not coalesce(i.is_refund, false)
    and pp.patient_id <> i.patient_id
    -- Already moved by hand: the FIRST 'bono-cutover-familia' correction in
    -- this account netted every family in it as of the moment it was
    -- written, so nothing before it is moved again. Do not "simplify" this
    -- away (see the header). The first, not the latest, so the cutoff stays
    -- put when a later corrective row is added.
    and i.created_at >= coalesce((
      select min(c.created_at)
      from account_credits c
      where c.account_id = i.account_id
        and c.external_reference like 'bono-cutover-familia%'
    ), '-infinity'::timestamptz)
  group by i.id, pp.patient_id, paid.amount_cents
  having least(
      sum(li.price_cents * li.quantity),
      greatest(0, i.total_cents - coalesce(paid.amount_cents, 0))
    ) > 0;

comment on view public.shared_bono_draws is
  'Paid receipts drawn on another patient''s bono, and what each drew from the owner''s prepayment (the part no payment on the receipt covered). patient_live_balances adds amount_cents to patient_id and takes it off owner_patient_id.';

select public.grant_data_api('public.shared_bono_draws');
revoke all on public.shared_bono_draws from anon;

-- patient_live_balances, restated from 20261118100728 with the shared bono
-- term added to balance_cents. Every column stays, in order, and
-- security_invoker is restated: replacing the view without it once made it
-- SECURITY DEFINER. outstanding_cents does not change: it reads unpaid
-- receipts, and this term only ever looks at paid ones.
create or replace view public.patient_live_balances
  with (security_invoker = true)
  as
  select
    p.id as patient_id,
    p.account_id,
    (
      coalesce(pay.paid_cents, 0) - coalesce(inv.invoiced_cents, 0) + coalesce(cred.credit_cents, 0)
      + coalesce(drawn_in.amount_cents, 0) - coalesce(drawn_out.amount_cents, 0)
    )::integer as balance_cents,
    least(
      coalesce(owed.unpaid_cents, 0),
      greatest(0, coalesce(owed.charged_cents, 0) - coalesce(pay.paid_cents, 0))
    )::integer as outstanding_cents
  from patients p
  left join lateral (
    select sum(i.total_cents) as invoiced_cents
    from invoices i
    where i.patient_id = p.id and i.status <> 'void'
  ) inv on true
  left join lateral (
    select sum(pay.amount_cents) as paid_cents
    from payments pay
    where pay.patient_id = p.id
      and pay.method <> 'credit'
  ) pay on true
  left join lateral (
    -- Credit granted without a payment. A row restating a payment (payment_id)
    -- is that payment, counted above; a spend row (is_spend) is credit moving,
    -- not money. The cutover entries count whatever they carry.
    select sum(c.amount_cents) as credit_cents
    from account_credits c
    where c.patient_id = p.id
      and (
        (c.payment_id is null and not c.is_spend)
        or coalesce(c.external_reference, '') like 'bono-cutover-%'
      )
  ) cred on true
  left join lateral (
    -- Visits this patient had on someone else's bono: the owner's money paid them.
    select sum(d.amount_cents) as amount_cents
    from shared_bono_draws d
    where d.patient_id = p.id
  ) drawn_in on true
  left join lateral (
    -- Visits others had on this patient's bonos: this patient's money paid them.
    select sum(d.amount_cents) as amount_cents
    from shared_bono_draws d
    where d.owner_patient_id = p.id
  ) drawn_out on true
  left join lateral (
    select
      sum(greatest(0, i.total_cents - coalesce(alloc.allocated_cents, 0)))
        filter (where i.status <> 'paid') as unpaid_cents,
      sum(i.total_cents) as charged_cents
    from invoices i
    left join lateral (
      select sum(pp.amount_cents) as allocated_cents
      from payments pp
      where pp.invoice_id = i.id
    ) alloc on true
    where i.patient_id = p.id
      and i.status <> 'void'
      and coalesce(i.is_refund, false) = false
  ) owed on true;

revoke all on public.patient_live_balances from anon;

-- patient_ledger, restated from 20261204191500 with one new key,
-- shared_bono_draws: the rows above where this patient is either side, so
-- usePatientFinancialSummary adds the same term to the balance it shows and
-- the Money tab can say whose visit used the owner's bono. Nothing else
-- changes, and a release still reading the old keys reads them as before.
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
               pp.invoice_id, pp.owed_cents, pp.installments, pp.installment_cents, pp.is_closed, pp.charged_at_purchase,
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
            'is_closed', pp.is_closed,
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
