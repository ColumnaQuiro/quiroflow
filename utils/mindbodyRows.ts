import { quirocitasPhone } from '~/utils/quirocitasRows'
import { wallClockToUtc } from '~/utils/clinicClock'

// What each record read out of Mindbody becomes in QuiroFlow, worked out
// without touching either database: the planner (utils/mindbodyImport.ts)
// compares these rows with what is already here and writes the difference.
//
// Mindbody is read through its Public API v6 (server/utils/mindbody.ts) with
// QuiroFlow's developer key and a staff login of the clinic's site. What a
// chiropractic clinic keeps there, and what it becomes here:
//
//   * Clients -> patients. Prospects and clients who never booked or bought
//     anything are most of a site's list, so whether they come in is the
//     clinic's choice (MindbodyWho), as with QuiroHiro's leads.
//   * Staff appointments -> appointments, the session type naming the
//     appointment type. Times are the site's wall clock, read in the site's
//     time zone (site.TimeZone).
//   * Class visits -> appointments too. An open-space adjustment is usually
//     a class in Mindbody, so its visits are not staff appointments: they are
//     read per client (client/clientvisits) and only the class ones kept.
//   * Sales -> charges (invoices) and payments. "Payment on Account" items are
//     money paid in ahead, so they are payments with no charge (credit, the
//     shape PracticeHub's unallocated payments have); a payment taken from the
//     client's account is method 'credit', which settles its charge without
//     being money. Imported whole, a patient's balance here then equals the
//     account balance Mindbody shows for them.
//   * Pricing options -> bono types (a Series of 2-100 sessions) and services
//     (a single visit) with their price.
//   * A client's pricing options still running (client/clientcompleteinfo)
//     -> bonos with the sessions remaining, and their autopay contracts still
//     running -> memberships.
//
// Clinical (SOAP) notes are not in Mindbody's public API at all, so nothing
// here reads them; the screen says so.
//
// Amounts are in the site's currency (USD for a US clinic). QuiroFlow keeps
// every amount as euros today, so they come in as the same numbers and the
// steps warn about it. TODO: currency per account is a separate piece of work.

// --- the copy -------------------------------------------------------------------

