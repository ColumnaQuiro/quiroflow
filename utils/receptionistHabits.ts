// What a patient's own diary says about the times the receptionist offers
// them, and what they ask about prices, read in code rather than left to a
// line in the prompt:
//
//   - A move stays in its own week. Someone on a care plan with a visit on
//     Wednesday this week and another next Wednesday, who cannot make this
//     one and turns down Thursday, used to be offered next week -- a second
//     visit in a week that already has one. What they are asked instead is
//     whether they would rather keep next week's and skip this one.
//   - The part of the day they usually come. Someone who always comes in the
//     morning is offered mornings first, at any hour of the morning.
//   - Bono prices only when they ask about bonos. Asked what a visit costs,
//     the answer is the visit's price, and at most that there are bonos too.
//
// A plain module (no Nuxt auto-imports, no `~`): the unit tests and the eval
// harness use it as production does.

import { pairLabel } from './receptionistAskedTimes'
import type { PartOfDay } from './receptionistFullClaims'

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

const label = (stamp: string) => pairLabel({ date: stamp.slice(0, 10), time: stamp.slice(11, 16) })

// --- A move stays in its own week ------------------------------------------

/** The Monday of the week a date (YYYY-MM-DD) falls in. */
export function weekStartOf(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

/**
 * Their other visits ("YYYY-MM-DD HH:MM" on the clinic's clock) in a week
 * other than that of the visit being moved, soonest first. A time in the
 * week of one of these is not offered for the move: the week already has its
 * visit. Their other visits in the moved one's own week do not count -- on
 * two visits a week, Wednesday moves to Friday with Monday's still there.
 */
export function visitsInOtherWeeks(stamps: string[], moving: string): string[] {
  const own = weekStartOf(moving.slice(0, 10))
  return stamps.filter((stamp) => stamp !== moving && weekStartOf(stamp.slice(0, 10)) !== own).sort()
}

/** The first of `visits` in the same week as `date`, or null. */
export function visitInWeekOf(date: string, visits: string[]): string | null {
  const week = weekStartOf(date)
  return visits.find((stamp) => weekStartOf(stamp.slice(0, 10)) === week) ?? null
}

/**
 * Which of their visits to suggest keeping instead of the one being moved:
 * of those in the weeks just refused, the first after it, else the last
 * before it.
 */
export function visitToKeep(moving: string, inRefusedWeeks: string[]): string | null {
  const sorted = [...new Set(inRefusedWeeks)].sort()
  return sorted.find((stamp) => stamp > moving) ?? sorted[sorted.length - 1] ?? null
}

/** What offer_times answers when every time asked falls in a week that already has a visit of theirs. */
export function bookedWeekRefusal(moving: string, keep: string): string {
  return [
    `Not offered: they already have a visit in the week of these times (${label(keep)}), and a move stays in the week of the visit being moved (${label(moving)}). Never offer a time in a week where they already have another visit.`,
    `Offer times left in the week of ${label(moving)} if any suit them. If none does -- nothing free that week, or they have said that week does not work -- do not look in other weeks: ask whether, if they cannot this week, they would rather keep their visit on ${label(keep)} that they already have ("Si esta semana no puedes, ¿prefieres quedarte con la del …, que ya la tienes?", with that day and time in words).`,
    `If they say yes, cancel the one on ${moving} with cancel_appointment and offer nothing more.`,
  ].join(' ')
}

/** Appended when only some of the times were dropped for being in such a week. */
export function bookedWeekDroppedNote(dropped: { date: string; time: string }[]): string {
  return dropped.length
    ? ` Not offered, because they already have another visit that week and a move stays in its own week: ${dropped.map((slot) => `${slot.date} ${slot.time}`).join(', ')}. Do not name ${dropped.length === 1 ? 'it' : 'them'}.`
    : ''
}

/** The line find_free_times adds when the times are for a move and they have visits in other weeks. */
export function bookedWeeksNote(moving: string, others: string[]): string {
  if (!others.length) return ''
  return `They are moving their visit on ${label(moving)}. Their other visits: ${others.map(label).join('; ')}. A move stays in the week of the visit being moved: never offer a time in a week where they already have one of these. If nothing in the week of ${label(moving)} suits them, ask whether they would rather keep their next visit and skip this one, instead of offering times in another week.`
}

/** The rule in the prompt, under "Moving a visit they already have". */
export const MOVE_STAYS_IN_ITS_WEEK = 'A move stays in the week of the visit being moved: never offer a time in a week where they already have another visit (with a visit every week, next week already has its own). If nothing in that week suits them, do not offer other weeks: ask whether they would rather keep their next visit, which they already have, and skip this one ("Si esta semana no puedes, ¿prefieres quedarte con la del miércoles 27 a las 10:00, que ya la tienes?"). If they say yes, cancel this one with cancel_appointment and offer nothing more. This is only about a week that already has a visit of theirs, and only about times you choose: a day they name themselves ("el 29 o el 30") is always looked up with find_free_times and offered if it is free. Never refuse a day because of the week it falls in.'

// --- The part of the day they usually come ---------------------------------

/** Where the afternoon starts (minutes after midnight): clinics split their day around lunch. */
export const AFTERNOON_FROM_MINUTES = 14 * 60

export function partOfDayOf(time: string): PartOfDay {
  const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
  return minutes >= AFTERNOON_FROM_MINUTES ? 'afternoon' : 'morning'
}

/** How many of their latest visits are read, and how many it takes to say anything. */
export const USUAL_PART_VISITS = 10
export const USUAL_PART_MIN_VISITS = 3
/** The share of those visits that must fall in one part of the day. */
export const USUAL_PART_SHARE = 0.75

/**
 * The part of the day they usually come, from their latest visits
 * ("YYYY-MM-DD HH:MM" on the clinic's clock, newest first; those still
 * booked count as much as those they came to), or null when there are too
 * few or they come at either.
 */
export function usualPartOfDay(stamps: string[]): PartOfDay | null {
  const latest = stamps.slice(0, USUAL_PART_VISITS)
  if (latest.length < USUAL_PART_MIN_VISITS) return null
  const mornings = latest.filter((stamp) => partOfDayOf(stamp.slice(11, 16)) === 'morning').length
  if (mornings / latest.length >= USUAL_PART_SHARE) return 'morning'
  if ((latest.length - mornings) / latest.length >= USUAL_PART_SHARE) return 'afternoon'
  return null
}

/** The part of the day their own words ask for, or null: "por la tarde", "mejor mañanas", "in the morning". */
export function asksPartOfDay(words: string[]): PartOfDay | null {
  const s = fold(words.join(' \n '))
  const afternoon = /\b(?:por|de|a)\s+la\s+tarde\b|\btardes\b|\bafternoons?\b|\bevenings?\b|\bdespues\s+de\s+(?:comer|trabajar)\b/.test(s)
  const morning = /\b(?:por|de)\s+la\s+manana\b|\bmananas\b|\ba\s+primera\s+hora\b|\bmornings?\b/.test(s)
  if (afternoon && !morning) return 'afternoon'
  if (morning && !afternoon) return 'morning'
  return null
}

// Prompt words, not interface strings: `name` is what the model is told,
// `spoken` the Spanish it may say.
const PART_WORDS: Record<PartOfDay, { name: string; spoken: string; hours: string }> = {
  morning: { name: 'morning', spoken: 'por la mañana', hours: 'before 14:00' },
  afternoon: { name: 'afternoon', spoken: 'por la tarde', hours: 'from 14:00' },
}
const other = (part: PartOfDay): PartOfDay => (part === 'morning' ? 'afternoon' : 'morning')

/** The prompt's section for it. */
export function usualPartOfDaySection(part: PartOfDay): string {
  const it = PART_WORDS[part]
  const not = PART_WORDS[other(part)]
  return `# When they usually come\nNearly all their visits are in the ${it.name} (${it.hours}). Whenever you offer times -- a new visit or moving one -- offer ${it.name} times, at any hour of the ${it.name}, not only the hour they usually come. Offer the ${not.name} only when no ${it.name} time in the next days suits them, or when they ask for it, and then say so ("${it.spoken} no me queda nada hasta el jueves; ¿te iría bien ${not.spoken}?").`
}

/** What offer_times answers, once, when every time asked is in the other part of the day. */
export function partOfDayRefusal(part: PartOfDay): string {
  const it = PART_WORDS[part].name
  return `Not offered: they nearly always come in the ${it} (${PART_WORDS[part].hours}), and none of these times is. Look in the Booking list or with find_free_times for ${it} times in the coming days and offer those, at any hour of the ${it}. Only if there is none that suits them, call offer_times again with these and say there is nothing in the ${it}.`
}

// --- Bono prices only when they ask about bonos ----------------------------

/** Whether their own words ask about bonos: "¿tenéis bonos?", "el paquete de 10", "si cojo varias sesiones". */
export function asksAboutBonos(words: string[]): boolean {
  const s = fold(words.join(' \n '))
  return /\bbonos?\b|\bpaquetes?\b|\bpacks?\b|\bpackages?\b|\btarifa\s+plana\b|\bvarias\s+sesiones\b|\b\d+\s+sesiones\b|\bdescuentos?\b|\bmas\s+barat[oa]\b|\bsale\s+mejor\b|\bplazos\b/.test(s)
}
