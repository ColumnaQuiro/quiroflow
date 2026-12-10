import { stripHtml } from './practiceHubStickyNotes'
import { wallClockToUtc } from './clinicClock'

// The Patients and Appointments importers were written against PracticeHub's
// CSV exports, which a clinic has to download by hand from Settings -> Data
// Exports. Everything in them is also in PracticeHub's Classic API -- the same
// one every other import step already reads -- so these turn API records into
// the rows the importers already understand, and the clinic pastes a key
// instead of exporting two files.
//
// The API is also the more correct source, in two ways the CSV is not:
//
// - "Patient Number" in the CSV is the patient's CUSTOM reference (a DNI, a
//   passport) whenever they have one. Every later step matches on the real
//   patient number, so those patients' payments and bonos silently never
//   arrived (utils/practicehubReferences.ts). Here it is always the number.
//
// Appointment times are the clinic's wall clock in both ("2026-08-06
// 17:30:00", no zone), while created dates are UTC in both. The importer read
// appointment times in the browser's time zone, which is only right when
// whoever runs the import sits in the clinic's; practiceHubWallClock reads them
// in the clinic's.
//
// Checked field by field against a live export of 1,531 patients and 8,667
// appointments on 30 Oct 2026: every field below agreed, apart from records
// edited since the export.

/** A Classic /patients record, as far as the import reads it. */
export interface PHApiPatient {
  id: number | string
  patient_number: string | number | null
  custom_reference?: string | null
  first_name?: string | null
  last_name?: string | null
  email?: string | null
  dob?: string | null
  created?: string | null
  balance?: string | number | null
  locale?: string | null
  note?: string | null
  numbers?: { number: string | null; type?: string | null; iso2?: string | null }[] | null
  communication_preferences?: { marketing?: { sms?: number | boolean | null; email?: number | boolean | null } | null } | null
  /**
   * One per modality the clinic has (chiropractic, a second therapy...), so a
   * patient can carry two. See practiceHubDefaultPractitionerId.
   */
  default_practitioners?: { practitioner_id: number | string; modality_id?: number | string | null }[] | null
  referral_source_type?: string | null
  referral_source_id?: number | string | null
  /** A signed S3 link to the profile photo, or null. See utils/practicehubProfilePhotos.ts. */
  profile_image?: string | null
  /**
   * Always one entry, even for a patient with no address: every field blank
   * apart from `country`, which PracticeHub fills with the clinic's own ("ES")
   * whether or not anything else is there (965 of 965 at one clinic, 27 Nov 2026).
   */
  address?: PHApiAddress[] | null
  /** 1 male, 2 female, 3 other; 0 or null when not given. See practiceHubSex. */
  sex?: string | number | null
  /** 'active', 'archived' or 'deceased'. Archived and deceased patients are in /patients too. */
  patient_status?: string | null
  /** What the patient likes to be called, beside their legal first name. */
  preferred_name?: string | null
}

export interface PHApiAddress {
  address_one?: string | null
  address_two?: string | null
  address_three?: string | null
  city?: string | null
  /** The province. There is no column for it here, and almost nobody fills it. */
  county_state?: string | null
  postcode?: string | null
  /** An ISO code, "ES". */
  country?: string | null
}

/**
 * A PracticeHub 2.0 /patients record, as far as the import reads it. Its ids
 * are Classic's ids (all 327 of one clinic's agreed, 23 Nov 2026).
 */
export interface PHV3Patient {
  id: number | string
  /**
   * NOT the patient number for every patient: 2.0 sends the custom reference
   * here when the patient has one, where Classic sends the real number. At one
   * clinic 75 patients moved over from AutoChiro all read "From AutoChiro".
   * Join the two APIs by `id`, which is the same in both.
   */
  patient_number?: string | number | null
  /** The "Social security number" box on the patient file: the DNI/NIE, for a Spanish clinic. Only 2.0 sends it. */
  government_number?: string | null
  tags?: { name: string }[] | null
  /**
   * The patient file's "Flags" panel: Chief Complaint, Diagnosis, Goals, Red
   * Flags and Yellow Flags, as { key, label, value }. Classic's /patients
   * lists the same five with every value empty (6,420 patients across six
   * clinics on 28 Nov 2026, not one filled), so only 2.0 brings them.
   */
  custom_attributes?: { key?: string | null; label?: string | null; value?: string | null }[] | null
}