export interface MindbodySite { Id: number; Name?: string | null; CurrencyIsoCode?: string | null; CountryCode?: string | null; TimeZone?: string | null }
export interface MindbodyLocation { Id: number; Name?: string | null }
export interface MindbodyProgram { Id: number; Name?: string | null; ScheduleType?: string | null }
export interface MindbodySessionType { Id: number; Name?: string | null; Type?: string | null; DefaultTimeLength?: number | null; ProgramId?: number | null }
export interface MindbodyStaff { Id: number; FirstName?: string | null; LastName?: string | null; DisplayName?: string | null; Name?: string | null }
/** A pricing option (sale/services). */
export interface MindbodyService {
  Id: string
  ProductId?: number | null
  Name?: string | null
  Price?: number | null
  Count?: number | null
  /** Series, DropIn, Unlimited... */
  Type?: string | null
  /** SaleDate or DateOfClientFirstVisit. */
  ExpirationType?: string | null
  ExpirationUnit?: string | null
  ExpirationLength?: number | null
  ProgramId?: number | null
  Discontinued?: boolean | null
}
/** An autopay contract the site sells (sale/contracts), read per location. */
export interface MindbodyContract {
  Id: number
  Name?: string | null
  AutopaySchedule?: { FrequencyType?: string | null; FrequencyValue?: number | null; FrequencyTimeUnit?: string | null } | null
}
export interface MindbodyClient {
  /**
   * The client ID the site shows: appointments and sales name it, and the
   * patient's reference is made of it -- the reports-based import of a real
   * clinic used it, so an API run has to as well to find those patients.
   * The clinic can edit it in Mindbody; a client renumbered there after an
   * import is found again by e-mail, or comes in as someone new.
   */
  Id: string
  /** Mindbody's own id, which never changes. */
  UniqueId?: number | null
  FirstName?: string | null
  LastName?: string | null
  BirthDate?: string | null
  Email?: string | null
  MobilePhone?: string | null
  HomePhone?: string | null
  WorkPhone?: string | null
  AddressLine1?: string | null
  AddressLine2?: string | null
  City?: string | null
  State?: string | null
  PostalCode?: string | null
  Country?: string | null
  CreationDate?: string | null
  Notes?: string | null
  Gender?: string | null
  ReferredBy?: string | null
  RedAlert?: string | null
  YellowAlert?: string | null
  EmergencyContactInfoName?: string | null
  EmergencyContactInfoPhone?: string | null
  EmergencyContactInfoEmail?: string | null
  EmergencyContactInfoRelationship?: string | null
  Active?: boolean | null
  IsProspect?: boolean | null
  /** What the client owes (negative) or has on account (positive), in the site's currency. */
  AccountBalance?: number | null
  ClientRelationships?: unknown[] | null
}
export interface MindbodyAppointment {
  Id: number
  /** None, Requested, Booked, Confirmed, Arrived, Completed, NoShow, Cancelled, LateCancelled. */
  Status?: string | null
  /** The site's wall clock, with no zone: "2024-07-27T12:00:00". */
  StartDateTime: string
  EndDateTime?: string | null
  Duration?: number | null
  StaffId?: number | null
  Staff?: { Id?: number | null; FirstName?: string | null; LastName?: string | null; DisplayName?: string | null } | null
  ClientId?: string | null
  SessionTypeId?: number | null
  ProgramId?: number | null
  LocationId?: number | null
  Notes?: string | null
  IsWaitlist?: boolean | null
}
/** A class visit, from client/clientvisits (appointment visits are read site-wide instead). */
export interface MindbodyVisit {
  Id: number
  ClassId?: number | null
  AppointmentId?: number | null
  ClientId?: string | null
  Name?: string | null
  StartDateTime: string
  EndDateTime?: string | null
  StaffId?: number | null
  LocationId?: number | null
  AppointmentStatus?: string | null
  LateCancelled?: boolean | null
  Missed?: boolean | null
  SignedIn?: boolean | null
}
export interface MindbodySaleItem {
  Id?: number | null
  IsService?: boolean | null
  Description?: string | null
  ContractId?: number | null
  TotalAmount?: number | null
  Returned?: boolean | null
}
export interface MindbodyPayment { Id?: number | null; Amount?: number | null; Type?: string | null; Method?: number | null }
export interface MindbodySale {
  Id: number
  /** The site's wall clock, though Mindbody writes a Z after it. */
  SaleDateTime?: string | null
  SaleDate?: string | null
  ClientId?: string | null
  LocationId?: number | null
  PurchasedItems?: MindbodySaleItem[] | null
  Payments?: MindbodyPayment[] | null
}
/** A pricing option a client holds (a package of visits, a pass). */
export interface MindbodyClientService {
  Id: number
  ProductId?: number | null
  Name?: string | null
  Count?: number | null
  Remaining?: number | null
  ActiveDate?: string | null
  ExpirationDate?: string | null
  PaymentDate?: string | null
  Returned?: boolean | null
}
/** A client's autopay contract. */
export interface MindbodyClientContract {
  Id: number
  /** Which of the site's contracts (MindbodyContract.Id) it was sold from. */
  ContractID?: number | null
  ContractName?: string | null
  /** Active, Suspended, Inactive. */
  AutopayStatus?: string | null
  StartDate?: string | null
  EndDate?: string | null
  TerminationDate?: string | null
  NormalAutoPay?: number | null
  PayerClientId?: number | null
}
/** What client/clientcompleteinfo said about one client, trimmed to what the import reads. */
export interface MindbodyClientInfo { Id: string; services: MindbodyClientService[]; contracts: MindbodyClientContract[] }

export interface MindbodySnapshot {
  readAt: string
  siteId: string
  site: MindbodySite | null
  locations: MindbodyLocation[]
  programs: MindbodyProgram[]
  sessionTypes: MindbodySessionType[]
  staff: MindbodyStaff[]
  services: MindbodyService[]
  contracts: MindbodyContract[]
  clients: MindbodyClient[]
  appointments: MindbodyAppointment[]
  sales: MindbodySale[]
  /** Class visits of the clients being imported; empty when the site has no classes. */
  visits: MindbodyVisit[]
  /** Only for the clients with a sale or a visit recently (see mindbodyInfoTargets). */
  clientInfo: MindbodyClientInfo[]
}

/** Who becomes a patient here: clients who booked or bought something, or every client. */
export type MindbodyWho = 'patients' | 'everyone'

// --- references ------------------------------------------------------------------

// These match what the import from Mindbody's report exports wrote, so one
// run of either updates what the other wrote instead of adding it again:
//
//   patient      MB-<client Id>
//   appointment  MB-appt-<appointment id>-<client Id>
//   bono         MB-bono-<client Id>-<activation yyyymmdd>-<slug of the pricing option's name>
//
// Whether a report's appointment id is the API's Appointment.Id is not known
// until a live site can be read, so the Appointments step also finds an
// imported visit by patient and start time (utils/mindbodyImport.ts).
export const mbPatientRef = (c: Pick<MindbodyClient, 'Id'>) => `MB-${String(c.Id).trim()}`
export const mbAppointmentRef = (id: number, clientId: string) => `MB-appt-${id}-${String(clientId).trim()}`
export const mbVisitRef = (id: number) => `MB-visit-${id}`
export const mbSaleRef = (id: number) => `MB-sale-${id}`
export const mbPaymentRef = (saleId: number, paymentId: number | string) => `MB-pay-${saleId}-${paymentId}`
/** "10 Visit Package" -> "10-visit-package": lower case, accents off, anything else a single hyphen. */
export function mindbodySlug(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}
export const mbBonoRef = (clientId: string, activationDay: string, name: string) => `MB-bono-${String(clientId).trim()}-${activationDay.replace(/-/g, '')}-${mindbodySlug(name)}`
export const mbPackageRef = (serviceId: string) => `MB-pkg-${serviceId}`
export const mbServiceRef = (serviceId: string) => `MB-svc-${serviceId}`

