-- «Probar con datos de ejemplo»: a brand-new clinic can load a small invented
-- practice -- 12 patients, 30 visits, 8 payments, a few visit notes -- to see
-- the calendar, the ledger and the reports with something in them, and delete
-- it again in one go. Loaded from the onboarding's last screen or from
-- Settings › Import; deleted from the dashboard's banner or the same place.
--
-- HOW A ROW IS MARKED
--   patients.is_sample. Everything else hangs off the patient: visits,
--   receipts, payments and notes are the sample patient's own, so deleting the
--   sample patients takes exactly them with it, including anything the clinic
--   added to one of them while trying things out. Anything the clinic created
--   for its own patients stays. (A flag rather than an external_reference
--   prefix: importers own that column, and setup_checklist's "imported" step
--   reads it.)
--
--   appointment_types.is_sample: a new clinic has no appointment types yet,
--   so when it has none the sample brings two of its own ("Primera visita",
--   "Sesión"), never bookable online, and deleting the sample deletes them
--   unless one of the clinic's own visits has since been booked with it.
--
-- WHY NOTHING IS SENT TO THEM
--   A sample patient is do_not_contact, always: the guard below sets it on
--   insert and on every later save, and do_not_contact is the flag every send
--   path already honours -- reminders, confirmations, automations, recalls,
--   invoice reminders, push, the Inbox and the public API. They also carry no
--   email and no phone, so there is no address to send to in the first place.
--   And the clinic's own outgoing webhooks (Settings › Developers, often an
--   n8n flow that sends WhatsApp) skip sample patients and their visits.
--
-- WHY NO FACTURA IS ISSUED FOR THEM
--   A trigger on facturas refuses any factura for a sample patient. Facturas
--   are the only thing that enters the VeriFactu chain, so nothing about the
--   sample ever reaches the AEAT. The sample's own receipts are ordinary
--   invoices rows under their own "EJ-" numbers, which do not take a number
--   from the clinic's INV- series. And because a patient cannot BECOME sample
--   after the fact, a sample patient never has a factura -- which is also what
--   lets deleting them never meet facturas' ON DELETE RESTRICT.
--
-- No new table: no two-factor line, Data API grant or audit trigger applies.
-- No new patient_id column: merge_patients and anonymize_patient are
-- unaffected. The two new columns are not settings columns on accounts.

alter table public.patients add column is_sample boolean not null default false;
alter table public.appointment_types add column is_sample boolean not null default false;

create index patients_sample_idx on public.patients (account_id) where is_sample;

-- ---------------------------------------------------------------------
-- A sample patient is never contacted, and a real one never becomes sample
-- ---------------------------------------------------------------------
create or replace function public.patients_sample_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and new.is_sample and not old.is_sample then
    raise exception 'A patient cannot be turned into sample data' using errcode = '22023';
  end if;
  if new.is_sample then
    new.do_not_contact := true;
  end if;
  return new;
end;
$$;

create trigger patients_sample_guard
  before insert or update of is_sample, do_not_contact on public.patients
  for each row execute function public.patients_sample_guard();

-- ---------------------------------------------------------------------
-- No factura for a sample patient
-- ---------------------------------------------------------------------
create or replace function public.facturas_refuse_sample_patients()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from patients where id = new.patient_id and is_sample) then
    raise exception 'Sample patients do not get facturas' using errcode = '22023', detail = 'sample_patient';
  end if;
  return new;
end;
$$;

revoke execute on function public.facturas_refuse_sample_patients() from public, anon, authenticated;

create trigger facturas_refuse_sample_patients
  before insert or update of patient_id on public.facturas
  for each row execute function public.facturas_refuse_sample_patients();

-- ---------------------------------------------------------------------
-- The clinic's webhooks skip sample patients and their visits
-- ---------------------------------------------------------------------
-- 20261113140432_webhook_payloads_match_the_api.sql's function, with one
-- check added after "nobody subscribed", so the hot path (no webhook at all)
-- costs exactly what it did.
create or replace function public.fn_dispatch_webhook_event()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_event_type text := TG_ARGV[0];
  v_account_id uuid;
  v_row jsonb;
  v_payload jsonb;
  v_webhook record;
  v_signature text;
  v_request_id bigint;
  v_raw jsonb;
