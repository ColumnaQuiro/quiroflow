// "Nothing free" checked against the free times the receptionist was given.
//
// On 24 Nov 2026 a patient asked for a morning visit and Alba answered "Por
// la mañana no tenemos huecos en las próximas dos semanas" -- and, asked
// again, "ningún hueco antes del martes 15 de diciembre". Thursday 26 Nov
// from 12:00 to 13:00 was free with Natacha, a whole first visit, and it was
// in the list of free times the prompt gave her. Making her look the days up
// again would not have helped: find_free_times returns the same list. What
// does is reading her sentence back against that list in code: a reply that
// calls a day, a week or a part of the day full while the list has a time in
// it goes back once with those times named (receptionistModel.ts).
//
// Only a claim that can be checked is read: one naming the dates it covers
// ("hasta el 14 de diciembre", "en las próximas dos semanas", "el lunes 30")
// and not naming a chiropractor or a clock time, since the lists merge the
// team's times and a sentence with a time in it is usually offering one. A
// claim is contradicted only when every list (one per kind of visit) has a
// time in it: "no morning for a first visit" is not refuted by a free
// fifteen-minute adjustment.

import { shiftDate } from '~/utils/automationTriggerMatch'

/** The free times one list of the model's covered: the prompt's, or one find_free_times answer. */
export interface FreeTimesSource {
  /** First clinic date covered, YYYY-MM-DD. */
  from: string
  /** Last clinic date covered, YYYY-MM-DD. */
  to: string
  /** One per kind of visit: its days with free starts ("09:30"), and where the list was cut short. */
  groups: { days: { date: string; times: string[] }[]; truncatedAfter: string | null }[]
  /** Narrowed to one chiropractor or to someone else in the family (find_free_times' chiropractor / for_name). */
  scoped?: boolean
}

export type PartOfDay = 'morning' | 'afternoon'

export interface NoFreeTimeClaim {
  /** The sentence as written, for the note. */
  sentence: string
  part: PartOfDay | null
  /** First and last clinic dates the claim covers. */
  from: string
  to: string
}

/** Morning ends here: "por la mañana" at a clinic open 9:00-14:00. */
const AFTERNOON_FROM = '14:00'

const MONTHS: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
}
const WEEKDAY = '(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)'
const MONTH = `(${Object.keys(MONTHS).join('|')})`
const COUNTS: Record<string, number> = { una: 1, un: 1, '1': 1, dos: 2, '2': 2, tres: 3, '3': 3, cuatro: 4, '4': 4 }

// "no tenemos huecos", "no me queda nada", "no hay ninguna hora", "está completo", "sin huecos".
const NOTHING_FREE = new RegExp(
  [
    `\\bno (?:nos |me |te )?(?:tenemos|tengo|hay|queda|quedan|encuentro|veo)\\b[^.!?\\n]{0,60}?\\b(?:huecos?|horas?|nada|sitio|disponibilidad|citas? libres?)\\b`,
    `\\b(?:esta|estamos|estan) (?:completos?|completas?|llenos?|llenas?)\\b`,
    `\\bsin huecos?\\b`,
  ].join('|'),
)
// "Huecos de mañana" / "horas de tarde" (30 Nov 2026) are parts of the day too.
const MORNING = /\b(?:por|de) la manana\b|\b(?:las )?mananas\b|\ba primera hora\b|\b(?:huecos?|horas?|citas?) de manana\b/
const AFTERNOON = /\b(?:por|de) la tarde\b|\b(?:las )?tardes\b|\ba ultima hora\b|\b(?:huecos?|horas?|citas?) de tarde\b/
const CLOCK = /\b\d{1,2}[:.]\d{2}\b|\ba las? \d{1,2}\b/

