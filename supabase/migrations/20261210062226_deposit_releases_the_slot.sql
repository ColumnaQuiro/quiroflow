-- A deposit that frees the slot when it is not paid.
--
-- Online booking already takes a deposit (appointment_types.online_payment_required
-- and online_deposit_cents): create_public_booking books the visit and raises
-- an unpaid invoice for the deposit, and the page asks for the card. Whoever
-- closed the page at that step kept the visit, for good -- nothing ever came
-- back to it. The AI receptionist and the desk never asked for one at all.
--
-- What another product does with the same deposit, seen at a clinic that
-- moved from it (7 Dec 2026): a 5 € link right after booking by chat, a
-- reminder six hours before the end, and at 24 hours the visit is released
-- and the patient told; once paid, "hemos recibido tu pago, tu cita está
-- confirmada". 15 of 19 bookings confirmed that way.
--
-- So, per appointment type:
--
--   deposit_hours_to_pay      how long they have to pay before the visit is
--                             released. Null: never released, which is how
--                             every type behaves until a clinic says so.
--   deposit_reminder_hours    the reminder, this many hours before the end
--                             (0: none).
--   deposit_on_every_booking  the deposit is asked for when the receptionist
--                             or the desk books it too, not only online.
--                             Off by default, so nobody's desk starts sending
--                             payment links without having chosen to.
--
-- And per visit, what is owed and by when:
--
--   payment_due_at        when it is released if still unpaid. Cleared once
--                         paid or released.
--   deposit_invoice_id    the invoice the deposit is (the online booking's,
--                         or one request_appointment_deposit raised).
--   deposit_link_sent_at  the payment link went to them in a message -- what
--                         makes "hemos recibido tu pago" worth sending.
--   payment_reminded_at   the reminder went.
--
-- The reminder, the release and the thank-you are a step of
-- handover-reminder-cron, every 15 minutes (server/utils/depositRelease.ts):
-- no new pg_cron job. A released visit is cancelled with
-- cancellation_reason 'unpaid', its deposit invoice voided so the ledger does
-- not show 5 € owed for a visit that is not there, and the freed time goes
-- the way every cancellation's does (waiting list, earlier first visits).

alter table public.appointment_types
  add column deposit_hours_to_pay smallint
    check (deposit_hours_to_pay is null or deposit_hours_to_pay between 1 and 168),
  add column deposit_reminder_hours smallint not null default 6
    check (deposit_reminder_hours between 0 and 167),
  add column deposit_on_every_booking boolean not null default false;

comment on column public.appointment_types.deposit_hours_to_pay is
  'Hours to pay the deposit before the visit is released (cancelled, reason unpaid). Null: never released.';
comment on column public.appointment_types.deposit_reminder_hours is
  'A WhatsApp reminder with the payment link this many hours before the visit is released; 0 for none.';
comment on column public.appointment_types.deposit_on_every_booking is
  'The deposit is asked for when the AI receptionist or the desk books this type too, not only online.';

alter table public.appointments
  add column payment_due_at timestamptz,
  -- No foreign key, on purpose: a second relationship between appointments
  -- and invoices makes every existing appointments<->invoices embed ambiguous
  -- (PGRST201) in the release already live when this applies. An invoice that
  -- is gone reads as void, and the job clears the deadline.
  add column deposit_invoice_id uuid,
  add column deposit_link_sent_at timestamptz,
  add column payment_reminded_at timestamptz;

comment on column public.appointments.payment_due_at is
  'Released (cancelled, reason unpaid) at this time if the deposit is still unpaid. Null once paid or released, and for every visit with no deposit owed.';
comment on column public.appointments.deposit_invoice_id is
  'The invoice holding the deposit for this visit.';
comment on column public.appointments.deposit_link_sent_at is
  'When the payment link was sent to them in a message.';
comment on column public.appointments.payment_reminded_at is
  'When the reminder before the release was sent.';

-- The 15-minute step reads only visits with something owed.
create index appointments_payment_due_at_idx on public.appointments (payment_due_at) where payment_due_at is not null;