begin
  if TG_OP = 'DELETE' then
    v_raw := to_jsonb(OLD);
    v_row := public.webhook_public_fields(TG_TABLE_NAME, v_raw);
    v_account_id := (OLD).account_id;
  else
    v_raw := to_jsonb(NEW);
    v_row := public.webhook_public_fields(TG_TABLE_NAME, v_raw);
    v_account_id := (NEW).account_id;
  end if;

  -- invoice.paid only fires on the transition into 'paid', not every edit.
  if v_event_type = 'invoice.paid' then
    if TG_OP <> 'UPDATE' then
      return NEW;
    end if;
    if NEW.status <> 'paid' or OLD.status = 'paid' then
      return NEW;
    end if;
  end if;

  -- appointment.checked_in only fires on the null -> not-null transition.
  if v_event_type = 'appointment.checked_in' then
    if TG_OP <> 'UPDATE' then
      return NEW;
    end if;
    if NEW.checked_in_at is null or OLD.checked_in_at is not null then
      return NEW;
    end if;
  end if;

  -- *.updated: skip saves that change nothing a subscriber can see.
  if TG_OP = 'UPDATE' then
    if v_row = public.webhook_public_fields(TG_TABLE_NAME, to_jsonb(OLD)) then
      return NEW;
    end if;
  end if;

  -- Nobody subscribed: nothing to build or sign. Most accounts have no
  -- webhook at all, and this runs on every patient and appointment write.
  if not exists (
    select 1 from webhooks
    where account_id = v_account_id and enabled = true and v_event_type = any(events)
  ) then
    if TG_OP = 'DELETE' then
      return OLD;
    end if;
    return NEW;
  end if;

  -- Sample data (20261213203000_sample_data.sql) is invented: a subscriber's
  -- flow must not book, message or bill anyone because of it. The patient row
  -- says so itself; a visit or a receipt is sample when its patient is.
  -- clear_sample_data deletes the visits before their patients, so the
  -- patient is still there to be asked about here.
  if coalesce((v_raw ->> 'is_sample')::boolean, false)
     or (TG_TABLE_NAME <> 'patients' and exists (
       select 1 from patients where id = (v_raw ->> 'patient_id')::uuid and is_sample
     )) then
    if TG_OP = 'DELETE' then
      return OLD;
    end if;
    return NEW;
  end if;

  v_payload := jsonb_build_object('event', v_event_type, 'created_at', now(), 'data', v_row);

  for v_webhook in
    select * from webhooks
    where account_id = v_account_id and enabled = true and v_event_type = any(events)
  loop
    v_signature := encode(hmac(v_payload::text, v_webhook.secret, 'sha256'), 'hex');
    v_request_id := net.http_post(
      url := v_webhook.url,
      body := v_payload,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'X-QuiroFlow-Event', v_event_type,
        'X-QuiroFlow-Signature', v_signature
      )
    );
    insert into webhook_deliveries (account_id, webhook_id, event_type, payload, request_id)
    values (v_account_id, v_webhook.id, v_event_type, v_payload, v_request_id);
  end loop;

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end;
$$;

