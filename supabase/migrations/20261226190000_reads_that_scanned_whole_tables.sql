-- Three reads that walked a whole table, every clinic's rows included, to
-- answer about one clinic. Measured in production on 26 Dec 2026. What each
-- one returns does not change.

-- ----------------------------------------------------- invoice_line_items
-- A line is readable when its invoice is. The policy said so by listing every
-- invoice the caller can read, and because my_accessible_invoice_ids() joined
-- its two conditions with an OR, the list was made by reading all 163,000
-- invoices of every clinic: ~40 ms, twice per patient_ledger, 70% of its time.
--
-- 1. Someone who sees every patient of the account needs no list: the line
--    carries the account. (A line's account is its invoice's: the write
--    policies below hold that, and no row in production differs.)
alter policy "staff select invoice_line_items" on public.invoice_line_items
using (
  account_id in (select public.my_member_account_ids())
  and (
    account_id in (select public.my_all_patient_scope_accounts())
    or invoice_id in (select public.my_accessible_invoice_ids())
  )
);

-- 2. The write policy was FOR ALL, so every read evaluated it as well. It adds
--    nothing to a read (an editable invoice is a readable one), so it is now
--    one policy per write, with the condition it had.
drop policy if exists "staff write invoice_line_items" on public.invoice_line_items;
drop policy if exists "staff insert invoice_line_items" on public.invoice_line_items;
create policy "staff insert invoice_line_items" on public.invoice_line_items
  for insert
  with check (
    account_id in (select public.my_member_account_ids())
    and invoice_id in (select public.my_editable_invoice_ids())
  );
drop policy if exists "staff update invoice_line_items" on public.invoice_line_items;
create policy "staff update invoice_line_items" on public.invoice_line_items
  for update
  using (
    account_id in (select public.my_member_account_ids())
    and invoice_id in (select public.my_editable_invoice_ids())
  )
  with check (
    account_id in (select public.my_member_account_ids())
    and invoice_id in (select public.my_editable_invoice_ids())
  );
drop policy if exists "staff delete invoice_line_items" on public.invoice_line_items;
create policy "staff delete invoice_line_items" on public.invoice_line_items
  for delete
  using (
    account_id in (select public.my_member_account_ids())
    and invoice_id in (select public.my_editable_invoice_ids())
  );

-- 3. Where the lists are still made, they start from the caller's accounts
--    (invoices_account_id_idx) instead of from every invoice. Both conditions
--    below only ever name accounts the caller is a member of, so the first
--    line removes nothing.
create or replace function public.my_accessible_invoice_ids()
returns setof uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
  select i.id
  from invoices i
  where i.account_id = any (array(select my_member_account_ids()))
    and (
          i.account_id in (select my_all_patient_scope_accounts())
          or (i.account_id, i.patient_id) in (select * from my_own_patient_access())
        );
$function$;

create or replace function public.my_editable_invoice_ids()
returns setof uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
  select i.id
  from invoices i
  where i.account_id = any (array(select my_member_account_ids()))
    and (
          i.account_id in (select my_all_patient_scope_accounts())
          or (i.account_id, i.patient_id) in (select * from my_own_patient_access())
        )
    and (
          i.account_id in (select my_permitted_accounts('financials_edit_all'))
          or (
               i.account_id in (select my_permitted_accounts('financials_edit_same_day_only'))
               and i.created_at::date = current_date
             )
        );
$function$;

-- ----------------------------------------------------- checkout_slot_reads
-- The visit window's free times. "For these practitioners OR in these rooms"
-- cannot use an index, so it read all 378,000 appointments: 117 ms, now 9.
-- Each half is its own indexed read. A visit counts when it ends after
-- p_from; the indexes are by start, hence the week's margin (the longest visit
-- there is lasts two and a half hours).
drop index if exists public.appointments_room_id_idx;
create index if not exists appointments_room_starts_at_idx on public.appointments (room_id, starts_at) where room_id is not null;