/** Lower case, accents off: "Miércoles" and "miercoles" read the same. */
function plain(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/** Day `d` of month `m` (or of this month or the next, when no month is named), on or after today. */
function upcomingDate(today: string, d: number, m: number | null): string | null {
  if (d < 1 || d > 31) return null
  const [y, tm, td] = today.split('-').map(Number) as [number, number, number]
  const candidates = m
    ? [[y, m], [y + 1, m]]
    : d >= td ? [[y, tm], [tm === 12 ? y + 1 : y, tm === 12 ? 1 : tm + 1]] : [[tm === 12 ? y + 1 : y, tm === 12 ? 1 : tm + 1]]
  for (const [cy, cm] of candidates) {
    const at = new Date(Date.UTC(cy!, cm! - 1, d))
    if (at.getUTCMonth() !== cm! - 1) continue
    const date = at.toISOString().slice(0, 10)
    if (date >= today) return date
  }
  return null
}

/** The Sunday ending the week `date` is in (Monday to Sunday). */
function endOfWeek(date: string): string {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
  return shiftDate(date, (7 - weekday) % 7)
}

/** "En diciembre", "en todo diciembre", "este mes": that month from today (or from its 1st, when it is later), or null. */
function monthRange(s: string, today: string): { from: string; to: string } | null {
  const named = new RegExp(`\\b(?:en (?:todo )?(?:el mes de )?|todo el mes de )${MONTH}\\b`).exec(s)
  const thisMonth = /\b(?:en )?(?:este|todo el) mes\b(?! de)/.test(s)
  if (!named && !thisMonth) return null
  const [y, m] = today.split('-').map(Number) as [number, number]
  const wanted = named ? MONTHS[named[1]!]! : m
  const year = wanted < m ? y + 1 : y
  const first = `${year}-${String(wanted).padStart(2, '0')}-01`
  const last = new Date(Date.UTC(year, wanted, 0)).toISOString().slice(0, 10)
  if (last < today) return null
  return { from: first > today ? first : today, to: last }
}

/** The dates a sentence's claim covers, from today; null when it names none. */
function claimDates(s: string, today: string): { from: string; to: string } | null {
  const until = new RegExp(`\\b(hasta|antes)\\s+(?:el|del?)\\s+(?:dia\\s+)?(?:${WEEKDAY}\\s+)?(\\d{1,2})(?:\\s+de\\s+${MONTH})?\\b`).exec(s)
  if (until) {
    const date = upcomingDate(today, Number(until[2]), until[3] ? MONTHS[until[3]]! : null)
    if (!date) return null
    const to = until[1] === 'antes' ? shiftDate(date, -1) : date
    return to >= today ? { from: today, to } : null
  }
  // "Ni en diciembre" (30 Nov 2026): a whole month, from today when it is
  // this one. It widens a shorter range named in the same sentence ("en las
  // próximas semanas, ni en diciembre").
  const month = monthRange(s, today)
  const weeks = /\b(?:en )?(?:las|estas) (?:proximas )?(una|un|1|dos|2|tres|3|cuatro|4) semanas\b|\b(?:en )?las proximas semanas\b/.exec(s)
  if (weeks) {
    const to = shiftDate(today, 7 * (weeks[1] ? COUNTS[weeks[1]]! : 2) - 1)
    return month && month.to > to ? { from: today, to: month.to } : { from: today, to }
  }
  if (month) return month
  // "Ningún hueco por la mañana en los próximos días" (30 Nov 2026): a week.
  if (/\b(?:en )?los proximos dias\b/.test(s)) return { from: today, to: shiftDate(today, 6) }
  if (/\bla (?:semana que viene|proxima semana)\b/.test(s)) {
    const monday = shiftDate(endOfWeek(today), 1)
    return { from: monday, to: shiftDate(monday, 6) }
  }
  if (/\besta semana\b/.test(s)) return { from: today, to: endOfWeek(today) }
  const on = new RegExp(`\\b${WEEKDAY}\\s+(\\d{1,2})(?:\\s+de\\s+${MONTH})?\\b|\\bel\\s+(\\d{1,2})\\s+de\\s+${MONTH}\\b`).exec(s)
  if (on) {
    const date = on[1] ? upcomingDate(today, Number(on[1]), on[2] ? MONTHS[on[2]]! : null) : upcomingDate(today, Number(on[3]), MONTHS[on[4]!]!)
    return date ? { from: date, to: date } : null
  }
  return null
}

/**
 * The first sentence of a Spanish reply saying nothing is free over dates it
 * names, or null. `teamNames` are first names: a claim about one
 * chiropractor cannot be checked against lists that merge the team's times.
 */
export function noFreeTimeClaim(text: string, today: string, teamNames: string[] = []): NoFreeTimeClaim | null {
  const names = teamNames.map((name) => plain(name).split(/\s+/)[0]).filter((name): name is string => Boolean(name && name.length > 1))
  for (const sentence of text.split(/(?<=[.!?\n])\s*/)) {
    const s = plain(sentence)
    if (!NOTHING_FREE.test(s) || s.includes('?') || CLOCK.test(s)) continue
    if (names.some((name) => new RegExp(`\\b${name}\\b`).test(s))) continue
    const dates = claimDates(s, today)
    if (!dates) continue
    const part = MORNING.test(s) ? 'morning' : AFTERNOON.test(s) ? 'afternoon' : null
    return { sentence: sentence.trim(), part, ...dates }
  }
  return null
}

/**
 * Free times that prove `claim` wrong, from the first list that has one on
 * every kind of visit within the claim's dates and part of the day -- at
 * most three, earliest first -- or null when nothing contradicts it.
 */
export function contradictingTimes(claim: NoFreeTimeClaim, sources: FreeTimesSource[]): { date: string; time: string }[] | null {
  const fits = (time: string) => !claim.part || (claim.part === 'morning' ? time < AFTERNOON_FROM : time >= AFTERNOON_FROM)
  for (const source of sources) {
    const from = claim.from > source.from ? claim.from : source.from
    const to = claim.to < source.to ? claim.to : source.to
    if (from > to || source.groups.length === 0) continue
    const perGroup = source.groups.map((group) =>
      group.days
        .filter((day) => day.date >= from && day.date <= to && (!group.truncatedAfter || day.date <= group.truncatedAfter))
        .flatMap((day) => day.times.filter(fits).map((time) => ({ date: day.date, time }))),
    )
    if (perGroup.some((found) => found.length === 0)) continue
    const fewest = perGroup.reduce((a, b) => (b.length < a.length ? b : a))
    return [...fewest].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).slice(0, 3)
  }
  return null
}

