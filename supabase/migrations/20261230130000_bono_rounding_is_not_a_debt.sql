-- A few cents of rounding left a prepaid bono session reading as owed.
--
-- A bono's sessions are charged at its price over its sessions, rounded to the
-- cent. Sessions drawn here add up to the price exactly (the last one takes
-- the remainder), but those imported from another system were each rounded:
-- 12 x 31,67 = 380,04 on a bono of 380,00. The patient's balance ends a few
-- cents below zero, and the last session of their NEXT bono, paid in full, was
-- then raised unpaid for its whole 35,00 because the balance was 34,95.
--
-- So a session counts as covered when the money falls short by no more than
-- rounding can explain. The same number is in utils/bonoVisitCharge.ts
-- (BONO_ROUNDING_SLACK_CENTS), which decides when the session is drawn; these
-- two decide when a bono's money arrives and when it is taken away. Receipts
-- already raised are not touched here.
create or replace function public.bono_rounding_slack_cents()
returns integer
language sql
immutable
set search_path = public
as $$ select 50 $$;

comment on function public.bono_rounding_slack_cents() is
  'How far short a family''s money may fall and still cover a bono session: half a cent per session, for a hundred sessions. Keep equal to BONO_ROUNDING_SLACK_CENTS in utils/bonoVisitCharge.ts.';

revoke all on function public.bono_rounding_slack_cents() from public, anon, authenticated;
grant execute on function public.bono_rounding_slack_cents() to service_role;

-- From 20261119194013, with the slack. Same signature, so its grants stand.
create or replace function public.settle_covered_bono_session_charges(p_patient_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance bigint;
  v_updated integer;
begin
  if p_patient_id is null then
    return 0;
  end if;

  -- Run as the definer, so the whole family is read whatever the caller's own
  -- RLS would show -- a family bono's money sits on the owner's record.
  v_balance := public.patient_family_balance_cents(p_patient_id);

  with family as (
    select m as patient_id from public.patient_family_members(p_patient_id) m
  ),
  open_charges as (
    select i.id,
           i.created_at,
           greatest(0, i.total_cents - coalesce((
             select sum(p.amount_cents) from payments p where p.invoice_id = i.id
           ), 0)) as remaining_cents
    from invoices i
    join family f on f.patient_id = i.patient_id
    where i.status = 'unpaid'
      and not i.is_refund
      and exists (
        select 1 from invoice_line_items li
        where li.invoice_id = i.id and li.package_purchase_id is not null
      )
      and not exists (
        select 1 from invoice_line_items li
        where li.invoice_id = i.id and li.package_purchase_id is null
      )
  ),
  running as (
    select id,
           sum(remaining_cents) over (
             order by created_at, id
             rows between unbounded preceding and current row
           ) as cumulative_cents
    from open_charges
  ),
  pool as (
    select v_balance + coalesce((select sum(remaining_cents) from open_charges), 0) as cents
  )
  update invoices i
  set status = 'paid'
  from running r, pool
  where i.id = r.id
    and r.cumulative_cents <= pool.cents + public.bono_rounding_slack_cents()
    and i.status = 'unpaid';

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

-- From 20261228160000, with the slack.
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
  -- Cents a bono's rounding left are not a session short.
  v_short := v_short - public.bono_rounding_slack_cents();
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
