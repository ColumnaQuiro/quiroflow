-- The booking page takes its logo and colour from Settings > Brand, the one
-- place a clinic sets them. Until now it had its own three colours under
-- Settings > Online booking and the clinic's logo, while Brand set another
-- colour and logo for the patient app -- two places for one look, and they
-- had already drifted apart for two clinics.
--
-- Brand now applies to the booking page for every clinic, free, and to the
-- patient app with the add-on, as before (get_clinic_branding).
--
-- The booking page keeps today's colour: where it had one of its own, that
-- colour is copied into Brand. Except where the add-on is live: there Brand's
-- colour is what patients already see in the app they paid to brand, and it
-- stays; the booking page follows it.
--
-- online_booking_primary_color and online_booking_secondary_color stay, read
-- only by the release before this one; nothing writes them any more.
-- online_booking_background_color is still the booking page's own (the
-- background behind it when a website embeds it) and is still edited there.
update public.accounts a
   set patient_app_brand_color = lower(a.online_booking_primary_color)
 where a.online_booking_primary_color ~* '^#[0-9a-f]{6}$'
   and a.patient_app_brand_color is distinct from lower(a.online_booking_primary_color)
   and not exists (
     select 1 from public.subscriptions s
      where s.account_id = a.id
        and a.patient_app_brand_color is not null
        and (coalesce(s.comped, false) or (s.branding_addon and s.status not in ('locked', 'canceled')))
   );

-- The account gains brand_color and brand_logo_path; the rest of the function
-- is unchanged from 20261116183812.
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
        'online_description', nullif(btrim(at.online_description), '')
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
