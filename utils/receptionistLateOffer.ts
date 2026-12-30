// An offer that starts days after the first free time, to somebody who has
// not said when they want to come.
//
// On 30 Dec 2026 a patient wrote "Para pedir una cita" and nothing else, and
// was offered the 12th and 13th of January with three times free in the week
// of the 4th. The prompt already says to offer the earliest; whether it was
// done is a matter of dates, so offer_times checks it.
//
// A plain module (no Nuxt auto-imports, no `~`): the unit tests and the eval
// harness use it as production does.

import { askedTimes, daysNamed, pairLabel, startsWorkAt } from './receptionistAskedTimes'
import { partOfDayOf } from './receptionistHabits'
import type { PartOfDay } from './receptionistFullClaims'
import { weekdaysAsked } from './receptionistReplyChecks'

type Slot = { date: string; time: string }

/** An offer may start this many days after the first free time: tomorrow and the day after are as good as today. */
export const LATE_OFFER_DAYS = 2

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Anything about when: another day than those offered, a week or a month,
// later on, or a time they cannot come. Read widely on purpose: a match only
// leaves the offer as the model made it.
const ABOUT_WHEN = /\b(?:otr[oa]s? (?:dias?|horas?|fechas?|semanas?|momento)|semanas?|mes|meses|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|navidad(?:es)?|reyes|fiestas|vacaciones|despues de|a partir de|mas (?:adelante|tarde)|proxim[oa]s?|siguientes?|pasado manana|no (?:puedo|podre|podria|me (?:va|viene))|cuando (?:pueda|vuelva|acabe|termine)|other (?:day|time)s?|another (?:day|time)|weeks?|months?|later|after|next|can'?t|cannot|january|february|march|april|june|july|august|september|october|november|december)\b/

/** Whether their words say anything about which day or hour they want. A part of the day alone does not count: it narrows the times, not the days. */
export function saysWhen(words: string[], today: string): boolean {
  return words.some((message) => daysNamed(message, today).length > 0 || ABOUT_WHEN.test(fold(message)))
    || weekdaysAsked(words).length > 0
    || askedTimes(words, today).length > 0
    || startsWorkAt(words) !== null
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)

/** The first day of an offer, as YYYY-MM-DD. */
export const firstDayOf = (slots: Slot[]): string => slots.map((slot) => slot.date).sort()[0]!

/**
 * The free times an offer skips, the first of each day and at most four, or
 * none when it starts within LATE_OFFER_DAYS of the first free one. `part`:
 * the part of the day they asked for or usually come in; only those count.
 */
export function earlierTimesSkipped(offered: Slot[], free: Slot[], part: PartOfDay | null): Slot[] {
  if (!offered.length) return []
  const first = firstDayOf(offered)
  const firstOfDay = new Map<string, Slot>()
  for (const slot of [...free].sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))) {
    if (slot.date >= first || (part && partOfDayOf(slot.time) !== part)) continue
    if (!firstOfDay.has(slot.date)) firstOfDay.set(slot.date, { date: slot.date, time: slot.time })
  }
  const earlier = [...firstOfDay.values()]
  if (!earlier.length || daysBetween(earlier[0]!.date, first) <= LATE_OFFER_DAYS) return []
  return earlier.slice(0, 4)
}

/** What offer_times answers, once a reply, when it skips them. */
export function lateOfferRefusal(skipped: Slot[]): string {
  return `Not offered: there are earlier free times, and they have not said which day they want: ${skipped.map((slot) => `${pairLabel(slot)} (${slot.date} ${slot.time})`).join(', ')}. Call offer_times again with the earliest of those, on different days where possible. Only if earlier in this conversation they asked for later days or turned those down, or their care plan puts the next visit later, call it again with the same times as now.`
}
