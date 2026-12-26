-- Putting right what the desk recorded, in one step: gift a bono, swap it for
-- another, annul or correct a factura, correct a bono payment's amount, and
-- mark "No vino" on a visit already charged.
--
-- An issued factura is never edited or deleted. Each of these leaves the
-- document the correction calls for:
--   * issued by mistake (the payment never happened) -> registro de anulación
--   * money handed back, or an amount put right      -> rectificativa por diferencias (I)
--   * wrong name, NIF, address or concept            -> rectificativa por sustitución (S)
--
-- Functions starting with an underscore are the shared steps. They check no
-- permission and are executable by nobody: the public functions check, then
-- call them.

-- ---------------------------------------------------------------------------
-- facturas: a rectificativa that replaces the one it names
-- ---------------------------------------------------------------------------
-- 'S' restates the whole invoice; rectified_* is what it replaces (the AEAT's
-- ImporteRectificacion). In the books it adds amount - rectified, which is 0,
-- so the original goes on counting in the period it was issued in. Null is
-- every rectificativa before this: the difference, 'I'.
alter table facturas
  add column if not exists rectification_type text check (rectification_type in ('S', 'I')),
  add column if not exists rectified_base_cents integer,
  add column if not exists rectified_tax_cents integer;

alter table package_purchases
  add column if not exists gifted_at timestamptz,
  -- A team member, without a foreign key on purpose: a second one to
  -- team_members makes every existing embed between the two ambiguous
  -- (PGRST201), including in the release already live.
  add column if not exists gifted_by uuid,
  add column if not exists gift_reason text;

-- The one document that stands for a factura today: itself, or the last
-- rectificativa that replaced it. Run as the caller, so RLS decides.
create or replace function public.factura_in_force(p_factura_id uuid)
returns table (id uuid, number text)
language plpgsql stable
set search_path to 'public'
as $$
declare
  v_id uuid := p_factura_id;
  v_next uuid;
begin
  loop
    select f.id into v_next from facturas f
    where f.rectifies_factura_id = v_id and f.rectification_type = 'S' and f.annulled_at is null
    order by f.issued_at desc limit 1;
    exit when v_next is null;
    v_id := v_next;
  end loop;
  return query select f.id, f.number from facturas f where f.id = v_id;
end;
$$;

create or replace function public._factura_root(p_factura_id uuid)
returns uuid language sql stable set search_path to 'public' as $$
  with recursive up as (
    select id, rectifies_factura_id from facturas where id = p_factura_id
    union
    select f.id, f.rectifies_factura_id from facturas f join up on f.id = up.rectifies_factura_id
  )
  select id from up where rectifies_factura_id is null limit 1;
$$;

-- What one document says after its corrections by difference.
create or replace function public._factura_net(p_factura_id uuid, out amount integer, out base integer, out tax integer)
language sql stable set search_path to 'public' as $$
  select sum(amount_cents)::integer, sum(coalesce(tax_base_cents, amount_cents))::integer, sum(coalesce(tax_amount_cents, 0))::integer
  from facturas
  where annulled_at is null
    and (id = p_factura_id or (rectifies_factura_id = p_factura_id and rectification_type is distinct from 'S'));
$$;

-- ---------------------------------------------------------------------------
-- The registro's TipoFactura
-- ---------------------------------------------------------------------------
-- R5 corrects a factura simplificada, whatever is wrong with it; R4 is any
-- other correction of the data (AEAT FAQ, 27 Nov 2026); R1 stays for the
-- amounts of a full one, as every rectificativa here has gone until now.
create or replace function public.record_factura_alta()
returns trigger
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_nif text;
  v_prev text;
  v_generated timestamptz := now();
  v_input text;
  v_environment text;
  v_issued_on date;
  v_type text := factura_invoice_type(new.kind);
begin
  if new.kind = 'rectificativa' then
    if exists (
      select 1 from factura_records r
      where r.factura_id = new.rectifies_factura_id and r.record_type = 'alta' and r.invoice_type in ('F2', 'R5')
    ) then
      v_type := 'R5';
    elsif new.rectification_type = 'S' then
      v_type := 'R4';
    end if;
  end if;

  v_issued_on := (new.issued_at at time zone coalesce(
    (select c.timezone from clinics c where c.id = new.issuer_clinic_id),
    account_timezone(new.account_id)
  ))::date;

  perform pg_advisory_xact_lock(hashtext('factura_records'), hashtext(new.account_id::text));

  select c.tax_id into v_nif
  from clinics c
  where c.account_id = new.account_id
  order by c.created_at
  limit 1;

  select case
           when a.verifactu_mode = 'live'
                and a.verifactu_production_from is not null
                and v_generated >= a.verifactu_production_from
             then 'production'
           else 'test'
         end
    into v_environment
  from accounts a
  where a.id = new.account_id;
  v_environment := coalesce(v_environment, 'test');

  select r.huella into v_prev
  from factura_records r
  where r.account_id = new.account_id
    and r.environment = v_environment
  order by r.sequence desc
  limit 1;

  v_input := factura_huella_input(
    coalesce(v_nif, ''),
    new.number,
    v_issued_on,
    v_type,
    coalesce(new.tax_amount_cents, 0),
    new.amount_cents,
    v_prev,
    v_generated
  );

  insert into factura_records (
    account_id, factura_id, record_type, issuer_nif, serie_number, issued_on,
    invoice_type, cuota_total_cents, importe_total_cents, generated_at,
    previous_huella, huella, huella_spec_version, environment
  ) values (
    new.account_id, new.id, 'alta', coalesce(v_nif, ''), new.number,
    v_issued_on, v_type,
    coalesce(new.tax_amount_cents, 0), new.amount_cents, v_generated,
    v_prev, factura_huella(v_input), factura_huella_spec_version(), v_environment
  );

  return new;
end;
$function$;

-- ---------------------------------------------------------------------------
-- An issued factura keeps the details it was issued with
-- ---------------------------------------------------------------------------
-- The name, NIF and address were read live from the record, so editing a
-- patient rewrote every factura they had been given. Now the first edit
-- writes the old details onto their facturas. One case goes the other way: a
-- record with no NIF that gets one is being COMPLETED, and the factura that
-- was waiting for it takes the new details, as it always has.
create or replace function public.freeze_factura_recipient()
returns trigger
language plpgsql security definer
set search_path to 'public'
as $$
declare
  r patients%rowtype;
