-- Onboarding now asks when the first clinic opens, and puts it in the right
-- time zone. Two database changes go with it.
--
-- 1. create_account_with_owner takes the clinic's time zone.
--
--    Every new clinic was created in the column default, Europe/Madrid,
--    whatever country onboarding had just asked for. A clinic in Lisbon or Las
--    Palmas then ran an hour out: the calendar's day, the booking page's slots
--    and the time reminders go out were all computed in Madrid's clock.
--    Onboarding works the zone out from the country (and the browser's own
--    zone, which is what tells Canarias from the Peninsula) and sends it here.
--
--    A zone Postgres does not know is ignored rather than refused: a sign-up
--    must not fail over it, and the clinic page can correct it later.
--
--    Dropped and re-created, not replaced, for the reason
--    20261104105012_clinic_country_and_owner_phone.sql gives: one more
--    argument is a different signature, and leaving the old one beside it
--    makes every call naming only the old arguments ambiguous. The new
--    argument defaults to null, so the live onboarding page, which does not
--    send it, keeps working against this. The body is otherwise unchanged.
--
-- 2. setup_checklist's "online_booking" means patients can actually book.
--
--    It was true as soon as a clinic had the switch on. A new clinic has no
--    opening hours, and its owner none of their own, and the booking page
--    offers only practitioners with hours from somewhere (practitionerHoursAt:
--    their hours at that location, their own, or the location's) -- so the
--    list ticked a booking page with nothing on it. It now also wants, at a
--    clinic with booking on, a practitioner who takes online bookings and has
--    hours by any of those three routes, and one appointment type offered
--    online. The rest of the function is unchanged from
--    20261111192300_dashboard_aggregates.sql.
--
-- No new table and no new column: no two-factor line, audit trigger or
-- merge_patients change applies.

drop function public.create_account_with_owner(text, text, text, text, text, boolean, text, text);

create function public.create_account_with_owner(
  p_account_name text,
  p_clinic_name text,
  p_owner_name text default null::text,
  p_referred_by_slug text default null::text,
  p_default_phone_country text default 'ES',
  p_owner_is_practitioner boolean default true,
  p_clinic_country text default null::text,
  p_owner_phone text default null::text,
  p_clinic_timezone text default null::text
)
returns table(account_id uuid, clinic_id uuid)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_account_id uuid;
  v_clinic_id uuid;
  v_team_member_id uuid;
  v_owner_role_id uuid;
  v_email text;
  v_referred_by_account_id uuid;
  v_phone_country text := coalesce(nullif(upper(trim(p_default_phone_country)), ''), 'ES');
  v_timezone text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if exists (select 1 from team_members where user_id = auth.uid()) then
    raise exception 'User already belongs to an account';
  end if;

  select email into v_email from auth.users where id = auth.uid();

  -- A stale or malformed referral slug from the signup URL must not break
  -- account creation -- look it up and silently ignore if it doesn't
  -- resolve to a real account, rather than failing the whole signup.
  if p_referred_by_slug is not null then
    select id into v_referred_by_account_id from accounts where slug = p_referred_by_slug;
  end if;

  -- Only a zone Postgres can compute with; anything else leaves the default.
  select name into v_timezone from pg_timezone_names where name = trim(p_clinic_timezone) limit 1;

  insert into accounts (name, slug, referred_by_account_id, default_phone_country, owner_phone)
    values (p_account_name, generate_unique_account_slug(p_account_name), v_referred_by_account_id,
            v_phone_country, nullif(trim(p_owner_phone), ''))
    returning id into v_account_id;
  -- An older caller sends no country: the dial code it did send is the best
  -- guess at one.
  insert into clinics (account_id, name, country, timezone)
    values (v_account_id, p_clinic_name, coalesce(nullif(upper(trim(p_clinic_country)), ''), v_phone_country),
            coalesce(v_timezone, 'Europe/Madrid'))
    returning id into v_clinic_id;
  insert into calendar_resources (account_id, clinic_id, name)
    values (v_account_id, v_clinic_id, 'Room 1');
  insert into subscriptions (account_id, plan_id, status, trial_ends_at)
    values (v_account_id, 'starter', 'trialing', now() + interval '15 days');

  v_owner_role_id := seed_account_roles(v_account_id);

  insert into team_members (account_id, user_id, full_name, role, role_id, is_owner, is_practitioner)
    values (v_account_id, auth.uid(), coalesce(nullif(trim(p_owner_name), ''), v_email, 'Owner'), 'owner', v_owner_role_id, true, coalesce(p_owner_is_practitioner, true))
    returning id into v_team_member_id;
  insert into team_member_clinics (team_member_id, clinic_id) values (v_team_member_id, v_clinic_id);

  return query select v_account_id, v_clinic_id;
end;
$function$;

-- The grants the old signature had went with it.
revoke execute on function public.create_account_with_owner(text, text, text, text, text, boolean, text, text, text) from public, anon;
grant execute on function public.create_account_with_owner(text, text, text, text, text, boolean, text, text, text) to authenticated, service_role;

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
    select whatsapp_phone_number_id, whatsapp_reminder_template_name, appointment_reminder_enabled, verifactu_mode
    from accounts where id = p_account_id
  ),
  open_clinics as (
    select btrim(coalesce(c.address, ''), ws.chars) <> '' as has_address,
           btrim(coalesce(c.phone, ''), ws.chars) <> '' as has_phone,
           btrim(coalesce(c.tax_id, ''), ws.chars) <> '' as has_tax_id,
           btrim(coalesce(c.legal_name, ''), ws.chars) <> '' as has_legal_name,
           coalesce(c.online_booking_enabled, false) as online_booking,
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
