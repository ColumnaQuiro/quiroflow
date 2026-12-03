-- One evaluator for "which patients match these conditions".
--
-- Until now three evaluators had to agree and did not quite: the JS one an
-- automation runs per patient (server/utils/evaluateAutomationFilters.ts),
-- the bulk JS one its live count and its group sends use
-- (server/utils/segmentAudience.ts), and the SQL one saved segments use
-- (patients_matching). They differed on deleted visits, shared bonos, tag
-- matching and half the filters (segmentAudience implemented none of the
-- trigger filters; the per-patient one read a `patients.phone` column that
-- 0007 dropped, so age, contact and consent filters never matched).
--
-- The conditions (utils/audienceRules.ts) are rows of {field, op, value},
-- optionally `types` (appointment types a visit-history condition counts),
-- in three groups:
--
--   all     every one, for the same patient          (empty: everyone)
--   any_of  "or also": extra groups, each of which on its own is enough
--   never   any one of these leaves the patient out, whatever else matches
--
-- matched = (all OR any_of[1] OR any_of[2] ...) AND NOT (never[1] OR ...)
--
-- What this does NOT decide, on purpose, because it is about sending rather
-- than matching and stays with the caller: minors, "do not contact", marketing
-- consent per channel and the Recalls queue's parked patients.
--
-- Dates: "N days ago" is a rolling window from now (as the JS was); a calendar
-- date ("before 1 March") is a day on the clinic's clock, the account's first
-- open clinic (as enrolDueSegments decides its own "today").

