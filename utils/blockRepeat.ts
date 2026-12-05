// The days a repeated "Bloquear horario" lands on, PracticeHub-style: daily,
// weekly on the weekdays ticked, or monthly on the same day of the month,
// every N of them, until a date.
//
// A repeated block is stored as one availability_blocks row per occurrence
// sharing a series_id (20261205174245_availability_block_colour_and_series.sql),
// so this only has to say WHICH DAYS. It works on date keys (YYYY-MM-DD), not
// instants: the dialog builds each row's start and end from its day plus the
// typed times, which keeps a 13:00 lunch block at 13:00 across a clock change
// -- the same reason utils/repeatSeries.ts builds dates from wall-clock parts.
//
// Pure, so the rules are pinned without a browser (tests/unit/block-repeat.test.ts).

export type BlockRepeatUnit = 'day' | 'week' | 'month'

export interface BlockRepeatRule {
  unit: BlockRepeatUnit
  /** Every how many units: 1 for "every week", 2 for "every other week". */
  every: number
  /** For `week`: the weekdays it falls on, 0 = Sunday … 6 = Saturday. Empty means the first day's weekday. */
  weekdays?: number[]
  /** Last day it may fall on, YYYY-MM-DD, inclusive. */
  until: string
}

/** A series is cut here, so a mistyped "until 2062" cannot write thousands of rows. */
export const BLOCK_REPEAT_MAX = 366

const pad = (n: number) => String(n).padStart(2, '0')
function keyOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function dateOf(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!m) return null
  // Noon, so no clock change can push it onto a neighbouring day.
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)
  return Number.isNaN(d.getTime()) ? null : d
}
function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

/**
 * Every day the series falls on, the first included, as YYYY-MM-DD, at most
 * BLOCK_REPEAT_MAX of them. The first day is always the one the desk picked,
 * even when it is not one of the ticked weekdays.
 */
export function blockRepeatDays(first: string, rule: BlockRepeatRule): string[] {
  const start = dateOf(first)
  const end = dateOf(rule.until)
  if (!start) return []
  if (!end || end < start) return [first]
  const every = Math.max(1, Math.floor(rule.every) || 1)
  const out: string[] = [first]
  const y = start.getFullYear()
  const mo = start.getMonth()
  const d = start.getDate()

  if (rule.unit === 'day') {
    for (let i = 1; out.length < BLOCK_REPEAT_MAX; i++) {
      const day = new Date(y, mo, d + i * every, 12)
      if (day > end) break
      out.push(keyOf(day))
    }
    return out
  }

  if (rule.unit === 'month') {
    for (let i = 1; out.length < BLOCK_REPEAT_MAX; i++) {
      const month = mo + i * every
      // The 31st falls on the last day of a shorter month, then on the 31st again.
      const day = new Date(y, month, Math.min(d, daysInMonth(y, month)), 12)
      if (day > end) break
      out.push(keyOf(day))
    }
    return out
  }

  // Weekly: walk the weeks (Monday-first, as the calendar draws them) that
  // are "on" -- every Nth from the first day's week -- and take the ticked
  // weekdays in each.
  const weekdays = new Set((rule.weekdays?.length ? rule.weekdays : [start.getDay()]).filter((w) => w >= 0 && w <= 6))
  const mondayOffset = (start.getDay() + 6) % 7
  const firstMonday = new Date(y, mo, d - mondayOffset, 12)
  for (let week = 0; out.length < BLOCK_REPEAT_MAX; week += every) {
    const monday = new Date(firstMonday.getFullYear(), firstMonday.getMonth(), firstMonday.getDate() + week * 7, 12)
    if (monday > end) break
    for (let i = 0; i < 7 && out.length < BLOCK_REPEAT_MAX; i++) {
      const day = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i, 12)
      if (day <= start || day > end) continue
      if (weekdays.has(day.getDay())) out.push(keyOf(day))
    }
  }
  return out
}

/** Whole days between two YYYY-MM-DD keys (b − a), clock changes ignored. */
export function blockDayDiff(a: string, b: string): number {
  const da = dateOf(a)
  const db = dateOf(b)
  if (!da || !db) return 0
  return Math.round((db.getTime() - da.getTime()) / 86_400_000)
}

/** The YYYY-MM-DD `n` days after `key`. */
export function blockAddDays(key: string, n: number): string {
  const d = dateOf(key)
  if (!d) return key
  return keyOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12))
}
