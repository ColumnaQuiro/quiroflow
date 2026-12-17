-- Where a clinic works: Europe or the United States. It decides the currency
-- every amount is shown and charged in -- euros or dollars -- and is chosen
-- in the sign-up, in the "Your clinic" step, above the country.
--
-- One per account, not per clinic: an account invoices in one currency, and
-- its reports add its clinics' money together.
--
-- Owner-only to change, like every accounts column that
-- accounts_settings_permission does not list.

alter table public.accounts
  add column region text not null default 'eu'
  constraint accounts_region_check check (region in ('eu', 'us'));

comment on column public.accounts.region is
  'eu or us. Money is shown and charged in euros (eu) or US dollars (us); utils/money.ts.';

-- Accounts whose clinics are all in the United States. On 17 Dec 2026 that
-- is one account; every other one stays in Europe.
update public.accounts a
set region = 'us'
where exists (
    select 1 from public.clinics c
    where c.account_id = a.id and c.archived_at is null and c.country = 'US'
  )
  and not exists (
    select 1 from public.clinics c
    where c.account_id = a.id and c.archived_at is null and coalesce(c.country, '') <> 'US'
  );

-- The staff side reads the region with everything else it loads at sign-in.
-- Otherwise unchanged from 20261214081530_clinic_type_modules.sql.
create or replace function public.get_my_bootstrap()
returns jsonb
language sql
stable security definer
set search_path to 'public'
as $function$
  with gate as (
    select public.get_my_two_factor_gate() as g
  ),
  me as (
    select tm.id, tm.account_id, tm.full_name, tm.role, tm.color, tm.is_owner,
           tm.theme_preference, tm.language_preference, tm.photo_storage_path
    from team_members tm
    where tm.user_id = auth.uid() and tm.deleted_at is null
      and public.mfa_satisfied()
    limit 1
  )
  select case
    when (select g from gate) <> 'ok' then jsonb_build_object('two_factor', (select g from gate), 'team_member', null)
    when not exists (select 1 from me) then jsonb_build_object('two_factor', 'ok', 'team_member', null)
    else (
      select jsonb_build_object(
        'two_factor', 'ok',
        'team_member', to_jsonb(me.*),
        'account', (
          select to_jsonb(a) from (
            select name, slug, whatsapp_confirmation_template_name,
                   whatsapp_recall_template_name, scheduling_policy_fee_cents,
                   default_phone_country, require_two_factor, product,
                   clinic_types, hidden_modules, region
            from accounts where id = me.account_id
          ) a
        ),
        'clinics', coalesce((
          select jsonb_agg(to_jsonb(c)) from (
            select id, account_id, name, address, slot_duration_minutes,
                   business_hours, legal_name, tax_id, invoice_footer_text, logo_storage_path
            from clinics where account_id = me.account_id and archived_at is null
          ) c
        ), '[]'::jsonb),
        'permissions', coalesce(get_my_permissions(me.account_id), '{}'::jsonb),
        'subscription', (
          select to_jsonb(s) from (
            select status, trial_ends_at, growth_addon, receptionist_addon, blind_spot_addon, plan_id, comped,
                   stripe_subscription_id is not null as has_stripe_subscription
            from subscriptions where account_id = me.account_id
          ) s
        )
      )
      from me
    )
  end;
$function$;

-- The patient side (portal and patient app) shows prices too, and cannot read
-- accounts. Otherwise unchanged from 20261214081530_clinic_type_modules.sql.

create or replace function public.get_patient_app_extras(p_patient_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_patient_id uuid;
  v_account_id uuid;
begin
  select r.id, r.account_id into v_patient_id, v_account_id from public.acting_patient(p_patient_id) r;
  if v_account_id is null then
    raise exception 'Not found';
  end if;

  return (
    select jsonb_build_object(
      -- A module the clinic switched off (Settings › Clinic type) is off in
      -- the app whatever the app's own switches say. Merged here rather than
      -- in the app, so releases already on phones hide it too.
      'features', coalesce(a.patient_app_features, '{}'::jsonb)
        || case when 'exercises' = any(a.hidden_modules) then '{"exercises": false, "exercise_reminder": false}'::jsonb else '{}'::jsonb end
        || case when 'posture' = any(a.hidden_modules) then '{"posture": false}'::jsonb else '{}'::jsonb end
        || case when 'pain' = any(a.hidden_modules) then '{"pain": false}'::jsonb else '{}'::jsonb end,
      -- The kind, for the words: "tu plan de tratamiento", "tu fisioterapeuta".
      'clinic_types', coalesce(to_jsonb(a.clinic_types), '["chiropractic"]'::jsonb),
      'region', a.region,
      'review', jsonb_build_object(
        'enabled', a.patient_app_review_enabled and nullif(btrim(a.google_review_url), '') is not null,
        'after_visit', a.patient_app_review_after_visit,
        'min_stars', a.patient_app_review_min_stars,
        'url', nullif(btrim(a.google_review_url), ''),
        'completed_visits', (
          select count(*) from public.appointments ap
          where ap.patient_id = v_patient_id and ap.status = 'completed' and ap.deleted_at is null
        )
      ),
      'banners', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', b.id, 'shape', b.shape, 'title', b.title, 'body', b.body,
          'image_path', b.image_path, 'button_label', b.button_label,
          'button_action', b.button_action, 'button_url', b.button_url,
          'ends_on', b.ends_on
        ) order by b.created_at desc)
        from public.patient_app_banners b
        where b.account_id = v_account_id
          and b.removed_at is null
          and (b.ends_on is null or b.ends_on >= current_date)
      ), '[]'::jsonb)
    )
    from public.accounts a where a.id = v_account_id
  );
end;
$$;

-- The public booking page shows prices and takes deposits. Otherwise
-- unchanged from 20261012130341_online_booking_card_on_file.sql.
create or replace function public.get_public_booking_policy(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'card_on_file', a.online_booking_card_on_file and a.stripe_publishable_key is not null,
    'cancellation_fee_cents', a.cancellation_fee_cents,
    'missed_appointment_fee_cents', a.missed_appointment_fee_cents,
    'notice_hours', a.patient_app_change_notice_hours,
    'region', a.region
  )
  from public.accounts a
  where a.slug = p_slug
$$;
grant execute on function public.get_public_booking_policy(text) to anon, authenticated;
