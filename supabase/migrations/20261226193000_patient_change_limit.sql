-- How many times a patient may change their visits on their own before the
-- clinic takes over, wherever they do it: the app, the booking page or
-- WhatsApp. Set per clinic in Settings > App de pacientes > Visibilidad.
--
-- What counts as a change is what the AI receptionist already counted
-- (changeDaysWithoutComing, utils/receptionistTypes.ts): a day on which a
-- visit of theirs was moved to another day or cancelled, since they last
-- came and in the last 60 days. Several on one day are one. Only the
-- patient's own count here -- made in the app, or by the receptionist or a
-- reminder's button because they asked -- never the team's.
--
-- Read from audit_logs rather than kept in a counter: nothing to reset when
-- they come, and nothing to drift.

alter table public.accounts
  -- null: never chosen. The app sets no limit and the receptionist keeps its
  -- own (REPEAT_CHANGE_LIMIT), as before this column. 0: no limit anywhere.
  add column if not exists patient_app_max_changes integer
    check (patient_app_max_changes between 0 and 20),
  add column if not exists patient_app_cancel_counts_as_change boolean not null default true;

comment on column public.accounts.patient_app_max_changes is
  'Changes a patient may make on their own between visits. Null: not chosen (only the receptionist limits, at 2). 0: no limit.';

-- «Permitir otro cambio» on the record: changes on top of the clinic's
-- number, good until they next come.
alter table public.patients
  add column if not exists extra_changes integer not null default 0 check (extra_changes >= 0),
  add column if not exists extra_changes_at timestamptz;

-- ---------------------------------------------------------------- the count