create or replace function public.checkout_slot_reads(
  p_clinic_id uuid,
  p_practitioner_ids uuid[],
  p_room_ids uuid[],
  p_from timestamptz,
  p_to timestamptz,
  p_habit_since timestamptz default null
)
returns jsonb
language sql
stable
security invoker
set search_path to 'public'
as $function$
  with clinic_rooms as (
    select r.id, r.name
    from calendar_resources r
    where r.clinic_id = p_clinic_id
  ),
  -- Every room a time can be taken in: the clinic's, and the visit's own.
  rooms as (
    select id from clinic_rooms
    union
    select unnest(coalesce(p_room_ids, '{}'::uuid[]))
  ),
  -- By id, so a visit that is both theirs and in one of the rooms counts once.
  booked as (
    select a.id, a.starts_at, a.ends_at, a.practitioner_id, a.room_id
    from appointments a
    where a.practitioner_id = any(coalesce(p_practitioner_ids, '{}'::uuid[]))
      and a.starts_at >= p_from - interval '7 days'
      and a.starts_at <= p_to
      and a.ends_at >= p_from
      and a.status <> 'cancelled'
      and a.deleted_at is null
    union
    select a.id, a.starts_at, a.ends_at, a.practitioner_id, a.room_id
    from appointments a
    where a.room_id = any(array(select id from rooms))
      and a.starts_at >= p_from - interval '7 days'
      and a.starts_at <= p_to
      and a.ends_at >= p_from
      and a.status <> 'cancelled'
      and a.deleted_at is null
  )
  select jsonb_build_object(
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.name)
      from clinic_rooms r
    ), '[]'::jsonb),
    -- The last weeks' visits in a room here: which room each practitioner uses.
    'habit', case when p_habit_since is null or p_clinic_id is null then null else coalesce((
      select jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'ends_at', a.ends_at, 'practitioner_id', a.practitioner_id, 'room_id', a.room_id))
      from appointments a
      where a.clinic_id = p_clinic_id
        and a.status <> 'cancelled'
        and a.deleted_at is null
        and a.room_id is not null
        and a.starts_at >= p_habit_since
        and a.starts_at <= now()
    ), '[]'::jsonb) end,
    -- What is booked in the range for these practitioners, or in these rooms.
    'visits', coalesce((
      select jsonb_agg(jsonb_build_object('starts_at', b.starts_at, 'ends_at', b.ends_at, 'practitioner_id', b.practitioner_id, 'room_id', b.room_id))
      from booked b
    ), '[]'::jsonb),
    -- A room closed for the afternoon is taken, whoever would see the patient.
    'closures', coalesce((
      select jsonb_agg(jsonb_build_object('starts_at', b.starts_at, 'ends_at', b.ends_at, 'room_id', b.room_id))
      from availability_blocks b
      where b.practitioner_id is null
        and b.room_id in (select id from rooms)
        and b.starts_at < p_to
        and b.ends_at > p_from
    ), '[]'::jsonb)
  );
$function$;

-- --------------------------------------------- unlinked_practitioner_names
-- Settings > Team: the practitioners an import left as a name only, with how
-- many appointments each has. The page downloaded every one of those
-- appointments, a thousand at a time, to count them: 72 requests one after
-- another at one clinic. Security invoker, so it counts what the caller can
-- read, as before; the account is named so that the partial index
-- appointments_unlinked_practitioner_name_idx serves it.
create or replace function public.unlinked_practitioner_names()
returns table (name text, count bigint)
language sql
stable
security invoker
set search_path to 'public'
as $function$
  select a.practitioner_name, count(*)
  from appointments a
  where a.account_id = any (array(select my_member_account_ids()))
    and a.practitioner_id is null
    and a.practitioner_name is not null
    and a.deleted_at is null
  group by a.practitioner_name
  order by count(*) desc, a.practitioner_name;
$function$;

revoke all on function public.unlinked_practitioner_names() from public, anon;
grant execute on function public.unlinked_practitioner_names() to authenticated, service_role;
