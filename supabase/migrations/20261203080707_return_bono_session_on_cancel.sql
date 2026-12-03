-- A bono session drawn on a visit that is then cancelled -- or deleted --
-- goes back to the bono.
--
-- The calendar's checkout now charges a visit the same way whenever the
-- patient pays, so a session of a bono they hold -- or of one sold there and
-- then -- can be drawn on a visit that has not happened yet. Cancelling that
-- visit used to leave the session spent: the bono one session short, and the
-- session's charge standing against the patient's balance for a visit that
-- never took place. Money paid ahead already goes back (prepaid-visit.post.ts);
-- this is the same for a session.
--
-- The bono half of undo_visit (20261006170032), for a visit that was never
-- completed: the session row deleted, the bono's counter given the session
-- back, and the session's own charge -- the receipt carrying nothing but the
-- bono's line, utils/bonoVisitInvoice -- voided, not deleted, so its number
-- stays accounted for. All or nothing.
--
-- SECURITY INVOKER on purpose, as undo_visit: every write is made under the
-- caller's own policies, and a write RLS filters away raises instead of
-- quietly matching nothing, which rolls back everything before it.
--
-- Refused: a visit that is neither cancelled nor deleted, a completed one
-- (undone with undo_visit, deleted or not), and a session whose charge has a
-- payment against it -- money that came in is a refund, from the patient's
-- Money tab. A deleted visit is the calendar's "Eliminar cita" (deleted_at):
-- it will never take its session either.
create or replace function public.return_visit_bono_session(p_appointment_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_appt appointments%rowtype;
  v_session package_sessions%rowtype;
  v_charge_ids uuid[] := '{}';
  v_voided text[] := '{}';
  v_rows int;
begin
  select * into v_appt from appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;
  if v_appt.status = 'completed' or (v_appt.status <> 'cancelled' and v_appt.deleted_at is null) then
    raise exception 'Only a cancelled or deleted visit gives its bono session back' using errcode = 'P0001', hint = 'not_cancelled';
  end if;

  select * into v_session from package_sessions where appointment_id = p_appointment_id;
  if not found then
    return jsonb_build_object('session_returned', false);
  end if;

  -- The session's own charge: every line on it is the bono's.
  select coalesce(array_agg(i.id), '{}') into v_charge_ids
  from invoices i
  where i.appointment_id = p_appointment_id
    and i.status <> 'void'
    and not coalesce(i.is_refund, false)
    and exists (select 1 from invoice_line_items l where l.invoice_id = i.id and l.package_purchase_id = v_session.package_purchase_id)
    and not exists (select 1 from invoice_line_items l where l.invoice_id = i.id and l.package_purchase_id is distinct from v_session.package_purchase_id);

  if exists (select 1 from payments p where p.invoice_id = any (v_charge_ids)) then
    raise exception 'This session''s charge has a payment recorded; refund it from the patient''s Money tab instead'
      using errcode = 'P0001', hint = 'has_payment';
  end if;

  delete from package_sessions where id = v_session.id;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'You are not allowed to return a bono session' using errcode = '42501', hint = 'bono_session';
  end if;

  update package_purchases
  set sessions_used = greatest(sessions_used - 1, 0)
  where id = v_session.package_purchase_id;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'You are not allowed to change this bono' using errcode = '42501', hint = 'bono';
  end if;

  if cardinality(v_charge_ids) > 0 then
    with voided as (
      update invoices set status = 'void' where id = any (v_charge_ids) returning invoice_number
    )
    select coalesce(array_agg(invoice_number), '{}') into v_voided from voided;
    if cardinality(v_voided) < cardinality(v_charge_ids) then
      raise exception 'You are not allowed to void this session''s charge' using errcode = '42501', hint = 'invoice';
    end if;
  end if;

  return jsonb_build_object(
    'session_returned', true,
    'package_purchase_id', v_session.package_purchase_id,
    'voided_invoices', to_jsonb(v_voided)
  );
end;
$$;

revoke all on function public.return_visit_bono_session(uuid) from public, anon;
grant execute on function public.return_visit_bono_session(uuid) to authenticated;

comment on function public.return_visit_bono_session(uuid) is
  'Gives a cancelled or deleted (never completed) visit''s bono session back: the session row deleted, the bono''s counter decremented and the session''s charge voided, in one transaction under the caller''s RLS. Refuses a completed visit, one neither cancelled nor deleted, and a charge with a payment on it.';
