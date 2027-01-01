import { hasBusinessHoursConfigured, mergeWindows, practitionerWindowsForDay, type BusinessHours, type DayHoursRow } from './businessHours'

// What the AI receptionist says about the clinic itself -- where it is, how
// to reach it, when patients are seen -- read from the clinic's settings
// rather than from a knowledge card. A clinic switching the receptionist on
// had to write those on a card first or it answered "¿dónde estáis?" with
// "lo consulto con mi compañera"; and a card is a second copy, out of step
// the day the address or the hours change.

/** A clinic as the receptionist's prompt describes it. */
export interface PromptClinic {
  name: string
  address: string | null
  phone: string | null
  email: string | null
  /** clinics.business_hours: what applies to a practitioner with no hours of their own. */
  clinicHours: BusinessHours | null
  /** Whether the receptionist arranges visits there (receptionist_config.clinic_ids); absent when it does at every clinic. */
  arrangesVisits?: boolean
  /** The hours of each practitioner who takes bookings there (team_members.business_hours). */
  practitionerHours: (BusinessHours | null)[]
  /**
   * The same people with their names, for the days each one sees patients
   * (practitionerDays), and their one-off days coming up (shift_days): a
   * Friday opened for somebody who never works Fridays, or a day off.
   */
  practitioners?: { fullName: string; hours: BusinessHours | null; oneOffDays?: DayHoursRow[] }[]
}

/**
 * The days each practitioner sees patients at a clinic, one line each, when
 * there are two or more: "Natacha: Tuesday, Wednesday and Thursday". Asked
 * which days Natacha does not work (18 Nov 2026), Alba had only the team's
 * hours merged, and no way to tell. Null for a single practitioner (the
 * clinic's own days say it) or when nobody's days can be told.
 */
export function practitionerDays(clinic: Pick<PromptClinic, 'clinicHours' | 'practitioners'>): string[] | null {
  const people = (clinic.practitioners ?? []).filter((p) => p.fullName.trim())
  if (people.length < 2) return null
  const called = teamCallNames(people.map((p) => p.fullName))
  const lines = people.map((person) => {
    const days = DAYS.filter(([key]) => practitionerWindowsForDay(clinic.clinicHours?.[key] ?? [], person.hours, key).length > 0).map(([, day]) => day)
    const name = called.get(person.fullName.replace(/\s+/g, ' ').trim()) ?? person.fullName
    const extra = oneOffDaysNote(person.oneOffDays, (key) => practitionerWindowsForDay(clinic.clinicHours?.[key] ?? [], person.hours, key).length > 0)
    if (!days.length) return extra ? `${name}: no usual day;${extra.slice(1)}` : null
    return `${name}: ${days.length === 1 ? days[0] : `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}`}${extra}`
  })
  return lines.every(Boolean) ? (lines as string[]) : null
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

/**
 * A practitioner's one-off days that change their usual week, as the end of
 * their line: "; also Friday 11 December (15:00-20:00); not on Tuesday 15
 * December". QuiroBalance opened Friday 11 Dec 2026 for a practitioner who
 * never works Fridays; the prompt listed only his week, so the receptionist
 * booked a patient with him that Friday and then told her twice that he does
 * not work Fridays. Empty when nothing changes the week. `worksOn` says
 * whether a weekday key is one of their usual days.
 */
export function oneOffDaysNote(days: DayHoursRow[] | null | undefined, worksOn: (dayKey: string) => boolean): string {
  const extra: string[] = []
  const off: string[] = []
  for (const d of [...(days ?? [])].sort((a, b) => a.day.localeCompare(b.day))) {
    const date = new Date(`${d.day}T12:00:00Z`)
    if (Number.isNaN(date.getTime())) continue
    const key = WEEKDAY_KEYS[date.getUTCDay()]!
    const label = `${DAYS.find(([k]) => k === key)![1]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`
    const ranges = (d.ranges ?? []).filter((r) => Array.isArray(r) && r.length === 2)
    if (ranges.length) {
      if (!worksOn(key)) extra.push(`${label} (${ranges.map(([from, to]) => `${from}-${to}`).join(' and ')})`)
    } else if (worksOn(key)) {
      off.push(label)
    }
  }
  return `${extra.length ? `; also ${joinWords(extra)}` : ''}${off.length ? `; not on ${joinWords(off)}` : ''}`
}