/** Sends a reply calling free dates full back to be written again. */
export function fullClaimNote(claim: NoFreeTimeClaim, found: { date: string; time: string }[]): string {
  const label = (date: string) => `${new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })} ${date}`
  const times = found.map((f) => `${label(f.date)} at ${f.time}`).join(', ')
  return `Your reply says "${claim.sentence}", but the free times you were given include ${times}${claim.part ? ` -- in the ${claim.part}` : ''}, within those dates. Never call a day, a week or a part of the day full while the list has a time in it. Write the reply again: offer the earliest of those times that suit them, without saying anything was full.`
}

/**
 * The first free times of `source` that suit a claim's part of the day,
 * whatever kind of visit they are for, leaving out what the clinic's last
 * message already offered. For what comes after dates that really are full
 * (nextFreeNote).
 */
export function nextFreeTimes(claim: Pick<NoFreeTimeClaim, 'part'>, source: FreeTimesSource, lastClinicMessage?: string | null): { date: string; time: string }[] {
  const fits = (time: string) => !claim.part || (claim.part === 'morning' ? time < AFTERNOON_FROM : time >= AFTERNOON_FROM)
  const all = source.groups.flatMap((group) => group.days.flatMap((day) => day.times.filter(fits).map((time) => ({ date: day.date, time }))))
  const said = (slot: { date: string; time: string }) =>
    Boolean(lastClinicMessage) && new RegExp(`(?<!\\d)0?${Number(slot.time.slice(0, 2))}[:.]${slot.time.slice(3)}(?!\\d)`).test(lastClinicMessage!) && new RegExp(`(?<![\\d:.])${Number(slot.date.slice(8))}(?![\\d:.])`).test(lastClinicMessage!)
  const seen = new Set<string>()
  return all
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
    .filter((slot) => !said(slot) && !seen.has(slot.date + slot.time) && Boolean(seen.add(slot.date + slot.time)))
    .slice(0, 3)
}

/**
 * Sends back a reply that says, truly, that nothing is free and stops there.
 *
 * A lead was told there was nothing in the next two weeks and offered the
 * waiting list, with a first visit free three weeks out: the list of free
 * times runs as far as the clinic's booking window, and nothing looked past
 * it (24 Dec 2026).
 */
export function nextFreeNote(claim: NoFreeTimeClaim, found: { date: string; time: string }[], listed: string): string {
  const label = (date: string) => `${new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })} ${date}`
  return `Your reply says "${claim.sentence}". That is true, but do not stop there: the first free times after that are ${found.map((f) => `${label(f.date)} at ${f.time}`).join(', ')}. Write the reply again: say in a few words that there is nothing sooner, and in the same message offer the earliest that suit them, calling offer_times with them. The waiting list is only for someone who wants to come sooner than that. Looked up for you:\n\n${listed}`
}

