-- AI assistants: the clinic MCP server at /api/mcp (server/api/mcp.ts).
--
-- Somebody on the team connects Claude, ChatGPT, Cursor or another MCP
-- client to QuiroFlow. The client registers itself with Supabase Auth's
-- OAuth 2.1 server, the person approves it on pages/oauth/consent.vue, and
-- the token it gets is that person's own session: every tool reads through
-- RLS as them, with their role, under the same two-factor rule as the app.
--
-- Four things here, none of which grants access to anything new:
--
--   1. ai_assistants, the role permission to connect one;
--   2. ai_assistant_connections, which approval became which session, so
--      that two-factor can hold for an assistant at all (below);
--   3. writes refused for assistant sessions: v1 reads, and only reads;
--   4. ai_assistant_requests, what connected assistants did.

-- ------------------------------------------------------------ 1. permission

-- "Connect AI assistants". Checked when the person approves the connection
-- and again on every call, so turning it off for a role cuts off every
-- assistant its members connected at once. Owners always pass
-- has_permission(); the stored Owner role says true so the roles editor
-- shows it. Every other role starts without it: reading patient data into a
-- third-party AI is a decision the clinic makes, not a default it is handed.

update public.account_roles
set permissions = permissions || jsonb_build_object('ai_assistants', name = 'Owner' and is_system)
where not (permissions ? 'ai_assistants');

-- ------------------------------------------------------------ 2. two-factor

-- Supabase Auth issues an OAuth token at aal1 even when the person approved
-- the assistant from a session that had passed its second factor (checked on
-- 12 Dec 2026, CLI 2.115: the session it creates is aal1 and so is every
-- refresh). Under "two factor when required" an aal1 session of somebody who
-- has two-factor reads nothing, so without this an assistant would be
-- useless to exactly the people who protect their account best.
--
-- What makes the token as good as the approval: the consent route
-- (server/api/oauth/decide.post.ts) records each approval here with whether
-- that session had passed its second factor, BEFORE it tells Supabase to
-- approve. When the client then exchanges the code, Supabase inserts the
-- assistant's session while the approved authorization still exists (it is
-- deleted just after), and the trigger below writes that session's id onto
-- the approval. mfa_satisfied() accepts a session found here with
-- second_factor.
--
-- The MCP route (server/api/mcp.ts) also requires the calling session to be
-- here, whatever its second factor: an assistant is only ever one approved on
-- our page, and one the person disconnects stops at once -- revoking deletes
-- the session, which empties session_id below.
--
-- Somebody holding only the password can approve straight against Supabase
-- with an aal1 session, bypassing the consent route. Their authorization is
-- not recorded here, and the trigger then marks NO session for that person
-- and client -- not even one a genuine approval made at the same moment --
-- so the worst they can do is make a real connection read nothing until it
-- is made again.
create table public.ai_assistant_connections (
  authorization_id text primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  team_member_id uuid references public.team_members(id) on delete set null,
  user_id uuid not null,
  client_id uuid not null,
  client_name text,
  second_factor boolean not null,
  session_id uuid references auth.sessions(id) on delete set null,
  created_at timestamptz not null default now()
);

create index ai_assistant_connections_session_idx on public.ai_assistant_connections (session_id) where session_id is not null;
create index ai_assistant_connections_user_idx on public.ai_assistant_connections (user_id, client_id, created_at desc);

alter table public.ai_assistant_connections enable row level security;

-- Written by the server with the service role only. Each person reads their
-- own; whoever manages the clinic's integrations reads the clinic's.
create policy "ai assistant connections readable" on public.ai_assistant_connections
  for select to authenticated
  using (user_id = (select auth.uid()) or has_permission(account_id, 'developers_access'));

select public.require_two_factor_on('public.ai_assistant_connections');
select public.grant_data_api('public.ai_assistant_connections');

create or replace function public.ai_assistant_session_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Every approved authorization for this person and client must be one the
  -- consent route recorded; one that is not means somebody approved around
  -- it, and then this session cannot be told apart from theirs.
  if exists (
    select 1 from auth.oauth_authorizations a
    where a.user_id = new.user_id
      and a.client_id = new.oauth_client_id
      and a.status = 'approved'
      and not exists (select 1 from public.ai_assistant_connections c where c.authorization_id = a.authorization_id)
  ) then
    return null;
  end if;

  update public.ai_assistant_connections c
  set session_id = new.id
  where c.authorization_id = (
    select a.authorization_id from auth.oauth_authorizations a
    where a.user_id = new.user_id and a.client_id = new.oauth_client_id and a.status = 'approved'
    order by a.approved_at desc nulls last
    limit 1
  );
  return null;
exception when others then
  -- Never the reason a sign-in fails: this runs inside Supabase Auth's own
  -- session insert. An unmarked session reads nothing under two-factor,
  -- which is the safe way to be wrong.
  raise warning 'ai_assistant_session_created: %', sqlerrm;
  return null;
end;
$$;

