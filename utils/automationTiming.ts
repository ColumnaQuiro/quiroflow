import { DEFAULT_CLINIC_TIMEZONE, wallClockToUtc } from './clinicClock'

// When an automation may act: a rule's quiet hours ("only send between 10:00
// and 20:00, Monday to Saturday") and a segment rule's schedule ("every Monday
// at 9:00"). Both are read in the clinic's own time zone, and both are plain
// functions of a clock so they can be tested without one.

export interface QuietHours {
  /** "HH:MM", inclusive. */
  from: string
  /** "HH:MM", exclusive. A window that wraps midnight is not supported. */
  to: string
  /** ISO weekdays the window applies on: 1 = Monday ... 7 = Sunday (0 also means Sunday). Empty or absent: every day. */
  days?: number[]
}

export interface SegmentSchedule {
  kind: 'once' | 'daily' | 'weekly'
  /** ISO weekday for 'weekly': 1 = Monday ... 7 = Sunday (0 also means Sunday). */
  weekday?: number
  /** "HH:MM" local time the segment is evaluated at ('daily'/'weekly'). */
  time?: string
  /** Not before this instant. For 'once', the moment it runs. */
  starts_at?: string
}

function minutesOf(hhmm: string | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm ?? '').trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

/** The clinic's calendar date, ISO weekday and minutes since midnight at `at`. */
export function localParts(at: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || DEFAULT_CLINIC_TIMEZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  )
  const weekday = ({ Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 } as Record<string, number>)[parts.weekday as string] ?? 1
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday,
    minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute),
  }
}

function addDays(date: string, days: number) {
  const [y, m, d] = date.split('-').map(Number)
  const next = new Date(Date.UTC(y!, m! - 1, d! + days))
  return next.toISOString().slice(0, 10)
}

const isoWeekday = (day: number) => (day === 0 ? 7 : day)

/**
 * The instant the clinic's clock reads `minutes` past midnight on `date`.
 *
 * A wall-clock time, not "local midnight plus `minutes`": on the two days a
 * year the clocks change the day is 23 or 25 hours long, and midnight plus ten
 * hours was 09:00 on 25 Oct 2026 and 11:00 on 29 Mar 2026. A time the clock
 * skips (02:30 on the spring change) lands just after the jump, at 03:30.
 */
function atLocal(date: string, minutes: number, timeZone: string): Date {
  const hhmm = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  return new Date(wallClockToUtc(date, hhmm, timeZone || DEFAULT_CLINIC_TIMEZONE))
}

export function isValidQuietHours(quiet: unknown): quiet is QuietHours {
  if (!quiet || typeof quiet !== 'object') return false
  const q = quiet as QuietHours
  const from = minutesOf(q.from)
  const to = minutesOf(q.to)
  return from !== null && to !== null && from < to
}

/**
 * The first moment at or after `at` when a message may go out under these
 * quiet hours. `at` itself when it is already inside the window, or when
 * there are no (valid) quiet hours at all.
 */
export function nextAllowedSendTime(at: Date, quiet: QuietHours | null | undefined, timeZone: string): Date {
  if (!isValidQuietHours(quiet)) return at
  const from = minutesOf(quiet.from)!
  const to = minutesOf(quiet.to)!
  const days = (quiet.days ?? []).map(isoWeekday)
  const allowedDay = (weekday: number) => days.length === 0 || days.includes(weekday)

  const here = localParts(at, timeZone)
  if (allowedDay(here.weekday) && here.minutes >= from && here.minutes < to) return at

  for (let offset = 0; offset <= 7; offset++) {
    const date = addDays(here.date, offset)
    const weekday = ((here.weekday - 1 + offset) % 7) + 1
    if (!allowedDay(weekday)) continue
    const start = atLocal(date, from, timeZone)
    if (start.getTime() > at.getTime()) return start
  }
  return at
}

/**
 * The most recent moment the schedule was due at or before `now`, or null if
 * it has never been due. 'once' is due at starts_at (or straight away).
 */
export function lastScheduledOccurrence(schedule: SegmentSchedule | null | undefined, now: Date, timeZone: string, createdAt: Date): Date | null {
  if (!schedule) return null
  const startsAt = schedule.starts_at ? new Date(schedule.starts_at) : null
  if (startsAt && Number.isNaN(startsAt.getTime())) return null

  if (schedule.kind === 'once') {
    const at = startsAt ?? createdAt
    return at.getTime() <= now.getTime() ? at : null
  }

  const time = minutesOf(schedule.time) ?? 9 * 60
  const here = localParts(now, timeZone)
  for (let back = 0; back <= 7; back++) {
    const date = addDays(here.date, -back)
    const weekday = ((here.weekday - 1 - back + 7 * 2) % 7) + 1
    if (schedule.kind === 'weekly' && weekday !== isoWeekday(schedule.weekday ?? 1)) continue
    const at = atLocal(date, time, timeZone)
    if (at.getTime() > now.getTime()) continue
    if (startsAt && at.getTime() < startsAt.getTime()) return null
    return at
  }
  return null
}

