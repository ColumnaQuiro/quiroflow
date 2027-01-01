-- Ejercicios › Pacientes can be narrowed by how the exercises themselves go
-- (canvas «Ejercicios», filters, 1 Jan 2027): how many of the last seven days
-- were ticked, how long since the last tick, whether anything was done since
-- the last visit, which programme, which part of the body, a schedule by
-- visit or none, and who assigned them.
--
-- Every new key reads only exercises that are on (ended_at is null), and an
-- unknown key was already ignored, so the code live before the next release
-- and every saved segment match exactly as before.
--
-- patients_matching, restated from 20261207090000_patients_matching_activity.
-- The next migration that restates it must start from this one; and
-- scripts/check-function-restatements.mjs fails one that drops a part.
create or replace function public.patients_matching(p_filters jsonb default '{}'::jsonb, p_clinic_id uuid default null)
returns setof public.patients
language plpgsql
stable
set search_path = public
as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  w text[] := array[]::text[];
  -- Conditions (audience_rule_ids) bring their own status rule -- active only
  -- unless one of them is about the status -- so with them the list's own
  -- default steps aside rather than narrowing a second time.
  v_status text := coalesce(nullif(f->>'status', ''), case when jsonb_typeof(f->'rules') = 'object' then 'any' else 'active' end);
  v_rules_account uuid;
  v_clinic text := nullif(f->>'clinic', '');
  v_clinic_id uuid;
  v_tz text;
  v_tags text[];
  v_token text;
  v_q text := btrim(coalesce(f->>'q', ''));
  v_like text;
  v_last_visit text := '(select max(a.starts_at) from appointments a where a.patient_id = p.id and a.status = ''completed'' and a.deleted_at is null)';
  v_bono_left text := '(select coalesce(sum(pp.sessions_total - pp.sessions_used), 0) from package_purchases pp'
    || ' where not pp.is_closed and pp.sessions_used < pp.sessions_total'
    || ' and pp.id in (select o.id from package_purchases o where o.patient_id = p.id'
    || ' union all select s.package_purchase_id from package_purchase_shares s where s.patient_id = p.id))';
  v_has_exercise text := 'exists (select 1 from patient_exercises pe where pe.patient_id = p.id and pe.ended_at is null)';
  v_days_done text := '(select count(distinct l.done_on) from patient_exercise_logs l join patient_exercises pe on pe.id = l.patient_exercise_id'
    || ' where pe.patient_id = p.id and l.done_on > current_date - 7)';