const clean = (s: unknown) => (typeof s === 'string' ? s.trim() : typeof s === 'number' ? String(s) : '')
const cents = (amount: number | null | undefined) => Math.round((Number(amount) || 0) * 100)

/** The patient reference of every client, by the client ID appointments and sales name. */
export function mindbodyClientRefs(s: Pick<MindbodySnapshot, 'clients'>): Map<string, string> {
  return new Map(s.clients.map((c) => [clean(c.Id), mbPatientRef(c)]))
}

// --- time ------------------------------------------------------------------------

/**
 * A Mindbody date-time as the instant it is. Mindbody gives the site's wall
 * clock, sometimes with a Z it does not mean ("2025-01-01T09:17:50Z" is 9:17
 * at the clinic), so the zone is always the site's.
 */
export function mindbodyInstant(wall: string, timeZone: string): string {
  const m = wall.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?/)
  if (!m) return new Date(wall).toISOString()
  return new Date(wallClockToUtc(m[1]!, `${m[2] ?? '00'}:${m[3] ?? '00'}`, timeZone)).toISOString()
}

/** The calendar date part of a Mindbody date ("2026-12-24T00:00:00"), or null. */
const dateOf = (raw: string | null | undefined) => (clean(raw).match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null)

// --- which clients come in ------------------------------------------------------------

/**
 * The clients that become patients. "patients" is anyone who has ever had a
 * staff appointment, a class visit or a sale; prospects and names nobody ever
 * booked stay out.
 */
export function mindbodyPatients(s: Pick<MindbodySnapshot, 'clients' | 'appointments' | 'sales'> & Partial<Pick<MindbodySnapshot, 'visits'>>, who: MindbodyWho): MindbodyClient[] {
  if (who === 'everyone') return s.clients
  const active = new Set<string>()
  for (const a of s.appointments) if (a.ClientId && !a.IsWaitlist) active.add(clean(a.ClientId))
  for (const v of s.visits ?? []) if (v.ClientId) active.add(clean(v.ClientId))
  for (const x of s.sales) if (x.ClientId) active.add(clean(x.ClientId))
  return s.clients.filter((c) => active.has(clean(c.Id)))
}

/** The clients whose class visits are read: one request (or more) each, so only those coming in. */
export function mindbodyVisitTargets(s: Pick<MindbodySnapshot, 'clients' | 'appointments' | 'sales'>, who: MindbodyWho): string[] {
  return mindbodyPatients(s, who).map((c) => clean(c.Id))
}

/**
 * The clients whose packages and contracts are read (client/clientcompleteinfo,
 * one request each). A package or an autopay still running shows as a sale in
 * the last two years -- an autopay charges every period -- or as a visit from
 * a year ago on, so a client with neither has nothing running to bring.
 */
export function mindbodyInfoTargets(s: Pick<MindbodySnapshot, 'clients' | 'appointments' | 'sales'> & Partial<Pick<MindbodySnapshot, 'visits'>>, who: MindbodyWho, now = new Date()): string[] {
  const chosen = new Set(mindbodyPatients(s, who).map((c) => clean(c.Id)))
  const salesFrom = new Date(now.getTime() - 730 * 86_400_000).toISOString().slice(0, 10)
  const visitsFrom = new Date(now.getTime() - 365 * 86_400_000).toISOString().slice(0, 10)
  const recent = new Set<string>()
  for (const x of s.sales) if (x.ClientId && (dateOf(x.SaleDateTime ?? x.SaleDate) ?? '') >= salesFrom) recent.add(clean(x.ClientId))
  for (const a of s.appointments) if (a.ClientId && (dateOf(a.StartDateTime) ?? '') >= visitsFrom) recent.add(clean(a.ClientId))
  for (const v of s.visits ?? []) if (v.ClientId && (dateOf(v.StartDateTime) ?? '') >= visitsFrom) recent.add(clean(v.ClientId))
  return [...recent].filter((id) => chosen.has(id))
}

// --- people ------------------------------------------------------------------------

export function mindbodyStaffName(st: Pick<MindbodyStaff, 'FirstName' | 'LastName' | 'DisplayName' | 'Name'> | null | undefined): string {
  if (!st) return ''
  return [clean(st.FirstName), clean(st.LastName)].filter(Boolean).join(' ') || clean(st.Name) || clean(st.DisplayName)
}

