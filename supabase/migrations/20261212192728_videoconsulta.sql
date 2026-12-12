-- Videoconsulta: an appointment type can be done online, by video.
--
-- The type says where its visits happen (visit_mode) and how early the
-- patient may enter the waiting room. Every visit of an online type gets a
-- row in video_visits, made by a trigger on appointments so it exists however
-- the visit was booked -- the calendar, the booking page, the AI
-- receptionist, the public API. Its join_code is the patient's link,
-- /v/<join_code>: no account and no password, good for this one visit.
--
-- The call itself is Daily's (server/utils/dailyVideo.ts). The room is made
-- the first time somebody opens the call, so room_name stays null until then,
-- and nothing of the call is recorded.

alter table public.appointment_types
  add column if not exists visit_mode text not null default 'in_clinic'
    check (visit_mode in ('in_clinic', 'online')),
  add column if not exists video_opens_minutes_before integer not null default 10
    check (video_opens_minutes_before between 0 and 60);

comment on column public.appointment_types.visit_mode is
  'in_clinic, or online: a video visit the patient joins from a link (video_visits).';

create table if not exists public.video_visits (
  -- One per visit. No patient_id of its own: the appointment carries it, so
  -- merge_patients and anonymize_patient need nothing new.
  appointment_id uuid primary key references public.appointments(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  join_code text not null unique check (join_code ~ '^[a-z0-9]{12,32}$'),
  room_name text,
  -- When the professional opened the call (the patient enters only after),
  -- when the patient first came into the waiting room, and when the call was
  -- ended from QuiroFlow.
  started_at timestamptz,
  patient_joined_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists video_visits_account_idx on public.video_visits (account_id);

alter table public.video_visits enable row level security;

-- Whoever can see the appointment can see its link. Everything else is
-- written by the server, with the service role, after its own checks.
create policy "staff read video_visits" on public.video_visits
  for select using (
    account_id in (select public.my_member_account_ids())
    and exists (select 1 from public.appointments a where a.id = video_visits.appointment_id)
  );

-- The patient (and whoever manages them in the app) reads their own link,
-- for the "Entrar a la videoconsulta" button on their next visit.
create policy "patients read their video_visits" on public.video_visits
  for select using (
    exists (
      select 1 from public.appointments a
      where a.id = video_visits.appointment_id
        and a.patient_id in (select public.patients_i_can_act_for())
    )
  );

select public.require_two_factor_on('public.video_visits');
select public.grant_data_api('public.video_visits');

-- A visit of an online type gets its link the moment it exists, and when it
-- is moved onto an online type later. Moving it back leaves the row: the
-- link then answers that the visit is not online.
create or replace function public.video_visit_for_online_appointment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.appointment_type_id is null then
    return new;
  end if;
  if not exists (
    select 1 from public.appointment_types t
    where t.id = new.appointment_type_id and t.visit_mode = 'online'
  ) then
    return new;
  end if;
  insert into public.video_visits (appointment_id, account_id, join_code)
  values (
    new.id,
    new.account_id,
    substr(replace(gen_random_uuid()::text, '-', ''), 1, 8) || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)
  )
  on conflict (appointment_id) do nothing;
  return new;
end;
$$;
revoke all on function public.video_visit_for_online_appointment() from public, anon, authenticated;

drop trigger if exists trg_video_visit_for_online_appointment on public.appointments;
create trigger trg_video_visit_for_online_appointment
  after insert or update of appointment_type_id on public.appointments
  for each row execute function public.video_visit_for_online_appointment();

-- A type switched to online gives its visits still to come a link too, so
-- what is already in the diary becomes a videoconsulta with it.
create or replace function public.video_visits_for_type_gone_online()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.visit_mode = 'online' and old.visit_mode is distinct from 'online' then
    insert into public.video_visits (appointment_id, account_id, join_code)
    select a.id, a.account_id,
           substr(replace(gen_random_uuid()::text, '-', ''), 1, 8) || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)
    from public.appointments a
    where a.appointment_type_id = new.id
      and a.ends_at > now()
      and a.deleted_at is null
      and a.status = 'booked'
    on conflict (appointment_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.video_visits_for_type_gone_online() from public, anon, authenticated;

drop trigger if exists trg_video_visits_for_type_gone_online on public.appointment_types;
create trigger trg_video_visits_for_type_gone_online
  after update of visit_mode on public.appointment_types
  for each row execute function public.video_visits_for_type_gone_online();

-- The booking page says which services are by video. Otherwise unchanged
-- from 20261209192405.
CREATE OR REPLACE FUNCTION public.get_public_booking_info(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_account_id uuid;
  v_account_name text;
  v_result jsonb;
begin
  select id, name into v_account_id, v_account_name from accounts where slug = p_slug;
  if v_account_id is null then
    raise exception 'Not found';
  end if;

  select jsonb_build_object(
    'account', (
      select jsonb_build_object(
        'id', a.id, 'name', a.name,
        'online_booking_max_days_ahead', a.online_booking_max_days_ahead,
        'online_booking_gtm_id', a.online_booking_gtm_id,
        'online_booking_referral_url', a.online_booking_referral_url,
        'online_booking_success_url', a.online_booking_success_url,
        'online_booking_primary_color', a.online_booking_primary_color,
        'online_booking_secondary_color', a.online_booking_secondary_color,
        'online_booking_background_color', a.online_booking_background_color,
        -- Settings > Brand. The page prefers these to the two above and to the
        -- clinic's logo.
        'brand_color', a.patient_app_brand_color,
        'brand_logo_path', a.patient_app_brand_logo_path,
        'online_booking_hide_logo', a.online_booking_hide_logo,
        'online_booking_hide_heading', a.online_booking_hide_heading,
        'online_booking_hide_language_picker', a.online_booking_hide_language_picker,
        'default_phone_country', a.default_phone_country,
        'online_booking_practitioner_order', a.online_booking_practitioner_order,
        'online_booking_text_overrides', a.online_booking_text_overrides,
        'appointment_confirmation_enabled', a.appointment_confirmation_enabled,
        'appointment_confirmation_channels', a.appointment_confirmation_channels,
        'discount_codes_enabled', exists (
          select 1 from online_booking_discount_codes d where d.account_id = a.id and d.active = true
        )
      )
      from accounts a where a.id = v_account_id
    ),
    'clinics', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'address', c.address, 'business_hours', c.business_hours,
        'logo_storage_path', c.logo_storage_path, 'phone', c.phone, 'email', c.email,
        -- business_hours are wall-clock times in this zone. The page built
        -- slots in the VISITOR's zone, so a patient abroad was offered 09:00
        -- their time as if it were the clinic's.
        'timezone', c.timezone
      ) order by c.name)
      from clinics c
      where c.account_id = v_account_id and c.online_booking_enabled = true and c.archived_at is null
    ), '[]'::jsonb),
    'appointment_types', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', at.id, 'name', at.name, 'duration_minutes', at.duration_minutes,
        'color', at.color, 'default_price_cents', at.default_price_cents,
        'online_payment_required', at.online_payment_required,
        'online_bookable_by', at.online_bookable_by,
        'online_bypass_practitioner', at.online_bypass_practitioner,
        'online_max_days_ahead', at.online_max_days_ahead,
        'online_deposit_cents', at.online_deposit_cents,
        'practitioner_ids', at.practitioner_ids,
        'online_description', nullif(btrim(at.online_description), ''),
        'visit_mode', at.visit_mode
      ) order by at.sort_order nulls last, at.name)
      from appointment_types at
      where at.account_id = v_account_id and at.online_booking_enabled = true and at.archived_at is null
    ), '[]'::jsonb),
    'team_members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', tm.id, 'full_name', tm.full_name, 'color', tm.color, 'business_hours', tm.business_hours,
        'photo_storage_path', tm.photo_storage_path,
        'clinic_ids', (
          select coalesce(jsonb_agg(tmc.clinic_id), '[]'::jsonb)
          from team_member_clinics tmc where tmc.team_member_id = tm.id
        )
      ) order by
        case when (select online_booking_practitioner_order from accounts where id = v_account_id) = 'alphabetical'
          then tm.full_name end,
        tm.created_at)
      from team_members tm
      where tm.account_id = v_account_id and tm.online_booking_enabled = true and tm.is_practitioner = true
        -- Not somebody who has left, whatever their switch says.
        and tm.deleted_at is null
    ), '[]'::jsonb),
    'overrides', coalesce((
      select jsonb_agg(jsonb_build_object(
        'appointment_type_id', o.appointment_type_id, 'team_member_id', o.team_member_id,
        'duration_minutes', o.duration_minutes, 'price_cents', o.price_cents
      ))
      from appointment_type_overrides o
      where o.account_id = v_account_id
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$function$;