-- ---------------------------------------------------------------------
-- One condition, as a predicate over `p` (public.patients)
-- ---------------------------------------------------------------------
-- Every value reaches the SQL through format('%L') or a cast to int/numeric,
-- never pasted in; an unknown field or operator is `false`, so a condition
-- this version does not understand never widens who matches.
create or replace function public.audience_condition_sql(c jsonb, p_tz text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  f text := coalesce(c ->> 'field', '');
  op text := coalesce(c ->> 'op', '');
  v jsonb := c -> 'value';
  n bigint;
  n2 bigint;
  ids text;
  types_sql text := '';
  visits text;
  expr text;
  col text;
  status_sql text;
begin
  -- Visit-history conditions may count only some appointment types.
  if jsonb_typeof(c -> 'types') = 'array' and jsonb_array_length(c -> 'types') > 0 then
    types_sql := format(' and a.appointment_type_id = any(%L::uuid[])',
      coalesce((select array_agg(x)::text from jsonb_array_elements_text(c -> 'types') x where x ~ '^[0-9a-fA-F-]{36}$'), '{}'));
  end if;
  visits := 'public.appointments a where a.patient_id = p.id and a.status = ''completed'' and a.deleted_at is null' || types_sql;

  -- An array value of ids, as a uuid[] literal.
  if jsonb_typeof(v) = 'array' then
    ids := format('%L::uuid[]', coalesce((select array_agg(x)::text from jsonb_array_elements_text(v) x where x ~ '^[0-9a-fA-F-]{36}$'), '{}'));
  end if;

  -- ---- dates in the past: last visit, first visit, record created, app last seen
  if f in ('last_visit', 'first_visit', 'created', 'app_last_seen') then
    expr := case f
      when 'last_visit' then format('(select max(a.starts_at) from %s)', visits)
      when 'first_visit' then format('(select min(a.starts_at) from %s)', visits)
      when 'created' then 'p.created_at'
      else '(select max(o.last_seen_at) from public.app_opens o where o.account_id = p.account_id and o.user_id = p.user_id)'
    end;
    return public.audience_date_sql(expr, op, v, p_tz);
  end if;

  -- ---- the next appointment
  if f = 'next_appointment' then
    expr := '(select min(a.starts_at) from public.appointments a where a.patient_id = p.id and a.status = ''booked'' and a.deleted_at is null and a.starts_at > now())';
    n := greatest(0, coalesce((v #>> '{}')::numeric, 0))::bigint;
    return case op
      when 'has' then format('%s is not null', expr)
      when 'has_not' then format('%s is null', expr)
      when 'within_days' then format('%s < now() + make_interval(days => %s)', expr, n)
      when 'more_than_days' then format('%s >= now() + make_interval(days => %s)', expr, n)
      else 'false'
    end;
  end if;

  -- ---- numbers
  if f in ('visits_count', 'age') then
    expr := case f
      when 'visits_count' then format('(select count(*) from %s)', visits)
      else '(case when p.date_of_birth is null then null else date_part(''year'', age(current_date, p.date_of_birth))::int end)'
    end;
    return public.audience_number_sql(expr, op, v);
  end if;

  -- ---- something about an appointment: its type, practitioner or location
  if f in ('appointment_type', 'appointment_practitioner', 'appointment_location') then
    if ids is null then return 'false'; end if;
    col := case f when 'appointment_type' then 'a.appointment_type_id' when 'appointment_practitioner' then 'a.practitioner_id' else 'a.clinic_id' end;
    return case op
      when 'next_is' then format('coalesce((select %s from public.appointments a where a.patient_id = p.id and a.status = ''booked'' and a.deleted_at is null and a.starts_at > now() order by a.starts_at limit 1) = any(%s), false)', col, ids)
      when 'last_is' then format('coalesce((select %s from %s order by a.starts_at desc limit 1) = any(%s), false)', col, visits, ids)
      when 'first_is' then format('coalesce((select %s from %s order by a.starts_at limit 1) = any(%s), false)', col, visits, ids)
      when 'any_is' then format('exists (select 1 from public.appointments a where a.patient_id = p.id and a.status in (''completed'', ''booked'') and a.deleted_at is null and %s = any(%s))', col, ids)
      when 'none_is' then format('not exists (select 1 from public.appointments a where a.patient_id = p.id and a.status in (''completed'', ''booked'') and a.deleted_at is null and %s = any(%s))', col, ids)
      else 'false'
    end;
  end if;

  -- ---- things that happen: missed and cancelled visits, in the last N days
  -- (a cancellation is counted by the visit's date: when it was cancelled is
  -- not stored on the appointment).
  if f in ('missed_appointments', 'cancelled_appointments') then
    status_sql := case f when 'missed_appointments' then 'no_show' else 'cancelled' end;
    n := greatest(1, coalesce((case when jsonb_typeof(v) = 'object' then v ->> 'days' else v #>> '{}' end)::numeric, 30))::bigint;
    n2 := greatest(1, coalesce((case when jsonb_typeof(v) = 'object' then v ->> 'count' end)::numeric, 1))::bigint;
    expr := format('(select count(*) from public.appointments a where a.patient_id = p.id and a.status = %L and a.deleted_at is null and a.starts_at >= now() - make_interval(days => %s) and a.starts_at <= now())', status_sql, n);
    return case op
      when 'any_in_days' then format('%s > 0', expr)
      when 'none_in_days' then format('%s = 0', expr)
      when 'at_least_in_days' then format('%s >= %s', expr, n2)
      else 'false'
    end;
  end if;

  -- ---- tags: matched whole and regardless of capitals; "contains" is the old free-text filter
  if f = 'tags' then
    if op = 'contains' then
      return format('exists (select 1 from unnest(p.tags) t where t ilike %L)', '%' || replace(replace(coalesce(v #>> '{}', ''), '%', '\%'), '_', '\_') || '%');
    end if;
    if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) = 0 then return 'false'; end if;
    expr := format('%L::text[]', (select array_agg(lower(x))::text from jsonb_array_elements_text(v) x));
    return case op
      when 'any_of' then format('exists (select 1 from unnest(p.tags) t where lower(t) = any(%s))', expr)
      when 'all_of' then format('not exists (select 1 from unnest(%s) w where w <> all(array(select lower(t) from unnest(p.tags) t)))', expr)
      when 'none_of' then format('not exists (select 1 from unnest(p.tags) t where lower(t) = any(%s))', expr)
      else 'false'
    end;
  end if;

  -- ---- lists of ids on the record
  if f in ('patient_type', 'usual_practitioner', 'location') then
    if ids is null then return 'false'; end if;
    expr := case f
      when 'patient_type' then format('exists (select 1 from public.patient_type_members m where m.patient_id = p.id and m.type_id = any(%s))', ids)
      when 'usual_practitioner' then format('coalesce(p.default_practitioner_id = any(%s), false)', ids)
      else format('coalesce(p.clinic_id = any(%s), false)', ids)
    end;
    return case op when 'in' then expr when 'not_in' then format('not (%s)', expr) else 'false' end;
  end if;

  -- ---- status (active / inactive): the base set is the active patients unless a condition asks
  if f = 'status' then
    if jsonb_typeof(v) <> 'array' then return 'false'; end if;
    expr := format('p.status = any(%L::text[])', coalesce((select array_agg(x)::text from jsonb_array_elements_text(v) x), '{}'));
    return case op when 'in' then expr when 'not_in' then format('not (%s)', expr) else 'false' end;
  end if;

  -- ---- birthday, on the clinic's calendar
  if f = 'birthday' then
    return case op
      when 'today' then format('p.date_of_birth is not null and to_char(p.date_of_birth, ''MM-DD'') = to_char(now() at time zone %L, ''MM-DD'')', p_tz)
      when 'this_month' then format('p.date_of_birth is not null and extract(month from p.date_of_birth) = extract(month from now() at time zone %L)', p_tz)
      else 'false'
    end;
  end if;

  -- ---- money: what the ledger says now (patient_live_balances), never patients.balance_cents (an import's stale copy)
  if f = 'balance' then
    return case v #>> '{}'
      when 'owes' then 'coalesce((select b.outstanding_cents > 0 from public.patient_live_balances b where b.patient_id = p.id), false)'
      when 'credit' then 'coalesce((select b.balance_cents > 0 from public.patient_live_balances b where b.patient_id = p.id), false)'
      when 'zero' then 'coalesce((select b.outstanding_cents <= 0 and b.balance_cents <= 0 from public.patient_live_balances b where b.patient_id = p.id), true)'
      else 'false'
    end;
  end if;

  -- ---- yes / no about the record
  if f in ('membership', 'bono', 'has_phone', 'has_email', 'app') then
    expr := case f
      when 'membership' then
        case when ids is not null and ids <> '''{}''::uuid[]'
          then format('exists (select 1 from public.patient_memberships m where m.patient_id = p.id and m.status = ''active'' and m.membership_id = any(%s))', ids)
          else 'exists (select 1 from public.patient_memberships m where m.patient_id = p.id and m.status = ''active'')' end
      when 'bono' then 'exists (select 1 from public.package_purchases pp where (pp.patient_id = p.id or exists (select 1 from public.package_purchase_shares s where s.package_purchase_id = pp.id and s.patient_id = p.id)) and not pp.is_closed and pp.sessions_used < pp.sessions_total)'
      when 'has_phone' then 'coalesce(p.has_phone, false)'
      when 'has_email' then 'coalesce(btrim(p.email), '''') <> '''''
      else 'exists (select 1 from public.app_opens o where o.account_id = p.account_id and o.user_id = p.user_id)'
    end;
    return case op when 'yes' then expr when 'no' then format('not (%s)', expr) else 'false' end;
  end if;

  -- ---- marketing consent, by channel
  if f = 'marketing' then
    return case v #>> '{}'
      when 'any' then 'cardinality(coalesce(p.marketing_channels, ''{}'')) > 0'
      when 'none' then 'cardinality(coalesce(p.marketing_channels, ''{}'')) = 0'
      when 'email' then '''email'' = any(coalesce(p.marketing_channels, ''{}''))'
      when 'whatsapp' then '''whatsapp'' = any(coalesce(p.marketing_channels, ''{}''))'
      else 'false'
    end;
  end if;

  -- ---- nothing sent to them on WhatsApp in N days, by anyone (a dry run's would_send is not a send)
  if f = 'whatsapp_last_sent' and op = 'none_in_days' then
    n := greatest(1, coalesce((v #>> '{}')::numeric, 1))::bigint;
    return format('not exists (select 1 from public.whatsapp_messages w where w.patient_id = p.id and w.direction = ''outbound'' and w.status <> ''would_send'' and w.created_at >= now() - make_interval(days => %s))', n);
  end if;

  -- ---- care plan: its state, or days behind on it (utils/carePlanOverdue.ts, restated)
  if f = 'care_plan' and op = 'state_is' then
    return case v #>> '{}'
      when 'none' then 'not exists (select 1 from public.care_plans cp where cp.patient_id = p.id)'
      when 'active' then 'exists (select 1 from public.care_plans cp where cp.patient_id = p.id) and not ' || public.audience_care_plan_finished_sql()
      when 'finished' then public.audience_care_plan_finished_sql()
      else 'false'
    end;
  end if;
  if f = 'care_plan' and op = 'overdue_days' then
    n := greatest(1, coalesce((v #>> '{}')::numeric, 1))::bigint;
    return format('coalesce(public.audience_care_plan_overdue_days(p.id) >= %s, false)', n);
  end if;

  -- ---- in a saved list or segment: any of them / none of them
  if f = 'audience' and jsonb_typeof(v) = 'array' then
    expr := format(
      '(exists (select 1 from public.patient_list_members lm where lm.patient_id = p.id and lm.list_id = any(%L::uuid[])) or exists (select 1 from public.patient_segment_members sm where sm.patient_id = p.id and sm.left_at is null and sm.segment_id = any(%L::uuid[])))',
      coalesce((select array_agg(x ->> 'id')::text from jsonb_array_elements(v) x where x ->> 'kind' = 'list' and (x ->> 'id') ~ '^[0-9a-fA-F-]{36}$'), '{}'),
      coalesce((select array_agg(x ->> 'id')::text from jsonb_array_elements(v) x where x ->> 'kind' = 'segment' and (x ->> 'id') ~ '^[0-9a-fA-F-]{36}$'), '{}'));
    return case op when 'in_any' then expr when 'in_none' then format('not %s', expr) else 'false' end;
  end if;

  return 'false';
end;
$$;

-- A date compared with a rolling "N days ago" or with a day on the clinic's calendar.
create or replace function public.audience_date_sql(expr text, op text, v jsonb, p_tz text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  n bigint;
  d1 date;
  d2 date;
begin
  if op in ('more_than_days', 'less_than_days') then
    n := greatest(0, coalesce((v #>> '{}')::numeric, 0))::bigint;
    -- "More than" is exclusive and "less than" inclusive at the boundary, as
    -- the JS was: a band "less than 180, more than 90" reads 91..180 days, and
    -- two bands split at 180 do not both take the same person.
    return case op
      when 'more_than_days' then format('%s < now() - make_interval(days => %s)', expr, n)
      else format('%s >= now() - make_interval(days => %s)', expr, n)
    end;
  end if;
  if op = 'never' then return format('%s is null', expr); end if;
  if op = 'ever' then return format('%s is not null', expr); end if;
  begin
    if op = 'between' then
      d1 := (v ->> 0)::date;
      d2 := (v ->> 1)::date;
    else
      d1 := (v #>> '{}')::date;
    end if;
  exception when others then
    return 'false';
  end;
  if d1 is null then return 'false'; end if;
  return case op
    when 'before' then format('%s < (%L::date)::timestamp at time zone %L', expr, d1, p_tz)
    when 'after' then format('%s >= ((%L::date) + 1)::timestamp at time zone %L', expr, d1, p_tz)
    when 'on' then format('%s >= (%L::date)::timestamp at time zone %L and %s < ((%L::date) + 1)::timestamp at time zone %L', expr, d1, p_tz, expr, d1, p_tz)
    when 'between' then case when d2 is null then 'false'
      else format('%s >= (%L::date)::timestamp at time zone %L and %s < ((%L::date) + 1)::timestamp at time zone %L', expr, least(d1, d2), p_tz, expr, greatest(d1, d2), p_tz) end
    else 'false'
  end;
end;
$$;

-- A number compared: is, is not, more than, less than, at least, at most, between.
create or replace function public.audience_number_sql(expr text, op text, v jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  n numeric;
  n2 numeric;
begin
  begin
    if op = 'between' then
      n := (v ->> 0)::numeric;
      n2 := (v ->> 1)::numeric;
    else
      n := (v #>> '{}')::numeric;
    end if;
  exception when others then
    return 'false';
  end;
  if n is null then return 'false'; end if;
  return case op
    when 'eq' then format('%s = %s', expr, n)
    when 'neq' then format('%s <> %s', expr, n)
    when 'gt' then format('%s > %s', expr, n)
    when 'lt' then format('%s < %s', expr, n)
    when 'gte' then format('%s >= %s', expr, n)
    when 'lte' then format('%s <= %s', expr, n)
    when 'between' then case when n2 is null then 'false' else format('%s between %s and %s', expr, least(n, n2), greatest(n, n2)) end
    else 'false'
  end;
end;
$$;

-- The latest plan is finished: it has an end, and that many visits completed since it started.
create or replace function public.audience_care_plan_finished_sql()
returns text
language sql
immutable
set search_path = ''
as $$
  select 'coalesce((select cp.total_visits is not null and (select count(*) from public.appointments a where a.patient_id = p.id and a.status = ''completed'' and a.deleted_at is null and a.starts_at >= (cp.started_at::date)::timestamp at time zone ''UTC'') >= cp.total_visits from public.care_plans cp where cp.patient_id = p.id order by cp.created_at desc limit 1), false)'
$$;

-- Days a patient is behind on their latest care plan, or null when they are
-- not: utils/carePlanOverdue.ts restated, UTC calendar days as there.
create or replace function public.audience_care_plan_overdue_days(p_patient uuid)
returns integer
language plpgsql
stable
set search_path = ''
as $$
declare
  cp record;
  v_completed bigint;
  v_last timestamptz;
  v_gap integer;
  v_due date;
begin
  select * into cp from public.care_plans where patient_id = p_patient order by created_at desc limit 1;
  if not found then return null; end if;
  -- Anything ahead that is not cancelled: they are not behind.
  if exists (select 1 from public.appointments a where a.patient_id = p_patient and a.deleted_at is null and a.status <> 'cancelled' and a.starts_at > now()) then
    return null;
  end if;
  select count(*), max(a.starts_at) into v_completed, v_last
  from public.appointments a
  where a.patient_id = p_patient and a.status = 'completed' and a.deleted_at is null
    and a.starts_at >= (cp.started_at::date)::timestamp at time zone 'UTC';
  if v_last is null or (cp.total_visits is not null and v_completed >= cp.total_visits) then return null; end if;
  v_gap := ceil((greatest(1, cp.frequency_value) * (case when cp.frequency_unit = 'month' then 30 else 7 end))::numeric
                / least(7, greatest(1, round(coalesce(cp.visits_per_period, 1)))))::int;
  v_due := (v_last at time zone 'UTC')::date + v_gap;
  if (now() at time zone 'UTC')::date - v_due > 0 then
    return (now() at time zone 'UTC')::date - v_due;
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------
-- The patients of an account matching a set of conditions
-- ---------------------------------------------------------------------
-- p_patient narrows it to one patient (an event automation's "only if").
-- Security definer so the automation engine (service role) and a member's
-- live count read the same thing; a member only ever gets their own
-- account, behind two-factor when it applies, and within their patients
-- scope (own / all), as the patients policy would give them.
create or replace function public.audience_rule_ids(p_account uuid, p_rules jsonb, p_patient uuid default null)
returns table (patient_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_scope text := 'all';
  v_main text;
  v_groups text[] := '{}';
  v_group text;
  v_never text[] := '{}';
  v_sql text;
  g jsonb;
  c jsonb;
  v_status_named boolean;
begin
  if auth.uid() is not null then
    if not (p_account in (select public.my_member_account_ids())) or not public.mfa_satisfied() then
      return;
    end if;
    v_scope := coalesce(public.my_patients_scope(), 'none');
    if v_scope = 'none' then return; end if;
  end if;

  select cl.timezone into v_tz from public.clinics cl
  where cl.account_id = p_account and cl.archived_at is null
  order by cl.created_at limit 1;
  v_tz := coalesce(v_tz, 'Europe/Madrid');

  -- The main group: every condition in it (none at all is everyone).
  v_main := 'true';
  for c in select x from jsonb_array_elements(case when jsonb_typeof(p_rules -> 'all') = 'array' then p_rules -> 'all' else '[]'::jsonb end) x loop
    v_main := v_main || ' and (' || public.audience_condition_sql(c, v_tz) || ')';
  end loop;
  v_groups := array['(' || v_main || ')'];

  -- Each "or also" group with something in it: enough on its own. An empty
  -- one adds nobody; it is not a second "everyone".
  for g in select x from jsonb_array_elements(case when jsonb_typeof(p_rules -> 'any_of') = 'array' then p_rules -> 'any_of' else '[]'::jsonb end) x loop
    if jsonb_typeof(g) <> 'array' or jsonb_array_length(g) = 0 then continue; end if;
    v_group := 'true';
    for c in select x from jsonb_array_elements(g) x loop
      v_group := v_group || ' and (' || public.audience_condition_sql(c, v_tz) || ')';
    end loop;
    v_groups := v_groups || ('(' || v_group || ')');
  end loop;

  for c in select x from jsonb_array_elements(case when jsonb_typeof(p_rules -> 'never') = 'array' then p_rules -> 'never' else '[]'::jsonb end) x loop
    v_never := v_never || ('(' || public.audience_condition_sql(c, v_tz) || ')');
  end loop;

  -- Active patients only, unless a condition is about the status itself.
  v_status_named := coalesce(p_rules::text ~ '"field"\s*:\s*"status"', false);

  v_sql := format(
    'select p.id from public.patients p where p.account_id = %L%s%s%s and (%s)%s',
    p_account,
    case when p_patient is null then '' else format(' and p.id = %L', p_patient) end,
    case when v_status_named then '' else ' and p.status = ''active''' end,
    case when v_scope = 'own' then ' and p.id in (select public.my_own_patient_ids())' else '' end,
    array_to_string(v_groups, ' or '),
    case when cardinality(v_never) > 0 then ' and not (' || array_to_string(v_never, ' or ') || ')' else '' end
  );
  return query execute v_sql;
end;
$$;

revoke all on function public.audience_condition_sql(jsonb, text) from public, anon, authenticated;
revoke all on function public.audience_date_sql(text, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.audience_number_sql(text, text, jsonb) from public, anon, authenticated;
revoke all on function public.audience_care_plan_finished_sql() from public, anon, authenticated;
revoke all on function public.audience_care_plan_overdue_days(uuid) from public, anon, authenticated;
revoke all on function public.audience_rule_ids(uuid, jsonb, uuid) from public, anon;
grant execute on function public.audience_rule_ids(uuid, jsonb, uuid) to authenticated, service_role;