// "El único hueco" (27 Nov 2026): a lead who asked for Wednesday or Thursday
// afternoons next week was told "el único hueco de la semana que viene por
// la tarde" was Wednesday at 18:00 -- a claim that everything else that week
// is full, no less than "no tenemos huecos", and nothing read it back.
const ONLY_FREE = /\b(?:el unico hueco|la unica hora|el unico dia|la unica cita libre|solo (?:me |nos |te )?(?:queda|quedan|tengo|tenemos|hay)\b(?: libres?)?(?: (?:el|la|un|una))?)\b/

export interface OnlyFreeTimeClaim extends NoFreeTimeClaim {
  /** The clock times the sentence names as the only ones ("18:00"). */
  named: string[]
}

/**
 * The first sentence of a Spanish reply naming one time as the only one free
 * over dates it names ("el único hueco de la semana que viene por la tarde es
 * el miércoles 2 a las 18:00"), or null.
 */
export function onlyFreeTimeClaim(text: string, today: string, teamNames: string[] = []): OnlyFreeTimeClaim | null {
  const names = teamNames.map((name) => plain(name).split(/\s+/)[0]).filter((name): name is string => Boolean(name && name.length > 1))
  for (const sentence of text.split(/(?<=[.!?\n])\s*/)) {
    const s = plain(sentence)
    if (!ONLY_FREE.test(s) || s.includes('?')) continue
    if (names.some((name) => new RegExp(`\\b${name}\\b`).test(s))) continue
    // The named day itself is not the range: "la semana que viene" is.
    const range = claimDates(s.replace(new RegExp(`\\b${WEEKDAY}\\s+\\d{1,2}(?:\\s+de\\s+${MONTH})?\\b`, 'g'), ''), today)
    if (!range) continue
    const named = [...s.matchAll(/\b(\d{1,2})[:.](\d{2})\b|\ba las? (\d{1,2})\b/g)].map((m) => (m[1] ? `${m[1].padStart(2, '0')}:${m[2]}` : `${m[3]!.padStart(2, '0')}:00`))
    const part = MORNING.test(s) ? 'morning' : AFTERNOON.test(s) ? 'afternoon' : null
    return { sentence: sentence.trim(), part, ...range, named }
  }
  return null
}

/**
 * "Es el único hueco libre por ahora": one time called the only one, with no
 * dates to it. Read as covering from today to `until`, as far as was looked.
 */
export function bareOnlyClaim(text: string, today: string, until: string, teamNames: string[] = []): OnlyFreeTimeClaim | null {
  const names = teamNames.map((name) => plain(name).split(/\s+/)[0]).filter((name): name is string => Boolean(name && name.length > 1))
  for (const sentence of text.split(/(?<=[.!?\n])\s*/)) {
    const s = plain(sentence)
    if (!/\b(?:el unico hueco|la unica hora|la unica cita libre|el unico dia)\b/.test(s) || s.includes('?')) continue
    if (names.some((name) => new RegExp(`\\b${name}\\b`).test(s))) continue
    const named = [...plain(text).matchAll(/\b(\d{1,2})[:.](\d{2})\b/g)].map((m) => `${m[1]!.padStart(2, '0')}:${m[2]}`)
    return { sentence: sentence.trim(), part: MORNING.test(s) ? 'morning' : AFTERNOON.test(s) ? 'afternoon' : null, from: today, to: until, named }
  }
  return null
}

/** Whether what was looked up reaches every day a claim speaks of, one source or several end to end. */
export function claimCovered(claim: Pick<NoFreeTimeClaim, 'from' | 'to'>, sources: FreeTimesSource[]): boolean {
  let reached = claim.from
  for (const source of [...sources].sort((a, b) => a.from.localeCompare(b.from))) {
    if (source.from <= reached && source.to >= reached) reached = shiftDate(source.to, 1)
  }
  return reached > claim.to
}

/** Free times besides the ones the claim names, within its dates: what makes "el único" untrue. */
export function otherFreeTimes(claim: OnlyFreeTimeClaim, sources: FreeTimesSource[]): { date: string; time: string }[] | null {
  const found = contradictingTimes(claim, sources.map((source) => ({
    ...source,
    groups: source.groups.map((group) => ({ ...group, days: group.days.map((day) => ({ ...day, times: day.times.filter((time) => !claim.named.includes(time)) })) })),
  })))
  return found?.length ? found : null
}

/** Sends a reply calling one time the only one back to be written again. */
export function onlyClaimNote(claim: OnlyFreeTimeClaim, found: { date: string; time: string }[]): string {
  return fullClaimNote(claim, found).replace('Never call a day, a week or a part of the day full while the list has a time in it.', 'Never call a time the only one free while the list has others in those dates.')
}

