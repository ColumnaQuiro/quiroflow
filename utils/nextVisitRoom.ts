// Which room a next visit booked from the checkout goes in (14 Dec 2026,
// canvas CtDChVYB…, «Sala de la próxima cita», option B).
//
// It used to take today's visit's room whoever it was with, so a visit with
// another practitioner landed in a room they do not work in, and a time when
// today's room was taken was never offered. Now each ticked time says its
// room, which the desk can change, and a time is offered when the
// practitioner is free and SOME room is.
//
// The room, first free of:
//   1. today's room, when the next visit is with today's practitioner;
//   2. the room the practitioner is working in that day (their nearest visit);
//   3. the room they use most in what was read;
//   4. any free room, in the clinic's order.
// None free: no room ("Sin asignar"), never a room already taken.
//
// Imports nothing by value: the staff app auto-imports root utils too.

/** A booking or a room's closure: `who` its practitioner (null for a closure), `room` its room. */
export interface RoomBusyRow {
  start: number
  end: number
  who: string | null
  room: string | null
}

export type NextVisitRoomReason = 'today' | 'theirs' | 'free' | 'none'

export interface NextVisitRoomChoice {
  roomId: string | null
  reason: NextVisitRoomReason
  /** The room it would have taken (today's or theirs), taken at that time. */
  takenRoomId: string | null
  /** Every room free at that time, in the clinic's order. */
  freeRoomIds: string[]
}

const overlaps = (r: { start: number; end: number }, start: number, end: number) => r.start < end && r.end > start

/** The rooms (ids, in the clinic's order) with nothing in them between `start` and `end`. */
export function roomsFreeBetween(roomIds: string[], rows: RoomBusyRow[], start: number, end: number): string[] {
  return roomIds.filter((id) => !rows.some((r) => r.room === id && overlaps(r, start, end)))
}

/**
 * When every room is taken at once, as busy ranges: added to a
 * practitioner's own, so a time with no room left is not offered. No rooms
 * at all: nothing (the clinic does not use rooms).
 */
export function everyRoomTaken(roomIds: string[], rows: RoomBusyRow[]): { start: number; end: number }[] {
  if (!roomIds.length) return []
  let common: { start: number; end: number }[] | null = null
  for (const id of roomIds) {
    const mine = mergeRanges(rows.filter((r) => r.room === id))
    common = common === null ? mine : intersectRanges(common, mine)
    if (!common.length) return []
  }
  return common ?? []
}

function mergeRanges(rows: { start: number; end: number }[]): { start: number; end: number }[] {
  const sorted = rows.map((r) => ({ start: r.start, end: r.end })).sort((a, b) => a.start - b.start)
  const out: { start: number; end: number }[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end)
    else out.push(r)
  }
  return out
}

function intersectRanges(a: { start: number; end: number }[], b: { start: number; end: number }[]): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i]!.start, b[j]!.start)
    const end = Math.min(a[i]!.end, b[j]!.end)
    if (start < end) out.push({ start, end })
    if (a[i]!.end < b[j]!.end) i++
    else j++
  }
  return out
}

/**
 * The room for a next visit from `start` to `end` with `who`. `dayOf` names
 * a moment's day in the clinic's zone, to find the room they work in that
 * day. `rows` is what was read around it: bookings with their practitioner
 * and room, and rooms' closures.
 */
export function nextVisitRoom(o: {
  roomIds: string[]
  rows: RoomBusyRow[]
  start: number
  end: number
  who: string | null
  todayWho: string | null
  todayRoomId: string | null
  dayOf: (ms: number) => string
}): NextVisitRoomChoice {
  const free = roomsFreeBetween(o.roomIds, o.rows, o.start, o.end)
  const known = new Set(o.roomIds)
  const theirs = o.who ? o.rows.filter((r) => r.who === o.who && !!r.room && known.has(r.room)) : []
  const day = o.dayOf(o.start)
  const thatDay = theirs
    .filter((r) => o.dayOf(r.start) === day)
    .sort((x, y) => Math.abs(x.start - o.start) - Math.abs(y.start - o.start))[0]?.room ?? null
  const counts = new Map<string, number>()
  for (const r of theirs) counts.set(r.room!, (counts.get(r.room!) ?? 0) + 1)
  const most = [...counts.entries()].sort((x, y) => y[1] - x[1] || o.roomIds.indexOf(x[0]) - o.roomIds.indexOf(y[0]))[0]?.[0] ?? null

  const today = o.who && o.who === o.todayWho && o.todayRoomId && known.has(o.todayRoomId) ? o.todayRoomId : null
  const wanted: { id: string; reason: NextVisitRoomReason }[] = []
  for (const [id, reason] of [[today, 'today'], [thatDay, 'theirs'], [most, 'theirs']] as const) {
    if (id && !wanted.some((w) => w.id === id)) wanted.push({ id, reason })
  }
  const hit = wanted.find((w) => free.includes(w.id))
  if (hit) return { roomId: hit.id, reason: hit.reason, takenRoomId: null, freeRoomIds: free }
  const takenRoomId = wanted[0]?.id ?? null
  if (free.length) return { roomId: free[0]!, reason: 'free', takenRoomId, freeRoomIds: free }
  return { roomId: null, reason: 'none', takenRoomId, freeRoomIds: free }
}