/**
 * A phone number as patient_contact_numbers keeps it. Mindbody stores what
 * the front desk typed, usually ten digits with no country code; the site's
 * country stands for those.
 */
export function mindbodyPhone(raw: string, country = 'US'): { country_code: string; number: string } | null {
  const compact = raw.replace(/[^\d+]/g, '')
  if (!compact.replace(/\D/g, '')) return null
  if (compact.startsWith('+') || compact.startsWith('00')) return quirocitasPhone(compact)
  const digits = compact.replace(/\D/g, '')
  if (country === 'US' || country === 'CA') {
    if (digits.length === 11 && digits.startsWith('1')) return { country_code: country, number: digits.slice(1) }
    return { country_code: country, number: digits }
  }
  return { country_code: country, number: digits }
}

/** Birth dates come as "1985-04-12T00:00:00"; one in the future or before 1900 is a typo. */
function plausibleBirthDate(raw: string | null | undefined): string | null {
  const iso = dateOf(raw)
  if (!iso) return null
  return iso >= '1900-01-01' && iso <= new Date().toISOString().slice(0, 10) ? iso : null
}

export interface MindbodyPatientRow {
  ref: string
  name: string
  fields: {
    first_name: string
    last_name: string | null
    email: string | null
    date_of_birth: string | null
    address: string | null
    postal_code: string | null
    city: string | null
    country: string | null
    gender: string | null
    referral_source: string | null
    emergency_contact: string | null
    status: 'active' | 'inactive'
  }
  /** Only ever fill a blank here: what the front desk writes in QuiroFlow stands against a re-sync. */
  fill: Partial<Record<'notes' | 'sticky_note', string>>
  phones: { country_code: string; number: string }[]
  createdAt: string | null
  /** Mindbody's account balance for the client, in cents of the site's currency. */
  balanceCents: number
}

export function mindbodyPatientRow(c: MindbodyClient, country = 'US'): MindbodyPatientRow {
  const first = clean(c.FirstName)
  const last = clean(c.LastName)
  const raw = [c.MobilePhone, c.HomePhone, c.WorkPhone].map(clean).filter(Boolean)
  // The client's own country when it is a two-letter code; otherwise the site's.
  const own = clean(c.Country).toUpperCase()
  const phoneCountry = /^[A-Z]{2}$/.test(own) ? own : country
  const phones = [...new Map(raw.flatMap((p) => { const n = mindbodyPhone(p, phoneCountry); return n ? [[n.number, n] as const] : [] })).values()]
  const gender = /^f(emale)?$/i.test(clean(c.Gender)) ? 'female' : /^m(ale)?$/i.test(clean(c.Gender)) ? 'male' : null
  const emergencyName = clean(c.EmergencyContactInfoName)
  const emergency = [
    emergencyName && (clean(c.EmergencyContactInfoRelationship) ? `${emergencyName} (${clean(c.EmergencyContactInfoRelationship)})` : emergencyName),
    clean(c.EmergencyContactInfoPhone),
    clean(c.EmergencyContactInfoEmail),
  ].filter(Boolean).join(' · ')
  const alerts = [clean(c.RedAlert), clean(c.YellowAlert)].filter(Boolean).join('\n')
  const createdAt = dateOf(c.CreationDate)
  return {
    ref: mbPatientRef(c),
    name: [first, last].filter(Boolean).join(' ') || clean(c.Email) || raw[0] || clean(c.Id),
    fields: {
      // A client Mindbody holds only as a phone number still needs a name here.
      first_name: first || clean(c.Email).split('@')[0] || raw[0] || 'No name',
      last_name: last || null,
      email: clean(c.Email).toLowerCase() || null,
      date_of_birth: plausibleBirthDate(c.BirthDate),
      address: [clean(c.AddressLine1), clean(c.AddressLine2)].filter(Boolean).join(', ') || null,
      postal_code: clean(c.PostalCode) || null,
      // A US address needs its state, which has no column of its own here.
      city: [clean(c.City), clean(c.State)].filter(Boolean).join(', ') || null,
      country: clean(c.Country) || null,
      gender,
      referral_source: clean(c.ReferredBy).slice(0, 200) || null,
      emergency_contact: emergency || null,
      status: c.Active === false ? 'inactive' : 'active',
    },
    fill: {
      ...(clean(c.Notes) ? { notes: clean(c.Notes) } : {}),
      // Mindbody's red and yellow alerts pop up when the client checks in: the front desk's note here.
      ...(alerts ? { sticky_note: alerts } : {}),
    },
    phones,
    createdAt: createdAt ? `${createdAt}T12:00:00.000Z` : null,
    balanceCents: cents(c.AccountBalance),
  }
}

