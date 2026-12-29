-- Three gaps in who may do what, all of them reachable only straight against
-- the API with a real session, never from a screen:
--
--  1. Security-definer functions bypass RLS, so the restrictive policy "two
--     factor when required" never reached them. With a password and no code,
--     every table read empty and yet merge_patients, anonymize_patient or
--     get_audit_log answered.
--  2. A row's patient_id was never compared with its account_id: a member of
--     one clinic could write a row of their own clinic that names a patient
--     of another.
--  3. is_account_member and my_member_account_ids counted a deactivated team
--     member. Their login is banned, but the session already open went on
--     reading and writing until its token ran out.

-- 1 ---------------------------------------------------------------------
-- Patched in place rather than restated: the bodies are long, and a copy here
-- would undo whatever another migration changes in them. mfa_satisfied() is
-- true when there is no auth.uid(), so crons and the server routes pass.
do $$
declare
  v_fn regprocedure;
  v_def text;
  v_new text;
begin
  for v_fn in
    select p.oid::regprocedure
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prosecdef
      and p.proname = any (array[
        'merge_patients', 'anonymize_patient', 'keep_patient_record', 'retention_review',
        'next_invoice_number', 'next_factura_number', 'set_receipt_numbering', 'set_factura_numbering',
        'get_receipt_numbering', 'get_factura_numbering', 'verify_factura_chain',
        'factura_records_awaiting_aeat', 'factura_records_release_parked',
        'annul_factura', 'correct_factura_data', 'correct_payment_amount', 'remove_payment_and_annul',
        'refund_visit_payment', 'refund_bono_payment', 'gift_bono', 'swap_bono', 'settle_imported_invoices',
        'get_audit_log', 'get_auth_events', 'get_patient_access_log',
        'refresh_segment_members', 'lead_catch_up_with_appointments', 'record_receptionist_reply'
      ])
      and p.prosrc !~ 'mfa_satisfied'
  loop
    v_def := pg_get_functiondef(v_fn);
    v_new := regexp_replace(
      v_def, '(?n)^begin[ \t]*$',
      E'begin\n  if not public.mfa_satisfied() then\n    raise exception ''Two-factor login is required'' using errcode = ''42501'';\n  end if;\n'
    );
    if v_new = v_def then
      raise exception 'no begin line found in %', v_fn;
    end if;
    execute v_new;
  end loop;
end
$$;

do $$
declare
  v_def text := pg_get_functiondef('public.account_usage(uuid)'::regprocedure);
  v_new text := replace(v_def, 'where is_account_member(target_account_id);', 'where is_account_member(target_account_id) and public.mfa_satisfied();');
begin
  if v_new = v_def and v_def !~ 'mfa_satisfied' then
    raise exception 'account_usage has changed: add mfa_satisfied() by hand';
  end if;
  execute v_new;
end
$$;

-- 2 ---------------------------------------------------------------------
create or replace function public.patient_in_same_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The server's own jobs move rows between records on purpose, and know why.
  if new.patient_id is null or auth.uid() is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.patient_id is not distinct from old.patient_id and new.account_id is not distinct from old.account_id then
      return new;
    end if;
  end if;
  if exists (select 1 from public.patients p where p.id = new.patient_id and p.account_id is distinct from new.account_id) then
    raise exception 'This patient belongs to another clinic' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.patient_in_same_account() from public, anon, authenticated;

create or replace function public.patient_account_guard_on(target regclass)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Only where there is something to compare, and a real patient behind it.
  if (
    select count(*) from pg_attribute a
    where a.attrelid = target and a.attname in ('patient_id', 'account_id') and not a.attisdropped
  ) < 2
  or not exists (
    select 1 from pg_constraint c
    where c.conrelid = target and c.contype = 'f' and c.confrelid = 'public.patients'::regclass
  ) then
    return;
  end if;
  if exists (select 1 from pg_trigger g where g.tgrelid = target and g.tgname = 'patient_in_same_account') then
    return;
  end if;
  execute format(
    'create trigger patient_in_same_account before insert or update of patient_id, account_id on %s '
    'for each row execute function public.patient_in_same_account()', target
  );
end;
$$;
revoke all on function public.patient_account_guard_on(regclass) from public, anon, authenticated;

select public.patient_account_guard_on(c.oid::regclass)
from pg_class c
where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace;

-- A table added later gets it from the line check:rls-two-factor insists on.
create or replace function public.require_two_factor_on(target regclass)
returns void
language plpgsql
set search_path = ''
as $$
begin
  execute format(
    'create policy "two factor when required" on %s as restrictive for all to authenticated '
    'using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()))',
    target
  );
  perform public.read_only_guard_on(target);
  perform public.patient_account_guard_on(target);
end;
$$;
revoke all on function public.require_two_factor_on(regclass) from public, anon, authenticated;

-- 3 ---------------------------------------------------------------------
create or replace function public.is_account_member(target_account_id uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from team_members tm
    where tm.account_id = target_account_id
      and tm.user_id = auth.uid()
      and tm.deleted_at is null
  );
$$;

create or replace function public.my_member_account_ids()
returns setof uuid
language sql
stable security definer
set search_path to 'public'
as $$
  select tm.account_id from team_members tm where tm.user_id = auth.uid() and tm.deleted_at is null;
$$;