begin
  if new.anonymized_at is not null and old.anonymized_at is null then
    -- The document stays, the person's details do not.
    update facturas set recipient_name = null, recipient_nif = null, recipient_address = null
    where coalesce(recipient_patient_id, patient_id) = new.id
      and (patient_id = new.id or recipient_patient_id = new.id)
      and (recipient_name is not null or recipient_nif is not null or recipient_address is not null);
    return null;
  end if;

  if nullif(btrim(old.national_id), '') is null and nullif(btrim(new.national_id), '') is not null then
    r := new;
  else
    r := old;
  end if;

  update facturas set
    recipient_name = nullif(btrim(concat_ws(' ', r.first_name, r.last_name)), ''),
    -- A simplificada does not name its recipient's NIF.
    recipient_nif = case when kind = 'simplified' then recipient_nif else coalesce(recipient_nif, nullif(btrim(r.national_id), '')) end,
    recipient_address = coalesce(recipient_address,
      nullif(concat_ws(', ', nullif(btrim(r.address), ''), nullif(btrim(concat_ws(' ', r.postal_code, r.city)), ''), nullif(btrim(r.country), '')), ''))
  where (patient_id = new.id or recipient_patient_id = new.id)
    and coalesce(recipient_patient_id, patient_id) = new.id
    and recipient_name is null;
  return null;
end;
$$;

drop trigger if exists patients_freeze_factura_recipient on patients;
create trigger patients_freeze_factura_recipient
  after update on patients
  for each row
  when ((old.first_name, old.last_name, old.national_id, old.address, old.postal_code, old.city, old.country, old.anonymized_at)
        is distinct from
        (new.first_name, new.last_name, new.national_id, new.address, new.postal_code, new.city, new.country, new.anonymized_at))
  execute function public.freeze_factura_recipient();

-- A correction is addressed like the document it corrects, its fixed details
-- included.
create or replace function public.fill_factura_recipient()
returns trigger
language plpgsql security definer
set search_path to 'public'
as $$
declare
  f facturas;
begin
  if new.rectifies_factura_id is not null then
    select * into f from facturas where id = new.rectifies_factura_id;
    new.recipient_patient_id := coalesce(new.recipient_patient_id, f.recipient_patient_id);
    if new.recipient_name is null then
      new.recipient_name := f.recipient_name;
      new.recipient_nif := coalesce(new.recipient_nif, f.recipient_nif);
      new.recipient_address := coalesce(new.recipient_address, f.recipient_address);
    end if;
    return new;
  end if;
  if new.recipient_patient_id is not null then
    return new;
  end if;
  -- A tutor of the same account who is not a minor themselves, and has not
  -- been anonymised: the rule minorTutor.ts applies to who hears about visits.
  select t.id into new.recipient_patient_id
    from patients p
    join patients t on t.id = p.tutor_patient_id and t.account_id = p.account_id
   where p.id = new.patient_id
     and p.is_minor and p.bill_to_tutor
     and not t.is_minor and t.anonymized_at is null;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may do this
-- ---------------------------------------------------------------------------
create or replace function public._check_correction(p_account_id uuid, p_patient_id uuid, p_money boolean, p_bono boolean)
returns void
language plpgsql stable
set search_path to 'public'
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if not is_account_member(p_account_id) then
    raise exception 'Not a member of this account' using errcode = '42501';
  end if;
  if not mfa_satisfied() then
    raise exception 'Two-factor verification is required' using errcode = '42501', hint = 'two_factor';
  end if;
  if not (
    p_account_id in (select my_all_patient_scope_accounts())
    or (p_account_id, p_patient_id) in (select * from my_own_patient_access())
  ) then
    raise exception 'You do not have access to this patient' using errcode = '42501', hint = 'patient';
  end if;
  if p_money and not (has_permission(p_account_id, 'financials_edit_all') and has_permission(p_account_id, 'payments_allocate')) then
    raise exception 'You do not have permission to correct payments' using errcode = '42501', hint = 'payments';
  end if;
  if p_bono and not (has_permission(p_account_id, 'packages_edit') or has_permission(p_account_id, 'billing_config')) then
    raise exception 'You are not allowed to change bonos' using errcode = '42501', hint = 'packages';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Annulling
-- ---------------------------------------------------------------------------
create or replace function public._annul_one(f facturas, p_reason text)
returns uuid
language plpgsql
set search_path to 'public', 'extensions'
as $$
declare
  alta factura_records;
  v_prev text;
  v_generated timestamptz := now();
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('factura_records'), hashtext(f.account_id::text));

  select * into alta from factura_records where factura_id = f.id and record_type = 'alta';
  if not found then
    raise exception 'Factura % has no registro de alta to annul', f.number using errcode = 'no_data_found';
  end if;

  select r.huella into v_prev
  from factura_records r
  where r.account_id = f.account_id and r.environment = alta.environment
  order by r.sequence desc
  limit 1;

  -- The annulled factura's identity, as the alta recorded it, so the AEAT is
  -- told about exactly the invoice it holds. An anulación has no type or
  -- amounts of its own: invoice_type repeats the alta's (the column is not
  -- null), and the totals are zero so nothing that sums records counts it.
  insert into factura_records (
    account_id, factura_id, record_type, issuer_nif, serie_number, issued_on,
    invoice_type, cuota_total_cents, importe_total_cents, generated_at,
    previous_huella, huella, huella_spec_version, environment
  ) values (
    f.account_id, f.id, 'anulacion', alta.issuer_nif, alta.serie_number, alta.issued_on,
    alta.invoice_type, 0, 0, v_generated,
    v_prev,
    factura_huella(factura_anulacion_huella_input(alta.issuer_nif, alta.serie_number, alta.issued_on, v_prev, v_generated)),
    factura_huella_spec_version(), alta.environment
  )
  returning id into v_id;

  perform set_config('quiroflow.annulling_factura', 'on', true);
  update facturas
  set annulled_at = v_generated,
      annulled_by = auth.uid(),
      annulment_reason = nullif(btrim(coalesce(p_reason, '')), '')
  where id = f.id;
  perform set_config('quiroflow.annulling_factura', 'off', true);
  return v_id;
end;
$$;

-- A factura and the corrections made to it stand or fall together: annulling
-- F-7 and leaving the R-2 that replaced it would leave the AEAT holding it.
create or replace function public._annul_family(p_factura_id uuid, p_reason text)
returns uuid
language plpgsql
set search_path to 'public'
as $$
declare
  v_root facturas;
  v_ids uuid[];
  v_one facturas;
  v_first uuid;
  v_record uuid;
