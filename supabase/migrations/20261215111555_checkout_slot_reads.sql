-- The next visit's free times, in one request.
--
-- The visit window (CalendarCheckoutDialog) proposes the next visit and shows
-- a week of free times. To do it, it read six things, each its own request,
-- every time a visit was opened: the clinic's rooms, the last four weeks of
-- visits in those rooms (the room each practitioner usually takes), and then
-- twice -- the two weeks the proposal searches, then the week shown -- the
-- visits of the practitioners on the tabs or in those rooms, and the rooms'
-- closures. On a two-core database each of those is ~50 ms of mostly fixed
-- overhead, queueing behind everyone else's.
--
-- This answers all of it at once, and the window reads a range wide enough
-- that the week it shows needs no second read. Security invoker: every read is
-- the caller's own, under the same row-level security (two-factor and clinic
-- scope included) as the requests it replaces. Rows come back raw, with the
-- columns those requests selected, and the window's slot logic reads them as
-- it did. One difference: PostgREST capped each request at 1,000 rows, which a
-- busy clinic's four weeks of room history could pass; this does not cap.
--
--   p_clinic_id        the visit's clinic: its rooms, and their history
--   p_practitioner_ids whose visits count as busy
--   p_room_ids         rooms besides the clinic's (the visit's own room)
--   p_from, p_to       the range of visits and closures
--   p_habit_since      the room history from here to now; null skips it
--                      (only the first read of a window asks)
--
-- {
--   rooms:    [{ id, name }]                                   by name
--   habit:    [{ starts_at, ends_at, practitioner_id, room_id }] or null
--   visits:   [{ starts_at, ends_at, practitioner_id, room_id }]
--   closures: [{ starts_at, ends_at, room_id }]
-- }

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
      select jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'ends_at', a.ends_at, 'practitioner_id', a.practitioner_id, 'room_id', a.room_id))
      from appointments a
      where a.status <> 'cancelled'
        and a.deleted_at is null
        and a.ends_at >= p_from
        and a.starts_at <= p_to
        and (a.practitioner_id = any(coalesce(p_practitioner_ids, '{}'::uuid[])) or a.room_id in (select id from rooms))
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

revoke all on function public.checkout_slot_reads(uuid, uuid[], uuid[], timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.checkout_slot_reads(uuid, uuid[], uuid[], timestamptz, timestamptz, timestamptz) to authenticated, service_role;
