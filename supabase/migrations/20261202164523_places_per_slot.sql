-- Places per slot: how many patients one appointment type takes at the same
-- time with the same practitioner.
--
-- Every booking path treated a practitioner as busy for the whole length of
-- any visit, so a type seen in a group -- an information session for eight,
-- two adjustments side by side -- could only ever be booked once per slot
-- online, by the patient app or by the receptionist. The desk could overlap
-- visits by hand from the calendar (PracticeHub clinics arrive with exactly
-- that: eight people in one 19:00 session), but nothing that books on its own
-- could. Group classes (20261015161028) are a different thing: sessions the
-- clinic puts on the calendar first, with their own page. This is for an
-- ordinary type, whatever time it is booked at.
--
-- appointment_types.places_per_slot, 1 by default (every row today, which
-- changes nothing). With N, a visit of that type at a start S is not a clash
-- for another of the SAME type at the SAME start with the same practitioner
-- while fewer than N are booked there. Anything else overlapping is a clash as
-- before: another type, or the same type at 19:15, still needs them free.
--
-- One function decides it, appointment_slot_taken, and every check that used
-- to ask "is anything of theirs overlapping" now asks it:
--
--   create_public_booking            (the booking page, the lead/ad link)
--   create_patient_booking           (the patient app)
--   reschedule_patient_appointment   (the patient app, moving a visit)
--   save_appointment_if_free         (the receptionist, the public API,
--                                     the waitlist, earlier-visit offers)
--
-- Each is restated from its latest definition with only that check changed
-- (create_public_booking from 20261015161028, create_patient_booking and
-- reschedule_patient_appointment from 20261106053857, save_appointment_if_free
-- from 20261003154500). save_appointment_if_free's room check lets the places
-- of one slot share its room as well.
--
-- What the pages offer comes from get_booking_busy_times_for_type: the same
-- busy times as get_booking_busy_times, each with whether a visit of the type
-- being booked can still join it at its start. get_booking_busy_times stays
-- as it is for the app builds already installed, which offer a shared slot
-- only once -- the safe side.

alter table public.appointment_types
  add column if not exists places_per_slot integer not null default 1
  constraint appointment_types_places_per_slot_check check (places_per_slot between 1 and 50);

-- A class has its places on its sessions (class_capacity); both on one type
-- would be two answers to one question.
alter table public.appointment_types
  add constraint appointment_types_places_or_class_check check (places_per_slot = 1 or class_capacity is null);

comment on column public.appointment_types.places_per_slot is
  'How many patients of this type one practitioner takes at the same start. 1 = one at a time. See 20261202164523_places_per_slot.sql.';

-- ------------------------------------------------------------ the rule
-- Whether p_starts_at..p_ends_at is taken for a visit of p_appointment_type_id
-- with this practitioner: something of theirs overlaps it that is not a visit
-- of this same type at this same start, or that start already has all of the
-- type's places. p_except_id is the visit being moved, which holds no place
-- against itself. No practitioner, nothing to clash with, as before.
create or replace function public.appointment_slot_taken(
  p_practitioner_id uuid,
  p_appointment_type_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_except_id uuid default null
)
returns boolean
language sql
stable
set search_path to 'public'
as $function$
  with places as (
    select coalesce((select t.places_per_slot from appointment_types t where t.id = p_appointment_type_id), 1) as n
  ),
  live as (
    select a.appointment_type_id, a.starts_at
    from appointments a
    where a.practitioner_id = p_practitioner_id
      and a.status <> 'cancelled'
      -- A deleted appointment keeps status 'booked'; it holds no time.
      and a.deleted_at is null
      -- Half-open: back-to-back visits do not clash.
      and a.starts_at < p_ends_at
      and a.ends_at > p_starts_at
      and (p_except_id is null or a.id <> p_except_id)
  )
  select exists (
      select 1 from live, places
      where places.n <= 1
         or live.appointment_type_id is distinct from p_appointment_type_id
         or live.starts_at <> p_starts_at
    )
    or (select count(*) from live) >= (select n from places);
$function$;