revoke all on function public.ai_assistant_session_created() from public, anon, authenticated;

-- What the consent routes need to know about an authorization and the client
-- API does not say: whose it is and its state (to record only the caller's own,
-- still pending), and which client asked -- including when Supabase approved
-- it by itself because the person had approved that client before, where
-- getAuthorizationDetails answers with nothing but the redirect. The service
-- role only: it reads auth.*.
create or replace function public.oauth_authorization_for_consent(p_authorization_id text)
returns table (client_id uuid, client_name text, user_id uuid, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.client_id, c.client_name, a.user_id, a.status::text
  from auth.oauth_authorizations a
  join auth.oauth_clients c on c.id = a.client_id
  where a.authorization_id = p_authorization_id;
$$;

revoke all on function public.oauth_authorization_for_consent(text) from public, anon, authenticated;
grant execute on function public.oauth_authorization_for_consent(text) to service_role;

drop trigger if exists quiroflow_ai_assistant_session on auth.sessions;
create trigger quiroflow_ai_assistant_session
  after insert on auth.sessions
  for each row
  when (new.oauth_client_id is not null)
  execute function public.ai_assistant_session_created();

-- ------------------------------------------------------------ 3. read only

-- An assistant's token is a session of the person's, so PostgREST would
-- take writes from it like any other. v1 is read-only, and the guard every
-- table already carries (read_only_while_unpaid) is where to say so: a
-- token with a client_id claim is an OAuth session, and only those have one.
-- SECURITY DEFINER functions write through the same trigger, so they are
-- covered too. The tables read_only_guard_on leaves out (logs a read
-- writes, a person's own preferences) stay writable, which is what lets the
-- MCP server log a patient record it opened.

-- ------------------------------------------------------------ 4. activity

-- One row per tool call: who, through which client, which tool, how it
-- went. Never the arguments or the answer -- those can hold patient data,
-- and a patient's record read goes to patient_access_log like the app's own.
create table public.ai_assistant_requests (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  team_member_id uuid references public.team_members(id) on delete set null,
  user_id uuid not null,
  client_id uuid not null,
  client_name text,
  tool text not null,
  ok boolean not null,
  error_message text,
  duration_ms integer not null,
  created_at timestamptz not null default now()
);

create index ai_assistant_requests_account_created_idx
  on public.ai_assistant_requests (account_id, created_at desc);

alter table public.ai_assistant_requests enable row level security;

create policy "ai assistant requests readable" on public.ai_assistant_requests
  for select to authenticated
  using (user_id = (select auth.uid()) or has_permission(account_id, 'developers_access'));

select public.require_two_factor_on('public.ai_assistant_requests');
select public.grant_data_api('public.ai_assistant_requests');

-- ------------------------------------------------------------ restated

-- mfa_satisfied as 20260923174910 left it, plus an assistant session that
-- an approval with the second factor made (2. above).
create or replace function public.mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is null
      or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or (
        auth.jwt() ->> 'client_id' is not null
        and exists (
          select 1 from public.ai_assistant_connections c
          where c.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
            and c.user_id = auth.uid()
            and c.second_factor
        )
      )
      or not (
        exists (
          select 1 from auth.mfa_factors f
          where f.user_id = auth.uid() and f.status = 'verified'
        )
        or exists (
          select 1
          from public.team_members tm
          join public.accounts a on a.id = tm.account_id
          where tm.user_id = auth.uid()
            and tm.deleted_at is null
            and a.require_two_factor
        )
      );
$$;
revoke all on function public.mfa_satisfied() from public, anon;
grant execute on function public.mfa_satisfied() to authenticated;

-- refuse_writes_while_read_only as 20261120184541 left it, plus assistant
-- sessions (3. above). 42501 is answered by PostgREST as 403.
create or replace function public.refuse_writes_while_read_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.jwt() ->> 'client_id' is not null then
    raise exception using
      errcode = '42501',
      message = 'An AI assistant connected to QuiroFlow can only read.',
      detail = 'ai_assistant_read_only';
  end if;
  if public.my_account_read_only() then
    raise exception using
      errcode = 'PT423',
      message = 'Tu cuenta está en modo solo lectura. Añade un método de pago en Suscripción para seguir trabajando.',
      detail = 'account_read_only';
  end if;
  return null;
end;
$$;

-- New accounts: seed_account_roles as 20261124190744 left it, with
-- ai_assistants true for the Owner role and false for the other two.
create or replace function public.seed_account_roles(target_account_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_owner_role_id uuid;

  -- Owner keeps everything. developers_access and inbox_access were added to
  -- the permission model after this function was last written and never made
  -- it into the seeded set; they are here now so a stored Owner role is a
  -- complete record rather than one the UI has to infer.
  v_owner_permissions jsonb := '{
    "dashboard_scope": "all", "calendar_scope": "all", "patients_scope": "all",
    "calendar_read_only": false,
    "settings_access": true, "roles_admin": true, "team_admin": true, "clinic_config": true,
    "billing_config": true, "communication_config": true, "data_admin": true,
    "leads_access": true,
    "developers_access": true,
    "ai_assistants": true,
    "billing_access": true, "recalls_access": true, "inbox_access": true,
    "reports_access": true, "reports_own_only": false,
    "appointments_delete": true, "patients_edit": true, "patients_delete_merge": true,
    "patients_tags_remove": true, "financials_edit_all": true, "financials_edit_same_day_only": false,
    "payments_allocate": true, "packages_edit": true, "billing_history_view": true,
    "patient_docs_delete": true, "patient_files_delete": true,
    "visit_notes_access": true, "visit_notes_scope": "all", "visit_notes_edit": true, "visit_notes_delete": true,
    "progress_access": true,
    "docs_files_scope": "all", "exercises_manage": true
  }'::jsonb;

  -- Scoped to "own" throughout: a practitioner's default view is their own
  -- work. Widening it to the whole clinic is one dropdown in Settings > Roles
  -- and many clinics will want that -- but it should be a decision someone
  -- made, not the state they were handed.
  --
  -- They can charge a visit (billing_access, financials same-day) because
  -- that is the end of an appointment, but cannot reallocate historical
  -- payments, edit packages, or delete anything: appointments, patients,
  -- documents, files and their own past notes all stay put.
  v_practitioner_permissions jsonb := '{
    "dashboard_scope": "own", "calendar_scope": "own", "patients_scope": "own",
    "calendar_read_only": false,
    "settings_access": false, "roles_admin": false, "team_admin": false, "clinic_config": false,
    "billing_config": false, "communication_config": false, "data_admin": false,
    "leads_access": false,
    "developers_access": false,
    "ai_assistants": false,
    "billing_access": true, "recalls_access": true, "inbox_access": false,
    "reports_access": true, "reports_own_only": true,
    "appointments_delete": false, "patients_edit": true, "patients_delete_merge": false,
    "patients_tags_remove": true, "financials_edit_all": false, "financials_edit_same_day_only": true,
    "payments_allocate": false, "packages_edit": false, "billing_history_view": true,
    "patient_docs_delete": false, "patient_files_delete": false,
    "visit_notes_access": true, "visit_notes_scope": "own", "visit_notes_edit": true, "visit_notes_delete": false,
    "progress_access": true,
    "docs_files_scope": "own", "exercises_manage": true
  }'::jsonb;

  -- The whole diary and patient list, because booking for anyone is the job.
  -- Takes payments and allocates them, answers WhatsApp. Deletes appointments
  -- (a mis-booking is theirs to undo) but not patients, documents or files.
  --
  -- visit_notes_access is false and that is the point of this role existing
  -- separately from Practitioner. progress_access is false too, as pain and
  -- posture are clinical; a clinic whose reception shows patients their
  -- progress turns it on in Settings > Roles without touching the notes.
  -- leads_access is off as communication_config is: a clinic whose reception
  -- answers its leads turns it on there.
  v_front_desk_permissions jsonb := '{
    "dashboard_scope": "all", "calendar_scope": "all", "patients_scope": "all",
    "calendar_read_only": false,
    "settings_access": false, "roles_admin": false, "team_admin": false, "clinic_config": false,
    "billing_config": false, "communication_config": false, "data_admin": false,
    "leads_access": false,
    "developers_access": false,
    "ai_assistants": false,
    "billing_access": true, "recalls_access": true, "inbox_access": true,
    "reports_access": false, "reports_own_only": false,
    "appointments_delete": true, "patients_edit": true, "patients_delete_merge": false,
    "patients_tags_remove": true, "financials_edit_all": false, "financials_edit_same_day_only": true,
    "payments_allocate": true, "packages_edit": true, "billing_history_view": true,
    "patient_docs_delete": false, "patient_files_delete": false,
    "visit_notes_access": false, "visit_notes_scope": "own", "visit_notes_edit": false, "visit_notes_delete": false,
    "progress_access": false,
    "docs_files_scope": "all", "exercises_manage": false
  }'::jsonb;
begin
  insert into account_roles (account_id, name, is_system, permissions, description)
    values (target_account_id, 'Owner', true, v_owner_permissions,
            'Acceso total. No se puede editar: lo que decide el acceso de un propietario es ser propietario, no el rol.')
    on conflict (account_id, name) do update set permissions = account_roles.permissions
    returning id into v_owner_role_id;

  insert into account_roles (account_id, name, is_system, permissions, description)
    values (target_account_id, 'Practitioner', false, v_practitioner_permissions,
            'Atiende a sus pacientes: su calendario, sus fichas, sus notas y sus informes.')
    on conflict (account_id, name) do nothing;

  insert into account_roles (account_id, name, is_system, permissions, description)
    values (target_account_id, 'Front Desk', false, v_front_desk_permissions,
            'Lleva la agenda y el mostrador: todos los pacientes y citas, cobros, caja y bandeja de entrada.')
    on conflict (account_id, name) do nothing;

  return v_owner_role_id;
end;
$function$;