/**
 * A reply that calls some dates full and then offers times later than the
 * next free ones after them: "esta semana no tenemos huecos" and then the 7
 * and 9 December, with the whole week of 30 November free in between, to a
 * lead who wanted to come soon (26 Nov 2026). The earliest free time after
 * the dates it called full, when it is earlier than every time offered.
 */
export function skippedFreeTime(claim: NoFreeTimeClaim, offered: { date: string; time: string }[], sources: FreeTimesSource[]): { date: string; time: string } | null {
  if (!offered.length) return null
  const firstOffered = [...offered].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0]!
  const after = shiftDate(claim.to, 1)
  if (firstOffered.date <= after) return null
  const between = contradictingTimes({ ...claim, from: after, to: shiftDate(firstOffered.date, -1) }, sources)
  return between?.[0] ?? null
}

/** Sends a reply that jumped past free dates back to be written again. */
export function skippedNote(claim: NoFreeTimeClaim, skipped: { date: string; time: string }): string {
  const label = (date: string) => `${new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })} ${date}`
  return `Your reply says "${claim.sentence}" and then offers later times, but ${label(skipped.date)} at ${skipped.time} is free, earlier than any you offered${claim.part ? ` -- in the ${claim.part}` : ''}. Offer the earliest free times after the dates that are full; if you leave a week out, say why in a few words.`
}

const WEEKDAY_ACCENTED = '(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)'
const MONTH_NAMES = Object.keys(MONTHS)

/**
 * Whether the clinic is shut on `date`, as far as the free times it was given
 * can tell: a Saturday or Sunday with no free time on that weekday anywhere
 * in them, or a weekday with none on that weekday in two weeks of them.
 */
function closedOn(date: string, sources: FreeTimesSource[]): boolean {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
  let seen = 0
  for (const source of sources) {
    for (const group of source.groups) {
      for (const day of group.days) {
        if (new Date(`${day.date}T12:00:00Z`).getUTCDay() !== weekday) continue
        if (day.times.length) return false
      }
    }
    // How many of this weekday the source spans.
    for (let d = source.from; d <= source.to; d = shiftDate(d, 1)) {
      if (new Date(`${d}T12:00:00Z`).getUTCDay() === weekday) seen++
    }
  }
  if (weekday === 0 || weekday === 6) return true
  return seen >= 2
}

/**
 * The sentence of a "nothing free" claim with the day it runs to moved back
 * to the last day the clinic is open -- or null when that day is open.
 *
 * "No tenemos huecos por la mañana hasta el domingo 20": the lead chose the
 * Sunday, and was told the clinic is closed on Sundays (7 Dec 2026). The
 * claim is the same up to the Friday, and the Friday is what is said.
 */
export function claimEndOnClosedDay(sentence: string, today: string, sources: FreeTimesSource[]): string | null {
  const pattern = new RegExp(`\\b((?:hasta|antes)\\s+(?:el|del?)\\s+(?:d[ií]a\\s+)?)(${WEEKDAY_ACCENTED}\\s+)?(\\d{1,2})(\\s+de\\s+(\\p{L}+))?`, 'iu')
  const m = pattern.exec(sentence)
  if (!m) return null
  const named = m[5] ? plain(m[5]) : null
  const month = named && MONTH_NAMES.includes(named) ? MONTHS[named]! : null
  const date = upcomingDate(today, Number(m[3]), month)
  if (!date || !closedOn(date, sources)) return null
  // "Antes del domingo 20" and "hasta el domingo 20" both run to the Friday
  // before, when Saturday is shut too: said as "hasta el viernes 18".
  let last = date
  for (let i = 0; i < 6 && closedOn(last, sources); i++) last = shiftDate(last, -1)
  if (closedOn(last, sources) || last < today || last === date) return null
  const at = new Date(`${last}T12:00:00Z`)
  const weekday = at.toLocaleDateString('es-ES', { weekday: 'long', timeZone: 'UTC' })
  const monthName = at.toLocaleDateString('es-ES', { month: 'long', timeZone: 'UTC' })
  const withMonth = m[4] || last.slice(5, 7) !== date.slice(5, 7)
  const lead = /^antes/i.test(m[1]!) ? `${/^A/.test(m[1]!) ? 'Hasta' : 'hasta'} el ` : m[1]
  const said = `${lead}${weekday} ${Number(last.slice(8, 10))}${withMonth ? ` de ${monthName}` : ''}`
  return sentence.replace(m[0], said)
}
