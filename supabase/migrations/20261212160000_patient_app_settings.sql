-- Settings › App de pacientes (canvas «Ajustes 7 · Para tus pacientes», 12 Dec
-- 2026): one page with tabs General · Visibilidad · Avisos · Reseñas · Marca ·
-- White label. This adds what the tabs need that did not exist.
--
-- Every column is patient_app_*, so accounts_settings_permission already asks
-- for clinic_config on each (the page's own permission); nothing to add there.

-- ---------------------------------------------------------------------------
-- 1. Visibilidad: what the patient app shows
-- ---------------------------------------------------------------------------
-- One map, keyed by part of the app (utils/patientAppFeatures.ts lists them).
-- A key that is missing means ON: that is what every clinic had before the
-- switches existed, so an account nobody touched keeps the app it had, and a
-- release that adds a key does not hide anything until a clinic turns it off.
alter table public.accounts
  add column if not exists patient_app_features jsonb not null default '{}'::jsonb;
alter table public.accounts drop constraint if exists accounts_patient_app_features_is_object;
alter table public.accounts
  add constraint accounts_patient_app_features_is_object check (jsonb_typeof(patient_app_features) = 'object');

-- ---------------------------------------------------------------------------
-- 2. Reseñas: asking for a review inside the app
-- ---------------------------------------------------------------------------
-- Off until a clinic turns it on. After the Nth completed visit the app asks
-- for stars; at min_stars or more it opens google_review_url (Settings ›
-- Reseñas, the same link the review messages use), below that the comment
-- goes to the clinic as a message.
alter table public.accounts
  add column if not exists patient_app_review_enabled boolean not null default false,
  add column if not exists patient_app_review_after_visit integer not null default 3,
  add column if not exists patient_app_review_min_stars integer not null default 5;
alter table public.accounts drop constraint if exists accounts_patient_app_review_after_visit_range;
alter table public.accounts
  add constraint accounts_patient_app_review_after_visit_range check (patient_app_review_after_visit between 1 and 20);
alter table public.accounts drop constraint if exists accounts_patient_app_review_min_stars_range;
alter table public.accounts
  add constraint accounts_patient_app_review_min_stars_range check (patient_app_review_min_stars between 4 and 5);

-- ---------------------------------------------------------------------------
-- 3. White label: «Pedir mi app»
-- ---------------------------------------------------------------------------
-- When the clinic asked for its own app in the stores, and who asked. Written
-- only by /api/account/white-label-request (service role), which also emails
-- QuiroFlow; nothing is charged until the app is published.
--
-- requested_by is a team_members id with NO foreign key on purpose: a second
-- relationship between accounts and team_members makes every PostgREST embed
-- of one from the other ambiguous (team_members -> accounts(...) is how the
-- auth guards read the subscription), and each would fail with PGRST201.
alter table public.accounts
  add column if not exists patient_app_white_label_requested_at timestamptz,
  add column if not exists patient_app_white_label_requested_by uuid;

-- ---------------------------------------------------------------------------
-- 4. Avisos: banners inside the app
-- ---------------------------------------------------------------------------
-- A push notification cannot be recalled (patient_push_broadcasts); a banner
-- can. It shows in the app until ends_on, or until somebody removes it.
create table if not exists public.patient_app_banners (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  -- card: on Inicio, under the next visit. modal: over everything when the
  -- app opens, closed with an X. top: a thin strip along the top.
  shape text not null default 'card' check (shape in ('card', 'modal', 'top')),
  title text not null check (char_length(btrim(title)) between 1 and 80),
  body text check (body is null or char_length(body) <= 300),
  -- In the public clinic-logos bucket, under <account_id>/banners/.
  image_path text,
  button_label text check (button_label is null or char_length(button_label) <= 30),
  button_action text check (button_action is null or button_action in ('book', 'visits', 'bonos', 'messages', 'care', 'url')),
  button_url text check (button_url is null or button_url ~* '^https://'),
  ends_on date,
  -- How many patients had the app when it was published, for the sent list.
  reach_count integer check (reach_count is null or reach_count >= 0),
  created_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  removed_at timestamptz
);

create index if not exists patient_app_banners_account_idx
  on public.patient_app_banners (account_id, created_at desc);

alter table public.patient_app_banners enable row level security;

-- The same permission that sends a push to every patient (0162).
create policy "staff read patient_app_banners" on public.patient_app_banners
  for select using (
    account_id in (select public.my_member_account_ids())
    and account_id in (select public.my_permitted_accounts('communication_config'))
  );
create policy "staff add patient_app_banners" on public.patient_app_banners
  for insert with check (
    account_id in (select public.my_member_account_ids())
    and account_id in (select public.my_permitted_accounts('communication_config'))
  );
create policy "staff update patient_app_banners" on public.patient_app_banners
  for update using (
    account_id in (select public.my_member_account_ids())
    and account_id in (select public.my_permitted_accounts('communication_config'))
  );

-- Who published it is whoever is signed in, not what the client says.
create or replace function public.patient_app_banners_set_author()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.created_by := public.my_team_member_in(new.account_id);
  end if;
  return new;
end;
$$;
revoke all on function public.patient_app_banners_set_author() from public, anon, authenticated;

drop trigger if exists trg_patient_app_banners_author on public.patient_app_banners;
create trigger trg_patient_app_banners_author
  before insert on public.patient_app_banners
  for each row execute function public.patient_app_banners_set_author();

select public.require_two_factor_on('public.patient_app_banners');
select public.grant_data_api('public.patient_app_banners');

-- ---------------------------------------------------------------------------
-- 5. What the patient's app reads
-- ---------------------------------------------------------------------------
-- Patients cannot read accounts (it holds the clinic's keys), so the app gets
-- these from here, as it gets booking settings from get_patient_booking_info.
-- p_patient_id: whoever the family switcher is showing; null = the login's own.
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
      'features', a.patient_app_features,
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
revoke all on function public.get_patient_app_extras(uuid) from public, anon;
grant execute on function public.get_patient_app_extras(uuid) to authenticated, service_role;
