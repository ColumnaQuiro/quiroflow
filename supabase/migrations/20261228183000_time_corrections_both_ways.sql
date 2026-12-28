-- Fichajes: correcting one, from either side, and told through the bell.
--
-- Until now only the person could ask, nobody was told, and a salida
-- forgotten yesterday stood in the way of clocking in today. Now:
--
--   * An owner can PROPOSE a correction to somebody's record
--     (propose_time_correction). It changes nothing until that person
--     accepts it: a working-time record is altered by agreement of both,
--     whoever starts it. proposed_by says who did; null is the person's own
--     request, which an owner decides, as before.
--   * One waiting for you counts in the bell's "Por hacer" (my_bell), and the
--     answer is a notice (staff_notices, 'correction_decided').
--   * clock_time() takes an entrada when the open day is an earlier one.
--
-- Backwards compatible: the functions the released app calls keep their
-- signatures, and it never writes proposed_by.

-- compat-ok: time_corrections already had two foreign keys to team_members
-- (team_member_id, decided_by), so nothing can embed that pair unnamed today;
-- the embeds the check lists are of other tables.

alter table public.time_corrections add column proposed_by uuid references public.team_members(id);
create index time_corrections_proposed_by_idx on public.time_corrections (proposed_by) where proposed_by is not null;

create or replace function public.clock_time(p_account_id uuid, p_kind text)
returns public.time_entries
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_member uuid;
  v_last time_entries;
  v_open boolean;
  v_row time_entries;
begin
  if not public.mfa_satisfied() then
    raise exception 'Two-factor verification required' using errcode = '42501';
  end if;
  select tm.id into v_member from team_members tm
  where tm.account_id = p_account_id and tm.user_id = auth.uid() and tm.deleted_at is null;
  if v_member is null then
    raise exception 'Not a member of this account' using errcode = '42501';
  end if;
  if exists (select 1 from time_clock_exemptions e where e.team_member_id = v_member) then
    raise exception 'You are not set to record your working time' using errcode = '42501';
  end if;
  if p_kind not in ('in', 'break_start', 'break_end', 'out') then
    raise exception 'Unknown entry %', p_kind using errcode = '22023';
  end if;

  -- One at a time per person: two taps in a row cannot both pass the check.
  perform 1 from team_members where id = v_member for update;

  select * into v_last from time_entries
  where team_member_id = v_member and superseded_by is null
  order by at desc, created_at desc limit 1;
  v_open := v_last.id is not null and v_last.kind <> 'out' and v_last.at > now() - interval '16 hours';

  if p_kind = 'in' then
    -- A day of an earlier date, quiet for ten hours, is one whose salida was
    -- forgotten: it never stops today's entrada. (A salida is still taken for
    -- the full sixteen, for whoever does work through the night.)
    if v_open and not (v_last.work_date < public.account_local_date(p_account_id) and v_last.at < now() - interval '10 hours') then
      raise exception 'Your day is already open' using errcode = '22023';
    end if;
  elsif not v_open then
    raise exception 'Clock in first' using errcode = '22023';
  elsif p_kind = 'break_start' and v_last.kind = 'break_start' then
    raise exception 'You are already on a break' using errcode = '22023';
  elsif p_kind = 'break_end' and v_last.kind <> 'break_start' then
    raise exception 'You are not on a break' using errcode = '22023';
  end if;

  insert into time_entries (account_id, team_member_id, work_date, kind)
  values (
    p_account_id, v_member,
    case when p_kind = 'in' then public.account_local_date(p_account_id) else v_last.work_date end,
    p_kind
  )
  returning * into v_row;
  return v_row;
end;
$$;

-- What a correction has to be, whoever starts it. Called by the two below,
-- which have already checked who is asking; not callable from outside.
create or replace function public.add_time_correction(
  p_account_id uuid,
  p_member uuid,
  p_proposed_by uuid,
  p_work_date date,
  p_kind text,
  p_at timestamptz,
  p_replaces_entry_id uuid,
  p_reason text
)
returns public.time_corrections
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_replaced time_entries;
  v_row time_corrections;