begin
  select * into v_root from facturas where id = _factura_root(p_factura_id) for update;
  if not found then
    raise exception 'Factura % not found', p_factura_id using errcode = 'no_data_found';
  end if;
  if v_root.annulled_at is not null then
    raise exception 'Factura % is already annulled', v_root.number using errcode = 'check_violation';
  end if;
  if v_root.kind = 'rectificativa' then
    raise exception 'Factura % is a rectificativa and cannot be annulled', v_root.number using errcode = 'check_violation';
  end if;
  if v_root.payment_id is not null then
    raise exception 'Factura % still has its payment; remove the payment or record a refund instead', v_root.number using errcode = 'check_violation';
  end if;

  with recursive fam as (
    select id from facturas where id = v_root.id
    union
    select f.id from facturas f join fam on f.rectifies_factura_id = fam.id
  )
  select array_agg(id) into v_ids from fam;

  if exists (select 1 from facturas where id = any (v_ids) and kind = 'rectificativa' and payment_id is not null) then
    raise exception 'Money has been refunded against factura %; it cannot be annulled', v_root.number using errcode = 'check_violation', hint = 'refunded';
  end if;
  if coalesce((select n.amount from factura_in_force(v_root.id) i, _factura_net(i.id) n), 0) = 0 then
    raise exception 'Factura % is already corrected by a rectificativa', v_root.number using errcode = 'check_violation';
  end if;

  for v_one in select * from facturas where id = any (v_ids) and annulled_at is null order by issued_at, number loop
    v_record := _annul_one(v_one, p_reason);
    v_first := coalesce(v_first, v_record);
  end loop;
  return v_first;
end;
$$;

create or replace function public.annul_factura(p_factura_id uuid, p_reason text default null)
returns uuid
language plpgsql security definer
set search_path to 'public', 'extensions'
as $$
declare
  f facturas;
begin
  select * into f from facturas where id = p_factura_id;
  if not found then
    raise exception 'Factura % not found', p_factura_id using errcode = 'no_data_found';
  end if;
  -- The service role (no auth.uid()) passes.
  if auth.uid() is not null then
    perform _check_correction(f.account_id, f.patient_id, true, false);
  end if;
  return _annul_family(p_factura_id, p_reason);
end;
$$;

-- ---------------------------------------------------------------------------
-- Shared steps on the money
-- ---------------------------------------------------------------------------
create or replace function public._refunded_cents(p_payment_id uuid)
returns integer language sql stable set search_path to 'public' as $$
  select coalesce(-sum(least(p.amount_cents, 0)), 0)::integer
  from invoices i join payments p on p.invoice_id = i.id
  where i.refunds_payment_id = p_payment_id and i.status <> 'void';
$$;

create or replace function public._reopen_receipt(p_invoice_id uuid)
returns void language sql set search_path to 'public' as $$
  update invoices i
  set status = s.status
  from (
    select case when coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = p_invoice_id), 0) >= x.total_cents
                then 'paid' else 'unpaid' end as status
    from invoices x where x.id = p_invoice_id
  ) s
  where i.id = p_invoice_id and i.status <> 'void' and i.status is distinct from s.status;
$$;

-- The payment never happened: it goes, and its factura is annulled. Credit
-- drawn for it comes back with the row, and a top-up takes the credit it
-- added with it (account_credits cascades).
create or replace function public._remove_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql
set search_path to 'public'
as $$
declare
  p payments;
  v_factura uuid;
begin
  select * into p from payments where id = p_payment_id for update;
  if not found then
    return;
  end if;
  if p.stripe_payment_intent_id is not null or p.gocardless_payment_id is not null then
    raise exception 'This payment was charged through a payment processor; it did happen. Refund it instead.' using errcode = 'check_violation', hint = 'processor';
  end if;
  if _refunded_cents(p.id) > 0 then
    raise exception 'Part of this payment has already been refunded.' using errcode = 'check_violation', hint = 'refunded';
  end if;

  select id into v_factura from facturas where payment_id = p.id and kind <> 'rectificativa' and annulled_at is null;
  delete from payments where id = p.id;
  if p.invoice_id is not null then
    perform _reopen_receipt(p.invoice_id);
  end if;
  if v_factura is not null
     and coalesce((select n.amount from factura_in_force(v_factura) i, _factura_net(i.id) n), 0) <> 0 then
    perform _annul_family(v_factura, p_reason);
  end if;
end;
$$;

-- A correction by difference on the document in force. Same arithmetic as
-- utils/facturaTax.ts: base rounded, cuota by subtraction, on the absolute
-- amount and then signed.
create or replace function public._rectify_by(p_factura_id uuid, p_payment_id uuid, p_amount_cents integer, p_text text)
returns text
language plpgsql
set search_path to 'public'
as $$
declare
  f facturas;
  v_base integer := abs(p_amount_cents);
  v_number text;
begin
  select x.* into f from factura_in_force(p_factura_id) i join facturas x on x.id = i.id;
  if not found or f.annulled_at is not null or p_amount_cents = 0 then
    return null;
  end if;
  if coalesce(f.tax_rate_bp, 0) > 0 and f.tax_exemption_code is null then
    v_base := round((abs(p_amount_cents)::numeric * 10000) / (10000 + f.tax_rate_bp))::integer;
  end if;
  select i.number into v_number
  from issue_factura(
    f.account_id, f.patient_id, p_payment_id, 'rectificativa',
    'Rectificación de ' || f.number || coalesce(' — ' || nullif(btrim(p_text), ''), ''),
    p_amount_cents,
    sign(p_amount_cents)::integer * v_base,
    case when f.tax_exemption_code is null then coalesce(f.tax_rate_bp, 0) else 0 end,
    sign(p_amount_cents)::integer * (abs(p_amount_cents) - v_base),
    f.tax_exemption_code,
    f.id
  ) i;
  return v_number;
end;
$$;

-- A receipt that only moves what was charged, naming the bono it is about.
create or replace function public._adjust_charge(p_account_id uuid, p_patient_id uuid, p_bono_id uuid, p_cents integer, p_text text)
returns void
language plpgsql
set search_path to 'public'
as $$
declare
  v_id uuid;
