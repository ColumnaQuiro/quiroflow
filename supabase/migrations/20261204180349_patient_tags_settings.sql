-- Settings > Tags: every tag a clinic's patients carry, with how many carry
-- it, and renaming, merging and deleting them.
--
-- Tags are free text in patients.tags (text[]); there is no table of them, so
-- "the clinic's tags" is whatever its patients carry right now. Imports
-- (PracticeHub, Quirocitas, QuiroHiro) bring hundreds, often the same tag
-- spelt three ways, and the only way to tidy them was one patient at a time.
--
-- Both functions are SECURITY INVOKER on purpose. The rewrite is a single
-- UPDATE of patients, so everything that already guards a tag change applies
-- to it unchanged, row by row:
--   - the patients RLS policies (who can edit which patient, two-factor),
--   - patient_tag_removal_needs_permission (patients_tags_remove: a rename,
--     a merge and a delete all take the old tag off),
--   - read_only_while_unpaid,
--   - trg_audit_patients, which writes one audit_logs row per patient with
--     its tags before and after, attributed to the caller.
--
-- It does not raise patient.tag_added / patient.tag_removed: those are fired
-- by the app for a change made to one patient, and a clean-up of the tag list
-- is not a reason to start "is given a tag" automations for everyone who had
-- the old spelling.

create or replace function public.account_patient_tags(p_account_id uuid)
returns table (tag text, patient_count bigint)
language sql
stable
security invoker
set search_path = ''
as $function$
  select t, count(*)
  from public.patients p, unnest(p.tags) t
  where p.account_id = p_account_id
    and t <> ''
  group by t
  order by count(*) desc, t
$function$;

revoke all on function public.account_patient_tags(uuid) from public, anon;
grant execute on function public.account_patient_tags(uuid) to authenticated, service_role;

-- Replaces the tags in p_tags with p_into on every patient that has any of
-- them, keeping each patient's other tags and their order, and never leaving
-- the same tag twice:
--   rename:  p_tags = {old},       p_into = new
--   merge:   p_tags = {a, b, ...}, p_into = the one they become
--   delete:  p_tags = {a, b, ...}, p_into = null
-- Tags are matched exactly, as the list shows them: "VIP" and "vip" are two
-- rows there, and merging them is what this is for.
--
-- On a rename or merge, saved segments filtering by an old tag are pointed at
-- the new one, so "VIP patients" does not quietly become empty. A delete
-- leaves them alone: dropping the tag from a segment's filter would widen it
-- to patients it never meant, while leaving it matches nobody, which is true.
--
-- Returns how many patients changed.
create or replace function public.rewrite_patient_tags(p_account_id uuid, p_tags text[], p_into text default null)
returns integer
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_from text[];
  v_into text := nullif(btrim(coalesce(p_into, '')), '');
  v_count integer;
begin
  select coalesce(array_agg(distinct x), '{}') into v_from
  from unnest(coalesce(p_tags, '{}')) x
  where x is not null and x <> '';
  if cardinality(v_from) = 0 then
    raise exception 'Which tags?';
  end if;
  if p_into is not null and v_into is null then
    raise exception 'A tag needs a name';
  end if;
  if (select auth.uid()) is not null
     and not (public.has_permission(p_account_id, 'settings_access') and public.has_permission(p_account_id, 'clinic_config')) then
    raise exception 'Your role cannot manage tags' using errcode = '42501';
  end if;

  with changed as (
    update public.patients p
    set tags = array(
      select s.x
      from (
        select case when u.t = any(v_from) then v_into else u.t end as x, min(u.ord) as o
        from unnest(p.tags) with ordinality as u(t, ord)
        where not (u.t = any(v_from) and v_into is null)
        group by 1
      ) s
      order by s.o
    )
    where p.account_id = p_account_id
      and p.tags && v_from
    returning 1
  )
  select count(*)::integer into v_count from changed;

  if v_into is not null then
    update public.patient_segments s
    set filters = jsonb_set(
          s.filters,
          '{tags}',
          (
            select coalesce(jsonb_agg(d.x order by d.x), '[]'::jsonb)
            from (
              select distinct case when e = any(v_from) then v_into else e end as x
              from jsonb_array_elements_text(s.filters->'tags') e
            ) d
          )
        ),
        updated_at = now()
    where s.account_id = p_account_id
      and jsonb_typeof(s.filters->'tags') = 'array'
      and s.filters->'tags' ?| v_from;
  end if;

  return v_count;
end;
$function$;

revoke all on function public.rewrite_patient_tags(uuid, text[], text) from public, anon;
grant execute on function public.rewrite_patient_tags(uuid, text[], text) to authenticated, service_role;