/**
 * Whether a segment rule should be evaluated now: its latest occurrence has
 * come, and it has not run since. A rule never evaluates for an occurrence
 * from before it was created -- a daily 9:00 rule saved at 15:00 first runs
 * tomorrow, not the moment it is saved.
 */
/**
 * Whether a capped segment (segment.daily_limit) gets another go today: it
 * ran on an earlier clinic day, and today's clock has passed the schedule's
 * time (any time, for a one-off). The engine asks this only when that earlier
 * run filled its cap -- a day that enrolled fewer than the cap found nobody
 * else, so there is nothing to carry over until the next occurrence.
 *
 * The clinic's calendar day, not 24 hours: a run at 10:05 on Monday is due
 * again at 10:00 on Tuesday, not at 10:05.
 */
export function segmentCarryOverDue(schedule: SegmentSchedule | null | undefined, lastRunAt: Date | null, now: Date, timeZone: string): boolean {
  if (!schedule || !lastRunAt) return false
  const last = localParts(lastRunAt, timeZone)
  const here = localParts(now, timeZone)
  if (here.date <= last.date) return false
  if (schedule.kind === 'once') return true
  return here.minutes >= (minutesOf(schedule.time) ?? 9 * 60)
}

/** A segment's daily cap as a whole number, or null when it has none. */
export function segmentDailyLimit(segment: { daily_limit?: unknown } | null | undefined): number | null {
  const n = Math.floor(Number(segment?.daily_limit))
  return Number.isFinite(n) && n > 0 ? n : null
}

export function segmentIsDue(schedule: SegmentSchedule | null | undefined, lastRunAt: Date | null, createdAt: Date, now: Date, timeZone: string): boolean {
  if (!schedule) return false
  if (schedule.kind === 'once') {
    if (lastRunAt) return false
    return lastScheduledOccurrence(schedule, now, timeZone, createdAt) !== null
  }
  const occurrence = lastScheduledOccurrence(schedule, now, timeZone, createdAt)
  if (!occurrence) return false
  const since = lastRunAt ?? createdAt
  return occurrence.getTime() > since.getTime()
}

// ------------------------------------------------------------------ waits counted back from the visit

/**
 * A `delay` step that waits until some time BEFORE the visit the run is about
 * ("1 day before the appointment"), rather than for a while from now. Kept on
 * the delay step's config as `before_visit_minutes`; without it the step is
 * the ordinary "wait N minutes".
 *
 * `if_passed` is what happens when that moment is already behind us when the
 * run gets there -- somebody booked on Thursday for Friday reaches "1 week
 * before" late. 'skip' (the default) leaves out the messages up to the next
 * wait, so nobody is told "your visit is in a week" the day before it;
 * 'continue' carries straight on. Once the visit itself has started, the
 * messages are left out either way.
 */
export type VisitWaitPassed = 'skip' | 'continue'

export function isVisitWait(config: Record<string, unknown> | null | undefined): boolean {
  const v = config?.before_visit_minutes
  return v !== undefined && v !== null && v !== ''
}

export function visitWaitIfPassed(config: Record<string, unknown> | null | undefined): VisitWaitPassed {
  return config?.if_passed === 'continue' ? 'continue' : 'skip'
}

/**
 * How often a run parked on a visit wait looks at the visit again. A visit
 * can be moved while the run waits, earlier or later, so the run never sleeps
 * past this; waking only to park again costs one claim and nothing else.
 */
export const VISIT_WAIT_RECHECK_MINUTES = 6 * 60

export type VisitWaitPlan =
  | { kind: 'wait'; until: Date; parkUntil: Date }
  | { kind: 'passed'; reason: 'no_visit' | 'passed' | 'started'; skip: boolean }

/**
 * Where a visit wait stands at `now`: still ahead (wait until `until`, but
 * look again no later than `parkUntil`), or behind us -- and then whether the
 * messages after it are left out.
 */
export function visitWaitPlan(config: Record<string, unknown> | null | undefined, startsAt: string | null | undefined, now: Date): VisitWaitPlan {
  const visit = startsAt ? new Date(startsAt).getTime() : Number.NaN
  const skip = visitWaitIfPassed(config) === 'skip'
  if (!Number.isFinite(visit)) return { kind: 'passed', reason: 'no_visit', skip }
  if (visit <= now.getTime()) return { kind: 'passed', reason: 'started', skip: true }
  const before = Math.max(0, Math.round(Number(config?.before_visit_minutes) || 0))
  const until = new Date(visit - before * 60_000)
  if (until.getTime() <= now.getTime()) return { kind: 'passed', reason: 'passed', skip }
  const recheck = new Date(now.getTime() + VISIT_WAIT_RECHECK_MINUTES * 60_000)
  return { kind: 'wait', until, parkUntil: until.getTime() < recheck.getTime() ? until : recheck }
}