function joinWords(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0]!
}

const DAYS: [string, string][] = [
  ['mon', 'Monday'],
  ['tue', 'Tuesday'],
  ['wed', 'Wednesday'],
  ['thu', 'Thursday'],
  ['fri', 'Friday'],
  ['sat', 'Saturday'],
  ['sun', 'Sunday'],
]

/**
 * When patients are seen, a line a day: the hours of the practitioners who
 * take bookings, joined -- not the clinic's own hours, which on Columnaquiro
 * said Fridays 9:00-14:00 while nobody worked a Friday. A practitioner
 * without hours of their own works the clinic's (practitionerWindowsForDay).
 * Null when nothing says: no practitioner has hours and the clinic has none
 * to lend, so a closed day could not be told from an unconfigured one.
 */
export function clinicOpeningHours(clinic: Pick<PromptClinic, 'clinicHours' | 'practitionerHours'>): string[] | null {
  const clinicSet = hasBusinessHoursConfigured(clinic.clinicHours)
  const people = clinic.practitionerHours
  if (people.length === 0 && !clinicSet) return null
  if (people.some((hours) => !hasBusinessHoursConfigured(hours)) && !clinicSet) return null
  return DAYS.map(([key, day]) => {
    const clinicWindows = clinic.clinicHours?.[key] ?? []
    const windows = people.length ? mergeWindows(people.flatMap((hours) => practitionerWindowsForDay(clinicWindows, hours, key))) : mergeWindows(clinicWindows)
    return `${day}: ${windows.length ? windows.map(([from, to]) => `${from}-${to}`).join(' and ') : 'closed'}`
  })
}

/** The prompt section about the clinic: its address, phone, email and hours, from its settings. */
export function clinicDetailsSection(clinics: PromptClinic[]): string {
  if (!clinics.length) return ''
  const blocks = clinics.map((clinic) => {
    const hours = clinicOpeningHours(clinic)
    const days = practitionerDays(clinic)
    const address = clinic.address?.replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim()
    return [
      clinics.length > 1 ? `## ${clinic.name}` : `Name: ${clinic.name}`,
      address ? `Address: ${address}` : '',
      clinic.phone?.trim() ? `Phone: ${clinic.phone.trim()}` : '',
      clinic.email?.trim() ? `Email: ${clinic.email.trim()}` : '',
      hours ? `When patients are seen:\n${hours.map((line) => `- ${line}`).join('\n')}` : '',
      days ? `Days each chiropractor sees patients:\n${days.map((line) => `- ${line}`).join('\n')}\nA date listed with "also" is a day that person works although it is not one of their usual days; "not on" is a usual day they do not work. When they ask for one of them on a day she or he does not work, say so and offer that person's own days. A time the Booking list or find_free_times gives with someone is a time they work: never tell the person that chiropractor does not work that day.` : '',
    ].filter(Boolean).join('\n')
  })
  return [
    `# The clinic${clinics.length > 1 ? `\nIt has ${clinics.length} locations.` : ''}`,
    ...blocks,
    whereItArrangesVisits(clinics),
    `This comes from the clinic's own settings: give it when they ask where the clinic is, how to reach it or when it is open, and it wins over anything the clinic knowledge says about the same thing. The times you offer for a visit still come only from the Booking list or find_free_times.`,
  ].filter(Boolean).join('\n\n')
}

/** At which clinics it offers, books, moves and cancels visits, when it is not all of them. */
function whereItArrangesVisits(clinics: PromptClinic[]): string {
  const others = clinics.filter((clinic) => clinic.arrangesVisits === false)
  if (!others.length) return ''
  const its = clinics.filter((clinic) => clinic.arrangesVisits !== false)
  return `You arrange visits ${its.length ? `only at ${joinWords(its.map((clinic) => clinic.name))}` : 'at none of these clinics'}. At ${joinWords(others.map((clinic) => clinic.name))} your colleagues do: answer questions about ${others.length === 1 ? 'it' : 'them'} from what is written here, but if someone wants to book, move or cancel a visit there, do not offer times -- hand them over to a colleague, saying which clinic.`
}

const TITLE = /^(?:dr|dra|doctor|doctora)\.?$/i