/** Each client's usual practitioner: whoever saw them most, the latest visit breaking a tie. */
export function mindbodyUsualPractitioner(s: Pick<MindbodySnapshot, 'appointments' | 'staff'>): Map<string, string> {
  const staff = new Map(s.staff.map((st) => [st.Id, mindbodyStaffName(st)]))
  const seen = new Map<string, Map<string, { n: number; last: string }>>()
  for (const a of s.appointments) {
    if (!a.ClientId || a.IsWaitlist || /cancel/i.test(a.Status ?? '')) continue
    const name = staff.get(a.StaffId ?? NaN) || mindbodyStaffName(a.Staff)
    if (!name) continue
    const byName = seen.get(clean(a.ClientId)) ?? new Map()
    const entry = byName.get(name) ?? { n: 0, last: '' }
    entry.n++
    if (a.StartDateTime > entry.last) entry.last = a.StartDateTime
    byName.set(name, entry)
    seen.set(clean(a.ClientId), byName)
  }
  const usual = new Map<string, string>()
  for (const [client, byName] of seen) {
    const [best] = [...byName].sort((x, y) => y[1].n - x[1].n || y[1].last.localeCompare(x[1].last))
    if (best) usual.set(client, best[0])
  }
  return usual
}

// --- appointments --------------------------------------------------------------------

export type MindbodyStatus = 'booked' | 'completed' | 'cancelled' | 'no_show'

export interface MindbodyAppointmentRow {
  ref: string
  patientRef: string
  type: string
  practitioner: string
  startsAt: string
  minutes: number
  status: MindbodyStatus
  /** Past, and never marked arrived or completed in Mindbody. Comes in as attended. */
  unmarked: boolean
  note: string | null
  /** A class visit rather than a staff appointment. */
  isClass: boolean
  locationId: number | null
}

function statusOf(raw: string, past: boolean, extra: { lateCancelled?: boolean | null; missed?: boolean | null; signedIn?: boolean | null } = {}): { status: MindbodyStatus; unmarked: boolean } {
  const s = raw.toLowerCase()
  if (s === 'cancelled' || s === 'latecancelled' || extra.lateCancelled) return { status: 'cancelled', unmarked: false }
  if (s === 'noshow' || extra.missed) return { status: 'no_show', unmarked: false }
  if (s === 'completed' || s === 'arrived' || extra.signedIn) return { status: 'completed', unmarked: false }
  return past ? { status: 'completed', unmarked: true } : { status: 'booked', unmarked: false }
}

function minutesBetween(startWall: string, endWall: string | null | undefined): number | null {
  if (!endWall) return null
  const a = Date.parse(`${startWall.slice(0, 19)}Z`)
  const b = Date.parse(`${endWall.slice(0, 19)}Z`)
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? Math.round((b - a) / 60000) : null
}

export function mindbodyAppointmentRows(
  s: Pick<MindbodySnapshot, 'clients' | 'appointments' | 'sessionTypes' | 'programs' | 'staff'> & Partial<Pick<MindbodySnapshot, 'visits'>>,
  timeZone: string,
  now = new Date().toISOString(),
): { rows: MindbodyAppointmentRow[]; unknownClient: number; waitlist: number } {
  const refs = mindbodyClientRefs(s)
  const types = new Map(s.sessionTypes.map((t) => [t.Id, t]))
  const programs = new Map(s.programs.map((p) => [p.Id, clean(p.Name)]))
  const staff = new Map(s.staff.map((st) => [st.Id, mindbodyStaffName(st)]))
  const rows: MindbodyAppointmentRow[] = []
  let unknownClient = 0
  let waitlist = 0
  const seen = new Set<number>()
  for (const a of s.appointments) {
    if (seen.has(a.Id)) continue
    seen.add(a.Id)
    if (a.IsWaitlist) { waitlist++; continue }
    const patientRef = refs.get(clean(a.ClientId))
    if (!patientRef) { unknownClient++; continue }
    const startsAt = mindbodyInstant(a.StartDateTime, timeZone)
    const type = types.get(a.SessionTypeId ?? NaN)
    const minutes = Number(a.Duration) > 0 ? Number(a.Duration) : minutesBetween(a.StartDateTime, a.EndDateTime) ?? (Number(type?.DefaultTimeLength) > 0 ? Number(type!.DefaultTimeLength) : 30)
    const { status, unmarked } = statusOf(clean(a.Status), startsAt < now)
    rows.push({
      ref: mbAppointmentRef(a.Id, clean(a.ClientId)),
      patientRef,
      type: clean(type?.Name) || programs.get(a.ProgramId ?? NaN) || 'Appointment',
      practitioner: staff.get(a.StaffId ?? NaN) || mindbodyStaffName(a.Staff),
      startsAt,
      minutes,
      status,
      unmarked,
      note: clean(a.Notes) || null,
      isClass: false,
      locationId: a.LocationId ?? null,
    })
  }
  const seenVisits = new Set<number>()
  for (const v of s.visits ?? []) {
    if (!v.ClassId || seenVisits.has(v.Id)) continue
    seenVisits.add(v.Id)
    const patientRef = refs.get(clean(v.ClientId))
    if (!patientRef) { unknownClient++; continue }
    const startsAt = mindbodyInstant(v.StartDateTime, timeZone)
    const { status, unmarked } = statusOf(clean(v.AppointmentStatus), startsAt < now, { lateCancelled: v.LateCancelled, missed: v.Missed, signedIn: v.SignedIn })
    rows.push({
      ref: mbVisitRef(v.Id),
      patientRef,
      type: clean(v.Name) || 'Class',
      practitioner: staff.get(v.StaffId ?? NaN) || '',
      startsAt,
      minutes: minutesBetween(v.StartDateTime, v.EndDateTime) ?? 30,
      status,
      unmarked,
      note: null,
      isClass: true,
      locationId: v.LocationId ?? null,
    })
  }
  return { rows, unknownClient, waitlist }
}