begin
  if p_cents = 0 then
    return;
  end if;
  insert into invoices (account_id, patient_id, invoice_number, status, total_cents, is_refund, metadata)
  values (p_account_id, p_patient_id, next_invoice_number(p_account_id, case when p_cents < 0 then 'REF-' else 'INV-' end),
          case when p_cents < 0 then 'paid' else 'unpaid' end, p_cents, p_cents < 0, '{"bono_adjustment": true}')
  returning id into v_id;
  insert into invoice_line_items (account_id, invoice_id, description, quantity, price_cents, package_purchase_id)
  values (p_account_id, v_id, p_text, 1, p_cents, p_bono_id);
  if p_cents > 0 then
    perform settle_covered_bono_session_charges(p_patient_id);
  end if;
end;
$$;

-- Money handed back, as BillingTab's createRefund records it: a REF- receipt,
-- a negative payment on it, and the rectificativa. The charge is not touched
-- (total 0): whoever calls this has already put the charge right, or wants
-- the bono left owing.
create or replace function public._refund_payment(p_payment_id uuid, p_cents integer, p_method text, p_text text)
returns text
language plpgsql
set search_path to 'public'
as $$
declare
  p payments;
  v_invoice uuid;
  v_refund uuid;
  v_factura uuid;
begin
  select * into p from payments where id = p_payment_id for update;
  if not found or p_cents <= 0 then
    raise exception 'Nothing to refund' using errcode = 'check_violation';
  end if;
  if p.method in ('credit', 'write_off') then
    raise exception 'Account credit and write-offs are not money; they are not refunded.' using errcode = 'check_violation';
  end if;
  if p_cents > p.amount_cents - _refunded_cents(p.id) then
    raise exception 'That is more than is left on this payment.' using errcode = 'check_violation', hint = 'too_much';
  end if;
  if p_method is null or p_method in ('credit', 'write_off') then
    raise exception 'Say how the money went back.' using errcode = 'check_violation', hint = 'method';
  end if;

  insert into invoices (account_id, patient_id, invoice_number, status, total_cents, is_refund, refunds_invoice_id, refunds_payment_id)
  values (p.account_id, p.patient_id, next_invoice_number(p.account_id, 'REF-'), 'paid', 0, true, p.invoice_id, p.id)
  returning id into v_invoice;
  insert into invoice_line_items (account_id, invoice_id, description, quantity, price_cents)
  values (p.account_id, v_invoice, coalesce('Reembolso — ' || nullif(btrim(p_text), ''), 'Reembolso'), 1, 0);
  -- Linked to the bono the money came from, so what is paid towards it falls.
  insert into payments (account_id, patient_id, invoice_id, amount_cents, method, package_purchase_id)
  values (p.account_id, p.patient_id, v_invoice, -p_cents, p_method, p.package_purchase_id)
  returning id into v_refund;

  select id into v_factura from facturas where payment_id = p.id and kind <> 'rectificativa' and annulled_at is null;
  if v_factura is null then
    return null;
  end if;
  return _rectify_by(v_factura, v_refund, -p_cents, p_text);
end;
$$;

-- ---------------------------------------------------------------------------
-- From the factura: "¿Qué ha pasado con el pago?"
-- ---------------------------------------------------------------------------
create or replace function public.remove_payment_and_annul(p_payment_id uuid, p_reason text default null)
returns void
language plpgsql security definer
set search_path to 'public'
as $$
declare
  p payments;
begin
  select * into p from payments where id = p_payment_id;
  if not found then
    raise exception 'Payment not found' using errcode = 'P0002';
  end if;
  perform _check_correction(p.account_id, p.patient_id, true, false);
  perform _remove_payment(p_payment_id, p_reason);
end;
$$;

-- A bono payment handed back whole, the bono staying: it is owed again.
create or replace function public.refund_bono_payment(p_payment_id uuid, p_method text, p_reason text default null)
returns text
language plpgsql security definer
set search_path to 'public'
as $$
declare
  p payments;
begin
  select * into p from payments where id = p_payment_id for update;
  if not found or p.package_purchase_id is null then
    raise exception 'Payment not found' using errcode = 'P0002';
  end if;
  perform _check_correction(p.account_id, p.patient_id, true, false);
  update package_purchases set owed_cents = price_cents where id = p.package_purchase_id and owed_cents is null;
  return _refund_payment(p.id, p.amount_cents - _refunded_cents(p.id), p_method, p_reason);
end;
$$;

-- ---------------------------------------------------------------------------
-- Corregir factura
-- ---------------------------------------------------------------------------
create or replace function public.correct_factura_data(
  p_factura_id uuid, p_name text, p_nif text, p_address text, p_concept text
)
returns text
language plpgsql security definer
set search_path to 'public'
as $$
declare
  f facturas;
  n record;
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_nif text := upper(regexp_replace(coalesce(p_nif, ''), '[\s.\-]', '', 'g'));
  v_concept text := nullif(btrim(coalesce(p_concept, '')), '');
  v_number text;
begin
  select * into f from facturas where id = p_factura_id;
  if not found then
    raise exception 'Factura not found' using errcode = 'P0002';
  end if;
  perform _check_correction(f.account_id, f.patient_id, true, false);

  -- One correction at a time per factura: two would both replace the same one.
  perform 1 from facturas where id = _factura_root(p_factura_id) for update;
  select x.* into f from factura_in_force(p_factura_id) i join facturas x on x.id = i.id;
  if f.annulled_at is not null then
    raise exception 'Factura % is annulled', f.number using errcode = 'check_violation', hint = 'annulled';
  end if;
  if f.kind = 'rectificativa' and f.rectification_type is distinct from 'S' then
    raise exception 'Correct the original factura, not a rectificativa' using errcode = 'check_violation';
  end if;
  if v_name is null or v_concept is null then
    raise exception 'A factura needs a name and a concept' using errcode = 'check_violation', hint = 'incomplete';
  end if;
  if v_nif = '' and exists (
    select 1 from factura_records r where r.factura_id = f.id and r.record_type = 'alta' and r.invoice_type not in ('F2', 'R5')
  ) then
    raise exception 'A full factura needs the NIF' using errcode = 'check_violation', hint = 'nif_required';
  end if;
  select * into n from _factura_net(f.id);
  if coalesce(n.amount, 0) = 0 then
    raise exception 'Factura % has nothing left to correct', f.number using errcode = 'check_violation', hint = 'settled';
  end if;

  v_number := next_factura_number(f.account_id, 'R');
  -- Empty text, not null, where the field was left blank: null means "read it
  -- from the patient", which would put back what was just taken off.
  insert into facturas (
    account_id, patient_id, payment_id, number, kind, description, amount_cents,
    tax_base_cents, tax_rate_bp, tax_amount_cents, tax_exemption_code,
    rectifies_factura_id, rectification_type, rectified_base_cents, rectified_tax_cents,
    recipient_patient_id, recipient_name, recipient_nif, recipient_address
  ) values (
    f.account_id, f.patient_id, null, v_number, 'rectificativa', v_concept, n.amount,
    n.base, f.tax_rate_bp, n.tax, f.tax_exemption_code,
    f.id, 'S', n.base, n.tax,
    f.recipient_patient_id, v_name, v_nif, btrim(coalesce(p_address, ''))
  );
  return v_number;