revoke execute on function public.fn_dispatch_webhook_event() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Puesta en marcha does not count the sample as the clinic's own work
-- ---------------------------------------------------------------------
-- 20261213190000_setup_checklist_bonos_and_charges.sql's function. Four
-- reads now leave sample rows out: "services" (the sample's own two types),
-- "first_visit", "latest_patient_id" and "imported" (which never matched a
-- sample patient anyway: they carry no external_reference). Every key keeps
-- its meaning; still security INVOKER.
create or replace function public.setup_checklist(p_account_id uuid)
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  with ws as (
    select U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF' as chars
  ),
  acct as (
    select whatsapp_phone_number_id, whatsapp_reminder_template_name, appointment_reminder_enabled, verifactu_mode,
           stripe_connect_account_id, gocardless_organisation_id
    from accounts where id = p_account_id
  ),
  open_clinics as (
    select btrim(coalesce(c.address, ''), ws.chars) <> '' as has_address,
           btrim(coalesce(c.phone, ''), ws.chars) <> '' as has_phone,
           btrim(coalesce(c.tax_id, ''), ws.chars) <> '' as has_tax_id,
           btrim(coalesce(c.legal_name, ''), ws.chars) <> '' as has_legal_name,
           coalesce(c.online_booking_enabled, false) as online_booking,
           public.business_hours_configured(c.business_hours) as has_hours,
           exists (
             select 1
             from team_member_clinics tmc
             join team_members tm on tm.id = tmc.team_member_id
             where tmc.clinic_id = c.id
               and tm.deleted_at is null
               and tm.is_practitioner
               and coalesce(tm.online_booking_enabled, true)
               and (
                 public.business_hours_configured(tmc.business_hours)
                 or public.business_hours_configured(tm.business_hours)
                 or public.business_hours_configured(c.business_hours)
               )
           ) as bookable
    from clinics c, ws
    where c.archived_at is null
  )
  select jsonb_build_object(
    'clinic_details', exists (select 1 from open_clinics) and not exists (select 1 from open_clinics where not (has_address and has_phone)),
    'fiscal', exists (select 1 from open_clinics) and not exists (select 1 from open_clinics where not (has_tax_id and has_legal_name)),
    'online_booking', exists (select 1 from open_clinics where online_booking and bookable)
                      and exists (select 1 from appointment_types where archived_at is null and online_booking_enabled and not is_sample),
    'services', exists (select 1 from appointment_types where archived_at is null and not is_sample),
    'team', (select count(*) from team_members where account_id = p_account_id and deleted_at is null) > 1
            or exists (select 1 from account_invites where accepted_at is null),
    'imported', exists (select 1 from patients where account_id = p_account_id and external_reference is not null and not is_sample),
    'whatsapp', coalesce((select coalesce(whatsapp_phone_number_id, '') <> '' from acct), false),
    'reminders', coalesce((select coalesce(appointment_reminder_enabled, false) and coalesce(whatsapp_reminder_template_name, '') <> '' from acct), false)
                 or exists (
                   select 1 from automation_rules
                   where account_id = p_account_id and trigger_event = 'appointment.hours_before' and enabled
                 ),
    'verifactu', coalesce((select coalesce(verifactu_mode, '') not in ('', 'off') from acct), false),
    'first_visit', exists (select 1 from appointments a join patients p on p.id = a.patient_id where not p.is_sample),
    'hours', exists (select 1 from open_clinics where has_hours),
    'bonos', exists (select 1 from packages where account_id = p_account_id),
    'automatic_charges', coalesce((
      select coalesce(stripe_connect_account_id, '') <> '' or coalesce(gocardless_organisation_id, '') <> '' from acct
    ), false),
    'latest_patient_id', (select id from patients where not is_sample order by created_at desc limit 1),
    'unlinked_visits', (
      select count(*) from appointments
      where practitioner_id is null and practitioner_name is not null and deleted_at is null
    )
  );
$function$;

revoke all on function public.setup_checklist(uuid) from public, anon;
grant execute on function public.setup_checklist(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- What is loaded, for the banner
-- ---------------------------------------------------------------------
-- Definer, so a practitioner who cannot read payments still gets the true
-- count for the sentence; membership is checked here instead.
create or replace function public.sample_data_summary(p_account_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- A definer function reaches past the restrictive two-factor policies, so
  -- it asks the same question they do (20260923174910_two_factor_login.sql).
  if not public.is_account_member(p_account_id) or not public.mfa_satisfied() then
    raise exception 'Not a member of this account' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'patients', (select count(*) from patients where account_id = p_account_id and is_sample),
    'appointments', (
      select count(*) from appointments a join patients p on p.id = a.patient_id
      where a.account_id = p_account_id and p.is_sample and a.deleted_at is null
    ),
    'payments', (
      select count(*) from payments pay join patients p on p.id = pay.patient_id
      where pay.account_id = p_account_id and p.is_sample
    ),
    'patient_ids', coalesce((select jsonb_agg(id) from patients where account_id = p_account_id and is_sample), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.sample_data_summary(uuid) from public, anon;
grant execute on function public.sample_data_summary(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Loading it
-- ---------------------------------------------------------------------
-- The n-th working day (Monday to Friday) from p_from, counting back when n
-- is negative. 0 is p_from itself even at a weekend: whoever tries the sample
-- on a Saturday still finds today's visits on the dashboard.
create or replace function public.sample_workday(p_from date, p_n integer)
returns date
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_day date := p_from;
  v_left integer := abs(p_n);
  v_step integer := case when p_n < 0 then -1 else 1 end;
begin
  while v_left > 0 loop
    v_day := v_day + v_step;
    if extract(isodow from v_day) <= 5 then
      v_left := v_left - 1;
    end if;
  end loop;
  return v_day;
end;
$$;

revoke all on function public.sample_workday(date, integer) from public, anon;

-- Everything in one transaction: either the whole sample is there or none of
-- it is. Loading again while it is there loads nothing more.
create or replace function public.load_sample_data(p_account_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_clinic record;
  v_tz text;
  v_today date;
  v_practitioners uuid[];
  v_rooms uuid[];
  v_first record;
  v_session record;
  v_patient_ids uuid[] := '{}';
  v_patient_id uuid;
  v_practitioner uuid;
  v_p record;
  v_v record;
  v_type_id uuid;
  v_type_name text;
  v_type_minutes integer;
  v_type_cents integer;
  v_start timestamptz;
  v_appt_id uuid;
  v_invoice_id uuid;
  v_receipt integer := 0;
begin
  if not public.has_permission(p_account_id, 'data_admin') or not public.mfa_satisfied() then
    raise exception 'Your role cannot load sample data' using errcode = '42501';
  end if;
  if exists (select 1 from patients where account_id = p_account_id and is_sample) then
    return public.sample_data_summary(p_account_id);
  end if;

  select id, coalesce(nullif(timezone, ''), 'Europe/Madrid') as tz into v_clinic
  from clinics where account_id = p_account_id and archived_at is null
  order by created_at limit 1;
  if v_clinic.id is null then
    raise exception 'The account has no open clinic' using errcode = '22023';
  end if;
  v_tz := v_clinic.tz;
  v_today := (now() at time zone v_tz)::date;

  select array_agg(id order by created_at) into v_practitioners
  from team_members
  where account_id = p_account_id and deleted_at is null and is_practitioner;
  if coalesce(array_length(v_practitioners, 1), 0) = 0 then
    select array_agg(id order by is_owner desc, created_at) into v_practitioners
    from team_members where account_id = p_account_id and deleted_at is null;
  end if;

  select array_agg(id order by created_at) into v_rooms
  from calendar_resources where clinic_id = v_clinic.id;

  -- The clinic's own types when it has some; otherwise the sample's two.
  if not exists (select 1 from appointment_types where account_id = p_account_id and archived_at is null) then
    insert into appointment_types (account_id, name, duration_minutes, default_price_cents, stage, color, sort_order, online_booking_enabled, is_sample)
    values
      (p_account_id, 'Primera visita', 45, 6000, 'first_visit', '#8b5cf6', 1, false, true),
      (p_account_id, 'Sesión', 30, 4500, 'adjustment', '#4f46e5', 2, false, true);
  end if;
  select id, name, coalesce(duration_minutes, 45) as minutes, coalesce(default_price_cents, 6000) as cents into v_first
  from appointment_types
  where account_id = p_account_id and archived_at is null
  order by (stage = 'first_visit') desc nulls last, sort_order nulls last, created_at
  limit 1;
  select id, name, coalesce(duration_minutes, 30) as minutes, coalesce(default_price_cents, 4500) as cents into v_session
  from appointment_types
  where account_id = p_account_id and archived_at is null
  order by (id = v_first.id), (stage in ('adjustment', 'maintenance', 'revision')) desc nulls last, sort_order nulls last, created_at
  limit 1;

  perform public.seed_payment_methods(p_account_id);

  -- Twelve invented people. No email, no phone.
  for v_p in
    select * from (values
      (1, 'Lucía', 'Ferrer', 'female', date '1986-04-12', 'Lumbalgia mecánica', 'Google'),
      (2, 'Marc', 'Soler', 'male', date '1979-09-03', 'Cervicalgia', 'Recomendación'),
      (3, 'Inés', 'Robles', 'female', date '1992-01-27', 'Dolor de hombro derecho', 'Instagram'),
      (4, 'Pau', 'Navarro', 'male', date '1988-06-15', 'Ciática izquierda', 'Web'),
      (5, 'Carla', 'Méndez', 'female', date '1995-11-08', 'Cefalea tensional', 'Google'),
      (6, 'Jordi', 'Vidal', 'male', date '1971-03-22', 'Dolor dorsal', 'Recomendación'),
      (7, 'Elena', 'Campos', 'female', date '1964-07-30', 'Artrosis de rodilla', 'Recomendación'),
      (8, 'Sergio', 'Prats', 'male', date '1990-12-02', 'Lesión de isquiotibiales', 'Instagram'),
      (9, 'Nerea', 'Gil', 'female', date '2001-05-19', 'Escoliosis leve', 'Web'),
      (10, 'Hugo', 'Lozano', 'male', date '1983-08-11', 'Hernia discal L5-S1', 'Google'),
      (11, 'Alba', 'Rey', 'female', date '1998-02-14', 'Dolor cervical por ordenador', 'Instagram'),
      (12, 'Iván', 'Torres', 'male', date '1976-10-05', 'Fascitis plantar', 'Recomendación')
    ) as p(idx, first_name, last_name, gender, dob, complaint, referral)
    order by idx
  loop
    insert into patients (
      account_id, clinic_id, first_name, last_name, gender, date_of_birth, chief_complaint, referral_source,
      default_practitioner_id, preferred_language, is_sample, do_not_contact, created_at
    ) values (
      p_account_id, v_clinic.id, v_p.first_name, v_p.last_name, v_p.gender, v_p.dob, v_p.complaint, v_p.referral,
      v_practitioners[1 + (v_p.idx - 1) % array_length(v_practitioners, 1)], 'es', true, true,
      (public.sample_workday(v_today, -18) + time '09:00') at time zone v_tz
    )
    returning id into v_patient_id;
    v_patient_ids := v_patient_ids || v_patient_id;
  end loop;

  -- Thirty visits: three weeks back, today, two weeks ahead. Working day,
  -- time, first visit or session, status, confirmation, and what was paid
  -- (method) or is owed ('unpaid'); notes on the visits that have one.
  for v_v in
    select * from (values
      (1, -15, '09:30', true, 'completed', null, 'card', 'Lumbalgia mecánica de tres semanas. Dolor al flexionar y al estar sentada. Sin irradiación. Plan: 6 sesiones, la primera semana dos.'),
      (3, -14, '10:00', true, 'completed', null, 'bizum', 'Dolor de hombro derecho al elevar el brazo por encima de la cabeza. Trabaja con ordenador. Movilidad cervical limitada a la izquierda.'),
      (1, -12, '09:30', false, 'completed', null, 'card', 'Mejor desde la primera sesión: duerme sin dolor. Mantiene la rigidez por la mañana.'),
      (6, -11, '17:00', true, 'completed', null, 'cash', 'Dolor dorsal tras mudanza. Contractura paravertebral derecha. Se le pautan ejercicios de respiración y movilidad.'),
      (3, -9, '10:00', false, 'completed', null, 'bizum', null),
      (5, -8, '12:00', true, 'completed', null, 'unpaid', 'Cefaleas tensionales dos o tres veces por semana, peor a final de día. Tensión en trapecios.'),
      (1, -7, '09:30', false, 'completed', null, 'card', null),
      (7, -6, '16:30', true, 'no_show', null, null, null),
      (6, -5, '17:00', false, 'completed', null, 'cash', 'Sin dolor en reposo. Molestia al girar el tronco. Sigue con los ejercicios en casa.'),
      (10, -4, '11:00', true, 'cancelled', null, null, null),
      (3, -3, '10:00', false, 'completed', null, 'card', null),
      (9, -2, '18:00', true, 'completed', null, 'unpaid', 'Escoliosis leve detectada en revisión escolar. Sin dolor. Valoración postural y pautas de higiene postural.'),
      (1, 0, '09:00', false, 'booked', 'confirmed', null, null),
      (2, 0, '10:00', true, 'booked', 'pending', null, null),
      (3, 0, '11:30', false, 'booked', 'confirmed', null, null),
      (4, 0, '16:00', true, 'booked', 'pending', null, null),
      (5, 1, '12:00', false, 'booked', 'confirmed', null, null),
      (6, 1, '17:00', false, 'booked', 'pending', null, null),
      (9, 2, '18:00', false, 'booked', 'confirmed', null, null),
      (10, 2, '11:00', true, 'booked', 'confirmed', null, null),
      (7, 3, '16:30', true, 'booked', 'pending', null, null),
      (1, 3, '09:30', false, 'booked', 'pending', null, null),
      (8, 4, '10:30', true, 'booked', 'confirmed', null, null),
      (11, 4, '13:00', true, 'booked', 'pending', null, null),
      (3, 5, '10:00', false, 'booked', 'pending', null, null),
      (12, 5, '17:30', true, 'booked', 'confirmed', null, null),
      (2, 6, '10:00', false, 'booked', 'pending', null, null),
      (4, 7, '16:00', false, 'booked', 'pending', null, null),
      (5, 8, '12:00', false, 'booked', 'pending', null, null),
      (6, 9, '17:00', false, 'booked', 'pending', null, null)
    ) as v(patient, day, hm, is_first, status, confirmation, paid, note)
    order by day, hm
  loop
    v_patient_id := v_patient_ids[v_v.patient];
    v_practitioner := v_practitioners[1 + (v_v.patient - 1) % array_length(v_practitioners, 1)];
    if v_v.is_first then
      v_type_id := v_first.id; v_type_name := v_first.name; v_type_minutes := v_first.minutes; v_type_cents := v_first.cents;
    else
      v_type_id := v_session.id; v_type_name := v_session.name; v_type_minutes := v_session.minutes; v_type_cents := v_session.cents;
    end if;
    v_start := (public.sample_workday(v_today, v_v.day) + v_v.hm::time) at time zone v_tz;

    insert into appointments (
      account_id, clinic_id, patient_id, practitioner_id, appointment_type_id, room_id,
      starts_at, ends_at, status, confirmation_status, source, checked_in_at, created_at
    ) values (
      p_account_id, v_clinic.id, v_patient_id, v_practitioner, v_type_id,
      case when coalesce(array_length(v_rooms, 1), 0) = 0 then null
           else v_rooms[1 + (array_position(v_practitioners, v_practitioner) - 1) % array_length(v_rooms, 1)] end,
      v_start, v_start + make_interval(mins => v_type_minutes), v_v.status, v_v.confirmation, 'staff',
      case when v_v.status = 'completed' then v_start - interval '5 minutes' end,
      least(now(), v_start - interval '4 days')
    )
    returning id into v_appt_id;

    if v_v.paid is not null then
      v_receipt := v_receipt + 1;
      insert into invoices (account_id, patient_id, appointment_id, invoice_number, status, total_cents, created_at)
      values (
        p_account_id, v_patient_id, v_appt_id, 'EJ-' || lpad(v_receipt::text, 4, '0'),
        case when v_v.paid = 'unpaid' then 'unpaid' else 'paid' end,
        v_type_cents, v_start + make_interval(mins => v_type_minutes + 2)
      )
      returning id into v_invoice_id;
      insert into invoice_line_items (account_id, invoice_id, description, quantity, price_cents)
      values (p_account_id, v_invoice_id, v_type_name, 1, v_type_cents);
      if v_v.paid <> 'unpaid' then
        insert into payments (account_id, invoice_id, patient_id, amount_cents, method, paid_at, purpose, created_by)
        values (p_account_id, v_invoice_id, v_patient_id, v_type_cents, v_v.paid,
                v_start + make_interval(mins => v_type_minutes + 3), 'visit', v_practitioner);
      end if;
    end if;

    if v_v.note is not null then
      insert into visit_notes (account_id, appointment_id, body, created_by, created_at)
      values (p_account_id, v_appt_id, v_v.note, v_practitioner, v_start + make_interval(mins => v_type_minutes));
    end if;
  end loop;

  return public.sample_data_summary(p_account_id);
end;
$$;

revoke all on function public.load_sample_data(uuid) from public, anon;
grant execute on function public.load_sample_data(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Deleting it
-- ---------------------------------------------------------------------
-- The sample patients with everything hanging off them, and the sample's own
-- appointment types unless one of the clinic's own visits now uses one.
-- Visits go before their patients so the webhook guard above can still see
-- whose they were.
create or replace function public.clear_sample_data(p_account_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_summary jsonb;
begin
  if not public.has_permission(p_account_id, 'data_admin') or not public.mfa_satisfied() then
    raise exception 'Your role cannot delete sample data' using errcode = '42501';
  end if;
  v_summary := public.sample_data_summary(p_account_id);

  -- third_party_charges.patient_id is ON DELETE RESTRICT: a charge someone
  -- made to a sample patient while trying things out goes with them.
  delete from third_party_charges
  where patient_id in (select id from patients where account_id = p_account_id and is_sample);
  delete from appointments
  where account_id = p_account_id
    and patient_id in (select id from patients where account_id = p_account_id and is_sample);
  delete from patients where account_id = p_account_id and is_sample;
  delete from appointment_types t
  where t.account_id = p_account_id and t.is_sample
    and not exists (select 1 from appointments a where a.appointment_type_id = t.id);

  return v_summary;
end;
$$;

revoke all on function public.clear_sample_data(uuid) from public, anon;
grant execute on function public.clear_sample_data(uuid) to authenticated;