begin
  -- Which clinic. The sidebar's clinic unless the filter names another, or
  -- 'all' for every clinic the person can see.
  if v_clinic is null then
    v_clinic_id := p_clinic_id;
  elsif v_clinic <> 'all' then
    v_clinic_id := v_clinic::uuid;
  end if;
  if v_clinic_id is not null then
    w := w || format('p.clinic_id = %L', v_clinic_id);
  end if;
  select c.timezone into v_tz from clinics c where c.id = coalesce(v_clinic_id, p_clinic_id);
  v_tz := coalesce(nullif(v_tz, ''), 'Europe/Madrid');

  if v_status in ('active', 'inactive') then
    w := w || format('p.status = %L', v_status);
  end if;

  if nullif(f->>'practitioner', '') is not null then
    w := w || format('p.default_practitioner_id = %L', (f->>'practitioner')::uuid);
  end if;

  if jsonb_typeof(f->'tags') = 'array' then
    select array_agg(t) into v_tags from jsonb_array_elements_text(f->'tags') t where t <> '';
    if v_tags is not null then
      w := w || format('p.tags @> %L::text[]', v_tags);
    end if;
  end if;

  if nullif(f->>'lastVisitFrom', '') is not null then
    w := w || format('%s >= (%L::date)::timestamp at time zone %L', v_last_visit, (f->>'lastVisitFrom')::date, v_tz);
  end if;
  if nullif(f->>'lastVisitTo', '') is not null then
    w := w || format('%s < ((%L::date) + 1)::timestamp at time zone %L', v_last_visit, (f->>'lastVisitTo')::date, v_tz);
  end if;

  -- Same definition as the list's Next visit column (patient_list_visit_summary).
  if f->>'futureAppointment' in ('yes', 'no') then
    w := w || format(
      '%s exists (select 1 from appointments a where a.patient_id = p.id and a.status = ''booked'' and a.starts_at > now() and a.deleted_at is null)',
      case when f->>'futureAppointment' = 'no' then 'not' else '' end
    );
  end if;

  -- Still coming (utils/patientActivity.ts): a booked visit ahead, or a
  -- completed one in the last 60 days. Inactive is everyone else the status
  -- filter lets through, people who never came included. The list's Estado
  -- column computes the same thing from patient_list_visit_summary.
  if f->>'activity' in ('active', 'inactive') then
    w := w || format(
      '%s (exists (select 1 from appointments a where a.patient_id = p.id and a.status = ''booked'' and a.starts_at > now() and a.deleted_at is null)'
      || ' or exists (select 1 from appointments a where a.patient_id = p.id and a.status = ''completed'' and a.deleted_at is null'
      || ' and a.starts_at >= now() - interval ''60 days''))',
      case when f->>'activity' = 'inactive' then 'not' else '' end
    );
  end if;

  -- A live bono is what the Billing tab offers sessions from: own or shared,
  -- not closed in PracticeHub (20260923120702), with sessions left.
  if f->>'bono' = 'active' then
    w := w || format('%s > 0', v_bono_left);
    if nullif(f->>'bonoSessionsMax', '') is not null then
      w := w || format('%s <= %s', v_bono_left, greatest((f->>'bonoSessionsMax')::int, 0));
    end if;
  elsif f->>'bono' = 'none' then
    w := w || format('%s = 0', v_bono_left);
  end if;

  -- Owing asks the invoices, In credit the balance -- two different columns
  -- on purpose; see 20260923160000 and utils/owing.ts. Read from the view as
  -- one set, not through live_outstanding_cents(p) per row: on 3,300
  -- patients the computed field took 7.6 s (the view recomputed once per
  -- patient) and the set 80 ms. Same view, same RLS, same numbers.
  if f->>'balance' = 'owing' then
    w := w || 'p.id in (select b.patient_id from patient_live_balances b where b.outstanding_cents > 0)'::text;
  elsif f->>'balance' = 'credit' then
    w := w || 'p.id in (select b.patient_id from patient_live_balances b where b.balance_cents > 0)'::text;
  end if;

  if nullif(f->>'createdFrom', '') is not null then
    w := w || format('p.created_at >= (%L::date)::timestamp at time zone %L', (f->>'createdFrom')::date, v_tz);
  end if;
  if nullif(f->>'createdTo', '') is not null then
    w := w || format('p.created_at < ((%L::date) + 1)::timestamp at time zone %L', (f->>'createdTo')::date, v_tz);
  end if;

  -- What the patient banner calls "has the app" (components/patients/AppStatus.vue).
  if f->>'app' in ('yes', 'no') then
    w := w || format(
      '%s exists (select 1 from app_opens o where o.account_id = p.account_id and o.user_id = p.user_id)',
      case when f->>'app' = 'no' then 'not' else '' end
    );
  end if;

  if f->>'birthdayThisMonth' = 'true' then
    w := w || format('extract(month from p.date_of_birth) = extract(month from now() at time zone %L)', v_tz);
  end if;

  if f->>'carePlan' = 'on' then
    w := w || 'exists (select 1 from care_plans cp where cp.patient_id = p.id)'::text;
  end if;

  if f->>'missingContact' = 'email' then
    w := w || '(p.email is null or p.email = '''')'::text;
  elsif f->>'missingContact' = 'phone' then
    w := w || 'not p.has_phone'::text;
  end if;

  if f->>'doNotContact' = 'true' then
    w := w || 'p.do_not_contact'::text;
  end if;
  if f->>'minors' = 'true' then
    w := w || 'p.is_minor'::text;
  end if;

  -- On a list, or not on one (patient_list_members). Read under the caller's
  -- RLS like everything else here, so a private list someone else made
  -- matches nobody rather than leaking who is on it.
  if nullif(f->>'list', '') is not null then
    w := w || format('p.id in (select lm.patient_id from patient_list_members lm where lm.list_id = %L)', (f->>'list')::uuid);
  end if;
  if nullif(f->>'notList', '') is not null then
    w := w || format('p.id not in (select lm.patient_id from patient_list_members lm where lm.list_id = %L)', (f->>'notList')::uuid);
  end if;

  -- Family on the record (patient_relations, 20261021171628). 'linked' is
  -- anyone at all, 'none' nobody; a relation names what the OTHER person is
  -- to this one, as the table reads -- 'child' is "has a child on file",
  -- which is how a segment of parents is asked for.
  if f->>'family' = 'linked' then
    w := w || 'exists (select 1 from patient_relations r where r.patient_id = p.id)'::text;
  elsif f->>'family' = 'none' then
    w := w || 'not exists (select 1 from patient_relations r where r.patient_id = p.id)'::text;
  elsif f->>'family' in ('parent', 'child', 'partner', 'sibling') then
    w := w || format('exists (select 1 from patient_relations r where r.patient_id = p.id and r.relation = %L)', f->>'family');
  end if;

  -- Shares a bono with somebody, either way round: the bono-sharing graph
  -- that pools a family's money (package_share_edges, 20260923165911).
  if f->>'familyBono' = 'true' then
    w := w || 'exists (select 1 from package_share_edges e where e.a = p.id)'::text;
  end if;

  -- Marketing consent as stored: a channel present in marketing_channels.
  -- A withdrawn channel is its absence (20260930141326).
  if f->>'marketing' in ('email', 'whatsapp') then
    w := w || format('%L = any (p.marketing_channels)', f->>'marketing');
  elsif f->>'marketing' = 'any' then
    w := w || 'cardinality(p.marketing_channels) > 0'::text;
  elsif f->>'marketing' = 'none' then
    w := w || 'cardinality(p.marketing_channels) = 0'::text;
  end if;

  -- Patient types (patient_type_members): any of the ones named.
  if jsonb_typeof(f->'types') = 'array' and jsonb_array_length(f->'types') > 0 then
    w := w || format('p.id in (select tm.patient_id from patient_type_members tm where tm.type_id = any (%L::uuid[]))',
      (select array_agg(x::uuid) from jsonb_array_elements_text(f->'types') x));
  end if;

  -- Home exercises (the Exercises section): any on, none on, or on but
  -- ticked on fewer than three of the last seven days.
  if f->>'exercises' = 'yes' then
    w := w || 'exists (select 1 from patient_exercises pe where pe.patient_id = p.id and pe.ended_at is null)'::text;
  elsif f->>'exercises' = 'no' then
    w := w || 'not exists (select 1 from patient_exercises pe where pe.patient_id = p.id and pe.ended_at is null)'::text;
  elsif f->>'exercises' = 'low' then
    w := w || ('exists (select 1 from patient_exercises pe where pe.patient_id = p.id and pe.ended_at is null)'
      || ' and (select count(distinct l.done_on) from patient_exercise_logs l join patient_exercises pe on pe.id = l.patient_exercise_id'
      || ' where pe.patient_id = p.id and l.done_on > current_date - 7) < 3')::text;
  end if;

  -- How the last seven days went, as the list's column says it: days with any
  -- tick out of seven. 80 % is six days, 50 % is four.
  if f->>'exerciseDone' in ('high', 'mid', 'low') then
    w := w || (v_has_exercise || ' and ' || v_days_done || case f->>'exerciseDone'
      when 'high' then ' >= 6'
      when 'mid' then ' between 4 and 5'
      else ' <= 3' end);
  end if;

  -- Nothing ticked for N days, by somebody who has had them at least that
  -- long: exercises given yesterday are not "nothing for a week".
  if f->>'exerciseSilentDays' ~ '^[0-9]{1,3}$' then
    w := w || format('exists (select 1 from patient_exercises pe where pe.patient_id = p.id and pe.ended_at is null and pe.created_at <= now() - make_interval(days => %s))'
      || ' and not exists (select 1 from patient_exercise_logs l join patient_exercises pe on pe.id = l.patient_exercise_id where pe.patient_id = p.id and l.done_on > current_date - %s)',
      (f->>'exerciseSilentDays')::int, (f->>'exerciseSilentDays')::int);
  end if;

  -- Done, or not, since the last visit they came to. Somebody who never came
  -- is in neither.
  if f->>'exerciseSinceVisit' in ('yes', 'no') then
    w := w || (v_has_exercise || ' and ' || v_last_visit || ' is not null and '
      || case when f->>'exerciseSinceVisit' = 'no' then 'not ' else '' end
      || 'exists (select 1 from patient_exercise_logs l join patient_exercises pe on pe.id = l.patient_exercise_id where pe.patient_id = p.id'
      || format(' and l.done_on >= (%s at time zone %L)::date)', v_last_visit, v_tz));
  end if;

  -- A programme is copied when it is assigned and leaves no mark, so "has the
  -- programme" is "has every exercise in it".
  if nullif(f->>'exerciseProgram', '') is not null then
    w := w || format('exists (select 1 from exercise_program_items i where i.program_id = %L)'
      || ' and not exists (select 1 from exercise_program_items i where i.program_id = %L and not exists'
      || ' (select 1 from patient_exercises pe where pe.patient_id = p.id and pe.exercise_id = i.exercise_id and pe.ended_at is null))',
      (f->>'exerciseProgram')::uuid, (f->>'exerciseProgram')::uuid);
  end if;

  if jsonb_typeof(f->'exerciseRegions') = 'array' and jsonb_array_length(f->'exerciseRegions') > 0 then
    w := w || format('exists (select 1 from patient_exercises pe join exercises e on e.id = pe.exercise_id where pe.patient_id = p.id and pe.ended_at is null and e.region = any (%L::text[]))',
      (select array_agg(x) from jsonb_array_elements_text(f->'exerciseRegions') x));
  end if;

  if f->>'exerciseSchedule' in ('yes', 'no') then
    w := w || (case when f->>'exerciseSchedule' = 'no' then 'not ' else '' end
      || 'exists (select 1 from patient_exercise_schedules s where s.patient_id = p.id and s.ended_at is null)');
  end if;

  if nullif(f->>'exerciseAssignedBy', '') is not null then
    w := w || format('exists (select 1 from patient_exercises pe where pe.patient_id = p.id and pe.ended_at is null and pe.assigned_by = %L)', (f->>'exerciseAssignedBy')::uuid);
  end if;

  -- A search that is only a phone number becomes its digits, the form
  -- phone_search keeps, so "612 34 56 78", "612345678", "+34 612 345 678" and
  -- "(555) 123-4567" all find the number however it was typed or stored.
  -- Longer than nine digits keeps the last nine: that drops a +34 / 0034
  -- prefix, and stays a substring of any longer number stored with one.
  if v_q ~ '^[0-9[:space:]+()./-]+$' and v_q ~ '[0-9]' then
    v_q := regexp_replace(v_q, '[^0-9]', '', 'g');
    if length(v_q) > 9 then
      v_q := right(v_q, 9);
    end if;
  end if;

  -- Every word must match one of the four, as the list's search always has.
  -- LIKE's own wildcards and escape are taken out of what was typed.
  for v_token in
    select regexp_replace(x, '[%_\\,()]', '', 'g') from regexp_split_to_table(v_q, '\s+') x
  loop
    continue when v_token = '';
    v_like := '%' || v_token || '%';
    w := w || format(
      '(p.search_name ilike %L or p.email ilike %L or p.national_id ilike %L or p.phone_search ilike %L)',
      '%' || unaccent_lower(v_token) || '%', v_like, v_like, v_like
    );
  end loop;

  -- The conditions an automation's "Guardar como segmento" saves
  -- (utils/audienceRules.ts), answered by the one evaluator every count,
  -- send and segment reads, so a segment saved from a send holds exactly the
  -- patients that send counted. Asked once, for the account being read: the
  -- one the cron names, else the clinic's, else each the caller belongs to.
  if jsonb_typeof(f->'rules') = 'object' then
    v_rules_account := coalesce(
      nullif(current_setting('quiroflow.matching_account', true), '')::uuid,
      (select c.account_id from clinics c where c.id = coalesce(v_clinic_id, p_clinic_id))
    );
    if v_rules_account is not null then
      w := w || format('p.id in (select r.patient_id from public.audience_rule_ids(%L::uuid, %L::jsonb) r)', v_rules_account, f->'rules');
    else
      w := w || format('p.id in (select r.patient_id from public.my_member_account_ids() a(id) cross join lateral public.audience_rule_ids(a.id, %L::jsonb) r)', f->'rules');
    end if;
  end if;

  -- The account the caller says it is working for (refresh_segment_members,
  -- 20261111191500): without it the 15-minute refresh evaluates every
  -- segment against every clinic's patients. A restatement that leaves this
  -- out undoes that silently -- 20261118122723 did -- so
  -- scripts/check-function-restatements.mjs now refuses one.
  if nullif(current_setting('quiroflow.matching_account', true), '') is not null then
    w := array_prepend(format('p.account_id = %L::uuid', current_setting('quiroflow.matching_account', true)), w);
  end if;

  return query execute 'select p.* from patients p where '
    || coalesce(nullif(array_to_string(w, ' and '), ''), 'true');
end;
$$;
