-- A bono in plazos whose plazos are not all the same amount: "Bono 8, 160 EUR
-- now and 140 EUR later". Until now every plazo of an option was one
-- installment_cents, and package_purchases held price = installments x that,
-- so a clinic pricing its plazos differently could not sell them at all.
--
-- Templates: an option is still at most one per number of plazos. It is
-- written either as before, {"installments": 3, "installment_cents": 18000},
-- when every plazo is the same, or as {"installments": 2, "amounts_cents":
-- [16000, 14000]} when they differ. A release from before this reads only
-- installment_cents, so it skips an option of the second kind rather than
-- selling it at a wrong price (utils/bonoInstallments readInstallmentOptions).
--
-- Purchases: an equal split is recorded exactly as before. An unequal one
-- keeps installments, leaves installment_cents null and lists every plazo in
-- installment_amounts, whose sum is the price. Code from before this reads an
-- unequal purchase as paid at once -- everything owed is due -- which is the
-- safe reading, and only a sale made by this release can produce one.
--
-- patient_ledger and bono_debts are restated with the one new key; nothing
-- else in them changes.

create or replace function public.package_installment_options_valid(p_options jsonb)
returns boolean
language sql
immutable
set search_path to 'public'
as $$
  -- CASE rather than AND throughout: SQL does not promise to evaluate an AND
  -- left to right, and a cast reached before its regex would raise instead
  -- of answering false.
  select case
    when jsonb_typeof(p_options) is distinct from 'array' then false
    when jsonb_array_length(p_options) > 12 then false
    else coalesce((
      select bool_and(
               case
                 when jsonb_typeof(o) <> 'object' then false
                 when coalesce(jsonb_typeof(o -> 'installments'), '') <> 'number' then false
                 when (o ->> 'installments') !~ '^[0-9]{1,2}$' then false
                 when (o ->> 'installments')::int not between 2 and 24 then false
                 -- Equal plazos, as before.
                 when o ? 'installment_cents' and not o ? 'amounts_cents' then
                   case
                     when jsonb_typeof(o -> 'installment_cents') <> 'number' then false
                     when (o ->> 'installment_cents') !~ '^[0-9]{1,9}$' then false
                     else (o ->> 'installment_cents')::int <= 100000000
                   end
                 -- One amount per plazo.
                 when o ? 'amounts_cents' and not o ? 'installment_cents' then
                   case
                     when jsonb_typeof(o -> 'amounts_cents') <> 'array' then false
                     when jsonb_array_length(o -> 'amounts_cents') <> (o ->> 'installments')::int then false
                     else coalesce((
                       select bool_and(
                                case
                                  when jsonb_typeof(a) <> 'number' then false
                                  when a::text !~ '^[0-9]{1,9}$' then false
                                  else a::text::int <= 100000000
                                end)
                         from jsonb_array_elements(o -> 'amounts_cents') a
                     ), false)
                   end
                 else false
               end)
         and count(distinct o ->> 'installments') = count(*)
        from jsonb_array_elements(p_options) o
    ), true)
  end
$$;

comment on column packages.installment_options is
  'Prices for paying this bono in plazos, beside price_cents (paid at once). Each option is either {"installments": 3, "installment_cents": 18000} (every plazo the same) or {"installments": 2, "amounts_cents": [16000, 14000]} (one amount per plazo, in order). At most one option per number of plazos.';

alter table package_purchases
  add column installment_amounts integer[];

comment on column package_purchases.installment_amounts is
  'What each plazo costs, in order, when the bono was sold in plazos of different amounts. installment_cents is then null and price_cents is the sum. Null for a bono paid at once or in equal plazos.';

-- A CHECK cannot hold a subquery, so the sum is a function.
create or replace function public.installment_amounts_match(p_amounts integer[], p_installments integer, p_price_cents integer)
returns boolean
language sql
immutable
set search_path to 'public'
as $$
  select case
    when p_amounts is null or p_installments is null or p_price_cents is null then false
    when array_ndims(p_amounts) is distinct from 1 then false
    when cardinality(p_amounts) <> p_installments then false
    when exists (select 1 from unnest(p_amounts) a where a is null or a < 0) then false
    else (select sum(a) from unnest(p_amounts) a) = p_price_cents
  end
$$;

alter table package_purchases
  drop constraint package_purchases_installment_plan;

alter table package_purchases
  add constraint package_purchases_installment_plan
  check (
    (installments is null and installment_cents is null and installment_amounts is null)
    or (installments between 2 and 24 and installment_amounts is null
        and installment_cents >= 0 and price_cents = installments * installment_cents)
    or (installments between 2 and 24 and installment_cents is null
        and public.installment_amounts_match(installment_amounts, installments, price_cents))
  );

-- patient_ledger, restated from 20261205192418 with installment_amounts
-- beside installment_cents.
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
               pp.invoice_id, pp.owed_cents, pp.installments, pp.installment_cents, pp.installment_amounts, pp.is_closed, pp.charged_at_purchase,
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

-- bono_debts, restated from 20261111192300 with installment_amounts.
create or replace function public.bono_debts(p_newest_first boolean default false)
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  select jsonb_build_object(
    'purchases', coalesce((
      select jsonb_agg(to_jsonb(x)) from (
        select pp.id, pp.patient_id, pp.package_name, pp.sessions_total, pp.sessions_used, pp.price_cents,
               pp.purchased_at, pp.invoice_id, pp.owed_cents, pp.installments, pp.installment_cents, pp.installment_amounts, pp.external_reference,
               (
                 select jsonb_build_object('first_name', pt.first_name, 'last_name', pt.last_name)
                 from patients pt where pt.id = pp.patient_id
               ) as patients,
               (
                 select jsonb_build_object(
                   'id', i.id, 'status', i.status, 'total_cents', i.total_cents,
                   'payments', coalesce((
                     select jsonb_agg(jsonb_build_object(
                       'id', p.id, 'invoice_id', p.invoice_id, 'amount_cents', p.amount_cents,
                       'package_purchase_id', p.package_purchase_id, 'external_reference', p.external_reference, 'purpose', p.purpose
                     ))
                     from payments p where p.invoice_id = i.id
                   ), '[]'::jsonb)
                 )
                 from invoices i where i.id = pp.invoice_id
               ) as invoices
        from package_purchases pp
        -- Newest first for the report; by id for the widget, which sorts its own.
        order by case when p_newest_first then pp.purchased_at end desc, pp.id
      ) x
    ), '[]'::jsonb),
    'linked_payments', coalesce((
      select jsonb_agg(to_jsonb(p)) from (
        select id, invoice_id, amount_cents, package_purchase_id, external_reference, purpose
        from payments
        where package_purchase_id is not null
        order by id
      ) p
    ), '[]'::jsonb),
    'schedules', coalesce((
      select jsonb_agg(to_jsonb(s)) from (
        select package_purchase_id, status
        from payment_schedules
        where package_purchase_id is not null
        order by created_at, id
      ) s
    ), '[]'::jsonb)
  );
$function$;

revoke all on function public.bono_debts(boolean) from public, anon;
grant execute on function public.bono_debts(boolean) to authenticated, service_role;