begin
  -- One at a time per person: two sends in a row cannot both pass the checks.
  perform 1 from team_members where id = p_member for update;
  if p_kind not in ('in', 'break_start', 'break_end', 'out') then
    raise exception 'Unknown entry %', p_kind using errcode = '22023';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Say why' using errcode = '22023';
  end if;
  if p_at > now() then
    raise exception 'A correction cannot be in the future' using errcode = '22023';
  end if;
  -- Within a day either side of the day it is for (a salida after midnight).
  if p_at < (p_work_date::timestamp - interval '1 day') at time zone 'UTC'
     or p_at > (p_work_date::timestamp + interval '2 days') at time zone 'UTC' then
    raise exception 'That time is not on that day' using errcode = '22023';
  end if;
  if p_replaces_entry_id is not null then
    select * into v_replaced from time_entries where id = p_replaces_entry_id;
    if v_replaced.id is null or v_replaced.team_member_id <> p_member or v_replaced.superseded_by is not null then
      raise exception 'That entry cannot be corrected' using errcode = '22023';
    end if;
    if v_replaced.kind <> p_kind or v_replaced.work_date <> p_work_date then
      raise exception 'A correction keeps the entry''s kind and day' using errcode = '22023';
    end if;
    if exists (select 1 from time_corrections c where c.replaces_entry_id = p_replaces_entry_id and c.status = 'pending') then
      raise exception 'That entry already has a correction waiting' using errcode = '22023';
    end if;
  end if;

  if exists (
    select 1 from time_corrections c
    where c.team_member_id = p_member and c.status = 'pending' and c.replaces_entry_id is null and p_replaces_entry_id is null
      and c.work_date = p_work_date and c.kind = p_kind and c.at = p_at
  ) then
    raise exception 'That correction is already waiting' using errcode = '22023';
  end if;

  insert into time_corrections (account_id, team_member_id, proposed_by, work_date, kind, at, replaces_entry_id, reason)
  values (p_account_id, p_member, p_proposed_by, p_work_date, p_kind, p_at, p_replaces_entry_id, btrim(p_reason))
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.add_time_correction(uuid, uuid, uuid, date, text, timestamptz, uuid, text) from public, anon, authenticated;

create or replace function public.request_time_correction(
  p_account_id uuid,
  p_work_date date,
  p_kind text,
  p_at timestamptz,
  p_replaces_entry_id uuid,
  p_reason text
)
returns public.time_corrections
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_member uuid;
begin
  if not public.mfa_satisfied() then
    raise exception 'Two-factor verification required' using errcode = '42501';
  end if;
  select tm.id into v_member from team_members tm
  where tm.account_id = p_account_id and tm.user_id = auth.uid() and tm.deleted_at is null;
  if v_member is null then
    raise exception 'Not a member of this account' using errcode = '42501';
  end if;
  return public.add_time_correction(p_account_id, v_member, null, p_work_date, p_kind, p_at, p_replaces_entry_id, p_reason);
end;
$$;
revoke all on function public.request_time_correction(uuid, date, text, timestamptz, uuid, text) from public, anon;
grant execute on function public.request_time_correction(uuid, date, text, timestamptz, uuid, text) to authenticated;

create or replace function public.propose_time_correction(
  p_team_member_id uuid,
  p_work_date date,
  p_kind text,
  p_at timestamptz,
  p_replaces_entry_id uuid,
  p_reason text
)
returns public.time_corrections
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_account uuid;
  v_owner uuid;
begin
  if not public.mfa_satisfied() then
    raise exception 'Two-factor verification required' using errcode = '42501';
  end if;
  select tm.account_id into v_account from team_members tm where tm.id = p_team_member_id and tm.deleted_at is null;
  select tm.id into v_owner from team_members tm
  where tm.account_id = v_account and tm.user_id = auth.uid() and tm.is_owner and tm.deleted_at is null;
  if v_owner is null then
    raise exception 'Only an owner can propose a correction' using errcode = '42501';
  end if;
  if v_owner = p_team_member_id then
    raise exception 'Ask for your own correction instead' using errcode = '22023';
  end if;
  return public.add_time_correction(v_account, p_team_member_id, v_owner, p_work_date, p_kind, p_at, p_replaces_entry_id, p_reason);
end;
$$;
revoke all on function public.propose_time_correction(uuid, date, text, timestamptz, uuid, text) from public, anon;
grant execute on function public.propose_time_correction(uuid, date, text, timestamptz, uuid, text) to authenticated;

