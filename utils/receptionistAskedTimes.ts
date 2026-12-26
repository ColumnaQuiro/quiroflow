// What their own words ask of the times the receptionist offers, read in
// code: the exact day and time they asked for, the hour they start work, a
// visit they say they will keep, a time that does not exist, being ill.
//
// Each of these was a line in the prompt, or nothing at all, and each was
// missed in the first fortnight of December 2026:
//   - asked for "el viernes 11 a las 18:30 o 19:00", a lead was offered the
//     15th and the 17th without a word about the 11th; the desk then gave
//     them the 11th at 19:00, which was free (4 Dec);
//   - "por la tarde a las 18h" was answered with 18:30 and 19:00 and nothing
//     about 18:00 (6 Dec);
//   - someone who starts work at 13:00 was offered an afternoon (4 Dec);
//   - a patient pressed «Cambiar cita», wrote that she would go to her visit
//     on the 10th instead, and was offered two more times (2 Dec);
//   - "13:90" was answered with "no es una hora válida" (5 Dec);
//   - a patient cancelling with a night of vomiting was told about the
//     clinic's second-cancellation rule (2 Dec).
//
// A plain module (no Nuxt auto-imports, no `~`): the unit tests pin it.

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
const WEEKDAY = '(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)'
const MONTHS: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
}
const MONTH = `(?:${Object.keys(MONTHS).join('|')})`

function shift(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay()
}

/** Day `d` (of `month`, or of this month or the next), on or after today. */
function upcoming(today: string, d: number, month: number | null): string | null {
  if (d < 1 || d > 31) return null
  const [y, m] = today.split('-').map(Number) as [number, number]
  const tries: [number, number][] = month ? [[y, month], [y + 1, month]] : [[y, m], [m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1]]
  for (const [cy, cm] of tries) {
    const at = new Date(Date.UTC(cy, cm - 1, d, 12))
    if (at.getUTCMonth() !== cm - 1) continue
    const date = at.toISOString().slice(0, 10)
    if (date >= today) return date
  }
  return null
}

/** The next `weekday` (0 = Sunday) on or after today. */
function nextWeekday(today: string, weekday: number): string {
  return shift(today, (weekday - weekdayOf(today) + 7) % 7)
}