-- Internal: no check on who asks. Clients go through the two functions below.
create or replace function public.patient_change_state(p_patient_id uuid)
returns table (max_changes integer, used integer, changed_today boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_account_id uuid;
  v_zone text;
  v_cancel_counts boolean;
  v_extra integer;
  v_extra_at timestamptz;
  v_since timestamptz := now() - interval '60 days';
  v_came timestamptz;
begin
  used := 0;
  changed_today := false;

  select p.account_id, a.patient_app_max_changes, a.patient_app_cancel_counts_as_change,
         p.extra_changes, p.extra_changes_at,
         coalesce(c.timezone, public.account_timezone(p.account_id))
    into v_account_id, max_changes, v_cancel_counts, v_extra, v_extra_at, v_zone
  from public.patients p
  join public.accounts a on a.id = p.account_id
  left join public.clinics c on c.id = p.clinic_id
  where p.id = p_patient_id;

  if coalesce(max_changes, 0) = 0 then
    return next;
    return;
  end if;

  -- They came: a completed visit, or one whose time passed and nobody marked.
  select max(ap.starts_at) into v_came
  from public.appointments ap
  where ap.patient_id = p_patient_id
    and ap.deleted_at is null
    and ap.status in ('completed', 'booked')
    and ap.starts_at < now() - interval '1 hour';
  v_since := greatest(v_since, v_came);

  select count(distinct d.day), coalesce(bool_or(d.day = (now() at time zone v_zone)::date), false)
    into used, changed_today
  from (
    select (l.created_at at time zone v_zone)::date as day
    from public.audit_logs l
    where l.account_id = v_account_id
      and l.patient_id = p_patient_id
      and l.entity_type = 'appointment'
      and l.action = 'updated'
      -- 'user': somebody acting for a relative who is not a patient here.
      and l.actor in ('patient', 'user', 'receptionist')
      and l.created_at > v_since
      and (
        (v_cancel_counts and l.changes -> 'status' ->> 'to' = 'cancelled')
        or ((l.changes -> 'starts_at' ->> 'from')::timestamptz at time zone v_zone)::date
           <> ((l.changes -> 'starts_at' ->> 'to')::timestamptz at time zone v_zone)::date
      )
      -- Brought forward because the clinic offered an earlier first visit
      -- (server/utils/earlierVisitOffers.ts): the clinic's idea, not theirs.
      and not (
        coalesce((l.changes -> 'starts_at' ->> 'to')::timestamptz < (l.changes -> 'starts_at' ->> 'from')::timestamptz, false)
        and exists (
          select 1 from public.earlier_visit_offers e
          where e.appointment_id = l.entity_id and e.status = 'accepted'
        )
      )
  ) d;

  if v_extra > 0 and v_extra_at > v_since then
    max_changes := max_changes + v_extra;
  end if;
  return next;
end;
$$;
revoke all on function public.patient_change_state(uuid) from public, anon, authenticated;
grant execute on function public.patient_change_state(uuid) to service_role;

-- What the patient app shows. Null max: no limit. cancel_closes_booking:
-- cancelling now would leave the next booking to the clinic, which the app
-- says before they confirm.
create or replace function public.get_my_change_allowance(p_patient_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_patient_id uuid;
  v_account_id uuid;
  v_state record;
begin
  select r.id, r.account_id into v_patient_id, v_account_id from public.acting_patient(p_patient_id) r;
  if v_patient_id is null then
    raise exception 'Not found';
  end if;
  select * into v_state from public.patient_change_state(v_patient_id);
  return jsonb_build_object(
    'max', nullif(v_state.max_changes, 0),
    'used', v_state.used,
    'cancel_closes_booking', coalesce(v_state.max_changes, 0) > 0
      and (select a.patient_app_cancel_counts_as_change from public.accounts a where a.id = v_account_id)
      and v_state.used + case when v_state.changed_today then 0 else 1 end > v_state.max_changes
  );
end;
$$;
revoke all on function public.get_my_change_allowance(uuid) from public, anon;
grant execute on function public.get_my_change_allowance(uuid) to authenticated, service_role;

-- What the record shows the team.
create or replace function public.get_patient_change_allowance(p_patient_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_account_id uuid;
  v_state record;
begin
  select p.account_id into v_account_id from public.patients p where p.id = p_patient_id;
  if v_account_id is null
     or not public.mfa_satisfied()
     or not public.is_account_member(v_account_id)
     or not public.can_access_patient(v_account_id, p_patient_id) then
    raise exception 'Not found';
  end if;
  select * into v_state from public.patient_change_state(p_patient_id);
  return jsonb_build_object('max', nullif(v_state.max_changes, 0), 'used', v_state.used);
end;
$$;
revoke all on function public.get_patient_change_allowance(uuid) from public, anon;
grant execute on function public.get_patient_change_allowance(uuid) to authenticated;

-- «Permitir otro cambio»: exactly one more from here, however far past the
-- limit they are. Pressed twice it is still one.
create or replace function public.allow_patient_change(p_patient_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account_id uuid;
  v_max integer;
  v_used integer;
begin
  select p.account_id, a.patient_app_max_changes into v_account_id, v_max
  from public.patients p
  join public.accounts a on a.id = p.account_id
  where p.id = p_patient_id;
  if v_account_id is null
     or not public.mfa_satisfied()
     or not public.is_account_member(v_account_id)
     or not public.can_access_patient(v_account_id, p_patient_id)
     or not public.has_permission(v_account_id, 'patients_edit') then
    raise exception 'Not permitted';
  end if;

  if coalesce(v_max, 0) > 0 then
    select s.used into v_used from public.patient_change_state(p_patient_id) s;
    update public.patients
       set extra_changes = greatest(v_used + 1 - v_max, 0), extra_changes_at = now()
     where id = p_patient_id;
  end if;
  return public.get_patient_change_allowance(p_patient_id);
end;
$$;
revoke all on function public.allow_patient_change(uuid) from public, anon;
grant execute on function public.allow_patient_change(uuid) to authenticated;

-- ------------------------------------------------------------ enforcement

-- A trigger rather than a line in each function: a move from the app
-- (reschedule_patient_appointment) and a booking from the app or the booking
-- page (both insert with source 'online') pass here whatever those functions
-- are next restated as. The receptionist writes with the service role and is
-- held to the same number in server/utils/receptionistBooking.ts.
--
-- Moving needs a change left. Booking is refused only past the limit: the
-- cancellation was the change, and the new visit is its other half. Without
-- this, cancelling and booking again would be a way round the limit.
-- Cancelling is never refused: a visit they will not come to is a free hour.
create or replace function public.appointment_change_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state record;
begin
  if new.patient_id is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.source is distinct from 'online' then
      return new;
    end if;
  elsif new.starts_at = old.starts_at or auth.uid() is null then
    return new;
  end if;
  if auth.uid() is not null and exists (
    select 1 from public.team_members tm
    where tm.account_id = new.account_id and tm.user_id = auth.uid() and tm.deleted_at is null
  ) then
    return new;
  end if;

  select * into v_state from public.patient_change_state(new.patient_id);
  if coalesce(v_state.max_changes, 0) = 0 then
    return new;
  end if;
  if v_state.used > v_state.max_changes or (tg_op = 'UPDATE' and v_state.used = v_state.max_changes) then
    raise exception 'No changes left -- please contact the clinic';
  end if;
  return new;
end;
$$;
revoke all on function public.appointment_change_limit() from public, anon, authenticated;

drop trigger if exists appointment_change_limit on public.appointments;
create trigger appointment_change_limit
  before insert or update of starts_at on public.appointments
  for each row execute function public.appointment_change_limit();

-- ------------------------------------------------------------ restated

-- audit_actor as 20261012111552 left it, plus the header 'patient': a visit
-- cancelled by the patient's own tap on a WhatsApp reminder reaches the
-- database through the webhook's service role, and read as "automatic".
create or replace function public.audit_actor(p_account_id uuid, out team_member_id uuid, out actor text, out actor_detail text, out actor_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims jsonb;
  v_role text;
  v_header text;
  v_uid uuid := auth.uid();
begin
  begin
    v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  exception when others then
    v_claims := null;
  end;
  v_role := coalesce(v_claims ->> 'role', '');

  if v_uid is not null then
    select tm.id, tm.full_name into team_member_id, actor_name
    from public.team_members tm
    where tm.account_id = p_account_id and tm.user_id = v_uid;
    if team_member_id is not null then
      actor := 'staff';
    elsif exists (select 1 from public.patients p where p.account_id = p_account_id and p.user_id = v_uid) then
      actor := 'patient';
    else
      -- Signed in, but neither staff nor a patient here yet: someone creating
      -- their clinic, before their own team_members row exists.
      actor := 'user';
      select u.email into actor_detail from auth.users u where u.id = v_uid;
    end if;
    return;
  end if;

  if v_role = 'service_role' then
    begin
      v_header := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-audit-actor';
    exception when others then
      v_header := null;
    end;
    -- The AI receptionist booking or moving a visit on its own
    -- (server/utils/receptionistBooking.ts): named as itself, so what it
    -- changed can be found and put right.
    if v_header = 'receptionist' then
      actor := 'receptionist';
      actor_name := 'Recepcionista IA';
      return;
    end if;
    -- The patient, answering a message (server/api/whatsapp/webhook.post.ts).
    if v_header = 'patient' then
      actor := 'patient';
      return;
    end if;
    if v_header ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select tm.id, tm.full_name into team_member_id, actor_name
      from public.team_members tm
      where tm.id = v_header::uuid and tm.account_id = p_account_id;
    end if;
    actor := case when team_member_id is not null then 'staff' else 'server' end;
    return;
  end if;

  if v_role = 'anon' then
    actor := 'public';
    return;
  end if;

  actor := 'system';
  actor_detail := session_user::text;
end;
$$;