// --- money ---------------------------------------------------------------------------------

export interface MindbodyChargeRow { ref: string; patientRef: string; number: string; totalCents: number; createdAt: string; status: 'paid' | 'unpaid'; what: string }
export interface MindbodyPaymentRow {
  ref: string
  patientRef: string
  amountCents: number
  /** A payment key every account has (seed_payment_methods). 'credit' is the client's account paying: it settles a charge and is not money. */
  method: 'card' | 'cash' | 'transfer' | 'other' | 'credit'
  paidAt: string
  /** Null for money paid onto the client's account ahead of anything bought. */
  chargeRef: string | null
}
export interface MindbodyLedger {
  charges: MindbodyChargeRow[]
  payments: MindbodyPaymentRow[]
  skipped: { noClient: number; refunds: number; free: number }
}

/** Money paid onto the client's account, not a thing bought. */
const isAccountTopUp = (item: MindbodySaleItem) => /payment on account|account payment|pay(ment)? (to|on) account/i.test(clean(item.Description))

/** How a Mindbody payment was taken, as one of the methods every clinic here has. */
export function mindbodyPaymentMethod(p: Pick<MindbodyPayment, 'Type'>): MindbodyPaymentRow['method'] {
  const type = clean(p.Type).toLowerCase()
  if (/^account/.test(type)) return 'credit'
  if (/cash/.test(type)) return 'cash'
  // A gift card or a voucher is money taken earlier, not a card payment now.
  if (/gift|voucher|prepaid|reward/.test(type)) return 'other'
  if (/credit|debit|visa|master|\bmc\b|amex|discover|card/.test(type)) return 'card'
  if (/\beft\b|\bach\b|bank|transfer|direct debit/.test(type)) return 'transfer'
  return 'other'
}

export function mindbodyLedgerRows(s: Pick<MindbodySnapshot, 'clients' | 'sales'>, timeZone: string): MindbodyLedger {
  const refs = mindbodyClientRefs(s)
  const skipped = { noClient: 0, refunds: 0, free: 0 }
  const charges: MindbodyChargeRow[] = []
  const payments: MindbodyPaymentRow[] = []
  const seen = new Set<number>()
  for (const sale of s.sales) {
    if (seen.has(sale.Id)) continue
    seen.add(sale.Id)
    const patientRef = refs.get(clean(sale.ClientId))
    if (!patientRef) { skipped.noClient++; continue }
    const items = sale.PurchasedItems ?? []
    const bought = items.filter((i) => !isAccountTopUp(i))
    const chargeCents = bought.reduce((a, i) => a + cents(i.TotalAmount), 0)
    const paid = (sale.Payments ?? []).filter((p) => cents(p.Amount) !== 0)
    // A return: money going back, which this import does not write (see the step's warning).
    if (chargeCents < 0 || paid.some((p) => cents(p.Amount) < 0)) { skipped.refunds++; continue }
    if (chargeCents === 0 && !paid.length) { skipped.free++; continue }
    const at = mindbodyInstant(sale.SaleDateTime ?? sale.SaleDate ?? '', timeZone)
    const chargeRef = chargeCents > 0 ? mbSaleRef(sale.Id) : null
    if (chargeRef) {
      const covered = paid.reduce((a, p) => a + cents(p.Amount), 0) >= chargeCents
      charges.push({
        ref: chargeRef, patientRef, number: `MBS-${sale.Id}`, totalCents: chargeCents, createdAt: at, status: covered ? 'paid' : 'unpaid',
        what: bought.map((i) => clean(i.Description)).filter(Boolean).join(', ') || 'Mindbody',
      })
    }
    paid.forEach((p, n) => {
      const method = mindbodyPaymentMethod(p)
      // Account money spent on nothing bought here is no payment at all.
      if (method === 'credit' && !chargeRef) return
      payments.push({ ref: mbPaymentRef(sale.Id, p.Id ?? n), patientRef, amountCents: cents(p.Amount), method, paidAt: at, chargeRef: method === 'credit' || bought.length ? chargeRef : null })
    })
  }
  return { charges, payments, skipped }
}