const pad = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`

/** A bare hour as a clinic means it: "a las 7" is seven in the evening, "las 6 de la tarde" eighteen. */
function hourOfDay(h: number, afternoon: boolean): number {
  if (afternoon && h >= 1 && h <= 11) return h + 12
  if (h >= 1 && h <= 7) return h + 12
  return h
}

/** One exact request: the days named (none: any day offered) and the times. */
export interface AskedTime {
  /** YYYY-MM-DD, on the clinic's clock; empty when no day was named. */
  dates: string[]
  /** HH:MM. */
  times: string[]
}

// Not a request: a visit they already have, or when they are free from or until.
const NOT_A_REQUEST = /\b(?:ya\s+)?tengo\s+(?:ya\s+)?(?:cita|consulta|hora)\b|\bmi\s+cita\b/
// A time that bounds a stretch rather than names one: "desde las 16", "hasta las 18",
// "entre las 16 y las 18", "16-18", "a partir de las 13", "antes de las 14".
const BOUND = /\b(?:desde|hasta|antes\s+de|despues\s+de|a\s+partir\s+de|entre)\s+(?:las?\s+)?\d{1,2}(?:[:.h]\d{2})?(?:\s*h\b)?(?:\s+y\s+(?:las?\s+)?\d{1,2}(?:[:.h]\d{2})?)?|\b\d{1,2}(?:[:.]\d{2})?\s*(?:-|–|a)\s*\d{1,2}(?:[:.]\d{2})?\s*h?\b(?!\s*de\s)/g
const WORK = /\b(?:entro|empiezo|comienzo|trabajo|curro|turno|salgo|estar\s+en\s+el\s+trabajo)\b/
// The time of something else they have, said as the reason: "a las 3:30 tengo
// una reunión en el colegio de la niña" was read as asking for 3:30 when she
// wanted her Wednesday visit moved to "a eso de las 6" (14 Dec 2026).
const OTHER_ENGAGEMENT = /\ba\s+las\s+\d{1,2}(?:[:.]\d{2})?\s+(?:tengo|me\s+toca|estoy|he\s+de|debo)\b[^.!?\n]*|\b(?:tengo|me\s+toca)\s+(?:una?\s+)?(?:reunion|clase|medico|examen|dentista|colegio|recoger|entrevista|cita\s+medica)\b[^.!?\n]{0,40}?\ba\s+las\s+\d{1,2}(?:[:.]\d{2})?/g

/**
 * The exact days and times their messages ask for, or none: "¿el viernes 11
 * a las 18:30 o 19:00?" is Friday 11 at 18:30 and 19:00; "por la tarde a las
 * 18h" is 18:00 on whichever day is offered; "el día 26 o 27 de diciembre
 * sobre las 11:30" is two days at 11:30. A stretch ("de 16 a 18", "a partir
 * de las 13"), a visit they already have ("tengo cita el lunes a las 17:45")
 * and the hour they start or leave work ask for nothing.
 */
export function askedTimes(words: string[], today: string, opts: { sameTimeAs?: string | null } = {}): AskedTime[] {
  const out: AskedTime[] = []
  for (const message of words) {
    for (const sentence of fold(message).split(/(?<=[.!?\n])\s+/)) {
      if (NOT_A_REQUEST.test(sentence) || WORK.test(sentence)) continue
      const s = sentence.replace(OTHER_ENGAGEMENT, ' ').replace(BOUND, ' ')
      const afternoon = /\bde\s+la\s+tarde\b|\bpor\s+la\s+tarde\b/.test(s)
      const times = new Set<string>()
      for (const m of s.matchAll(/\b([01]?\d|2[0-3])[:.h]([0-5]\d)(?=\b|hs?\b)|(?<![\d:.])\b([01]?\d|2[0-3])\s*hs?\b|\b(?:a|sobre|para|por|hacia|eso\s+de)\s+las\s+([01]?\d|2[0-3])\b(?![:.]\d)|\bo\s+(?:a\s+)?las\s+([01]?\d|2[0-3])\b(?![:.]\d)/g)) {
        if (m[1] !== undefined) times.add(pad(Number(m[1]), Number(m[2])))
        else times.add(pad(hourOfDay(Number(m[3] ?? m[4] ?? m[5]), afternoon), 0))
      }
      // "El viernes a la misma hora": the time of the visit being moved
      // (14 Dec 2026: offered two Tuesdays and nothing about the Friday).
      if (opts.sameTimeAs && /\b(?:a\s+)?la\s+misma\s+hora\b/.test(s)) times.add(opts.sameTimeAs)
      if (!times.size) continue
      out.push({ dates: daysNamed(s, today), times: [...times].sort() })
    }
  }
  return out
}

/**
 * The days a sentence names, on or after today: "el viernes 11", "el lunes",
 * "el día 26 o 27 de diciembre", "mañana", "hoy". "Por la mañana" is a part
 * of the day, not tomorrow.
 */
export function daysNamed(sentence: string, today: string): string[] {
  const s = fold(sentence)
  const days = new Set<string>()
  const monthOf = (text: string) => {
    const m = new RegExp(`\\bde\\s+(${MONTH})\\b`).exec(text)
    return m ? MONTHS[m[1]!]! : null
  }
  // "el 26 o 27 de diciembre", "los días 26 y 27", "el viernes 11".
  for (const m of s.matchAll(new RegExp(`\\b(?:el|los|dia|dias|${WEEKDAY})\\s+(?:dia\\s+|dias\\s+)?(\\d{1,2})((?:\\s*(?:,|o|y)\\s*\\d{1,2}\\b(?![:.h]))*)(\\s+de\\s+${MONTH})?`, 'g'))) {
    // "Lunes 11h" and "lunes 11:30" name an hour, not the 11th.
    if (/^\s*(?:[:.h]\d|hs?\b)/.test(s.slice(m.index! + m[0].length))) continue
    const month = m[3] ? monthOf(m[3]) : null
    const numbers = [Number(m[1]), ...[...(m[2] ?? '').matchAll(/\d{1,2}/g)].map((n) => Number(n[0]))]
    for (const n of numbers) {
      const date = upcoming(today, n, month)
      if (date) days.add(date)
    }
  }
  // "28 de diciembre a las 18h", with nothing in front of the number.
  if (!days.size) {
    for (const m of s.matchAll(new RegExp(`(?<![\\d:.])(\\d{1,2})\\s+de\\s+(${MONTH})\\b`, 'g'))) {
      const date = upcoming(today, Number(m[1]), MONTHS[m[2]!]!)
      if (date) days.add(date)
    }
  }
  if (!days.size) {
    for (const m of s.matchAll(new RegExp(`\\b(${WEEKDAY})\\b`, 'g'))) days.add(nextWeekday(today, WEEKDAYS.indexOf(m[1]!)))
  }
  if (/\bhoy\b/.test(s)) days.add(today)
  if (/(?<!la\s)(?<!por\s)\bmanana\b/.test(s) && !/\bpor\s+la\s+manana\b|\bde\s+la\s+manana\b/.test(s)) days.add(shift(today, 1))
  return [...days].sort()
}

/** Each day and time they asked for, against the days offered when they named none. */
export function askedPairs(asked: AskedTime[], offeredDates: string[]): { date: string; time: string }[] {
  const seen = new Set<string>()
  const out: { date: string; time: string }[] = []
  for (const a of asked) {
    for (const date of a.dates.length ? a.dates : [...new Set(offeredDates)]) {
      for (const time of a.times) {
        const key = `${date} ${time}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ date, time })
      }
    }
  }
  return out.slice(0, 8)
}