/** A Classic /appointments record, as far as the import reads it. */
export interface PHApiAppointment {
  id: number | string
  patient_id: number | string | null
  practitioner_id?: number | string | null
  appointment_type_id?: number | string | null
  start: string | null
  end: string | null
  status?: string | null
  note?: string | null
  /** Which of the clinic's PracticeHub locations. */
  location_id?: number | string | null
  /** The room on that location's calendar: an id in 2.0's /resources (utils/practicehubImport/rooms.ts). */
  resource_id?: number | string | null
}

export interface PHNamed {
  id: number | string
  name?: string | null
  first_name?: string | null
  last_name?: string | null
}

type Row = Record<string, string>

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

function nameOf(record: PHNamed | undefined): string {
  if (!record) return ''
  return text(record.name) || `${text(record.first_name)} ${text(record.last_name)}`.trim()
}

function byId<T extends { id: number | string }>(records: T[]): Map<string, T> {
  // Ids arrive as numbers from one endpoint and strings from another
  // (/patients has referral_source_id: "12" against /referral_sources id: 12).
  return new Map(records.map((r) => [String(r.id), r]))
}

/**
 * A PracticeHub created/updated timestamp as an ISO instant. These are UTC:
 * the CSV's "Patient Created" writes it with no zone ("2024-03-05 09:15:00"),
 * which `new Date()` would read as the browser's local time. Not for
 * appointment times, which are the clinic's wall clock (practiceHubWallClock).
 */
export function practiceHubUtc(value: string | null | undefined): string {
  const raw = text(value)
  if (!raw) return ''
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)
  const d = new Date(hasZone ? raw : `${raw.replace(' ', 'T')}Z`)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString()
}

/**
 * A PracticeHub appointment time ("2026-08-06 17:30:00", the clinic's wall
 * clock) as the instant it is in `timeZone`. A value carrying a zone is read
 * as it says. Null when it is not a time.
 */
export function practiceHubWallClock(value: string | null | undefined, timeZone: string): Date | null {
  const raw = text(value)
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const d = new Date(raw)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!m) return null
  return new Date(wallClockToUtc(m[1], `${m[2]}:${m[3]}`, timeZone) + Number(m[4] ?? 0) * 1000)
}

// The country column is free text, and what clinics type into it is a name
// ("España"), so the code PracticeHub sends is written the same way.
const COUNTRY_NAMES = new Intl.DisplayNames(['es'], { type: 'region' })

/**
 * A patient's address as the four fields a patient has here. The country only
 * comes with a real address: PracticeHub sets it on every patient, and taking
 * it alone would write "España" onto hundreds of records with no address.
 */
export function practiceHubAddress(address: PHApiAddress | null | undefined): { address: string; postalCode: string; city: string; country: string } {
  const street = [address?.address_one, address?.address_two, address?.address_three].map(text).filter(Boolean).join(', ')
  const postalCode = text(address?.postcode)
  const city = text(address?.city)
  const code = text(address?.country).toUpperCase()
  let country = ''
  if ((street || postalCode || city) && code) {
    try { country = COUNTRY_NAMES.of(code) ?? code } catch { country = code }
  }
  return { address: street, postalCode, city, country }
}

// Classic sends the sex as a code; PracticeHub 2.0 sends the same patients'
// as a word. Matched by id across every clinic's copy on 27 Nov 2026, 1 was
// male (2,049 of 2,049), 2 female (2,455) and 3 other (3), which are exactly
// the values a patient's sex takes here. 0 never appeared beside a word, so
// it is read as not given, the same as null.
const SEX_BY_CODE: Record<string, string> = { '1': 'male', '2': 'female', '3': 'other' }

/** A Classic sex code as a patient's gender here ('male', 'female', 'other'), or '' when not given. */
export function practiceHubSex(value: unknown): string {
  return SEX_BY_CODE[text(value)] ?? ''
}

const flag = (value: unknown) => (value === true || value === 1 || value === '1' ? '1' : '0')