end;
$$;

-- ---------------------------------------------------------------------------
-- Bonos
-- ---------------------------------------------------------------------------
-- What this bono's sessions have been charged at so far, corrections
-- included: on the owner's receipts, and on a relative's when this bono
-- covers it (shared_bono_draws takes that one from the owner).
create or replace function public._bono_charged(p_bono_id uuid, out cents integer, out uncovered integer, out sessions integer)
language sql stable set search_path to 'public' as $$
  with bono as (select id, patient_id from package_purchases where id = p_bono_id),
  receipts as (
    select i.id, i.patient_id, i.is_refund, i.total_cents,
           coalesce((i.metadata ->> 'bono_adjustment')::boolean, false) as adjustment,
           sum(li.price_cents * li.quantity)::integer as line_cents,
           sum(li.quantity)::integer as units,
           coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = i.id), 0)::integer as paid_here
    from invoice_line_items li
    join invoices i on i.id = li.invoice_id
    join bono b on b.patient_id = i.patient_id or i.status = 'paid'
    where li.package_purchase_id = p_bono_id and i.status <> 'void'
    group by i.id
  )
  select coalesce(sum(line_cents), 0)::integer,
         coalesce(sum(case when is_refund then line_cents else least(line_cents, greatest(0, total_cents - paid_here)) end), 0)::integer,
         coalesce(sum(units) filter (where not adjustment and line_cents > 0), 0)::integer
  from receipts;
$$;

-- A new price for a bono already in use: the sessions used move to the new
-- rate, so what is paid less what is used is what the sessions left are worth.
create or replace function public._reprice_bono(p_bono_id uuid, p_price integer, p_total integer, p_text text)
returns void
language plpgsql
set search_path to 'public'
as $$
declare
  b package_purchases;
  c record;
  v_new integer;
begin
  select * into b from package_purchases where id = p_bono_id;
  if b.charged_at_purchase then
    perform _adjust_charge(b.account_id, b.patient_id, b.id, p_price - b.price_cents, p_text);
  else
    select * into c from _bono_charged(b.id);
    if c.sessions > 0 then
      v_new := case when c.sessions >= p_total then p_price
                    else least(p_price, round(p_price::numeric / p_total)::integer * c.sessions) end;
      perform _adjust_charge(b.account_id, b.patient_id, b.id, v_new - c.cents, p_text);
    end if;
  end if;
  update package_purchases
  set price_cents = p_price,
      sessions_total = p_total,
      owed_cents = greatest(0, coalesce(owed_cents, b.price_cents) + p_price - b.price_cents),
      installments = null, installment_cents = null, installment_amounts = null
  where id = b.id;
end;
$$;

create or replace function public._no_autopay(p_bono_id uuid)
returns void language plpgsql stable set search_path to 'public' as $$
begin
  if exists (select 1 from payment_schedules where package_purchase_id = p_bono_id and status in ('active', 'past_due')) then
    raise exception 'This bono has autopay running; cancel it first' using errcode = 'P0001', hint = 'has_autopay';
  end if;
end;
$$;

-- Regalar bono: the price goes to 0 and the sessions stay.
create or replace function public.gift_bono(p_bono_id uuid, p_payment text default null, p_method text default null, p_reason text default null)
returns void
language plpgsql security definer
set search_path to 'public'
as $$
declare
  b package_purchases;
  p payments;
  c record;
  v_correction integer;
  v_text text;
begin
  select * into b from package_purchases where id = p_bono_id for update;
  if not found then
    raise exception 'Bono not found' using errcode = 'P0002';
  end if;
  perform _check_correction(b.account_id, b.patient_id, false, true);
  if b.gifted_at is not null then
    raise exception 'This bono is already a gift' using errcode = 'P0001', hint = 'already_gifted';
  end if;
  perform _no_autopay(b.id);
  v_text := 'Bono regalado: ' || b.package_name || coalesce('. ' || nullif(btrim(p_reason), ''), '');

  -- Sessions used and not yet paid for are part of the gift.
  update invoices i set status = 'paid'
  where i.status = 'unpaid' and not i.is_refund
    and exists (select 1 from invoice_line_items l where l.invoice_id = i.id and l.package_purchase_id = b.id)
    and not exists (select 1 from invoice_line_items l where l.invoice_id = i.id and l.package_purchase_id is distinct from b.id);

  if b.charged_at_purchase then
    v_correction := b.price_cents;
  else
    select * into c from _bono_charged(b.id);
    v_correction := c.uncovered;
  end if;

  for p in select * from payments where package_purchase_id = b.id and amount_cents > 0 order by paid_at desc loop
    perform _check_correction(p.account_id, p.patient_id, true, false);
    if p.method in ('credit', 'write_off') then
      -- Not money that came in: the credit goes back to the account.
      perform _remove_payment(p.id, p_reason);
    elsif p_payment = 'not_made' then
      perform _remove_payment(p.id, p_reason);
    elsif p_payment = 'refunded' then
      if p.amount_cents > _refunded_cents(p.id) then
        perform _refund_payment(p.id, p.amount_cents - _refunded_cents(p.id), p_method, v_text);
      end if;
    else
      raise exception 'Say what happened to the payment on this bono' using errcode = 'P0001', hint = 'payment_choice';
    end if;
  end loop;

  perform _adjust_charge(b.account_id, b.patient_id, b.id, -v_correction, v_text);

  update package_purchases
  set price_cents = 0, owed_cents = 0,
      installments = null, installment_cents = null, installment_amounts = null,
      gifted_at = now(), gifted_by = current_team_member_id(b.account_id),
      gift_reason = nullif(btrim(coalesce(p_reason, '')), '')
  where id = b.id;
end;
$$;