-- 'unpaid': released for want of the deposit, told apart from every reason a
-- person gave.
alter table public.appointments drop constraint if exists appointments_cancellation_reason_check;
alter table public.appointments add constraint appointments_cancellation_reason_check
  check (cancellation_reason in ('another_time', 'later', 'feeling_better', 'unforeseen', 'price', 'other', 'unpaid'));

-- ---------------------------------------------------------------------------
-- When an unpaid deposit releases the visit (utils/depositRelease.ts,
-- depositDueAt, says the same in TypeScript and is what the unit tests hold):
-- `hours` after booking, but never later than two hours before the visit, so
-- the time freed is still a time somebody else can take. Less than an hour
-- left to pay and there is no deadline at all: a visit booked for this
-- afternoon is not released before they could reasonably have paid.
create or replace function public.deposit_due_at(p_booked_at timestamptz, p_starts_at timestamptz, p_hours integer)
returns timestamptz
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when p_hours is null or p_booked_at is null or p_starts_at is null then null
    when least(p_booked_at + make_interval(hours => p_hours), p_starts_at - interval '2 hours') < p_booked_at + interval '1 hour' then null
    else least(p_booked_at + make_interval(hours => p_hours), p_starts_at - interval '2 hours')
  end
$$;

-- ---------------------------------------------------------------------------
-- An online booking's deposit starts its clock as it is raised.
--
-- create_public_booking inserts the visit and, in the same transaction, the
-- unpaid invoice for the deposit. Rather than restate that four-hundred-line
-- function (and race every other branch that restates it), the invoice's
-- insert is what sets the deadline: an unpaid invoice for an online visit
-- created in this very transaction (created_at = now(), which is the
-- transaction's start) is that booking's deposit.
create or replace function public.start_online_deposit_clock()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.appointment_id is null or new.status <> 'unpaid' or coalesce(new.is_refund, false) then
    return new;
  end if;
  update appointments a
     set payment_due_at = public.deposit_due_at(a.created_at, a.starts_at, t.deposit_hours_to_pay),
         deposit_invoice_id = new.id
    from appointment_types t
   where a.id = new.appointment_id
     and t.id = a.appointment_type_id
     and a.source = 'online'
     and a.created_at = now()
     and a.deposit_invoice_id is null
     and t.online_payment_required
     and t.deposit_hours_to_pay is not null
     and public.deposit_due_at(a.created_at, a.starts_at, t.deposit_hours_to_pay) is not null;
  return new;
end;
$$;

revoke all on function public.start_online_deposit_clock() from public, anon, authenticated;

create trigger trg_invoices_start_online_deposit_clock
  after insert on public.invoices
  for each row execute function public.start_online_deposit_clock();

-- ---------------------------------------------------------------------------
-- The deposit for a visit the receptionist or the desk booked
-- (server/utils/depositRelease.ts, requestDeposit): the invoice, numbered in
-- the clinic's own series, and the deadline. Only for a type that asks for it
-- on every booking, with a price; nothing new for a visit already holding a
-- deposit, so calling it twice raises one invoice. The amount is the type's
-- deposit, or its price for that practitioner when it has none -- what the
-- booking page would charge.
--
-- Returns the deposit as it stands: { invoice_id, amount_cents, due_at,
-- pay_token }, or null when this visit owes none.
create or replace function public.request_appointment_deposit(p_appointment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_appt appointments%rowtype;
  v_type appointment_types%rowtype;
  v_override integer;
  v_amount integer;
  v_number text;
  v_invoice uuid;
  v_due timestamptz;
  v_token uuid;
  v_status text;
begin
  select * into v_appt from appointments where id = p_appointment_id for update;
  if not found or v_appt.status <> 'booked' or v_appt.deleted_at is not null or v_appt.patient_id is null then
    return null;
  end if;

  if v_appt.deposit_invoice_id is not null then
    select status, pay_token into v_status, v_token from invoices where id = v_appt.deposit_invoice_id;
    if v_status is distinct from 'unpaid' then
      return null;
    end if;
    if v_token is null then
      v_token := gen_random_uuid();
      update invoices set pay_token = v_token where id = v_appt.deposit_invoice_id;
    end if;
    return jsonb_build_object(
      'invoice_id', v_appt.deposit_invoice_id,
      'amount_cents', (select i.total_cents - coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = i.id), 0) from invoices i where i.id = v_appt.deposit_invoice_id),
      'due_at', v_appt.payment_due_at,
      'pay_token', v_token
    );
  end if;

  select * into v_type from appointment_types where id = v_appt.appointment_type_id;
  if not found or not v_type.online_payment_required or not v_type.deposit_on_every_booking then
    return null;
  end if;

  select price_cents into v_override
  from appointment_type_overrides
  where appointment_type_id = v_type.id and team_member_id = v_appt.practitioner_id;
  v_amount := coalesce(v_type.online_deposit_cents, v_override, v_type.default_price_cents, 0);
  if v_amount <= 0 then
    return null;
  end if;

  v_number := next_invoice_number(v_appt.account_id);
  v_invoice := gen_random_uuid();
  v_token := gen_random_uuid();
  insert into invoices (id, account_id, patient_id, appointment_id, invoice_number, status, total_cents, pay_token)
  values (v_invoice, v_appt.account_id, v_appt.patient_id, v_appt.id, v_number, 'unpaid', v_amount, v_token);
  insert into invoice_line_items (account_id, invoice_id, description, quantity, price_cents)
  values (v_appt.account_id, v_invoice, v_type.name || ' (deposit)', 1, v_amount);

  v_due := public.deposit_due_at(now(), v_appt.starts_at, v_type.deposit_hours_to_pay);
  update appointments set deposit_invoice_id = v_invoice, payment_due_at = v_due where id = v_appt.id;

  return jsonb_build_object('invoice_id', v_invoice, 'amount_cents', v_amount, 'due_at', v_due, 'pay_token', v_token);