create or replace function public.decide_time_correction(p_correction_id uuid, p_approve boolean)
returns public.time_corrections
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_c time_corrections;
  v_decider uuid;
  v_entry uuid;
begin
  if not public.mfa_satisfied() then
    raise exception 'Two-factor verification required' using errcode = '42501';
  end if;
  select * into v_c from time_corrections where id = p_correction_id for update;
  if v_c.id is null then
    raise exception 'No such correction' using errcode = '22023';
  end if;
  -- Whoever did not start it decides it: an owner, what the person asked for;
  -- the person, what an owner proposed. An owner can also take a proposal back.
  select tm.id into v_decider from team_members tm
  where tm.account_id = v_c.account_id and tm.user_id = auth.uid() and tm.deleted_at is null
    and case
      when v_c.proposed_by is null then tm.is_owner
      else tm.id = v_c.team_member_id or (tm.is_owner and not p_approve)
    end;
  if v_decider is null then
    raise exception 'That correction is not yours to decide' using errcode = '42501';
  end if;
  if v_c.status <> 'pending' then
    raise exception 'That correction was already decided' using errcode = '22023';
  end if;

  if p_approve then
    if v_c.replaces_entry_id is not null then
      update time_entries set superseded_by = v_c.id
      where id = v_c.replaces_entry_id and superseded_by is null
      returning id into v_entry;
      if v_entry is null then
        raise exception 'That entry was already corrected' using errcode = '22023';
      end if;
    end if;
    insert into time_entries (account_id, team_member_id, work_date, kind, at, source, correction_id)
    values (v_c.account_id, v_c.team_member_id, v_c.work_date, v_c.kind, v_c.at, 'correction', v_c.id);
  end if;

  update time_corrections
  set status = case when p_approve then 'approved' else 'rejected' end, decided_by = v_decider, decided_at = now()
  where id = v_c.id
  returning * into v_c;
  return v_c;
end;
$$;
revoke all on function public.decide_time_correction(uuid, boolean) from public, anon;
grant execute on function public.decide_time_correction(uuid, boolean) to authenticated;

-- ------------------------------------------------------------------- the bell
alter table public.staff_notices drop constraint staff_notices_kind_check;
alter table public.staff_notices add constraint staff_notices_kind_check
  check (kind in ('absence_decided', 'mention', 'task_done', 'task_deleted', 'document', 'visit', 'patient_action', 'correction_decided'));

-- The answer goes to whoever started it, unless they gave it themselves.
create or replace function public.time_correction_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_to uuid := coalesce(new.proposed_by, new.team_member_id);
begin
  if old.status = 'pending' and new.status in ('approved', 'rejected') and new.decided_by is distinct from v_to
     and exists (select 1 from team_members tm where tm.id = v_to and tm.deleted_at is null) then
    insert into staff_notices (account_id, team_member_id, kind, data)
    values (new.account_id, v_to, 'correction_decided', jsonb_build_object(
      'approved', new.status = 'approved', 'proposed', new.proposed_by is not null, 'entry', new.kind, 'work_date', new.work_date,
      'at', new.at, 'time_zone', coalesce((select c.timezone from clinics c where c.account_id = new.account_id and c.archived_at is null and c.timezone is not null order by c.created_at limit 1), 'Europe/Madrid'),
      'by', (select full_name from team_members where id = new.decided_by)));
  end if;
  return new;
end;
$$;
revoke all on function public.time_correction_notice() from public, anon, authenticated;
create trigger time_corrections_notice after update of status on public.time_corrections
  for each row execute function public.time_correction_notice();

-- my_bell: what the team asked for, to an owner; what an owner proposed, to
-- the person. Patched in place, as 20261228131500 did, so its change stays.
do $patch$
declare
  v_def text;
  v_old text := '+ least(my_assigned_recalls(p_account_id), 1)';
begin
  select pg_get_functiondef('public.my_bell(uuid)'::regprocedure) into v_def;
  if position(v_old in v_def) = 0 then
    raise exception 'my_bell no longer adds up the way this migration expects';
  end if;
  execute replace(v_def, v_old, '+ (select count(*) from time_corrections c, me
          where c.account_id = p_account_id and c.status = ''pending''
            and case when c.proposed_by is null then me.is_owner else c.team_member_id = me.id end)
      ' || v_old);
end;
$patch$;
