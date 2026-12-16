-- Deleting a bono carries its imported sessions too.
--
-- A bono imported from PracticeHub arrives with its counter (sessions_used)
-- but none of the visits behind it: there are no package_sessions rows. On
-- 15 Dec 2026 a clinic deleted an imported bono with 2 of 12 used to replace
-- it with the right one, chose "Count on another bono", and the replacement
-- started at 0 of 12: void_bono moved rows, and there were none. The two
-- sessions had to be put back by hand. About 1,600 open imported bonos across
-- the imported clinics are in the same state.
--
-- void_bono now counts those sessions (sessions_used minus the rows) and, on
-- 'move', adds them to the target's counter beside the rows it moves; the
-- target must have room for both. 'drop' leaves them out, as before.
--
-- Compatible with the client already deployed: it only sends a sessions
-- choice when there are rows, and with no rows and no choice the imported
-- sessions still go with the bono, exactly as they did. When there are rows
-- and it chose 'move', the imported ones now go along -- which is what the
-- person asked for.
--
-- Same signature, so the existing grants stand.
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
    'imported_sessions', v_uncounted
  );
end;
$$;

revoke all on function public.void_bono(uuid, text, uuid, text, uuid) from public, anon;
grant execute on function public.void_bono(uuid, text, uuid, text, uuid) to authenticated;

comment on function public.void_bono(uuid, text, uuid, text, uuid) is
  'Deletes a bono and, in the same transaction, moves its payments to another family bono, leaves them on account, or deletes them; and moves its used sessions (imported ones with no visit included, as a count) to another bono or drops them. A choice is required for whatever is linked. Checks membership, two-factor, permissions and patient scope itself. See 20261201085241_void_bono.sql and 20261216063014_void_bono_carries_imported_sessions.sql.';