-- A session given back from a gifted bono: its charge is voided, so the part
-- of the gift that was cancelling it goes too, or it would turn into credit.
create or replace function public.ungift_voided_session()
returns trigger
language plpgsql security definer
set search_path to 'public'
as $$
declare
  r record;
  v_id uuid;
begin
  for r in
    select b.id, b.account_id, b.patient_id, b.package_name, sum(l.price_cents * l.quantity)::integer as cents
    from invoice_line_items l join package_purchases b on b.id = l.package_purchase_id
    where l.invoice_id = new.id and b.gifted_at is not null and new.created_at < b.gifted_at and not b.charged_at_purchase
    group by b.id
  loop
    if r.cents > 0 then
      insert into invoices (account_id, patient_id, invoice_number, status, total_cents, is_refund, metadata)
      values (r.account_id, r.patient_id, next_invoice_number(r.account_id, 'REF-'), 'paid', r.cents, true, '{"bono_adjustment": true}')
      returning id into v_id;
      insert into invoice_line_items (account_id, invoice_id, description, quantity, price_cents, package_purchase_id)
      values (r.account_id, v_id, 'Sesión devuelta al bono regalado: ' || r.package_name, 1, r.cents, r.id);
    end if;
  end loop;
  return null;
end;
$$;
drop trigger if exists invoices_ungift_voided_session on invoices;
create trigger invoices_ungift_voided_session
  after update of status on invoices
  for each row when (new.status = 'void' and old.status <> 'void' and not new.is_refund)
  execute function public.ungift_voided_session();

-- Cambiar por otro bono: the same row takes the new bono's name, price and
-- sessions, so the sessions used and the payment are already on it.
-- p_preview answers what would be left over or owed and writes nothing.
create or replace function public.swap_bono(
  p_bono_id uuid, p_package_id uuid, p_leftover text default null, p_method text default null, p_preview boolean default false
)
returns jsonb
language plpgsql security definer
set search_path to 'public'
as $$
declare
  b package_purchases;
  t packages;
  p payments;
  v_paid integer;
  v_raw integer;
  v_left integer;
  v_owed integer;
  v_take integer;
  v_refundable integer;
  v_text text;
begin
  select * into b from package_purchases where id = p_bono_id for update;
  if not found then
    raise exception 'Bono not found' using errcode = 'P0002';
  end if;
  perform _check_correction(b.account_id, b.patient_id, false, true);
  select * into t from packages where id = p_package_id and account_id = b.account_id;
  if not found then
    raise exception 'That bono no longer exists' using errcode = 'P0002';
  end if;
  if b.gifted_at is not null then
    raise exception 'A gifted bono is not swapped' using errcode = 'P0001', hint = 'already_gifted';
  end if;
  if t.session_count < b.sessions_used then
    raise exception 'That bono has fewer sessions than have been used' using errcode = 'P0001', hint = 'too_few_sessions';
  end if;

  -- Paid here: what an importer brought over is already inside owed_cents.
  select coalesce(sum(x.amount_cents) filter (where b.external_reference is null or b.owed_cents is null
                                               or coalesce(x.external_reference, '') !~ '^(phpay-|QC-pay-)'), 0)::integer,
         coalesce(sum(greatest(0, x.amount_cents - _refunded_cents(x.id))) filter (where x.amount_cents > 0 and x.method not in ('credit', 'write_off')), 0)::integer
    into v_paid, v_refundable
  from payments x where x.package_purchase_id = b.id and x.purpose is distinct from 'on_account';
  v_raw := coalesce(b.owed_cents, b.price_cents) + t.price_cents - b.price_cents - v_paid;
  v_left := greatest(0, -v_raw);
  v_owed := greatest(0, v_raw);

  if p_preview then
    return jsonb_build_object('leftover_cents', v_left, 'owed_cents', v_owed, 'refundable', v_left > 0 and v_refundable >= v_left);
  end if;

  perform _no_autopay(b.id);
  v_text := 'Cambio de bono: ' || b.package_name || ' por ' || t.name;
  if v_left > 0 and coalesce(p_leftover, '') not in ('credit', 'refund') then
    raise exception 'Say what to do with the money left over' using errcode = 'P0001', hint = 'leftover_choice';
  end if;

  perform _reprice_bono(b.id, t.price_cents, t.session_count, v_text);
  update package_purchases set package_id = t.id, package_name = t.name where id = b.id;

  if v_left > 0 and p_leftover = 'refund' then
    if v_refundable < v_left then
      raise exception 'The payments on this bono do not cover that refund' using errcode = 'P0001', hint = 'too_much';
    end if;
    v_raw := v_left;
    for p in select * from payments where package_purchase_id = b.id and amount_cents > 0 and method not in ('credit', 'write_off') order by paid_at desc loop
      perform _check_correction(p.account_id, p.patient_id, true, false);
      v_take := least(v_raw, p.amount_cents - _refunded_cents(p.id));
      if v_take > 0 then
        perform _refund_payment(p.id, v_take, p_method, v_text);
        v_raw := v_raw - v_take;
      end if;
      exit when v_raw = 0;
    end loop;
  end if;
  return jsonb_build_object('leftover_cents', v_left, 'owed_cents', v_owed);
end;
$$;

-- ---------------------------------------------------------------------------
-- Corregir importe, bono payments included
-- ---------------------------------------------------------------------------
-- p_bono, for a bono payment corrected downwards: 'price' -- the bono cost
-- that much less -- or 'owed' (the default), what is missing is still to pay.
drop function if exists public.correct_payment_amount(uuid, integer, text);
create function public.correct_payment_amount(p_payment_id uuid, p_amount_cents integer, p_reason text default null, p_bono text default null)
returns text
language plpgsql security definer
set search_path to 'public', 'extensions'
as $$
declare
  p payments;
  f facturas;
  b package_purchases;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_diff integer;
  v_documented integer;
  v_number text;