end;
$$;

revoke all on function public.request_appointment_deposit(uuid) from public, anon, authenticated;
grant execute on function public.request_appointment_deposit(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Releases one visit whose deposit is past due and still unpaid, under the
-- visit's lock: a payment that arrives at the last moment either lands first
-- and the visit stays (its deadline cleared), or lands after and finds the
-- invoice void -- never a visit cancelled with its deposit paid. True when it
-- released the visit.
create or replace function public.release_unpaid_appointment(p_appointment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_appt appointments%rowtype;
  v_paid integer;
  v_status text;
begin
  select * into v_appt from appointments where id = p_appointment_id for update;
  if not found or v_appt.payment_due_at is null then
    return false;
  end if;
  -- Already cancelled, deleted, or here: nothing left to release.
  if v_appt.status <> 'booked' or v_appt.deleted_at is not null or v_appt.checked_in_at is not null then
    update appointments set payment_due_at = null where id = v_appt.id;
    return false;
  end if;
  if v_appt.payment_due_at > now() then
    return false;
  end if;

  if v_appt.deposit_invoice_id is not null then
    select status into v_status from invoices where id = v_appt.deposit_invoice_id for update;
    select coalesce(sum(amount_cents), 0) into v_paid from payments where invoice_id = v_appt.deposit_invoice_id;
    if v_status is distinct from 'unpaid' or v_paid > 0 then
      -- Paid, or settled at the desk some other way: it stays.
      update appointments set payment_due_at = null where id = v_appt.id;
      return false;
    end if;
    update invoices set status = 'void' where id = v_appt.deposit_invoice_id and status = 'unpaid';
  end if;

  update appointments
     set status = 'cancelled', cancellation_reason = 'unpaid', payment_due_at = null
   where id = v_appt.id;
  return true;
end;
$$;

revoke all on function public.release_unpaid_appointment(uuid) from public, anon, authenticated;
grant execute on function public.release_unpaid_appointment(uuid) to service_role;