/** A patient's balance as these rows make it: money in, less what was charged. Credit is not money. */
export function mindbodyBalances(ledger: Pick<MindbodyLedger, 'charges' | 'payments'>): Map<string, number> {
  const balance = new Map<string, number>()
  for (const c of ledger.charges) balance.set(c.patientRef, (balance.get(c.patientRef) ?? 0) - c.totalCents)
  for (const p of ledger.payments) if (p.method !== 'credit') balance.set(p.patientRef, (balance.get(p.patientRef) ?? 0) + p.amountCents)
  return balance
}

// --- what the site sells -----------------------------------------------------------------

export interface MindbodyPackageTemplate {
  ref: string
  name: string
  sessionCount: number
  priceCents: number
  expiry: { count: number; unit: 'day' | 'week' | 'month' | 'year'; from: 'purchase' | 'first_session' } | null
}
export interface MindbodyServiceTemplate { ref: string; name: string; priceCents: number }

const UNLIMITED_COUNT = 1000
const MAX_BONO_SESSIONS = 100

function expiryOf(s: MindbodyService): MindbodyPackageTemplate['expiry'] {
  const unit = ({ days: 'day', day: 'day', weeks: 'week', week: 'week', months: 'month', month: 'month', years: 'year', year: 'year' } as const)[clean(s.ExpirationUnit).toLowerCase() as 'days']
  const count = Math.round(Number(s.ExpirationLength))
  if (!unit || !(count >= 1 && count <= 1000)) return null
  return { count, unit, from: /first ?visit/i.test(clean(s.ExpirationType)) ? 'first_session' : 'purchase' }
}

/**
 * The pricing options the site still sells, as what they are here: a Series
 * of 2 to 100 sessions is a bono type; a single visit is a service with its
 * price. Unlimited passes are what memberships give, and are left to them.
 */
export function mindbodyCatalogue(s: Pick<MindbodySnapshot, 'services'>): { packages: MindbodyPackageTemplate[]; services: MindbodyServiceTemplate[]; unlimited: number } {
  const packages: MindbodyPackageTemplate[] = []
  const services: MindbodyServiceTemplate[] = []
  let unlimited = 0
  for (const o of s.services) {
    if (o.Discontinued) continue
    const count = Number(o.Count) || 0
    const name = clean(o.Name)
    if (!name) continue
    if (/unlimited/i.test(clean(o.Type)) || count >= UNLIMITED_COUNT) { unlimited++; continue }
    if (count >= 2 && count <= MAX_BONO_SESSIONS) packages.push({ ref: mbPackageRef(o.Id), name, sessionCount: count, priceCents: cents(o.Price), expiry: expiryOf(o) })
    else if (count === 1) services.push({ ref: mbServiceRef(o.Id), name, priceCents: cents(o.Price) })
    else unlimited++
  }
  return { packages, services, unlimited }
}

// --- what clients hold ----------------------------------------------------------------------

export interface MindbodyBonoRow {
  ref: string
  patientRef: string
  name: string
  priceCents: number
  sessionsTotal: number
  sessionsUsed: number
  purchasedAt: string
  expiresAt: string | null
  /** The bono type it was sold from, when that is one (a Series). */
  templateRef: string | null
  /** The sale it was bought in, when it is among the sales read. */
  chargeRef: string | null
}
export interface MindbodyMembershipRow {
  /** Patient, name and start: memberships carry no reference of their own here. */
  key: string
  patientRef: string
  name: string
  priceCents: number
  interval: 'week' | 'month' | 'year'
  intervalCount: number
  startedAt: string
  status: 'active' | 'paused'
  /** Paid by another client (a family member). */
  paidByOther: boolean
}
export interface MindbodyHoldings {
  bonos: MindbodyBonoRow[]
  memberships: MindbodyMembershipRow[]
  skipped: { unlimited: number; usedUp: number; expired: number; ended: number }
}

function intervalOf(c: MindbodyContract | undefined): { interval: MindbodyMembershipRow['interval']; intervalCount: number } {
  const unit = clean(c?.AutopaySchedule?.FrequencyTimeUnit).toLowerCase()
  const n = Math.round(Number(c?.AutopaySchedule?.FrequencyValue))
  const intervalCount = n >= 1 && n <= 12 ? n : 1
  if (/week/.test(unit)) return { interval: 'week', intervalCount }
  if (/year|annual/.test(unit)) return { interval: 'year', intervalCount }
  return { interval: 'month', intervalCount }
}