begin
  select * into p from payments where id = p_payment_id for update;
  if not found then
    raise exception 'Payment % not found', p_payment_id using errcode = 'no_data_found';
  end if;
  -- The service role (no auth.uid()) passes.
  if auth.uid() is not null then
    perform _check_correction(p.account_id, p.patient_id, true, false);
  end if;

  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'The corrected amount must be more than zero. A payment recorded in error is removed, not corrected to nothing.' using errcode = 'check_violation';
  end if;
  if p_amount_cents = p.amount_cents then
    raise exception 'The amount is unchanged.' using errcode = 'check_violation';
  end if;
  if p.amount_cents <= 0 then
    raise exception 'A refund cannot be corrected; record another refund instead.' using errcode = 'check_violation';
  end if;
  if p.stripe_payment_intent_id is not null or p.gocardless_payment_id is not null then
    raise exception 'This payment was charged through a payment processor; its amount is what was charged. Record a refund for money that went back.' using errcode = 'check_violation';
  end if;
  if p.method in ('credit', 'write_off') then
    raise exception 'Account credit and write-offs are not money; their amount cannot be corrected.' using errcode = 'check_violation';
  end if;
  if (p.invoice_id is null and p.package_purchase_id is null)
     or exists (select 1 from account_credits c where c.payment_id = p.id) then
    raise exception 'Only a payment against a receipt or a bono can be corrected. For a top-up, remove it and record it again.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from invoices i where i.refunds_payment_id = p.id) then
    raise exception 'Money has already been refunded against this payment; correct it with another refund.' using errcode = 'check_violation';
  end if;

  v_diff := p_amount_cents - p.amount_cents;

  select * into f from facturas
  where payment_id = p.id and kind <> 'rectificativa'
  for update;
  if found then
    if f.annulled_at is not null then
      raise exception 'Factura % is annulled; it no longer documents this payment.', f.number using errcode = 'check_violation';
    end if;
    -- What the document in force says has to equal the payment: every
    -- correction through here preserves that, and anything else means it was
    -- changed another way, which this cannot reason about.
    select n.amount into v_documented from factura_in_force(f.id) i, _factura_net(i.id) n;
    if v_documented <> p.amount_cents then
      raise exception 'Factura % documents % but the payment is %; it has been corrected another way already.',
        f.number, factura_euros(v_documented), factura_euros(p.amount_cents)
        using errcode = 'check_violation';
    end if;
    v_number := _rectify_by(f.id, null, v_diff,
      'importe corregido de ' || factura_euros(p.amount_cents) || ' a ' || factura_euros(p_amount_cents) || coalesce(': ' || v_reason, ''));
  end if;

  perform set_config('quiroflow.correcting_payment', 'on', true);
  update payments set amount_cents = p_amount_cents where id = p.id;
  perform set_config('quiroflow.correcting_payment', 'off', true);

  if p.invoice_id is not null then
    perform _reopen_receipt(p.invoice_id);
  end if;

  if p.package_purchase_id is not null and p_bono = 'price' and v_diff < 0 then
    select * into b from package_purchases where id = p.package_purchase_id for update;
    if auth.uid() is not null then
      perform _check_correction(b.account_id, b.patient_id, false, true);
    end if;
    perform _no_autopay(b.id);
    if b.price_cents + v_diff < 0 then
      raise exception 'The bono cannot cost less than nothing' using errcode = 'check_violation';
    end if;
    perform _reprice_bono(b.id, b.price_cents + v_diff, b.sessions_total, 'Precio corregido: ' || b.package_name);
  elsif p.package_purchase_id is not null then
    update package_purchases set owed_cents = price_cents where id = p.package_purchase_id and owed_cents is null;
  end if;

  return v_number;
end;
$$;