/**
 * The patient's own practitioner among PracticeHub's defaults: the one for the
 * clinic's first modality. A patient seen for two modalities has one default
 * for each, and the list is not always in modality order: at one clinic (25
 * Nov 2026) 154 of 155 such patients listed modality 1 first, and the other
 * came in as the second modality's practitioner instead of their
 * chiropractor's. '' when there is none.
 */
export function practiceHubDefaultPractitionerId(defaults: PHApiPatient['default_practitioners']): string {
  const modality = (d: { modality_id?: number | string | null }) => {
    const n = Number(text(d.modality_id))
    return text(d.modality_id) && Number.isFinite(n) ? n : Number.POSITIVE_INFINITY
  }
  const first = [...(defaults ?? [])]
    .filter((d) => text(d?.practitioner_id))
    .sort((a, b) => modality(a) - modality(b))[0]
  return text(first?.practitioner_id)
}

/** Patients in the shape of the CSV export's rows, keyed by PracticeHub's patient number. */
export function practiceHubPatientRows(
  patients: PHApiPatient[],
  // Everything from 2.0 is looked up by PracticeHub id, never by patient
  // number: 2.0's patient_number is the custom reference when there is one.
  lookups: { practitioners: PHNamed[]; referralSources: PHNamed[]; tagsById?: Map<string, string[]>; governmentNumberById?: Map<string, string>; flagsById?: Map<string, PracticeHubFlags> },
): Row[] {
  const practitioners = byId(lookups.practitioners)
  const sources = byId(lookups.referralSources)
  const patientsById = byId(patients)

  return patients.map((p) => {
    const patientNumber = text(p.patient_number)
    const numbers = (p.numbers ?? []).filter((n) => text(n.number))
    // The CSV has one Mobile and one Home column; the API has every number.
    // The rest go in "Other Numbers", so a second mobile is not dropped.
    const mobile = numbers.find((n) => text(n.type).toLowerCase() === 'mobile')
    const home = numbers.find((n) => text(n.type).toLowerCase() === 'home')
    const others = numbers.filter((n) => n !== mobile && n !== home)

    let referral = ''
    if (p.referral_source_type === 'referral_source') referral = nameOf(sources.get(text(p.referral_source_id)))
    // Referred by another patient: the CSV names them, so this does too. A
    // referrer since deleted has no name to give, and the CSV leaves it blank.
    else if (p.referral_source_type === 'patient') referral = nameOf(patientsById.get(text(p.referral_source_id)))

    const marketing = p.communication_preferences?.marketing
    const address = practiceHubAddress(p.address?.[0])
    return {
      'Patient Number': patientNumber,
      'First Name': text(p.first_name),
      'Last Name': text(p.last_name),
      'Email Address': text(p.email),
      'Date of Birth': text(p.dob),
      'Patient Created': practiceHubUtc(p.created),
      'Account Balance': text(p.balance),
      'Preferred Language': text(p.locale),
      'Note': stripHtml(text(p.note)),
      'Mobile': text(mobile?.number),
      'Home': text(home?.number),
      'Other Numbers': others.map((n) => text(n.number)).join('\n'),
      'SMS Marketing': flag(marketing?.sms),
      'Email Marketing': flag(marketing?.email),
      'Default Practitioner': nameOf(practitioners.get(practiceHubDefaultPractitionerId(p.default_practitioners))),
      'Referral Source': referral,
      'Tags': (lookups.tagsById?.get(text(p.id)) ?? []).join(', '),
      'Government Number': lookups.governmentNumberById?.get(text(p.id)) ?? '',
      'Address': address.address,
      'Postcode': address.postalCode,
      'City': address.city,
      'Country': address.country,
      'Sex': practiceHubSex(p.sex),
      'Status': text(p.patient_status).toLowerCase(),
      'Preferred Name': text(p.preferred_name),
      ...practiceHubFlagColumns(lookups.flagsById?.get(text(p.id))),
    }
  })
}

// --- The "Flags" panel ------------------------------------------------------------
//
// PracticeHub's five system attributes, each the field of the same name on
// the patient's Clinical tab here (components/patients/FlagsPanel.vue). Keyed
// by the attribute's `key`, which is the same at every clinic; the label is
// the clinic's language's and is not.