-- Called from the booking functions (security definer) and by the service
-- role's save_appointment_if_free; nobody else asks it directly.
revoke all on function public.appointment_slot_taken(uuid, uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.appointment_slot_taken(uuid, uuid, timestamptz, timestamptz, uuid) to service_role;

-- ------------------------------------------------------------ what pages offer
-- get_booking_busy_times (20261015161028) with, for each visit, whether one of
-- p_appointment_type_id can still join it: same type, places_per_slot above 1
-- and a place left at that start. A slot starting exactly there is then
-- offered (utils/bookingSlots.ts); any other start overlapping it is not.
-- Visits are grouped by start and type, so what goes out is still only times
-- -- no patient, no count.
create or replace function public.get_booking_busy_times_for_type(
  p_clinic_id uuid,
  p_team_member_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_appointment_type_id uuid
)
returns table(starts_at timestamptz, ends_at timestamptz, joinable boolean)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with places as (
    select coalesce((
      select t.places_per_slot
      from appointment_types t
      join clinics c on c.account_id = t.account_id
      where t.id = p_appointment_type_id and c.id = p_clinic_id
    ), 1) as n
  ),
  visits as (
    select a.starts_at, max(a.ends_at) as ends_at, a.appointment_type_id, count(*) as taken
    from clinics c
    join team_members tm on tm.id = p_team_member_id and tm.account_id = c.account_id
    join appointments a on a.practitioner_id = tm.id and a.account_id = c.account_id
    where c.id = p_clinic_id
      and c.online_booking_enabled = true
      and a.status <> 'cancelled'
      and a.deleted_at is null
      and a.starts_at < p_to
      and a.ends_at > p_from
    group by a.starts_at, a.appointment_type_id
  )
  select v.starts_at, v.ends_at,
         (p.n > 1 and v.appointment_type_id = p_appointment_type_id and v.taken < p.n) as joinable
  from visits v cross join places p
  union all
  -- The classes they give, booked into or not yet: never joined this way.
  select s.starts_at, s.ends_at, false
  from clinics c
  join team_members tm on tm.id = p_team_member_id and tm.account_id = c.account_id
  join class_sessions s on s.practitioner_id = tm.id and s.account_id = c.account_id
  where c.id = p_clinic_id
    and c.online_booking_enabled = true
    and s.cancelled_at is null
    and s.starts_at < p_to
    and s.ends_at > p_from;
$function$;

revoke all on function public.get_booking_busy_times_for_type(uuid, uuid, timestamptz, timestamptz, uuid) from public;
grant execute on function public.get_booking_busy_times_for_type(uuid, uuid, timestamptz, timestamptz, uuid) to anon, authenticated, service_role;

-- ------------------------------------------------------------ booking page
-- 20261015161028, with the clash check asking appointment_slot_taken.
CREATE OR REPLACE FUNCTION public.create_public_booking(p_account_slug text, p_clinic_id uuid, p_team_member_id uuid, p_appointment_type_id uuid, p_starts_at timestamp with time zone, p_first_name text, p_last_name text, p_email text, p_phone text, p_note text, p_country_code text DEFAULT 'ES'::text, p_discount_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_class_capacity int;
  v_session_id uuid;
  v_session_ends timestamptz;
  v_account_id uuid;
  v_duration int;
  v_override_duration int;
  v_type_price int;
  v_override_price int;
  v_effective_price int;
  v_payment_required boolean;
  v_bookable_by text;
  v_max_days_ahead int;
  v_type_max_days_ahead int;
  v_deposit_cents int;
  v_charge_amount int;
  v_discount_id uuid;
  v_percent_off int;
  v_amount_off_cents int;
  v_max_uses int;
  v_times_used int;
  v_discount_applied_cents int := 0;
  v_ends_at timestamptz;
  v_patient_id uuid;
  v_appointment_id uuid;
  v_invoice_id uuid;
  v_invoice_number text;
  v_phone_raw text;
  v_phone_digits text;
  v_phone_country text;
  v_phone_key text;
  v_first_name_key text;
  v_phone_on_file boolean := false;
  v_number_kept_off_record boolean := false;
begin

  -- A booking the clinic cannot answer is worth less than no booking, and
  -- both ways of reaching the patient were optional here. The form marked
  -- only the email required, and this function accepted a blank phone in
  -- silence:
  --
  --   if p_phone is not null and trim(p_phone) <> '' then ... insert ...
  --
  -- Three of the first twenty-six online bookings arrived with no number,
  -- and nobody found out until reception tried to ring them.
  --
  -- Enforced HERE and not only in the form, because this function is
  -- security definer and anon can call it directly: `required` on an input
  -- is a courtesy to whoever is typing, never a rule.
  if p_email is null or trim(p_email) = '' or position('@' in p_email) = 0 then
    raise exception 'An email address is required to book';
  end if;
  if p_phone is null or trim(p_phone) = '' then
    raise exception 'A phone number is required to book';
  end if;

  -- ...and it has to look like one, not merely be non-empty. On 24 Sep 2026 a
  -- patient booked having picked +34 from the dropdown and typed "6" into the
  -- number field: `required` and type="tel" between them accept one
  -- character, so the clinic got a confirmed appointment and no way to ring
  -- the person who made it. Nothing downstream can recover from that -- the
  -- E.164 builder happily produces "346", WhatsApp accepts the send, and it
  -- goes nowhere.
  --
  -- These are the same three rules as looksLikePhoneNumber in utils/phone.ts,
  -- restated here for the same reason the guard above is: this function is
  -- security definer and anon can call it without going near the form. Keep
  -- the two in step by hand.
  v_phone_raw := btrim(p_phone);
  v_phone_digits := regexp_replace(v_phone_raw, '\D', '', 'g');
  v_phone_country := coalesce(p_country_code, 'ES');

  -- A number written with its own "+34" is the same number as one without it.
  -- Only Spain's prefix is recognised here: COUNTRIES lives in the app, and
  -- guessing at any other dial code is the mistake utils/countries.ts was
  -- written to stop -- a Belgian number read as a Spanish one belonging to
  -- somebody else.
  if v_phone_country = 'ES' and left(v_phone_raw, 1) = '+' and left(v_phone_digits, 2) = '34' then
    v_phone_digits := substr(v_phone_digits, 3);
    v_phone_raw := v_phone_digits;
  end if;

  if v_phone_country = 'ES' and left(v_phone_raw, 1) <> '+' then
    -- Spain gets an exact length because it is where these patients are and
    -- the rule is unambiguous: every Spanish number, mobile or landline, is
    -- nine digits. The leading digit is deliberately not checked -- the form
    -- says "movil", but someone who only has a landline still wants the
    -- appointment.
    if length(v_phone_digits) <> 9 then
      raise exception 'That phone number does not look right';
    end if;
  -- Everywhere else, and any number carrying a foreign prefix, gets a floor
  -- and an E.164 ceiling rather than a per-country length. Ninety numbering
  -- plans is not a list this repo can keep honest, and a wrong guess refuses
  -- a real patient at the last step of a booking.
  elsif length(v_phone_digits) < 6 or length(v_phone_digits) > 15 then
    raise exception 'That phone number does not look right';
  end if;
  -- What two numbers are compared by, here and against leads: digits only,
  -- the last nine when there are that many. A lead from a Meta form carries
  -- '34612345678', a record imported from PracticeHub '612 345 678', and the
  -- form a bare '612345678' with the country in its own field.
  v_phone_key := case when length(v_phone_digits) >= 9 then right(v_phone_digits, 9) else v_phone_digits end;
  -- And a first name by its first word, accents and case aside: "Ramón" on
  -- the form is "Ramon Anuncio" on the lead.
  v_first_name_key := split_part(regexp_replace(public.unaccent_lower(btrim(p_first_name)), '\s+', ' ', 'g'), ' ', 1);

  -- The email guard also closes a way onto a stranger's record: the lookup
  -- below matches on lower(email) = lower(trim(p_email)), and an empty email
  -- matches the first patient who has none -- of which 670 arrived from
  -- PracticeHub. An empty email could book onto somebody else entirely and
  -- file a phone number against them.

  select id, online_booking_max_days_ahead into v_account_id, v_max_days_ahead
  from accounts where slug = p_account_slug;
  if v_account_id is null then
    raise exception 'Not found';
  end if;

  if not exists (
    select 1 from clinics
    where id = p_clinic_id and account_id = v_account_id and online_booking_enabled = true
      -- An archived clinic is closed. get_public_booking_info stopped listing
      -- one, but this still booked it for anybody holding its id.
      and archived_at is null
  ) then
    raise exception 'Clinic not available for online booking';
  end if;

  select duration_minutes, default_price_cents, online_payment_required,
         online_bookable_by, online_max_days_ahead, online_deposit_cents
    into v_duration, v_type_price, v_payment_required,
         v_bookable_by, v_type_max_days_ahead, v_deposit_cents
  from appointment_types
  where id = p_appointment_type_id and account_id = v_account_id and online_booking_enabled = true
    and archived_at is null;
  if v_duration is null then
    raise exception 'Appointment type not available';
  end if;

  if v_type_max_days_ahead is not null then
    v_max_days_ahead := v_type_max_days_ahead;
  end if;
  if p_starts_at > now() + (v_max_days_ahead || ' days')::interval then
    raise exception 'That date is too far in advance to book online';
  end if;

  select duration_minutes, price_cents into v_override_duration, v_override_price
  from appointment_type_overrides
  where appointment_type_id = p_appointment_type_id and team_member_id = p_team_member_id;
  if v_override_duration is not null then
    v_duration := v_override_duration;
  end if;
  v_effective_price := coalesce(v_override_price, v_type_price);

  if not exists (
    select 1 from team_members tm
    join team_member_clinics tmc on tmc.team_member_id = tm.id
    where tm.id = p_team_member_id and tm.account_id = v_account_id
      and tm.online_booking_enabled = true and tm.is_practitioner = true and tmc.clinic_id = p_clinic_id
      -- Somebody who has left. Leaving switches online booking off, but the
      -- switch stays on their settings page and can be ticked again.
      and tm.deleted_at is null
  ) then
    raise exception 'Practitioner not available';
  end if;

  if p_first_name is null or trim(p_first_name) = '' then
    raise exception 'First name required';
  end if;
  if p_email is null or trim(p_email) = '' then
    raise exception 'Email required';
  end if;
  if p_starts_at < now() then
    raise exception 'Cannot book a time in the past';
  end if;

  v_ends_at := p_starts_at + (v_duration || ' minutes')::interval;

  -- Inside the hours this practitioner works and clear of every closure --
  -- what the page offers, restated because anon can call this directly.
  -- A class (appointment_types.class_capacity) is booked into one of its
  -- sessions: the time and the practitioner are the session's, and it is
  -- the clinic that put it on, at whatever hour, so the working-hours check
  -- is not asked of it. Whether a place is left is the appointments
  -- trigger's question (appointments_class_place), under the session's lock.
  select class_capacity into v_class_capacity from appointment_types where id = p_appointment_type_id;
  if v_class_capacity is not null then
    select cs.id, cs.ends_at into v_session_id, v_session_ends
    from class_sessions cs
    where cs.clinic_id = p_clinic_id
      and cs.practitioner_id = p_team_member_id
      and cs.appointment_type_id = p_appointment_type_id
      and cs.starts_at = p_starts_at
      and cs.cancelled_at is null;
    if v_session_id is null then
      raise exception 'That class is not on at that time';
    end if;
    v_ends_at := v_session_ends;
  else
    perform public.assert_booking_slot_open(p_clinic_id, p_team_member_id, p_starts_at, v_ends_at);
  end if;

  -- One booking at a time per practitioner. The overlap check below and the
  -- insert after it are two statements, and two patients picking the same
  -- free slot a moment apart both passed the check before either insert was
  -- visible, so both got the appointment. The lock is held to the end of the
  -- transaction, so whoever takes it second re-runs the check against the
  -- first one's committed row and is refused. Same key in create_public_booking,
  -- create_patient_booking and reschedule_patient_appointment.
  perform pg_advisory_xact_lock(hashtext('appointment_slot'), hashtext(p_team_member_id::text));

  if (
    -- Anything else of theirs at that time, unless it is a visit of this same
    -- type at this same start with a place left (places_per_slot).
    v_session_id is null
    and public.appointment_slot_taken(p_team_member_id, p_appointment_type_id, p_starts_at, v_ends_at)
  ) or exists (
    select 1 from appointments
    where v_session_id is not null
      and practitioner_id = p_team_member_id
      and status <> 'cancelled'
      -- A deleted appointment keeps status 'booked'; it holds no time.
      and deleted_at is null
      and starts_at < v_ends_at
      and ends_at > p_starts_at
      -- The other places in the same class are not a clash.
      and class_session_id is distinct from v_session_id
  ) or (
    -- A class on at that time keeps its practitioner busy for anything else,
    -- even before anyone has booked a place in it.
    v_session_id is null and exists (
      select 1 from class_sessions cs
      where cs.practitioner_id = p_team_member_id
        and cs.cancelled_at is null
        and cs.starts_at < v_ends_at
        and cs.ends_at > p_starts_at
    )
  ) then
    raise exception 'That time is no longer available';
  end if;

  -- Who this booking is for. Everything the caller sent is a claim: anon
  -- calls this function, so an email address is something anybody can type.
  --
  -- The email still finds the record, as it always has -- it is what a
  -- returning patient books with, and the confirmation goes to the address on
  -- that record, so somebody booking under another person's email tells that
  -- person rather than hiding it from them. What changed (20261003134946) is
  -- what the email alone is allowed to do:
  --
  --   - Among records sharing the address -- a family booked under one
  --     parent's email is common -- the one whose number was given wins, then
  --     the one whose first name was given, then the oldest. It used to be
  --     `limit 1`, i.e. whichever the planner found first.
  --   - "Existing patients only" needs the email AND a number on file for
  --     that record. The email alone opened it to anybody who knew the
  --     address of one patient of the clinic. The refusal reads the same
  --     whichever half failed, so it cannot be used to test addresses.
  --   - A number is added to the record only when the record is new. An
  --     existing record keeps its numbers -- they are where confirmations,
  --     reminders and WhatsApp go -- and a number it has not got is written
  --     on the appointment as a visit note instead, for reception to check
  --     and add to the record by hand if it is really theirs.
  select p.id,
         exists (
           select 1 from patient_contact_numbers c
           where c.patient_id = p.id
             and v_phone_key <> ''
             and (case when length(regexp_replace(c.number, '\D', '', 'g')) >= 9
                       then right(regexp_replace(c.number, '\D', '', 'g'), 9)
                       else regexp_replace(c.number, '\D', '', 'g') end) = v_phone_key
         )
    into v_patient_id, v_phone_on_file
  from patients p
  where p.account_id = v_account_id and lower(p.email) = lower(trim(p_email))
  order by
    exists (
      select 1 from patient_contact_numbers c
      where c.patient_id = p.id
        and v_phone_key <> ''
        and (case when length(regexp_replace(c.number, '\D', '', 'g')) >= 9
                  then right(regexp_replace(c.number, '\D', '', 'g'), 9)
                  else regexp_replace(c.number, '\D', '', 'g') end) = v_phone_key
    ) desc,
    (split_part(regexp_replace(public.unaccent_lower(btrim(p.first_name)), '\s+', ' ', 'g'), ' ', 1) = v_first_name_key) desc,
    p.created_at,
    p.id
  limit 1;
  -- No record at all leaves both targets null.
  v_phone_on_file := coalesce(v_phone_on_file, false);

  if v_bookable_by = 'new_patients' and v_patient_id is not null then
    raise exception 'This appointment type is only available to new patients';
  elsif v_bookable_by = 'existing_patients' and (v_patient_id is null or not v_phone_on_file) then
    raise exception 'This appointment type is only available to existing patients';
  end if;

  if v_patient_id is null then
    insert into patients (account_id, clinic_id, first_name, last_name, email)
    values (
      v_account_id, p_clinic_id, trim(p_first_name),
      nullif(trim(coalesce(p_last_name, '')), ''),
      lower(trim(p_email))
    )
    returning id into v_patient_id;

    -- A record made by this booking is the caller's own, so their number is
    -- its number.
    insert into patient_contact_numbers (account_id, patient_id, number, country_code)
    values (v_account_id, v_patient_id, trim(p_phone), coalesce(p_country_code, 'ES'));
  elsif not v_phone_on_file then
    -- An existing record, and a number it has not got: kept on the
    -- appointment (below), not filed against the patient.
    v_number_kept_off_record := true;
  end if;

  -- Somebody who books has converted themselves, and the lead they came from
  -- should stop being chased.
  --
  -- Conversion was a staff action only -- POST /api/growth/leads/:id/convert,
  -- clicked by a person -- so a lead who books online stayed at 'new' with no
  -- patient_id, and the drip sequence kept running. sequenceStopReason() is a
  -- backstop rather than a link: it compares lead.email to patients.email on
  -- the next cron pass, which is both late and email-only.
  --
  -- Both of those cost something real. One lead booked on 14 Sep and
  -- received a seven-step sequence between the 16th and the 18th, because
  -- the email on their lead and the one on their patient record differ by
  -- one letter, and the backstop never fired. Another booked four minutes
  -- after their sequence started and it ran for another day before the cron
  -- noticed.
  --
  -- So: match on email OR phone, here, at the moment of booking.
  --
  -- The phone together with the first name, since 20261003134946. A number on
  -- its own is something anybody can type, and a last-nine-digit match moved
  -- somebody else's lead to booked and linked it to whoever was booking. The
  -- email is matched alone as before: it is what the lead's own form sent.
  --
  -- 'booked' rather than 'converted': they have an appointment, they have not
  -- attended it. Setting patient_id is what stops the sequence either way.
  -- A lead already further along keeps its stage -- this can only move
  -- somebody forward, never back.
  update leads l
  set patient_id = v_patient_id,
      stage = case when l.stage in ('new', 'contacted', 'qualified') then 'booked' else l.stage end,
      stage_changed_at = now()
  where l.account_id = v_account_id
    and l.deleted_at is null
    and l.patient_id is null
    and (
      lower(l.email) = lower(trim(p_email))
      -- Digits only, last nine compared: a lead from a Meta form carries
      -- '34612345678' while the booking sends a bare '612345678' with the
      -- country in its own field, and a patient typing their own number puts
      -- spaces wherever they like.
      or (
        l.phone is not null
        and length(regexp_replace(l.phone, '\D', '', 'g')) >= 9
        and length(regexp_replace(trim(p_phone), '\D', '', 'g')) >= 9
        and right(regexp_replace(l.phone, '\D', '', 'g'), 9)
            = right(regexp_replace(trim(p_phone), '\D', '', 'g'), 9)
        and v_first_name_key <> ''
        and split_part(regexp_replace(public.unaccent_lower(btrim(l.full_name)), '\s+', ' ', 'g'), ' ', 1) = v_first_name_key
      )
    );

  insert into appointments (
    account_id, clinic_id, practitioner_id, patient_id, appointment_type_id,
    starts_at, ends_at, status, source, class_session_id
  )
  values (
    v_account_id, p_clinic_id, p_team_member_id, v_patient_id, p_appointment_type_id,
    p_starts_at, v_ends_at, 'booked', 'online', v_session_id
  )
  returning id into v_appointment_id;

  if p_note is not null and trim(p_note) <> '' then
    insert into visit_notes (account_id, appointment_id, body, created_by)
    values (v_account_id, v_appointment_id, trim(p_note), null);
  end if;

  if v_number_kept_off_record then
    -- In Spanish: it is read by reception at a Spanish clinic, on the visit.
    insert into visit_notes (account_id, appointment_id, body, created_by)
    values (
      v_account_id, v_appointment_id,
      format(
        'Reserva online: el teléfono indicado (%s, %s) no coincide con los de la ficha, así que no se ha añadido. Compruébelo antes de usarlo.',
        trim(p_phone), coalesce(p_country_code, 'ES')
      ),
      null
    );
  end if;

  if v_payment_required and v_effective_price > 0 then
    v_charge_amount := coalesce(v_deposit_cents, v_effective_price);

    if p_discount_code is not null and trim(p_discount_code) <> '' then
      select id, percent_off, amount_off_cents, max_uses, times_used
        into v_discount_id, v_percent_off, v_amount_off_cents, v_max_uses, v_times_used
      from online_booking_discount_codes
      where account_id = v_account_id and code = trim(p_discount_code) and active = true
        and (expires_at is null or expires_at > now())
      for update;

      if v_discount_id is null then
        raise exception 'Invalid or expired discount code';
      end if;
      if v_max_uses is not null and v_times_used >= v_max_uses then
        raise exception 'This discount code has reached its usage limit';
      end if;

      if v_percent_off is not null then
        v_discount_applied_cents := v_discount_applied_cents + (v_charge_amount * v_percent_off / 100);
      end if;
      if v_amount_off_cents is not null then
        v_discount_applied_cents := v_discount_applied_cents + v_amount_off_cents;
      end if;
      v_discount_applied_cents := least(v_discount_applied_cents, v_charge_amount);
      v_charge_amount := v_charge_amount - v_discount_applied_cents;

      update online_booking_discount_codes set times_used = times_used + 1 where id = v_discount_id;
    end if;

    if v_charge_amount > 0 then
      -- The account's own receipt series, as every other invoice is numbered
      -- (0168). This used to be
      --
      --   select 'INV-' || lpad((count(*) + 1)::text, 4, '0') from invoices
      --
      -- which, in a security definer function, counts EVERY clinic's invoices:
      -- a deposit invoice got a number from nobody's series, colliding with
      -- or skipping past the clinic's own, and moved by other clinics' billing.
      --
      -- The statement next_invoice_number() runs, rather than a call to it:
      -- that function refuses a signed-in caller who is not a member of the
      -- account, and a patient signed in to the portal who books on this page
      -- is exactly that. Both go through the same row, so they serialise.
      insert into invoice_number_sequences (account_id, prefix, next_number)
      values (v_account_id, 'INV-', 2)
      on conflict (account_id, prefix) do update
        set next_number = invoice_number_sequences.next_number + 1,
            updated_at = now()
      returning 'INV-' || lpad((next_number - 1)::text, 4, '0') into v_invoice_number;

      insert into invoices (account_id, patient_id, appointment_id, invoice_number, status, total_cents)
      values (v_account_id, v_patient_id, v_appointment_id, v_invoice_number, 'unpaid', v_charge_amount)
      returning id into v_invoice_id;

      insert into invoice_line_items (account_id, invoice_id, description, quantity, price_cents)
      select v_account_id, v_invoice_id,
             at.name || case when v_deposit_cents is not null then ' (deposit)' else '' end,
             1, v_charge_amount
      from appointment_types at where at.id = p_appointment_type_id;
    end if;
  end if;

  return jsonb_build_object(
    'appointment_id', v_appointment_id,
    'starts_at', p_starts_at,
    'ends_at', v_ends_at,
    'invoice_id', v_invoice_id,
    'payment_required_cents', case when v_invoice_id is not null then v_charge_amount else 0 end,
    'discount_applied_cents', v_discount_applied_cents
  );
end;
$function$;

-- ------------------------------------------------------------ patient app
-- 20261106053857, with the clash check asking appointment_slot_taken.
CREATE OR REPLACE FUNCTION public.create_patient_booking(p_clinic_id uuid, p_team_member_id uuid, p_appointment_type_id uuid, p_starts_at timestamp with time zone, p_note text, p_patient_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_account_id uuid;
  v_patient_id uuid;
  v_duration int;
  v_override_duration int;
  v_type_price int;
  v_override_price int;
  v_effective_price int;
  v_payment_required boolean;
  v_bookable_by text;
  v_max_days_ahead int;
  v_type_max_days_ahead int;
  v_deposit_cents int;
  v_bypass_practitioner boolean;
  v_assigned_practitioner uuid;
  v_ends_at timestamptz;
  v_appointment_id uuid;
  v_room_id uuid;
begin
  -- p_patient_id: who the visit is for -- my own record when null, or somebody
  -- I may act for (acting_patient, 20261106053857).
  select r.id, r.account_id into v_patient_id, v_account_id from public.acting_patient(p_patient_id) r;
  if v_patient_id is null then
    raise exception 'Not found';
  end if;

  -- The gate 0162 added.
  if not exists (select 1 from accounts where id = v_account_id and patient_app_booking_enabled = true) then
    raise exception 'Booking from the app is not enabled for this clinic';
  end if;

  select online_booking_max_days_ahead into v_max_days_ahead from accounts where id = v_account_id;

  if not exists (
    select 1 from clinics
    where id = p_clinic_id and account_id = v_account_id and online_booking_enabled = true
  ) then
    raise exception 'Clinic not available for online booking';
  end if;

  select duration_minutes, default_price_cents, online_payment_required,
         online_bookable_by, online_max_days_ahead, online_deposit_cents,
         online_bypass_practitioner
    into v_duration, v_type_price, v_payment_required,
         v_bookable_by, v_type_max_days_ahead, v_deposit_cents,
         v_bypass_practitioner
  from appointment_types
  where id = p_appointment_type_id and account_id = v_account_id and online_booking_enabled = true
    and archived_at is null;
  if v_duration is null then
    raise exception 'Appointment type not available';
  end if;

  -- Who may book it, as create_public_booking decides it: a patient record
  -- already exists (it is the one this booking is for), so this is never a
  -- new patient, and 'existing_patients' always passes.
  if v_bookable_by = 'new_patients' then
    raise exception 'This appointment type is only available to new patients';
  end if;

  -- How far ahead, as create_public_booking checks it.
  if v_type_max_days_ahead is not null then
    v_max_days_ahead := v_type_max_days_ahead;
  end if;
  if p_starts_at > now() + (v_max_days_ahead || ' days')::interval then
    raise exception 'That date is too far in advance to book online';
  end if;

  -- The practitioner's own length and price for this type, as
  -- create_public_booking has applied them since 0072.
  select duration_minutes, price_cents into v_override_duration, v_override_price
  from appointment_type_overrides
  where appointment_type_id = p_appointment_type_id and team_member_id = p_team_member_id;
  if v_override_duration is not null then
    v_duration := v_override_duration;
  end if;
  v_effective_price := coalesce(v_override_price, v_type_price);

  -- The web page would charge for this booking; the app cannot take the
  -- payment, so it does not book it unpaid.
  if v_payment_required and v_effective_price > 0 and coalesce(v_deposit_cents, v_effective_price) > 0 then
    raise exception 'This appointment type has to be paid online when booking, which the app cannot do yet. Book it on the clinic''s booking page or contact the clinic.';
  end if;

  -- Somebody who sees patients, as create_public_booking requires, and who
  -- is still with the clinic.
  if not exists (
    select 1 from team_members tm
    join team_member_clinics tmc on tmc.team_member_id = tm.id
    where tm.id = p_team_member_id and tm.account_id = v_account_id
      and tm.online_booking_enabled = true and tm.is_practitioner = true and tm.deleted_at is null
      and tmc.clinic_id = p_clinic_id
  ) then
    raise exception 'Practitioner not available';
  end if;

  -- "Patient doesn't choose a practitioner": the one the web page would
  -- book, and nobody else. Named, so an app that still shows a picker can
  -- be answered by choosing them.
  if v_bypass_practitioner then
    v_assigned_practitioner := public.patient_app_assigned_practitioner(v_account_id, p_clinic_id);
    if p_team_member_id is distinct from v_assigned_practitioner then
      raise exception 'For this appointment type the clinic assigns the practitioner: please choose %',
        (select full_name from team_members where id = v_assigned_practitioner);
    end if;
  end if;

  if p_starts_at < now() then
    raise exception 'Cannot book a time in the past';
  end if;

  v_ends_at := p_starts_at + (v_duration || ' minutes')::interval;

  -- Inside the hours this practitioner works and clear of every closure, as
  -- create_public_booking checks it. The app offered a practitioner's days
  -- off and blocked time, and this booked them.
  perform public.assert_booking_slot_open(p_clinic_id, p_team_member_id, p_starts_at, v_ends_at);

  -- One booking at a time per practitioner. The overlap check below and the
  -- insert after it are two statements, and two patients picking the same
  -- free slot a moment apart both passed the check before either insert was
  -- visible, so both got the appointment. The lock is held to the end of the
  -- transaction, so whoever takes it second re-runs the check against the
  -- first one's committed row and is refused. Same key in create_public_booking,
  -- create_patient_booking and reschedule_patient_appointment.
  perform pg_advisory_xact_lock(hashtext('appointment_slot'), hashtext(p_team_member_id::text));

  -- Anything else of theirs at that time, unless it is a visit of this same
  -- type at this same start with a place left (places_per_slot).
  if public.appointment_slot_taken(p_team_member_id, p_appointment_type_id, p_starts_at, v_ends_at) then
    raise exception 'That time is no longer available';
  end if;

  select cr.id into v_room_id
  from calendar_resources cr
  where cr.clinic_id = p_clinic_id
    and not exists (
      select 1 from appointments a
      where a.room_id = cr.id
        and a.status <> 'cancelled'
        and a.deleted_at is null
        and a.starts_at < v_ends_at
        and a.ends_at > p_starts_at
    )
  order by cr.name
  limit 1;

  insert into appointments (
    account_id, clinic_id, room_id, practitioner_id, patient_id, appointment_type_id,
    starts_at, ends_at, status, source
  )
  values (
    v_account_id, p_clinic_id, v_room_id, p_team_member_id, v_patient_id, p_appointment_type_id,
    p_starts_at, v_ends_at, 'booked', 'online'
  )
  returning id into v_appointment_id;

  if p_note is not null and trim(p_note) <> '' then
    insert into visit_notes (account_id, appointment_id, body, created_by)
    values (v_account_id, v_appointment_id, trim(p_note), null);
  end if;

  return jsonb_build_object('appointment_id', v_appointment_id, 'starts_at', p_starts_at, 'ends_at', v_ends_at);
end;
$function$;

-- 20261106053857, with the clash check asking appointment_slot_taken.
CREATE OR REPLACE FUNCTION public.reschedule_patient_appointment(p_appointment_id uuid, p_starts_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_patient_id uuid;
  v_account_id uuid;
  v_enabled boolean;
  v_notice_hours int;
  v_max_days_ahead int;
  v_type_max_days_ahead int;
  v_starts_at timestamptz;
  v_ends_at timestamptz;
  v_status text;
  v_checked_in_at timestamptz;
  v_practitioner_id uuid;
  v_clinic_id uuid;
  v_appointment_type_id uuid;
  v_duration interval;
  v_new_ends_at timestamptz;
  v_room_id uuid;
begin
  -- The visit's own patient, when it is somebody this login may act for
  -- (patients_i_can_act_for, 20261106053857); before, the caller's own record.
  select a.patient_id, a.account_id into v_patient_id, v_account_id
  from appointments a
  where a.id = p_appointment_id and a.deleted_at is null
    and a.patient_id in (select public.patients_i_can_act_for());
  if v_patient_id is null then
    raise exception 'Appointment not found';
  end if;

  select patient_app_reschedule_enabled, patient_app_change_notice_hours, online_booking_max_days_ahead
    into v_enabled, v_notice_hours, v_max_days_ahead
  from accounts where id = v_account_id;
  if not coalesce(v_enabled, false) then
    raise exception 'Rescheduling from the app is not enabled for this clinic';
  end if;

  select starts_at, ends_at, status, checked_in_at, practitioner_id, clinic_id, appointment_type_id
    into v_starts_at, v_ends_at, v_status, v_checked_in_at, v_practitioner_id, v_clinic_id, v_appointment_type_id
  from appointments
  where id = p_appointment_id and patient_id = v_patient_id and deleted_at is null;
  if v_starts_at is null then
    raise exception 'Appointment not found';
  end if;
  if v_status in ('completed', 'no_show', 'cancelled') or v_checked_in_at is not null then
    raise exception 'This appointment can no longer be changed';
  end if;

  -- Moving a visit books its practitioner at the new time, so it cannot be
  -- somebody who has left: they would never turn up. The visit they left
  -- behind is the clinic's to hand to somebody else.
  if v_practitioner_id is not null and exists (
    select 1 from team_members where id = v_practitioner_id and deleted_at is not null
  ) then
    raise exception 'Practitioner not available';
  end if;

  -- The notice window applies to BOTH ends: a patient cannot move a visit
  -- that is hours away (the slot can no longer be refilled), and cannot
  -- move one INTO that window either, which would otherwise be a way to
  -- get the same effect in two steps.
  if v_starts_at < now() + (v_notice_hours || ' hours')::interval then
    raise exception 'Too close to the appointment -- please contact the clinic';
  end if;
  if p_starts_at < now() + (v_notice_hours || ' hours')::interval then
    raise exception 'Please choose a time further ahead, or contact the clinic';
  end if;

  -- How far ahead, as create_patient_booking checks it: the appointment's
  -- own type's horizon, else the clinic's.
  select online_max_days_ahead into v_type_max_days_ahead
  from appointment_types where id = v_appointment_type_id;
  if v_type_max_days_ahead is not null then
    v_max_days_ahead := v_type_max_days_ahead;
  end if;
  if p_starts_at > now() + (v_max_days_ahead || ' days')::interval then
    raise exception 'That date is too far in advance to book online';
  end if;

  v_duration := v_ends_at - v_starts_at;
  v_new_ends_at := p_starts_at + v_duration;

  -- Inside the hours the practitioner works and clear of every closure, as a
  -- new booking is.
  perform public.assert_booking_slot_open(v_clinic_id, v_practitioner_id, p_starts_at, v_new_ends_at);

  -- One booking at a time per practitioner. The overlap check below and the
  -- insert after it are two statements, and two patients picking the same
  -- free slot a moment apart both passed the check before either insert was
  -- visible, so both got the appointment. The lock is held to the end of the
  -- transaction, so whoever takes it second re-runs the check against the
  -- first one's committed row and is refused. Same key in create_public_booking,
  -- create_patient_booking and reschedule_patient_appointment.
  perform pg_advisory_xact_lock(hashtext('appointment_slot'), hashtext(coalesce(v_practitioner_id, v_clinic_id)::text));

  -- Anything else of theirs at the new time, unless it is a visit of this
  -- same type at this same start with a place left (places_per_slot).
  if public.appointment_slot_taken(v_practitioner_id, v_appointment_type_id, p_starts_at, v_new_ends_at, p_appointment_id) then
    raise exception 'That time is no longer available';
  end if;

  -- The old room may be taken at the new time; re-pick rather than
  -- carrying a booking into an occupied room.
  select cr.id into v_room_id
  from calendar_resources cr
  where cr.clinic_id = v_clinic_id
    and not exists (
      select 1 from appointments a
      where a.room_id = cr.id
        and a.id <> p_appointment_id
        and a.status <> 'cancelled'
        and a.deleted_at is null
        and a.starts_at < v_new_ends_at
        and a.ends_at > p_starts_at
    )
  order by cr.name
  limit 1;

  -- rescheduled = true is what the staff calendar reads to show the row as
  -- moved. Unlike the bulk PracticeHub re-sync (which moves times silently
  -- on purpose), a patient moving their own appointment is exactly the
  -- case the flag exists to surface.
  update appointments
  set starts_at = p_starts_at,
      ends_at = v_new_ends_at,
      room_id = v_room_id,
      rescheduled = true
  where id = p_appointment_id;

  return jsonb_build_object('appointment_id', p_appointment_id, 'starts_at', p_starts_at, 'ends_at', v_new_ends_at);
end;
$function$;

-- ------------------------------------------------------------ service role
-- 20261003154500, with the overlap check asking appointment_slot_taken and the
-- places of one slot sharing its room.
create or replace function public.save_appointment_if_free(
  p_account_id uuid,
  p_appointment_id uuid,
  p_values jsonb,
  p_check_overlap boolean default true,
  p_check_room boolean default false,
  p_check_blocks boolean default false
)
returns uuid
language plpgsql
volatile
set search_path to 'public'
as $function$
declare
  v_allowed text[] := array[
    'patient_id', 'clinic_id', 'practitioner_id', 'practitioner_name', 'appointment_type_id', 'room_id',
    'starts_at', 'ends_at', 'status', 'note', 'external_reference', 'source', 'rescheduled'
  ];
  v_unknown text;
  v_existing appointments%rowtype;
  v_row appointments%rowtype;
  v_cols text;
  v_clash record;
  v_id uuid;
  v_places int;
begin
  select k into v_unknown from jsonb_object_keys(p_values) k where k <> all (v_allowed) limit 1;
  if v_unknown is not null then
    raise exception 'save_appointment_if_free cannot set %', v_unknown;
  end if;

  -- The row as it will be once written: the values given over what is there
  -- now, or over nothing for a new one. Every check reads this, so a PATCH
  -- that moves only the practitioner is checked at the time the visit keeps.
  if p_appointment_id is not null then
    select * into v_existing from appointments
    where id = p_appointment_id and account_id = p_account_id and deleted_at is null;
    if not found then
      raise exception 'appointment_not_found';
    end if;
    v_row := jsonb_populate_record(v_existing, p_values);
  else
    v_row := jsonb_populate_record(null::appointments, p_values || jsonb_build_object('account_id', p_account_id));
  end if;

  if p_check_overlap or p_check_room or p_check_blocks then
    -- The key create_public_booking, create_patient_booking and
    -- reschedule_patient_appointment take (20260930141539), unassigned time
    -- queued per clinic as they queue it.
    perform pg_advisory_xact_lock(hashtext('appointment_slot'), hashtext(coalesce(v_row.practitioner_id, v_row.clinic_id)::text));
  end if;

  select coalesce(t.places_per_slot, 1) into v_places from appointment_types t where t.id = v_row.appointment_type_id;
  v_places := coalesce(v_places, 1);

  -- Anything else of theirs at that time, unless it is a visit of this same
  -- type at this same start with a place left (places_per_slot). The first
  -- clash is still what the error names.
  if p_check_overlap and v_row.practitioner_id is not null
     and public.appointment_slot_taken(v_row.practitioner_id, v_row.appointment_type_id, v_row.starts_at, v_row.ends_at, p_appointment_id) then
    select a.starts_at, a.ends_at into v_clash
    from appointments a
    where a.account_id = p_account_id
      and a.practitioner_id = v_row.practitioner_id
      -- A deleted appointment keeps status 'booked'; it holds no time.
      and a.deleted_at is null
      and a.status <> 'cancelled'
      -- Half-open: back-to-back visits do not clash.
      and a.starts_at < v_row.ends_at
      and a.ends_at > v_row.starts_at
      and (p_appointment_id is null or a.id <> p_appointment_id)
    order by a.starts_at
    limit 1;
    raise exception 'appointment_overlap'
      using detail = jsonb_build_object('starts_at', v_clash.starts_at, 'ends_at', v_clash.ends_at)::text;
  end if;

  if p_check_room and v_row.room_id is not null and exists (
    select 1 from appointments a
    where a.room_id = v_row.room_id
      and a.deleted_at is null
      and a.status <> 'cancelled'
      and a.starts_at < v_row.ends_at
      and a.ends_at > v_row.starts_at
      and (p_appointment_id is null or a.id <> p_appointment_id)
      -- The other places of the same slot share its room.
      and not (v_places > 1 and a.appointment_type_id = v_row.appointment_type_id and a.starts_at = v_row.starts_at)
  ) then
    raise exception 'room_taken';
  end if;

  -- Blocks as the booking page reads them: one naming nobody, which closes
  -- this clinic for everyone, or one for this practitioner at ANY clinic of
  -- the account -- their own blocked time follows them.
  if p_check_blocks and exists (
    select 1 from availability_blocks b
    where (
        (b.clinic_id = v_row.clinic_id and b.practitioner_id is null)
        or (b.practitioner_id = v_row.practitioner_id and b.account_id = p_account_id)
      )
      and b.starts_at < v_row.ends_at
      and b.ends_at > v_row.starts_at
  ) then
    raise exception 'slot_blocked';
  end if;

  select string_agg(quote_ident(k), ', ') into v_cols from jsonb_object_keys(p_values) k;

  if p_appointment_id is null then
    execute format(
      'insert into public.appointments (%1$s) select %1$s from (select ($1).*) r returning id',
      'account_id' || coalesce(', ' || v_cols, '')
    ) using v_row into v_id;
    return v_id;
  end if;

  if v_cols is not null then
    execute format(
      'update public.appointments a set (%1$s) = (select %1$s from (select ($1).*) r) where a.id = $2 and a.account_id = $3',
      v_cols
    ) using v_row, p_appointment_id, p_account_id;
  end if;
  return p_appointment_id;
end;
$function$;