-- ---------------------------------------------------------------------------
-- "No vino" on a visit already done
-- ---------------------------------------------------------------------------
-- Runs as the caller, as undo_visit does: the visit, its session and its
-- receipt answer to the caller's own policies. Only the payment steps above
-- run as the definer, each with its own check.
create or replace function public.mark_visit_no_show(p_appointment_id uuid, p_payment text default null, p_method text default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  a appointments;
  s package_sessions;
  inv invoices;
  p payments;
  v_extras integer;
  v_excess integer;
  v_take integer;
  v_rows integer;
  v_corrected integer;
begin
  select * into a from appointments where id = p_appointment_id and deleted_at is null for update;
  if not found then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;
  if a.status <> 'completed' then
    raise exception 'Only a completed visit is undone this way' using errcode = 'P0001', hint = 'not_completed';
  end if;

  for inv in select * from invoices where appointment_id = a.id and status <> 'void' and not coalesce(is_refund, false) loop
    -- What was sold on the way out (a line with a service or product) was
    -- still handed over: it stays charged.
    select coalesce(sum(price_cents * quantity), 0) into v_extras
    from invoice_line_items where invoice_id = inv.id and service_id is not null and package_purchase_id is null;

    -- Refunded before: the refund's own receipt already takes the charge off,
    -- and voiding this one as well would take it off twice.
    select coalesce(-sum(r.total_cents), 0) into v_corrected
    from invoices r
    where r.is_refund and r.status <> 'void'
      and (r.refunds_invoice_id = inv.id or r.refunds_payment_id in (select id from payments where invoice_id = inv.id));
    if v_corrected > 0 then
      continue when v_corrected >= inv.total_cents - v_extras;
      raise exception 'Part of this visit was already refunded; refund the rest from the patient''s Money tab' using errcode = 'P0001', hint = 'partly_refunded';
    end if;

    select coalesce(sum(amount_cents), 0) into v_excess from payments where invoice_id = inv.id;
    v_excess := v_excess - v_extras - coalesce((
      select sum(_visit_refunded(x.id)) from payments x where x.invoice_id = inv.id and x.amount_cents > 0), 0);

    if v_excess > 0 and coalesce(p_payment, '') not in ('not_made', 'refunded', 'credit') then
      raise exception 'Say what happened to the payment of this visit' using errcode = 'P0001', hint = 'payment_choice';
    end if;

    if v_extras = 0 then
      update invoices set status = 'void' where id = inv.id;
      get diagnostics v_rows = row_count;
    else
      delete from invoice_line_items where invoice_id = inv.id and (service_id is null or package_purchase_id is not null);
      update invoices set total_cents = v_extras where id = inv.id;
      get diagnostics v_rows = row_count;
    end if;
    if v_rows = 0 then
      raise exception 'You are not allowed to void this visit''s charge' using errcode = '42501', hint = 'invoice';
    end if;

    for p in select * from payments where invoice_id = inv.id and amount_cents > 0 order by paid_at desc loop
      v_take := least(v_excess, p.amount_cents);
      if v_extras = 0 then
        -- Off a receipt that no longer stands: on the account until the
        -- answer says otherwise.
        update payments set invoice_id = null where id = p.id;
        get diagnostics v_rows = row_count;
        if v_rows = 0 then
          raise exception 'You do not have permission to correct payments' using errcode = '42501', hint = 'payments';
        end if;
      end if;
      exit when v_take <= 0;
      if p.method in ('credit', 'write_off') then
        if v_take < p.amount_cents then
          raise exception 'This visit was paid from credit together with a product; correct it from the patient''s Money tab' using errcode = 'P0001', hint = 'mixed_credit';
        end if;
        perform remove_payment_and_annul(p.id, 'No vino');
      elsif p_payment = 'not_made' and v_take = p.amount_cents then
        perform remove_payment_and_annul(p.id, 'No vino');
      elsif p_payment = 'not_made' then
        perform correct_payment_amount(p.id, p.amount_cents - v_take, 'No vino');
      elsif p_payment = 'refunded' then
        perform refund_visit_payment(p.id, v_take, p_method, 'No vino');
      end if;
      v_excess := v_excess - v_take;
    end loop;
    if v_extras > 0 then
      update invoices i set status = 'paid'
      where i.id = inv.id and i.status = 'unpaid'
        and (select coalesce(sum(amount_cents), 0) from payments where invoice_id = i.id) >= i.total_cents;
    end if;
  end loop;

  select * into s from package_sessions where appointment_id = a.id;
  if found then
    delete from package_sessions where id = s.id;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'You are not allowed to return a bono session' using errcode = '42501', hint = 'bono_session';
    end if;
    update package_purchases set sessions_used = greatest(sessions_used - 1, 0) where id = s.package_purchase_id;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'You are not allowed to change this bono' using errcode = '42501', hint = 'bono';
    end if;
  end if;

  update appointments set status = 'no_show' where id = a.id;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'You are not allowed to change this appointment' using errcode = '42501', hint = 'appointment';
  end if;
  return jsonb_build_object('session_returned', s.id is not null);
end;
$$;

-- What mark_visit_no_show asks of the definer's side, checked like the rest.
create or replace function public._visit_refunded(p_payment_id uuid)
returns integer language sql stable security definer set search_path to 'public' as $$
  select case when is_account_member(p.account_id) then _refunded_cents(p.id) else 0 end from payments p where p.id = p_payment_id;
$$;

create or replace function public.refund_visit_payment(p_payment_id uuid, p_cents integer, p_method text, p_reason text)
returns text
language plpgsql security definer
set search_path to 'public'
as $$
declare
  p payments;
begin
  select * into p from payments where id = p_payment_id;
  if not found then
    raise exception 'Payment not found' using errcode = 'P0002';
  end if;
  perform _check_correction(p.account_id, p.patient_id, true, false);
  return _refund_payment(p.id, p_cents, p_method, p_reason);
end;
$$;

-- ---------------------------------------------------------------------------
-- The patient's facturas, with what the table needs to say about each
-- ---------------------------------------------------------------------------
create or replace function public.patient_facturas(p_patient_id uuid)
returns jsonb
language sql stable
set search_path to 'public'
as $$
  select jsonb_build_object(
    'patient', (
      select jsonb_build_object('national_id', pt.national_id, 'default_practitioner_id', pt.default_practitioner_id,
               'first_name', pt.first_name, 'last_name', pt.last_name, 'address', pt.address, 'postal_code', pt.postal_code, 'city', pt.city, 'country', pt.country)
      from patients pt
      where pt.id = p_patient_id
    ),
    'facturas', coalesce((
      select jsonb_agg(to_jsonb(f) order by f.issued_at desc, f.number desc) from (
        select id, number, kind, description, amount_cents, issued_at, recipient_name, recipient_nif, recipient_address, recipient_patient_id,
               payment_id, rectifies_factura_id, rectification_type, rectified_base_cents, rectified_tax_cents, annulled_at
        from facturas
        where patient_id = p_patient_id
      ) f
    ), '[]'::jsonb),
    'addressees', coalesce((
      select jsonb_agg(to_jsonb(a)) from (
        select id, first_name, last_name, national_id, address, postal_code, city, country
        from patients
        where id in (
          select recipient_patient_id from facturas
          where patient_id = p_patient_id and recipient_patient_id is not null
        )
      ) a
    ), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- The ledger: as it was, plus who gifted a bono, which catalogue bono it is,
-- and which of its payments a processor took
-- ---------------------------------------------------------------------------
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
               pp.invoice_id, pp.owed_cents, pp.external_reference, pp.installments, pp.installment_cents, pp.installment_amounts, pp.is_closed, pp.expires_at, pp.expires_after_count, pp.expires_after_unit, pp.expires_from, pp.charged_at_purchase,
               pp.package_id, pp.gifted_at, pp.gift_reason,
               (select tm.full_name from team_members tm where tm.id = pp.gifted_by) as gifted_by_name,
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
                   'processor', bp.stripe_payment_intent_id is not null or bp.gocardless_payment_id is not null,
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
            'expires_at', pp.expires_at,
            'expires_after_count', pp.expires_after_count,
            'expires_after_unit', pp.expires_after_unit,
            'expires_from', pp.expires_from,
            'charged_at_purchase', pp.charged_at_purchase,
            'gifted_at', pp.gifted_at,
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

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    '_factura_root(uuid)', '_factura_net(uuid)', '_check_correction(uuid,uuid,boolean,boolean)', '_annul_one(facturas,text)',
    '_annul_family(uuid,text)', '_refunded_cents(uuid)', '_reopen_receipt(uuid)', '_remove_payment(uuid,text)',
    '_rectify_by(uuid,uuid,integer,text)', '_adjust_charge(uuid,uuid,uuid,integer,text)', '_refund_payment(uuid,integer,text,text)',
    '_bono_charged(uuid)', '_reprice_bono(uuid,integer,integer,text)', '_no_autopay(uuid)',
    'freeze_factura_recipient()', 'ungift_voided_session()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
  end loop;
  foreach fn in array array[
    'factura_in_force(uuid)', 'annul_factura(uuid,text)', 'remove_payment_and_annul(uuid,text)', 'refund_bono_payment(uuid,text,text)',
    'correct_factura_data(uuid,text,text,text,text)', 'gift_bono(uuid,text,text,text)', 'swap_bono(uuid,uuid,text,text,boolean)',
    'correct_payment_amount(uuid,integer,text,text)', 'mark_visit_no_show(uuid,text,text)', '_visit_refunded(uuid)',
    'refund_visit_payment(uuid,integer,text,text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated, service_role', fn);
  end loop;
end;
$$;
