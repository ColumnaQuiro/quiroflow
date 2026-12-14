-- Puesta en marcha (pages/setup.vue) gains three steps, read from the
-- clinic's data like every other one:
--
--   * hours: an open clinic has opening hours. Onboarding now fills a
--     default week (Monday to Friday, 9:00-14:00 and 16:00-20:00), so this is
--     true for a new clinic from the start; the page can still ask the owner
--     to review those hours, which is a flag in the browser, not data.
--   * bonos: the account has at least one bono type (packages, the table
--     behind Settings > Bonos). Optional: not every clinic sells them.
--   * automatic_charges: Stripe or GoCardless is connected, the two ways
--     Settings > Payments says "Connected" -- accounts.stripe_connect_account_id
--     or accounts.gocardless_organisation_id. A clinic still on its own
--     legacy Stripe API keys is not seen here: those live in account_secrets,
--     which this security-invoker function cannot read, and such clinics
--     finished setting up long ago.
--
-- Every existing key is kept with the same meaning (VeriFactu included: the
-- page no longer lists it, older releases still read it). The function is
-- otherwise 20261202084011_onboarding_hours_and_timezone.sql's, still security
-- INVOKER, so each read goes through the caller's own policies. create or
-- replace keeps its grants; they are restated so this file says what they are.
--
-- No new table and no new column: no two-factor line, grant, audit trigger
-- or merge_patients change applies.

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
           -- Somebody a patient could book here: a practitioner taking online
           -- bookings, with hours at this location, of their own, or the
           -- location's -- the three places practitionerHoursAt looks.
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
                      and exists (select 1 from appointment_types where archived_at is null and online_booking_enabled),
    'services', exists (select 1 from appointment_types where archived_at is null),
    'team', (select count(*) from team_members where account_id = p_account_id and deleted_at is null) > 1
            or exists (select 1 from account_invites where accepted_at is null),
    -- What an importer wrote carries its source's reference; a patient typed
    -- in by hand does not.
    'imported', exists (select 1 from patients where account_id = p_account_id and external_reference is not null),
    'whatsapp', coalesce((select coalesce(whatsapp_phone_number_id, '') <> '' from acct), false),
    -- The built-in reminder, or an automation doing the same job.
    'reminders', coalesce((select coalesce(appointment_reminder_enabled, false) and coalesce(whatsapp_reminder_template_name, '') <> '' from acct), false)
                 or exists (
                   select 1 from automation_rules
                   where account_id = p_account_id and trigger_event = 'appointment.hours_before' and enabled
                 ),
    'verifactu', coalesce((select coalesce(verifactu_mode, '') not in ('', 'off') from acct), false),
    'first_visit', exists (select 1 from appointments),
    -- Some open clinic has opening hours.
    'hours', exists (select 1 from open_clinics where has_hours),
    -- At least one bono type to sell.
    'bonos', exists (select 1 from packages where account_id = p_account_id),
    -- Stripe Connect or GoCardless: what Settings > Payments calls connected.
    'automatic_charges', coalesce((
      select coalesce(stripe_connect_account_id, '') <> '' or coalesce(gocardless_organisation_id, '') <> '' from acct
    ), false),
    -- The dashboard's first steps: the newest patient (the one "book a first
    -- visit" opens the calendar with) and the visits still under a name from
    -- the old software, the rows Settings -> Team lists as not linked.
    'latest_patient_id', (select id from patients order by created_at desc limit 1),
    'unlinked_visits', (
      select count(*) from appointments
      where practitioner_id is null and practitioner_name is not null and deleted_at is null
    )
  );
$function$;

revoke all on function public.setup_checklist(uuid) from public, anon;
grant execute on function public.setup_checklist(uuid) to authenticated, service_role;
