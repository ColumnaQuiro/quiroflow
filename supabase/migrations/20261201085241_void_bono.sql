-- Deleting a bono says what happens to its money and its sessions.
--
-- The Billing tab's "Delete" on a bono was a bare `delete from
-- package_purchases`. Two things point at a bono with `on delete set null`:
--
--   payments.package_purchase_id          (0159)
--   package_sessions.package_purchase_id  (0155)
--
-- so a bono that had been paid for, or drawn from, did not take those with it.
-- It left them behind, unlinked. On 30 Nov 2026 a clinic sold two personal
-- Bono 12 by mistake, each paid 210 EUR by transfer and each with one session
-- used, deleted both the next morning and sold one shared family bono instead.
-- What was left:
--
--   - two 210 EUR payments belonging to no bono, which the balance counts as
--     money on account: the family read as 420 EUR in credit on top of the
--     new bono;
--   - two package_sessions belonging to no bono, still covering their visits,
--     so neither visit could be drawn from the new bono either.
--
-- The confirm dialog had mentioned the used sessions and said nothing about
-- the money. PracticeHub calls this "void" and asks; so does this, now.
--
-- void_bono deletes the bono and, in the same transaction, does what the
-- person chose with what hung off it:
--
--   payments  'move'   onto another bono of the same patient or family. The
--                      bono-payment trigger (20261119194013) then settles the
--                      session charges that money covers, as for any payment
--                      linked to a bono.
--             'keep'   unlinked and left as money on account -- what the old
--                      delete did, now said out loud. Purpose is left as it
--                      was: an 'on_account' payment is paired with an
--                      account_credits row (Add credit), and this one has none.
--             'delete' removed. Needs financials_edit_all + payments_allocate,
--                      the same pair Delete payment asks for in the ledger. A
--                      factura issued for one survives it (20260915160852), as
--                      it does there. Refused for a payment that is also
--                      against an invoice: taking it off that invoice is a
--                      ledger correction, not part of voiding a bono.
--   sessions  'move'   onto another bono with room for them: each session row
--                      and its charge's line now name the other bono, and its
--                      counter goes up by as many. The charges themselves are
--                      not repriced -- each visit already has its receipt.
--             'drop'   the session rows are removed, so the visits read as not
--                      drawn from any bono and can be logged against another.
--                      Their charges stay: the visit happened and was charged.
--
-- A choice is required for whatever exists and ignored otherwise, so a bono
-- with nothing linked deletes exactly as before.
--
-- SECURITY DEFINER, because moving a session re-keys its charge's line and
-- the invoice-line policy only lets most roles edit a receipt on its own day
-- -- a session moved the next morning (the case above) would have been
-- refused halfway. So the function checks for itself what the policies would
-- have: membership, two-factor (mfa_satisfied(); RLS's restrictive policies do
-- not reach a definer), packages_edit or billing_config for the bono,
-- payments_allocate for its money, billing_access for its sessions, and the
-- caller's patient scope. The read-only guard and the audit triggers on
-- payments and package_purchases are triggers, not policies, and run as they
-- always do, attributed to the caller through auth.uid().
--
-- Also refused: a bono with Stripe autopay still running on it. The schedule
-- would cascade away here while Stripe went on charging the card.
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
  v_rows int;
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
  end if;

  -- ---- the sessions ----------------------------------------------------
  if v_session_count > 0 then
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
      if v_target.sessions_used + v_session_count > v_target.sessions_total then
        raise exception 'That bono does not have % sessions left', v_session_count using errcode = 'P0001', hint = 'target_full';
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

      update package_purchases set sessions_used = sessions_used + v_rows where id = v_target.id;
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
    'sessions_action', case when v_session_count > 0 then p_sessions end
  );
end;
$$;

revoke all on function public.void_bono(uuid, text, uuid, text, uuid) from public, anon;
grant execute on function public.void_bono(uuid, text, uuid, text, uuid) to authenticated;

comment on function public.void_bono(uuid, text, uuid, text, uuid) is
  'Deletes a bono and, in the same transaction, moves its payments to another family bono, leaves them on account, or deletes them; and moves its used sessions to another bono or drops them. A choice is required for whatever is linked. Checks membership, two-factor, permissions and patient scope itself. See 20261201085241_void_bono.sql.';