/** A name without the title in front of it: "Dr. Casey Morgan" is Casey. */
export function givenName(fullName: string | null | undefined): string {
  const words = (fullName ?? '').trim().split(/\s+/)
  return (words.length > 1 && TITLE.test(words[0]!) ? words[1] : words[0]) ?? ''
}

/** What a practitioner is called to a patient: "Marta", or "Dr. Casey" where the clinic writes the title. */
export function calledName(fullName: string | null | undefined): string {
  const words = (fullName ?? '').trim().split(/\s+/)
  return words.length > 1 && TITLE.test(words[0]!) ? `${words[0]} ${words[1]}` : words[0] ?? ''
}

/**
 * How the receptionist names each practitioner: the first name alone, or the
 * whole name when two share a first name. One conversation called the same
 * practitioner by her first name, then three times by her full name (31 Oct
 * 2026).
 */
export function teamCallNames(fullNames: string[]): Map<string, string> {
  const names = [...new Set(fullNames.map((name) => name.replace(/\s+/g, ' ').trim()).filter(Boolean))]
  const first = calledName
  const count = new Map<string, number>()
  for (const name of names) count.set(first(name), (count.get(first(name)) ?? 0) + 1)
  return new Map(names.map((name) => [name, count.get(first(name))! > 1 ? name : first(name)]))
}

/** Someone who takes bookings for visits none of the others does, and which. */
export interface SeparateWork {
  fullName: string
  types: string[]
}

/**
 * Who does only visits nobody else does, from the types' own practitioners:
 * a trainer beside the chiropractors, listed with them until now and so
 * called one (22 Dec 2026). Nothing on a team member says their profession,
 * so what they do is given to the model rather than a label.
 *
 * None when nobody shares a visit: a clinic where each chiropractor has
 * their own types ("Ajuste Ana", "Ajuste Bea") says nothing by it.
 */
export function separateWork(members: { id: string; fullName: string }[], types: { name: string; practitionerIds: string[] | null }[]): SeparateWork[] {
  const ids = new Set(members.map((m) => m.id))
  const doneBy = types.map((type) => ({ name: type.name, by: (type.practitionerIds ?? []).filter((id) => ids.has(id)) })).filter((type) => type.by.length)
  if (!doneBy.some((type) => type.by.length > 1)) return []
  return members.flatMap((m) => {
    const theirs = doneBy.filter((type) => type.by.includes(m.id))
    return theirs.length && theirs.every((type) => type.by.length === 1) ? [{ fullName: m.fullName, types: theirs.map((type) => type.name) }] : []
  })
}

/**
 * The practitioners who see patients, by the name the receptionist calls them.
 *
 * Their gender is left to the model, read from the name, for every clinic --
 * a setting nobody would fill in for something any receptionist knows from
 * a colleague's name. Without the list it could not answer "¿tenéis chico y
 * chica?" (31 Oct 2026), and wrote "mi compañera" for whoever was next.
 */
export function teamSection(fullNames: string[], separate: SeparateWork[] = []): string {
  const called = teamCallNames(fullNames)
  const apart = separate.filter((s) => called.has(s.fullName.replace(/\s+/g, ' ').trim()))
  const apartNames = new Set(apart.map((s) => s.fullName.replace(/\s+/g, ' ').trim()))
  const names = [...new Set([...called].filter(([full]) => !apartNames.has(full)).map(([, name]) => name))]
  if (!names.length) return ''
  return [
    '# The team',
    `The chiropractors who see patients: ${names.join(', ')}.`,
    apart.length
      ? `Others with a diary of their own, for visits nobody else does: ${apart.map((s) => `${called.get(s.fullName.replace(/\s+/g, ' ').trim())} (${s.types.join(', ')})`).join('; ')}. Say what each of them does as the clinic knowledge or those visits put it (a trainer, a physiotherapist). Unless that says they are a chiropractor, never call them one, never count them when asked about the chiropractors, and never offer them for a chiropractic visit.`
      : '',
    'Work out from each name whether that person is a woman or a man, and make every word about them agree in Spanish: "mi compañera Marta, la quiropráctica", "mi compañero Óscar, el quiropráctico". When they ask who sees patients, or whether there is a man or a woman, answer from this list. Call each of them only by the name given here, never with a surname. A name that could be either is used without a gendered word.',
  ].filter(Boolean).join('\n')
}