export const mindbodyMembershipKey = (patientRef: string, name: string, startedAt: string) => `${patientRef}|${name.trim().toLowerCase()}|${startedAt.slice(0, 10)}`

/**
 * What each client holds that is still running: packages with sessions left
 * become bonos, charged when they were sold (the sale is the charge, in the
 * ledger), and autopay contracts still collecting become memberships.
 */
export function mindbodyHoldings(s: Pick<MindbodySnapshot, 'clients' | 'clientInfo' | 'services' | 'contracts' | 'sales'>, today = new Date().toISOString().slice(0, 10)): MindbodyHoldings {
  const refs = mindbodyClientRefs(s)
  const byProduct = new Map<number, MindbodyService>()
  for (const o of s.services) if (o.ProductId != null) byProduct.set(Number(o.ProductId), o)
  const contracts = new Map(s.contracts.map((c) => [c.Id, c]))
  const clients = new Map(s.clients.map((c) => [clean(c.Id), c]))
  // Which sale sold a package: the client, the pricing option and the day.
  const soldIn = new Map<string, { saleId: number; cents: number }>()
  for (const sale of s.sales) {
    const day = dateOf(sale.SaleDateTime ?? sale.SaleDate)
    for (const item of sale.PurchasedItems ?? []) {
      if (item.Id == null || !day) continue
      const key = `${clean(sale.ClientId)}|${item.Id}|${day}`
      if (!soldIn.has(key)) soldIn.set(key, { saleId: sale.Id, cents: cents(item.TotalAmount) })
    }
  }
  const bonos: MindbodyBonoRow[] = []
  const memberships = new Map<string, MindbodyMembershipRow>()
  const skipped = { unlimited: 0, usedUp: 0, expired: 0, ended: 0 }
  const seen = new Set<number>()
  const refsUsed = new Set<string>()
  for (const info of s.clientInfo) {
    const patientRef = refs.get(clean(info.Id))
    if (!patientRef) continue
    for (const cs of info.services) {
      if (seen.has(cs.Id) || cs.Returned) continue
      seen.add(cs.Id)
      const option = byProduct.get(Number(cs.ProductId))
      const count = Number(cs.Count) || 0
      if (count >= UNLIMITED_COUNT || /unlimited/i.test(clean(option?.Type))) { skipped.unlimited++; continue }
      const remaining = Math.max(0, Math.min(count, Number(cs.Remaining) || 0))
      if (count < 1 || remaining <= 0) { skipped.usedUp++; continue }
      const expiresAt = dateOf(cs.ExpirationDate)
      if (expiresAt && expiresAt <= today) { skipped.expired++; continue }
      const bought = dateOf(cs.PaymentDate) ?? dateOf(cs.ActiveDate) ?? today
      const sale = soldIn.get(`${clean(info.Id)}|${cs.ProductId}|${bought}`)
      const name = clean(cs.Name) || clean(option?.Name) || 'Mindbody'
      // Two of the same package activated on the same day would share a
      // reference; the second is told apart by Mindbody's own id for it.
      let ref = mbBonoRef(clean(info.Id), dateOf(cs.ActiveDate) ?? bought, name)
      if (refsUsed.has(ref)) ref = `${ref}-${cs.Id}`
      refsUsed.add(ref)
      bonos.push({
        ref,
        patientRef,
        name,
        priceCents: sale?.cents ?? cents(option?.Price),
        sessionsTotal: count,
        sessionsUsed: count - remaining,
        purchasedAt: `${bought}T12:00:00.000Z`,
        expiresAt,
        templateRef: option && count >= 2 && count <= MAX_BONO_SESSIONS ? mbPackageRef(option.Id) : null,
        chargeRef: sale && sale.cents > 0 ? mbSaleRef(sale.saleId) : null,
      })
    }
    for (const cc of info.contracts) {
      const raw = clean(cc.AutopayStatus).toLowerCase()
      const end = dateOf(cc.TerminationDate) ?? dateOf(cc.EndDate)
      if ((raw !== 'active' && raw !== 'suspended') || (end && end < today)) { skipped.ended++; continue }
      const name = clean(cc.ContractName) || 'Mindbody'
      const startedAt = `${dateOf(cc.StartDate) ?? today}T12:00:00.000Z`
      const key = mindbodyMembershipKey(patientRef, name, startedAt)
      if (memberships.has(key)) continue
      const client = clients.get(clean(info.Id))
      memberships.set(key, {
        key,
        patientRef,
        name,
        priceCents: cents(cc.NormalAutoPay),
        ...intervalOf(contracts.get(Number(cc.ContractID))),
        startedAt,
        status: raw === 'suspended' ? 'paused' : 'active',
        paidByOther: cc.PayerClientId != null && client?.UniqueId != null && Number(cc.PayerClientId) !== Number(client.UniqueId),
      })
    }
  }
  return { bonos, memberships: [...memberships.values()], skipped }
}