/** "Friday 11 December at 19:00" for the model. */
export function pairLabel(pair: { date: string; time: string }): string {
  const day = new Date(`${pair.date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  return `${day} at ${pair.time}`
}

/**
 * The hour they start work, "HH:MM", or null: "trabajo a partir de las 13",
 * "entro a las 14", "empiezo a trabajar a las 15:30", "a las 14 entro a
 * trabajar". What suits them is a visit over before then -- a morning, for
 * someone starting at 13:00, who was offered an afternoon (4 Dec 2026).
 */
export function startsWorkAt(words: string[]): string | null {
  const s = fold(words.join(' \n '))
  const patterns = [
    /\btrabajo\s+(?:a\s+partir\s+de|desde)\s+las\s+(\d{1,2})(?:[:.h](\d{2}))?\b/,
    /\b(?:entro|empiezo|comienzo)\s+(?:a\s+(?:trabajar|currar)\s+)?a\s+las\s+(\d{1,2})(?:[:.h](\d{2}))?\b/,
    /\b(?:mi\s+turno|el\s+trabajo|el\s+curro)\s+(?:empieza|comienza)\s+a\s+las\s+(\d{1,2})(?:[:.h](\d{2}))?\b/,
    /\b(?:tengo\s+que|he\s+de)\s+(?:estar|entrar)\s+(?:en\s+el\s+trabajo\s+|a\s+trabajar\s+)?a\s+las\s+(\d{1,2})(?:[:.h](\d{2}))?\b/,
    /\ba\s+las\s+(\d{1,2})(?:[:.h](\d{2}))?\s+(?:entro|empiezo)\s+a\s+(?:trabajar|currar)\b/,
  ]
  for (const pattern of patterns) {
    const m = pattern.exec(s)
    if (!m) continue
    const h = Number(m[1])
    if (h > 23) continue
    return pad(h >= 1 && h <= 7 ? h + 12 : h, m[2] ? Number(m[2]) : 0)
  }
  return null
}

/** How long before they start work a visit has to be over: the way there. */
export const WORK_MARGIN_MINUTES = 30

/** Whether a visit at `time` lasting `minutes` is over in time for work at `workAt`. */
export function endsBeforeWork(time: string, minutes: number, workAt: string): boolean {
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
  return toMin(time) + Math.max(minutes, 15) <= toMin(workAt) - WORK_MARGIN_MINUTES
}

/** One of their visits, as the clinic's local day and clock. */
export interface OwnVisit {
  /** YYYY-MM-DD HH:MM on the clinic's clock. */
  stamp: string
}

/**
 * The visit of theirs they say they will keep instead, or null: "Iré a la
 * próxima cita que tengo, que es el día 10", "ya tengo el día 10", "me quedo
 * con la del jueves". Only a visit they really have, other than the one
 * being changed: said of a day with no visit of theirs it keeps nothing.
 */
export function keepsOtherVisit(words: string[], visits: OwnVisit[], changing: string | null): string | null {
  const s = fold(words.join(' \n '))
  if (!/\b(?:ire|voy\s+a\s+ir|vendre|voy\s+a\s+venir|me\s+quedo\s+con|mantengo|conservo|dejo|ya\s+tengo|tengo\s+ya|aprovecho)\b/.test(s)) return null
  const others = visits.filter((v) => v.stamp !== changing)
  for (const v of others) {
    const [date] = v.stamp.split(' ')
    const day = Number(date!.slice(8, 10))
    const weekday = WEEKDAYS[weekdayOf(date!)]!
    const keepsDay = new RegExp(`\\b(?:ire|voy\\s+a\\s+ir|vendre|voy\\s+a\\s+venir|me\\s+quedo\\s+con|mantengo|conservo|dejo|ya\\s+tengo|tengo\\s+ya|aprovecho)\\b[^.!?\\n]{0,60}?\\b(?:(?:el\\s+)?(?:dia\\s+)?${day}\\b(?![:.h]\\d)|${weekday}\\b)`)
    if (keepsDay.test(s)) return v.stamp
  }
  return null
}

/**
 * They cancel or change because they are ill, or for an emergency: "estoy
 * toda la noche con vómitos", "tengo fiebre", "estoy en urgencias", "ha
 * muerto mi padre". The clinic's short-notice rule is not said to them
 * (2 Dec 2026: a patient cancelling with vomiting was told the session would
 * be taken from her bono); the desk still sees the notice and decides.
 */
export function illOrEmergency(words: string[]): boolean {
  const s = fold(words.join(' \n '))
  return /\b(?:enferm[oa]s?|malit[oa]|vomit\w*|vomitos?|fiebre|gripe|covid|migrana|diarrea|gastroenteritis|urgencias?|emergencias?|hospital\w*|ingresad[oa]|accidente|fallec\w*|ha\s+muerto|funeral|tanatorio|entierro|me\s+encuentro\s+(?:fatal|muy\s+mal|mal)|estoy\s+(?:mal[oa]?|fatal|ko|con\s+(?:fiebre|gripe|covid))|no\s+me\s+encuentro\s+bien|me\s+he\s+puesto\s+mal[oa]|(?:mi|el|la)\s+(?:hij[oa]|nin[oa]|peque|bebe)\s+(?:esta|se\s+ha\s+puesto)\s+(?:mal[oa]?|enferm[oa]))\b/.test(s)
}

/** What a reply is told in place of the notice rule when they are ill or have an emergency. */
export const ILL_OR_EMERGENCY_NOTE = 'They are ill or have an emergency: wish them well in a few words, and say nothing about notice, fees, sessions or the clinic\'s cancellation rule -- your colleague sees the notice and decides.'

/**
 * A clock time that cannot be one, and what it most likely meant: "13:90" is
 * asked back as "¿Te refieres a las 13:30?" instead of being called invalid
 * (5 Dec 2026). The half hour for minutes past 59 -- the time people most
 * often mean -- and the hour alone for one past 23.
 */
export function impossibleTime(words: string[]): { written: string; meant: string | null } | null {
  for (const message of words) {
    // Only "13:90": "13.90" is as likely a price.
    for (const m of message.matchAll(/(?<![\d:.])(\d{1,2}):(\d{2})(?![\d])/g)) {
      const h = Number(m[1])
      const min = Number(m[2])
      if (h <= 23 && min <= 59) continue
      const meant = h <= 23 ? `${h}:30` : null
      return { written: `${m[1]}:${m[2]}`, meant }
    }
  }
  return null
}

/** What the model is told about a time that cannot be one. */
export function impossibleTimeNote(found: { written: string; meant: string | null }): string {
  const ask = found.meant ? `ask only "¿Te refieres a las ${found.meant}?"` : 'ask which time they meant'
  return `# A time that does not exist\nThey wrote "${found.written}", which is not a time on the clock. Do not say it is not a valid time and do not correct them: ${ask}, in one short friendly question, and answer the rest of their message as usual. If they meant that time, offer or book it once they say so.`
}

/** Whether a reply calls a time they wrote invalid: "13:90 no es una hora válida". */
export function callsTimeInvalid(text: string): boolean {
  return /\b(?:no\s+es\s+(?:una\s+)?hora\s+(?:valida|correcta)|hora\s+(?:no\s+valida|invalida|incorrecta)|no\s+existe\s+(?:esa|esta)\s+hora|isn['’]?t\s+a\s+valid\s+time|not\s+a\s+valid\s+time|invalid\s+time)\b/.test(fold(text))
}

/**
 * Their own visits within `from`..`to` (clinic dates), but the one being
 * moved: what a look-up of times in those days is told they already have.
 * Asked for "la semana que viene", a draft offered two adjustments to someone
 * with two that week already (11 Dec 2026), and another said a time was not
 * free that they were the ones holding (6 Dec).
 */
export function ownVisitsIn(visits: OwnVisit[], from: string, to: string, except: string | null = null): string[] {
  return visits.map((v) => v.stamp).filter((stamp) => stamp !== except && stamp.slice(0, 10) >= from && stamp.slice(0, 10) <= to).sort()
}

/** The line find_free_times adds for those visits. */
export function ownVisitsNote(stamps: string[]): string {
  if (!stamps.length) return ''
  const label = (stamp: string) => `${pairLabel({ date: stamp.slice(0, 10), time: stamp.slice(11, 16) })}`
  return `They already have ${stamps.length === 1 ? 'a visit' : 'visits'} in these days: ${stamps.map(label).join('; ')}. A time they hold is theirs, never "not free" to them. Never offer a time on a day they already have a visit. If they asked for times in days where they already have ${stamps.length === 1 ? 'one' : 'some'}, say so first ("ya tienes cita el …") and ask whether they want another as well.`
}

/**
 * They say no because of the distance or the money: "me pilla muy lejos",
 * "no me lo puedo permitir económicamente". A lead from an ad who said the
 * first was sent the address, the parking and "¿qué días te vendrían
 * mejor?", and a patient who said the second got a draft with the first
 * visit's price (14 Dec 2026) -- insisting on a no, which Haiku did in its
 * first trial too. Not when the same words also ask for a time or a price.
 */
export function declinesForDistanceOrMoney(text: string | null | undefined): 'distance' | 'money' | null {
  const s = fold(text ?? '')
  if (!s) return null
  if (/\?|\b(?:cuanto|precio|hueco|cita\s+para|reservar|podria\s+ir|puedo\s+ir)\b/.test(s)) return null
  if (/\b(?:me\s+(?:pilla|queda|coge)|esta|estais|queda)\s+(?:muy\s+|un\s+poco\s+|demasiado\s+|bastante\s+)?lejos\b|\bvivo\s+(?:muy\s+)?lejos\b|\b(?:too\s+far|far\s+away)\b/.test(s)) return 'distance'
  if (/\bno\s+(?:me\s+lo\s+)?(?:puedo|podemos)\s+(?:permitir|pagar|asumir)\b|\b(?:economicamente|de\s+dinero)\s+no\s+(?:puedo|me\s+llega)\b|\bno\s+me\s+llega\s+(?:el\s+dinero|para)\b|\bcan(?:no|['’]?t)\s+afford\b/.test(s)) return 'money'
  return null
}

/** What a reply that still offers times or a price is told after declinesForDistanceOrMoney. */
export function declinedNote(why: 'distance' | 'money'): string {
  return `They said no because ${why === 'distance' ? 'the clinic is too far for them' : 'they cannot afford it'}. Do not offer times, prices, the address or the parking, and ask nothing. Thank them in a few words${why === 'money' ? ', with understanding,' : ''} and leave the door open in one sentence.`
}