/** The five, by the column the CSV export calls them. */
export const PRACTICEHUB_FLAG_COLUMNS = {
  complaint: 'Chief Complaint',
  diagnosis: 'Diagnosis',
  goals: 'Goals',
  red_flags: 'Red Flags',
  yellow_flags: 'Yellow Flags',
} as const

export type PracticeHubFlagKey = keyof typeof PRACTICEHUB_FLAG_COLUMNS
export type PracticeHubFlags = Partial<Record<PracticeHubFlagKey, string>>

/** Each patient's filled-in flags from PracticeHub 2.0's /patients, by PracticeHub id. Patients with none are left out. */
export function practiceHubFlagsById(patients: Pick<PHV3Patient, 'id' | 'custom_attributes'>[]): Map<string, PracticeHubFlags> {
  const map = new Map<string, PracticeHubFlags>()
  for (const p of patients) {
    const id = text(p.id)
    if (!id) continue
    const flags: PracticeHubFlags = {}
    for (const attribute of p.custom_attributes ?? []) {
      const key = text(attribute?.key) as PracticeHubFlagKey
      const value = text(attribute?.value).trim()
      if (key in PRACTICEHUB_FLAG_COLUMNS && value) flags[key] = value
    }
    if (Object.keys(flags).length) map.set(id, flags)
  }
  return map
}

/** A patient's flags as the CSV export's columns, '' for the ones not filled in. */
function practiceHubFlagColumns(flags: PracticeHubFlags | undefined): Row {
  const row: Row = {}
  for (const [key, column] of Object.entries(PRACTICEHUB_FLAG_COLUMNS)) row[column] = flags?.[key as PracticeHubFlagKey] ?? ''
  return row
}

/** Each patient's tags from PracticeHub 2.0's /patients, by PracticeHub id. Only 2.0 sends them. */
export function practiceHubTagsById(patients: Pick<PHV3Patient, 'id' | 'tags'>[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const p of patients) {
    const id = text(p.id)
    const tags = (p.tags ?? []).map((tag) => text(tag?.name)).filter(Boolean)
    if (id && tags.length) map.set(id, tags)
  }
  return map
}

/** Each patient's government number from PracticeHub 2.0's /patients, by PracticeHub id. Patients without one are left out. */
export function practiceHubGovernmentNumbers(patients: Pick<PHV3Patient, 'id' | 'government_number'>[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const p of patients) {
    const number = text(p.government_number)
    if (number) map.set(text(p.id), number)
  }
  return map
}

/** Appointments in the shape of the CSV export's rows. */
export function practiceHubAppointmentRows(
  appointments: PHApiAppointment[],
  lookups: { patients: PHApiPatient[]; practitioners: PHNamed[]; appointmentTypes: PHNamed[] },
): Row[] {
  const patients = byId(lookups.patients)
  const practitioners = byId(lookups.practitioners)
  const types = byId(lookups.appointmentTypes)

  return appointments.map((a) => ({
    'Internal Appt ID': text(a.id),
    // Blank for a patient PracticeHub has since deleted; the importer counts
    // those as having no patient, as it does for the CSV.
    'Patient Number': text(patients.get(text(a.patient_id))?.patient_number),
    // As PracticeHub gives them, like the CSV: the clinic's wall clock.
    'Start': text(a.start),
    'End': text(a.end),
    'Practitioner': nameOf(practitioners.get(text(a.practitioner_id))),
    'Appointment Type': nameOf(types.get(text(a.appointment_type_id))),
    'Status': text(a.status),
    'Note': stripHtml(text(a.note)),
    // Not in the CSV: which PracticeHub location, so the server import can
    // put the visit in that location's clinic (utils/practicehubImport/locations.ts).
    'Location': text(a.location_id),
  }))
}

/**
 * The CSV's "Patient Number", corrected to PracticeHub's real patient number
 * when it is a custom reference instead. Unchanged when nothing says otherwise.
 */
export function practiceHubPatientNumberMap(patients: Pick<PHApiPatient, 'patient_number' | 'custom_reference'>[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const p of patients) {
    const custom = text(p.custom_reference)
    const number = text(p.patient_number)
    if (custom && number) map.set(custom, number)
  }
  return map
}
