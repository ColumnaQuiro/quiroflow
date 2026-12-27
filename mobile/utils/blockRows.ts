import { clinicDateOf, startOfLocalDate, wallClock, wallClockToUtc } from '../../utils/clinicClock'
import { blockAddDays, blockDayDiff } from '../../utils/blockRepeat'

// The times of a block ("Bloquear tiempo") on the CLINIC's clock: what the
// form reads out of a saved one, and the start and end it writes for each day
// a repeated one falls on. The web's dialog (AvailabilityBlockModal) does the
// same on the browser's clock; a phone can be in another zone.
//
// Pure, so the rules are pinned without the app (tests/unit/app-block-rows.test.ts).

/** A block or a band as the agenda reads it. */
export interface EditedBlock {
  id: string
  clinic_id: string | null
  room_id: string | null
  practitioner_id: string | null
  starts_at: string
  ends_at: string
  note: string | null
  color: string | null
  series_id: string | null
  kind?: string | null
  /** A band (calendar_bands), not a block. */
  band?: boolean
}

export interface BlockTimes {
  /** YYYY-MM-DD, the first day. */
  day: string
  /** The last day it covers: the first one, unless it runs over several. */
  endDay: string
  wholeDay: boolean
  /** HH:MM */
  from: string
  to: string
}

const pad = (n: number) => String(n).padStart(2, '0')
const hhmm = (at: Date, timeZone: string) => {
  const { hour, minute } = wallClock(at, timeZone)
  return `${pad(hour)}:${pad(minute)}`
}

/** A saved block as the form's fields. Midnight to midnight is a whole day (or several). */
export function blockTimesOf(row: { starts_at: string; ends_at: string }, timeZone: string): BlockTimes {
  const s = new Date(row.starts_at)
  const e = new Date(row.ends_at)
  const from = hhmm(s, timeZone)
  const to = hhmm(e, timeZone)
  const day = clinicDateOf(s, timeZone)
  const last = clinicDateOf(e, timeZone)
  const wholeDay = from === '00:00' && to === '00:00' && last > day
  return { day, endDay: wholeDay ? blockAddDays(last, -1) : last, wholeDay, from, to }
}

/** Start and end, as ISO times, of the same block falling on `day`. Null while a field is half typed. */
export function blockRangeOn(day: string, times: BlockTimes, timeZone: string): { starts_at: string; ends_at: string } | null {
  const end = blockAddDays(day, Math.max(0, blockDayDiff(times.day, times.endDay)))
  try {
    const s = times.wholeDay ? startOfLocalDate(day, timeZone).getTime() : wallClockToUtc(day, times.from, timeZone)
    const e = times.wholeDay ? startOfLocalDate(blockAddDays(end, 1), timeZone).getTime() : wallClockToUtc(end, times.to, timeZone)
    if (!Number.isFinite(s) || !Number.isFinite(e)) return null
    return { starts_at: new Date(s).toISOString(), ends_at: new Date(e).toISOString() }
  } catch {
    return null
  }
}

/** Every row of a series with the edited times, each on its own day, moved by as many days as this one was. */
export function shiftedSeries(rows: { id: string; starts_at: string }[], original: { starts_at: string }, times: BlockTimes, timeZone: string): { id: string; starts_at: string; ends_at: string }[] {
  const shift = blockDayDiff(clinicDateOf(new Date(original.starts_at), timeZone), times.day)
  return rows.flatMap((r) => {
    const range = blockRangeOn(blockAddDays(clinicDateOf(new Date(r.starts_at), timeZone), shift), times, timeZone)
    return range ? [{ id: r.id, ...range }] : []
  })
}
