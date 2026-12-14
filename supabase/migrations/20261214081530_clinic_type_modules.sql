-- Clinic types, phase 1 (canvas AegJeeBE… "Tipo de clínica", board Reglas):
-- each clinic can switch off the modules its profession does not use, and
-- every account has a type.
--
-- 1. accounts.hidden_modules: what this clinic has switched off.
--
--    Stored as what is OFF, not what is on, so that a module added later is
--    on for everyone until somebody switches it off, and the empty array --
--    every account today -- means "everything, as now". Choosing a type
--    (the sign-up, or Settings › Clinic type) loads that type's starting set
--    into it; the switches change it one by one after that.
--
--    Switching a module off hides it -- on the web, in the staff app and in
--    the patient app -- and deletes nothing. Switched back on, its data is
--    where it was. So nothing here touches the module's own tables.
--
-- 2. Every account that was never asked is chiropractic.
--
--    The canvas: "the clinics of today notice nothing; they become
--    Chiropractic or Physiotherapy by what they already use, with everything
--    switched on". On 14 Dec 2026 every account with any data is a
--    chiropractic clinic (their appointment types are "Ajuste",
--    "Adjustment", "Primera visita"...). Chiropractic's words are the ones the
--    app already uses, so nothing anybody sees changes. The code treats NULL
--    the same way, which covers an account created by an older release
--    between this migration and the next deploy.
--
-- Neither column is listed in accounts_settings_permission, on purpose: an
-- unlisted column needs an owner, and the canvas makes the clinic type and
-- its modules the owner's ("Solo el dueño, como el resto de ajustes de la
-- cuenta"). accounts already has its audit trigger.

alter table public.accounts add column hidden_modules text[] not null default '{}';

alter table public.accounts add constraint accounts_hidden_modules_check check (
  hidden_modules <@ array['pain', 'exercises', 'posture', 'listings']::text[]
);

comment on column public.accounts.hidden_modules is
  'Modules this clinic has switched off (utils/clinicTypes.ts CLINIC_MODULE_KEYS). Hidden everywhere, nothing deleted. Empty = everything on.';

update public.accounts set clinic_types = array['chiropractic'] where clinic_types is null;

-- 3. The staff side learns the type and the switches with everything else it
--    loads at sign-in: get_my_bootstrap carries both on its account object.
--    Otherwise unchanged from 20261126082211_blind_spot.sql.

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
                   clinic_types, hidden_modules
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

-- 4. The patient side: patients cannot read accounts, so the switches reach
--    the patient app and the portal through get_patient_app_extras, folded
--    into the features map they already read, and the kind comes with them
--    for the words. Otherwise unchanged from
--    20261212160000_patient_app_settings.sql.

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
