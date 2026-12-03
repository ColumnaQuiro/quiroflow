-- settle_imported_invoices() reopened imported receipts that were settled in
-- QuiroFlow.
--
-- It decides each imported invoice's status by covering the oldest visits
-- first with the patient's (household's) PracticeHub payments, and it counted
-- only those: payments with a phpay- reference. Money taken in QuiroFlow
-- against an imported receipt -- a write-off, or the 5,00 left to pay on it --
-- was not in the sum, so every PracticeHub sync recomputed the receipt as
-- unpaid and put it back.
--
-- The case that found it: a patient paid 90,00 in PracticeHub for a 45,00
-- visit and then had a 50,00 one, leaving 5,00 owed. The clinic wrote the
-- 5,00 off (a 'write_off' payment on that receipt) and the receipt was marked
-- paid. The next sync would have counted 725,00 of PracticeHub money against
-- 730,00 of imported visits, again, and reopened it.
--
-- A payment allocated to an imported invoice now settles THAT invoice: its
-- total in the running sum is what is left after those payments, so it draws
-- only the remainder from the pool. PracticeHub payments are never allocated
-- (PracticeHub records no allocation), so this changes nothing for a clinic
-- that has not taken money against an imported receipt.
--
-- Same signature, body otherwise unchanged (20261106120000), so the grants on
-- it stand.
create or replace function public.settle_imported_invoices(p_account_id uuid, p_limit integer default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  if auth.uid() is not null and not has_permission(p_account_id, 'data_admin') then
    raise exception 'Not permitted';
  end if;

  with recursive
  reach (patient_id, member) as (
    select p.id, p.id from patients p where p.account_id = p_account_id
    union
    select r.patient_id, e.b
    from reach r
    join package_share_edges e on e.a = r.member and e.account_id = p_account_id
  ),
  -- One stable id per component. Every member reaches the same set, so the
  -- minimum is the same for all of them; text because uuid has no min().
  household as (
    select patient_id, min(member::text) as gid
    from reach
    group by patient_id
  ),
  paid as (
    select h.gid, sum(pay.amount_cents) as paid_cents
    from payments pay
    join household h on h.patient_id = pay.patient_id
    where pay.account_id = p_account_id
      and pay.external_reference like 'phpay-%'
    group by h.gid
  ),
  -- What QuiroFlow has taken against each imported invoice: collected there,
  -- written off, paid from credit. It settles that invoice directly.
  allocated as (
    select pay.invoice_id, sum(pay.amount_cents) as allocated_cents
    from payments pay
    where pay.account_id = p_account_id
      and pay.invoice_id is not null
      and coalesce(pay.external_reference, '') not like 'phpay-%'
    group by pay.invoice_id
  ),
  running as (
    select i.id,
           i.status as current_status,
           h.gid,
           sum(greatest(i.total_cents - coalesce(a.allocated_cents, 0), 0)) over (
             partition by h.gid
             order by i.created_at, i.id
             rows between unbounded preceding and current row
           ) as cumulative_cents
    from invoices i
    join household h on h.patient_id = i.patient_id
    left join allocated a on a.invoice_id = i.id
    where i.account_id = p_account_id
      and i.external_reference like 'phinv-%'
      and i.status <> 'void'
  ),
  decided as (
    select r.id,
           case when coalesce(p.paid_cents, 0) >= r.cumulative_cents then 'paid' else 'unpaid' end as status
    from running r
    left join paid p on p.gid = r.gid
  ),
  -- Only the rows that would change, and at most p_limit of them. The
  -- running totals above are computed over every invoice regardless, so a
  -- batch never changes the answer for the rows left for the next call.
  pending as (
    select d.id, d.status
    from decided d
    join running r on r.id = d.id
    where r.current_status <> d.status
    order by d.id
    limit p_limit
  )
  update invoices i
  set status = pd.status
  from pending pd
  where i.id = pd.id and i.status <> pd.status and i.status <> 'void';

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;
