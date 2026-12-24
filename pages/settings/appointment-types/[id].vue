<script setup lang="ts">
import type { Json, TablesUpdate } from '~/types/database.types'
import { formatMoney } from '~/utils/money'
import { CALENDAR_PALETTE } from '~/utils/calendarPalette'
import { DURATION_MAX, DURATION_MIN, TYPE_STAGES, centsToInput, parseEurosToCents, parseMinutes, typeProblems } from '~/utils/appointmentTypes'
import { receptionistOffersType } from '~/utils/receptionistTypes'
import { DEPOSIT_DEFAULT_HOURS_TO_PAY, DEPOSIT_DEFAULT_REMINDER_HOURS } from '~/utils/depositRelease'
import type { BusinessHours } from '~/utils/businessHours'
import type { OnlineBookingWindows } from '~/utils/bookingSlots'
import { bookingLinkQuery, bookingPageUrl } from '~/utils/bookingLink'
import { fullWeek, hoursProblems, normalizeHours } from '~/utils/clinicHours'
import { parseServiceTranslations, sameServiceText, SERVICE_NAME_MAX, serviceSource, TRANSLATED_LANGUAGES, type ServiceText, type ServiceTranslations, type TranslatedLanguage } from '~/utils/serviceTranslations'

// One appointment type, everything about it on one page: what used to be the
// row of Settings -> Appointment Types (name, duration, price, colour, stage,
// the two online switches), its per-practitioner overrides (a disclosure under
// that row), and the deeper booking rules that lived on a separate tab of
// Online Booking -- who may book it, whether the patient picks a
// practitioner, how far ahead, the deposit. Three places for one object is how
// a clinic ends up with a deposit on a type it had turned off online.
//
// One Guardar for the page. The old table saved each cell on blur, silently,
// and ignored the error.

const supabase = useSupabaseClient()
const teamDir = useTeamDirectory()
// This screen changes the clinic's appointment types: whatever it did, the
// shared list is read again the next time a screen needs it.
onBeforeUnmount(() => {
  invalidateAppointmentTypeDirectory()
  invalidateOnDuty()
})
const store = useAccountStore()
const route = useRoute()
const router = useRouter()
const t = useT()
const { showToast } = useToast()
const typeId = route.params.id as string

// Durations are string | number: v-model on a number input returns a number
// once typed and the string it was given before.
// places: appointment_type_overrides.places_per_slot, '' for the type's own.
interface OverrideForm { duration: string | number; price: string; places: string | number }
interface Form {
  name: string
  duration: string | number
  price: string
  /** appointment_types.invoice_concept: what its factura's line says; '' for its name. */
  invoiceConcept: string
  color: string
  stage: string
  forMinors: boolean
  forReferrals: boolean
  /** appointment_types.visit_mode: 'in_clinic', or 'online' for a videoconsulta. */
  visitMode: string
  /** appointment_types.video_opens_minutes_before: when the patient may enter the waiting room. */
  videoOpens: string | number
  /** appointment_types.practitioner_ids: who does it; empty for everyone. */
  practitionerIds: string[]
  /** appointment_types.clinic_ids: where it is offered; empty for every clinic. */
  clinicIds: string[]
  online: boolean
  /** appointment_types.online_description: what patients read under the name; '' for none. */
  description: string
  /**
   * appointment_types.online_translations: the name and description for the
   * booking page in English and French, '' where there is none yet.
   */
  translations: Record<TranslatedLanguage, { name: string; description: string }>
  /** The name and description those were made from (utils/serviceTranslations.ts); null for none. */
  translatedFrom: ServiceText | null
  bookableBy: string
  bypass: boolean
  maxDays: string | number
  /**
   * appointment_types.online_booking_windows: offered online only at set
   * times (PracticeHub's "special" slots). Off is null, any free time.
   */
  windowsOn: boolean
  /** Everyone's times, a full week. */
  windowsAll: BusinessHours
  /** A practitioner's own times, in place of everyone's. */
  windowsOwn: Record<string, BusinessHours>
  /** appointment_types.online_slots_per_day: how many free times a day the booking page shows; '' for all. */
  slotsPerDay: string | number
  /** Places, when the type is a class; '' for an individual visit. */
  places: string | number
  /** appointment_types.places_per_slot: patients the same practitioner takes at one start; '' or 1 for one. */
  perSlot: string | number
  /** appointment_types.capacity_units: how much of a practitioner's capacity it takes; '' or 1 for one. */
  units: string | number
  /** appointment_types.on_duty: seen by whoever is on duty, at the locations with Sala abierta. */
  onDuty: boolean
  /** appointment_types.on_duty_choice: the patient may still ask for someone. */
  onDutyChoice: boolean
  payment: boolean
  deposit: string
  /** appointment_types.deposit_hours_to_pay set: unpaid after that long, the visit is released. */
  release: boolean
  /** appointment_types.deposit_hours_to_pay, while `release` is on. */
  hoursToPay: string | number
  /** appointment_types.deposit_reminder_hours: the reminder this long before the deadline. */
  reminderHours: string | number
  /** appointment_types.deposit_on_every_booking: the receptionist's and the desk's bookings ask for it too. */
  everyBooking: boolean
  overrides: Record<string, OverrideForm>
}
interface Practitioner { id: string; full_name: string }
interface Usage { id: string; appointments: number; upcoming: number; waitlist: number; automations: string[]; receptionist: boolean }

const loaded = ref(false)
const missing = ref(false)
const form = ref<Form | null>(null)
const original = ref('')
const archivedAt = ref<string | null>(null)
const practitioners = ref<Practitioner[]>([])
const otherActive = ref<{ id: string; name: string }[]>([])
const accountMaxDays = ref(90)
// The locations with Sala abierta switched on: without one, «Con quién» is not shown.
const openRoomClinics = ref<string[]>([])
const stripeConfigured = ref(false)
const usage = ref<Usage | null>(null)
// The receptionist's stored list, read directly rather than from the usage
// RPC's `receptionist` flag: that flag is "listed by id", which is wrong both
// ways once an empty list means "any active type" (utils/receptionistTypes.ts)
// -- it said "does not offer it" for every type of a clinic that never
// restricted the list. No row at all is the same as an empty list.
const receptionistIds = ref<string[]>([])
const receptionistEnabled = ref(false)
const receptionistOffers = computed(() => receptionistOffersType({ id: typeId, archived_at: archivedAt.value }, receptionistIds.value))
// Worth a line in the archive warning only when archiving changes something
// someone set up: a receptionist that is on, or a list that names this type.
// "Any type" on a receptionist that is off would put the receptionist in
// every clinic's archive warning.
const archiveStopsReceptionist = computed(() => receptionistOffers.value && (receptionistEnabled.value || receptionistIds.value.includes(typeId)))

function toForm(row: any, overrides: { team_member_id: string; duration_minutes: number | null; price_cents: number | null; places_per_slot?: number | null }[], people: Practitioner[]): Form {
  const byMember = Object.fromEntries(overrides.map((o) => [o.team_member_id, o]))
  return {
    name: row.name ?? '',
    duration: String(row.duration_minutes ?? 30),
    price: centsToInput(row.default_price_cents ?? 0),
    invoiceConcept: row.invoice_concept ?? '',
    color: row.color ?? CALENDAR_PALETTE[0]!.hex,
    stage: row.stage ?? '',
    forMinors: !!row.for_minors,
    forReferrals: !!row.for_referrals,
    visitMode: row.visit_mode === 'online' ? 'online' : 'in_clinic',
    videoOpens: String(row.video_opens_minutes_before ?? 10),
    // Only people still on the team: someone who left is no choice to show.
    practitionerIds: ((row.practitioner_ids ?? []) as string[]).filter((id) => people.some((p) => p.id === id)),
    clinicIds: row.clinic_ids ?? [],
    online: !!row.online_booking_enabled,
    description: row.online_description ?? '',
    ...translationsForm(parseServiceTranslations(row.online_translations)),
    bookableBy: row.online_bookable_by ?? 'all',
    bypass: !!row.online_bypass_practitioner,
    maxDays: row.online_max_days_ahead != null ? String(row.online_max_days_ahead) : '',
    windowsOn: !!row.online_booking_windows,
    windowsAll: fullWeek((row.online_booking_windows as OnlineBookingWindows | null)?.all),
    // Only people still on the team, as with practitionerIds.
    windowsOwn: Object.fromEntries(
      Object.entries((row.online_booking_windows as OnlineBookingWindows | null)?.practitioners ?? {})
        .filter(([id]) => people.some((p) => p.id === id))
        .map(([id, week]) => [id, fullWeek(week)]),
    ),
    slotsPerDay: row.online_slots_per_day != null ? String(row.online_slots_per_day) : '',
    places: row.class_capacity != null ? String(row.class_capacity) : '',
    perSlot: (row.places_per_slot ?? 1) > 1 ? String(row.places_per_slot) : '',
    units: (row.capacity_units ?? 1) > 1 ? String(row.capacity_units) : '',
    onDuty: !!row.on_duty,
    onDutyChoice: row.on_duty_choice !== false,
    payment: !!row.online_payment_required,
    deposit: centsToInput(row.online_deposit_cents),
    release: row.deposit_hours_to_pay != null,
    hoursToPay: String(row.deposit_hours_to_pay ?? DEPOSIT_DEFAULT_HOURS_TO_PAY),
    reminderHours: String(row.deposit_reminder_hours ?? DEPOSIT_DEFAULT_REMINDER_HOURS),
    everyBooking: !!row.deposit_on_every_booking,
    overrides: Object.fromEntries(
      people.map((p) => {
        const o = byMember[p.id]
        return [p.id, { duration: o?.duration_minutes != null ? String(o.duration_minutes) : '', price: centsToInput(o?.price_cents), places: o?.places_per_slot != null ? String(o.places_per_slot) : '' }]
      }),
    ),
  }
}

async function load() {
  if (!store.accountId) await store.load()
  const [typeRes, peopleRes, ovrRes, othersRes, accountRes, openRoomRes] = await Promise.all([
    supabase.from('appointment_types').select('*').eq('id', typeId).maybeSingle(),
    // Active practitioners only: an override for someone who has left or does
    // not treat would be a price nobody can be booked at.
    teamDir.read('practitioners'),
    supabase.from('appointment_type_overrides').select('team_member_id, duration_minutes, price_cents, places_per_slot').eq('appointment_type_id', typeId),
    supabase.from('appointment_types').select('id, name').is('archived_at', null).neq('id', typeId),
    supabase.from('accounts').select('online_booking_max_days_ahead, stripe_publishable_key').eq('id', store.accountId!).maybeSingle(),
    supabase.from('clinics').select('name').eq('open_room', true).is('archived_at', null).order('name'),
  ])
  const firstError = typeRes.error ?? peopleRes.error ?? ovrRes.error ?? othersRes.error
  if (firstError || !typeRes.data) {
    if (firstError) showToast(firstError.message, 'error')
    missing.value = true
    loaded.value = true
    return
  }
  openRoomClinics.value = (openRoomRes.data ?? []).map((c) => c.name)
  practitioners.value = peopleRes.data ?? []
  otherActive.value = othersRes.data ?? []
  accountMaxDays.value = accountRes.data?.online_booking_max_days_ahead ?? 90
  // Payment requires Stripe to be set up for the account at all (Settings >
  // Payments) -- the same precondition card-on-file has, so the switch is
  // disabled rather than silently breaking checkout.
  stripeConfigured.value = !!accountRes.data?.stripe_publishable_key
  archivedAt.value = typeRes.data.archived_at
  form.value = toForm(typeRes.data, ovrRes.data ?? [], practitioners.value)
  original.value = JSON.stringify(form.value)
  loaded.value = true
  loadUsage()
}

async function loadUsage() {
  const [{ data, error }, receptionistRes] = await Promise.all([
    supabase.rpc('get_appointment_type_usage', { p_account_id: store.accountId! }),
    supabase.from('receptionist_config').select('enabled, bookable_appointment_type_ids').eq('account_id', store.accountId!).maybeSingle(),
  ])
  if (error || receptionistRes.error) {
    showToast((error ?? receptionistRes.error)!.message, 'error')
    return
  }
  receptionistIds.value = receptionistRes.data?.bookable_appointment_type_ids ?? []
  receptionistEnabled.value = !!receptionistRes.data?.enabled
  usage.value = ((data as Usage[] | null) ?? []).find((u) => u.id === typeId) ?? { id: typeId, appointments: 0, upcoming: 0, waitlist: 0, automations: [], receptionist: false }
}

onMounted(load)

// This service's own booking link: what a clinic puts in Google Maps or on a
// "book a first visit" button. It used to be shown nowhere, and a clinic
// pasted this settings page's own address into Google Maps instead. The
// builder in Settings › Online booking makes the rest (a channel, a
// practitioner). Built in the browser only, from window.location, as that
// page's links are.
const config = useRuntimeConfig()
const browserReady = ref(false)
onMounted(() => (browserReady.value = true))
const typeLink = computed(() =>
  browserReady.value && store.accountSlug ? `${bookingPageUrl(store.accountSlug, config.public.appDomain, window.location)}${bookingLinkQuery({ types: [typeId] })}` : '',
)
const typeLinkCopied = ref(false)
let typeLinkTimer: ReturnType<typeof setTimeout> | undefined
async function copyTypeLink() {
  try {
    await navigator.clipboard.writeText(typeLink.value)
  } catch {
    return
  }
  typeLinkCopied.value = true
  clearTimeout(typeLinkTimer)
  typeLinkTimer = setTimeout(() => (typeLinkCopied.value = false), 2000)
}
onBeforeUnmount(() => clearTimeout(typeLinkTimer))

const saved = computed(() => (original.value ? (JSON.parse(original.value) as Form) : null))
// Numbers compared as text: the form loads them as strings ("30"), and a
// number input hands back 30 once typed in -- so typing the same duration
// back counted as a change and asked to leave without saving.
const asText = (_: string, v: unknown) => (typeof v === 'number' ? String(v) : v)
const same = (a: unknown, b: unknown) => JSON.stringify(a, asText) === JSON.stringify(b, asText)

// What Save writes to appointment_types: only the columns this edit changed,
// compared against the row as it was loaded. Sending the whole form rewrote
// columns nobody touched -- renaming a type whose deposit was stored while
// payment was off deleted the deposit -- and the activity log recorded every
// one of them as that person's edit.
const changes = computed(() => {
  const out: TablesUpdate<'appointment_types'> = {}
  const f = form.value
  const before = saved.value
  if (!f || !before) return out
  if (f.name !== before.name) out.name = f.name.trim()
  if (!same(f.duration, before.duration)) out.duration_minutes = parseMinutes(f.duration)!
  if (f.price !== before.price) out.default_price_cents = priceCents.value
  if (f.invoiceConcept.trim() !== before.invoiceConcept.trim()) out.invoice_concept = f.invoiceConcept.trim() || null
  if (f.color !== before.color) out.color = f.color
  if (f.stage !== before.stage) out.stage = f.stage || null
  if (f.forMinors !== before.forMinors) out.for_minors = f.forMinors
  if (f.forReferrals !== before.forReferrals) out.for_referrals = f.forReferrals
  if (f.visitMode !== before.visitMode) out.visit_mode = f.visitMode
  if (!same(f.videoOpens, before.videoOpens)) out.video_opens_minutes_before = Math.min(60, Math.max(0, Math.round(Number(f.videoOpens) || 0)))
  if (!same([...f.practitionerIds].sort(), [...before.practitionerIds].sort())) out.practitioner_ids = f.practitionerIds
  if (!same([...f.clinicIds].sort(), [...before.clinicIds].sort())) out.clinic_ids = f.clinicIds
  if (f.online !== before.online) out.online_booking_enabled = f.online
  if (f.description.trim() !== before.description.trim()) out.online_description = f.description.trim() || null
  const translations = translationsValue(f)
  if (!same(translations, translationsValue(before))) out.online_translations = translations as unknown as Json
  if (f.bookableBy !== before.bookableBy) out.online_bookable_by = f.bookableBy
  if (f.bypass !== before.bypass) out.online_bypass_practitioner = f.bypass
  if (!same(f.maxDays, before.maxDays)) out.online_max_days_ahead = parseMinutes(f.maxDays)
  const windows = windowsValue(f)
  if (!same(windows, windowsValue(before))) out.online_booking_windows = windows as unknown as Json
  if (!same(f.slotsPerDay, before.slotsPerDay)) out.online_slots_per_day = String(f.slotsPerDay).trim() === '' ? null : Number(f.slotsPerDay)
  if (!same(f.places, before.places)) out.class_capacity = String(f.places).trim() === '' ? null : Number(f.places)
  if (!same(f.perSlot, before.perSlot)) out.places_per_slot = String(f.perSlot).trim() === '' ? 1 : Number(f.perSlot)
  if (!same(f.units, before.units)) out.capacity_units = String(f.units).trim() === '' ? 1 : Number(f.units)
  if (f.onDuty !== before.onDuty) out.on_duty = f.onDuty
  if (f.onDutyChoice !== before.onDutyChoice) out.on_duty_choice = f.onDutyChoice
  if (f.payment !== before.payment) out.online_payment_required = f.payment
  // A deposit only means something while payment is taken at booking, and
  // the field is hidden otherwise. So: written as typed while payment is on;
  // cleared when this edit turns payment off; and otherwise left as stored --
  // unless the price is now below it, which the deposit check would refuse
  // for a field nobody can see.
  const payment = f.online && f.payment
  const storedDeposit = parseEurosToCents(before.deposit)
  if (payment) {
    if (!same(f.deposit, before.deposit)) out.online_deposit_cents = parseEurosToCents(f.deposit)
  } else if (storedDeposit !== null) {
    const price = out.default_price_cents ?? parseEurosToCents(before.price) ?? 0
    if ((before.online && before.payment) || storedDeposit > price) out.online_deposit_cents = null
  }
  // When an unpaid deposit releases the visit (utils/depositRelease.ts), and
  // whose bookings ask for it. Written only while payment is on, where the
  // fields are shown; turned off, payment asks for nothing, so they rest.
  if (payment) {
    const hours = (x: Form) => (x.release ? Number(x.hoursToPay) : null)
    if (hours(f) !== hours(before)) out.deposit_hours_to_pay = hours(f)
    if (f.release && !same(f.reminderHours, before.reminderHours)) out.deposit_reminder_hours = Number(f.reminderHours)
    if (f.everyBooking !== before.everyBooking) out.deposit_on_every_booking = f.everyBooking
  }
  return out
})
const overrideChanges = computed(() => {
  const before = saved.value?.overrides ?? {}
  return Object.entries(form.value?.overrides ?? {}).filter(([id, o]) => !same(o, before[id] ?? { duration: '', price: '', places: '' }))
})
const dirty = computed(() => Object.keys(changes.value).length > 0 || overrideChanges.value.length > 0)

// What online_booking_windows is stored as: null when off, otherwise
// everyone's week and the weeks of those who have their own.
function windowsValue(f: Form): OnlineBookingWindows | null {
  if (!f.windowsOn) return null
  const own = Object.entries(f.windowsOwn).filter(([id]) => windowPractitioners.value.some((p) => p.id === id))
  return { all: normalizeHours(f.windowsAll), ...(own.length ? { practitioners: Object.fromEntries(own.map(([id, week]) => [id, normalizeHours(week)])) } : {}) }
}
// Who can have times of their own: whoever does the type.
const windowPractitioners = computed(() => {
  const only = form.value?.practitionerIds ?? []
  return practitioners.value.filter((p) => only.length === 0 || only.includes(p.id))
})

// --- In other languages ------------------------------------------------------
//
// The name and description in English and French for the booking page in
// those languages (utils/serviceTranslations.ts). Made by AI on Save whenever
// they are missing or were made from an older name or description, shown
// here, and corrected by hand like any other field. What is corrected stays
// until the Spanish it translates changes.
const LANGUAGE_LABELS: Record<TranslatedLanguage, string> = { en: 'English', fr: 'Français' }

function translationsForm(stored: ServiceTranslations | null): Pick<Form, 'translations' | 'translatedFrom'> {
  const text = (lang: TranslatedLanguage) => ({ name: stored?.[lang]?.name ?? '', description: stored?.[lang]?.description ?? '' })
  return { translations: { en: text('en'), fr: text('fr') }, translatedFrom: stored?.from ?? null }
}
// What online_translations is stored as: null when no language has a name.
function translationsValue(f: Form): ServiceTranslations | null {
  const filled = TRANSLATED_LANGUAGES.filter((lang) => f.translations[lang].name.trim())
  if (!filled.length) return null
  const from = f.translatedFrom ?? serviceSource(f.name, f.description)
  const out: ServiceTranslations = { from }
  for (const lang of filled) {
    const own = f.translations[lang]
    out[lang] = { name: own.name.trim(), description: from.description ? own.description.trim() || null : null }
  }
  return out
}
// The Spanish has changed since they were made: Save makes them again.
const translationsOutdated = computed(() => {
  const f = form.value
  if (!f?.translatedFrom || !TRANSLATED_LANGUAGES.some((lang) => f.translations[lang].name.trim())) return false
  return !sameServiceText(f.translatedFrom, serviceSource(f.name, f.description))
})

const translating = ref(false)
async function requestTranslation(source: ServiceText): Promise<ServiceTranslations | null> {
  try {
    const res = await $fetch<{ available: boolean; translation?: ServiceTranslations | null }>('/api/appointment-types/translate', {
      method: 'POST',
      body: { name: source.name, description: source.description ?? '' },
    })
    return res.available ? parseServiceTranslations(res.translation) : null
  } catch {
    return null
  }
}
function putTranslation(f: Form, lang: TranslatedLanguage, made: ServiceTranslations) {
  f.translations[lang] = { name: made[lang]?.name ?? '', description: made[lang]?.description ?? '' }
}
// "Traducir con IA": everything again from the Spanish as it is now, over
// whatever is there. Unsaved, like any edit.
async function translateNow() {
  const f = form.value
  const source = f ? serviceSource(f.name, f.description) : null
  if (!f || !source?.name || translating.value) return
  translating.value = true
  const made = await requestTranslation(source)
  translating.value = false
  if (!made) {
    showToast(t('Could not translate it just now. Try again in a moment, or write it yourself.', 'Ahora mismo no se ha podido traducir. Prueba en un momento o escríbelo tú.'), 'error')
    return
  }
  for (const lang of TRANSLATED_LANGUAGES) putTranslation(f, lang, made)
  f.translatedFrom = source
}
// On Save: what this edit leaves missing or out of date is made again,
// language by language. One corrected by hand in this edit is kept, unless it
// was emptied. Only for a type offered online -- nobody else reads them, and
// the booking page makes them itself for one switched on later. If the model
// cannot answer, the type saves anyway and keeps what it had.
async function fillTranslations(f: Form, before: Form) {
  const source = serviceSource(f.name, f.description)
  if (!source.name) return
  const edited = TRANSLATED_LANGUAGES.filter((lang) => !same(f.translations[lang], before.translations[lang]))
  const sourceChanged = !(f.translatedFrom && sameServiceText(f.translatedFrom, source))
  const needed = TRANSLATED_LANGUAGES.filter((lang) => !f.translations[lang].name.trim() || (sourceChanged && !edited.includes(lang)))
  if (!needed.length) {
    if (edited.length) f.translatedFrom = source
    return
  }
  if (!f.online) return
  const made = await requestTranslation(source)
  if (!made) return
  for (const lang of needed) putTranslation(f, lang, made)
  f.translatedFrom = source
}

function setOwnWindows(id: string) {
  if (!form.value) return
  form.value.windowsOwn = { ...form.value.windowsOwn, [id]: fullWeek(form.value.windowsAll) }
}
function clearOwnWindows(id: string) {
  if (!form.value) return
  const { [id]: _, ...rest } = form.value.windowsOwn
  form.value.windowsOwn = rest
}

// --- Validation -------------------------------------------------------------------
const problems = computed(() =>
  form.value
    ? typeProblems(
        { id: typeId, name: form.value.name, duration: form.value.duration, price: form.value.price, paymentRequired: form.value.online && form.value.payment, deposit: form.value.deposit, maxDaysAhead: form.value.maxDays },
        archivedAt.value ? [] : otherActive.value,
      )
    : {},
)
// A class: its places are the class's, so nobody has places of their own.
const classType = computed(() => String(form.value?.places ?? '').trim() !== '')
const isOnDuty = computed(() => !!form.value?.onDuty && openRoomClinics.value.length > 0 && !classType.value)
// The type's own places at one start, shown where a practitioner has none.
const typePlaces = computed(() => {
  const n = Number(String(form.value?.perSlot ?? '').trim() || 1)
  return Number.isInteger(n) && n >= 1 ? n : 1
})
// Whether a practitioner has anything of their own, for the button that clears it.
function hasOwn(id: string) {
  const o = form.value?.overrides[id]
  return !!(o && (String(o.duration).trim() || String(o.price).trim() || String(o.places ?? '').trim()))
}
// The per-practitioner table: a places column unless the type is a class.
const overrideGrid = computed(() => (classType.value ? 'grid-cols-[minmax(0,1fr)_100px_110px_64px]' : 'grid-cols-[minmax(0,1fr)_88px_100px_76px_64px]'))
// A practitioner's own places at one start: '' for the type's own (null).
function parseOverridePlaces(v: string | number | null | undefined): number | null {
  const t = String(v ?? '').trim()
  return t === '' ? null : Number(t)
}
const overrideProblems = computed(() => {
  const out: Record<string, { duration?: boolean; price?: boolean; places?: boolean }> = {}
  for (const [id, o] of Object.entries(form.value?.overrides ?? {})) {
    const d = parseMinutes(o.duration)
    const p = parseEurosToCents(o.price)
    const n = parseOverridePlaces(o.places)
    const bad = {
      duration: d !== null && (Number.isNaN(d) || d < DURATION_MIN || d > DURATION_MAX),
      price: p !== null && (Number.isNaN(p) || p < 0),
      places: n !== null && (!Number.isInteger(n) || n < 1 || n > 50),
    }
    if (bad.duration || bad.price || bad.places) out[id] = bad
  }
  return out
})
// A class has between 2 and 200 places (the column's own check); empty is an
// individual visit.
const placesProblem = computed(() => {
  const v = String(form.value?.places ?? '').trim()
  if (v === '') return false
  const n = Number(v)
  return !Number.isInteger(n) || n < 2 || n > 200
})
// Between 1 and 25 (appointment_types_capacity_units_check); empty is one.
const unitsProblem = computed(() => {
  const v = String(form.value?.units ?? '').trim()
  return v !== '' && !(Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 25)
})
// Between 1 and 50 at a time (the column's own check); empty is one. Not on a
// class, whose places are its sessions' (appointment_types_places_or_class_check).
const perSlotProblem = computed(() => {
  const v = String(form.value?.perSlot ?? '').trim()
  if (v === '') return false
  const n = Number(v)
  return !Number.isInteger(n) || n < 1 || n > 50
})
// Between 1 and 24 a day (the column's own check); empty shows every free time.
const slotsPerDayProblem = computed(() => {
  const v = String(form.value?.slotsPerDay ?? '').trim()
  if (v === '') return false
  const n = Number(v)
  return !Number.isInteger(n) || n < 1 || n > 24
})
// Each week of times as the hours editor checks it; nothing while they are off.
const windowProblems = computed(() => {
  const f = form.value
  if (!f?.windowsOn) return { all: {}, own: {} as Record<string, ReturnType<typeof hoursProblems>> }
  return { all: hoursProblems(f.windowsAll), own: Object.fromEntries(Object.entries(f.windowsOwn).map(([id, week]) => [id, hoursProblems(week)])) }
})
const windowsInvalid = computed(() => Object.keys(windowProblems.value.all).length > 0 || Object.values(windowProblems.value.own).some((p) => Object.keys(p).length > 0))
// Hours to pay, 1 to a week; the reminder before the deadline, under it.
const releaseProblem = computed<'hours' | 'reminder' | null>(() => {
  const f = form.value
  if (!f?.online || !f.payment || !f.release) return null
  const hours = Number(String(f.hoursToPay).trim())
  if (String(f.hoursToPay).trim() === '' || !Number.isInteger(hours) || hours < 1 || hours > 168) return 'hours'
  const remind = Number(String(f.reminderHours).trim())
  if (String(f.reminderHours).trim() === '' || !Number.isInteger(remind) || remind < 0 || remind >= hours) return 'reminder'
  return null
})
const canSave = computed(() => Object.keys(problems.value).length === 0 && Object.keys(overrideProblems.value).length === 0 && !placesProblem.value && !perSlotProblem.value && !unitsProblem.value && !slotsPerDayProblem.value && !windowsInvalid.value && !releaseProblem.value)
const priceCents = computed(() => {
  const p = parseEurosToCents(form.value?.price ?? '')
  return p === null || Number.isNaN(p) ? 0 : p
})

// --- Save / discard -------------------------------------------------------------
const saving = ref(false)
const tried = ref(false)
const depositOverOpen = ref(false)

async function save() {
  if (!form.value || saving.value) return
  tried.value = true
  if (problems.value.deposit === 'deposit_over_price') {
    depositOverOpen.value = true
    return
  }
  if (!canSave.value) {
    showToast(t('Some fields need fixing before this can be saved.', 'Hay campos por corregir antes de guardar.'), 'error')
    return
  }
  saving.value = true
  const f = form.value
  const before = saved.value!
  await fillTranslations(f, before)
  const values = changes.value
  if (Object.keys(values).length) {
    const { error } = await supabase.from('appointment_types').update(values).eq('id', typeId).select('id').single()
    if (error) {
      saving.value = false
      showToast(
        error.code === '23505' ? t('There is already an active type with that name.', 'Ya hay un tipo activo con ese nombre.') : error.message,
        'error',
        8000,
      )
      return
    }
  }

  // Overrides: only the rows that changed. Absence means "use the type's own
  // duration and price", so emptying both fields deletes the row rather than
  // storing two nulls.
  const writes: PromiseLike<{ error: { message: string } | null }>[] = overrideChanges.value
    .map(async ([memberId, o]) => {
      const duration = parseMinutes(o.duration)
      const price = parseEurosToCents(o.price)
      // Not for a class: its places are the class's (appointment_types_places_or_class_check).
      const places = classType.value ? null : parseOverridePlaces(o.places)
      if (duration === null && price === null && places === null) {
        return supabase.from('appointment_type_overrides').delete().eq('appointment_type_id', typeId).eq('team_member_id', memberId)
      }
      return supabase
        .from('appointment_type_overrides')
        .upsert(
          { account_id: store.accountId!, appointment_type_id: typeId, team_member_id: memberId, duration_minutes: duration, price_cents: price, places_per_slot: places },
          { onConflict: 'appointment_type_id,team_member_id' },
        )
    })
  const results = await Promise.all(writes)
  saving.value = false
  const overrideError = results.find((r) => r.error)?.error
  if (overrideError) {
    showToast(t(`The type was saved, but not every practitioner's price: ${overrideError.message}`, `El tipo se ha guardado, pero no todos los precios por profesional: ${overrideError.message}`), 'error', 8000)
    return
  }
  tried.value = false
  // The form holds what is stored now. A deposit edited while payment was
  // switched off again was not written, so it goes back to what it was.
  if (values.name !== undefined) f.name = values.name
  if (values.online_description !== undefined) f.description = values.online_description ?? ''
  if (values.online_deposit_cents !== undefined) f.deposit = centsToInput(values.online_deposit_cents)
  else if (!(f.online && f.payment)) f.deposit = before.deposit
  original.value = JSON.stringify(f)
  showToast(t('Saved', 'Guardado'))
}
function discard() {
  form.value = JSON.parse(original.value)
  tried.value = false
}

// --- Leaving with unsaved changes -------------------------------------------------
const pendingLeave = ref<string | null>(null)
const leaveOpen = ref(false)
onBeforeRouteLeave((to) => {
  if (!dirty.value || pendingLeave.value === to.fullPath) return true
  pendingLeave.value = to.fullPath
  leaveOpen.value = true
  return false
})
function leaveAnyway() {
  const to = pendingLeave.value
  leaveOpen.value = false
  if (to) router.push(to)
}
function stayHere() {
  leaveOpen.value = false
  pendingLeave.value = null
}
function onBeforeUnload(e: BeforeUnloadEvent) {
  if (dirty.value) e.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload))

// --- Archive / delete / reactivate -----------------------------------------------
const archiveOpen = ref(false)
const deleteOpen = ref(false)
const closing = ref(false)

function backToList(message: string) {
  showToast(message)
  pendingLeave.value = '/settings/appointment-types'
  router.push('/settings/appointment-types')
}

async function archive() {
  closing.value = true
  const { error } = await supabase.from('appointment_types').update({ archived_at: new Date().toISOString() }).eq('id', typeId).select('id').single()
  closing.value = false
  if (error) {
    showToast(error.message, 'error', 8000)
    return
  }
  archiveOpen.value = false
  backToList(t(`${saved.value?.name} archived.`, `${saved.value?.name} archivado.`))
}

async function remove() {
  closing.value = true
  const { error } = await supabase.from('appointment_types').delete().eq('id', typeId)
  closing.value = false
  if (error) {
    // guard_appointment_type_delete: an appointment arrived since the page loaded.
    showToast(error.message, 'error', 8000)
    deleteOpen.value = false
    loadUsage()
    return
  }
  deleteOpen.value = false
  backToList(t(`${saved.value?.name} deleted.`, `${saved.value?.name} eliminado.`))
}

async function reactivate() {
  const { error } = await supabase.from('appointment_types').update({ archived_at: null }).eq('id', typeId).select('id').single()
  if (error) {
    showToast(
      error.code === '23505'
        ? t('There is already an active type with this name. Rename this one, save, and reactivate it.', 'Ya hay un tipo activo con este nombre. Cámbiale el nombre a este, guarda y reactívalo.')
        : error.message,
      'error',
      8000,
    )
    return
  }
  archivedAt.value = null
  showToast(t('Offered again.', 'Vuelve a ofrecerse.'))
}

// --- Display ----------------------------------------------------------------------
// "Ajuste" is the chiropractor's word for the usual visit: a physio sees
// "Sesión", a podiatrist "Consulta" (Settings › Clinic type).
const { visitWord } = useClinicType()
const STAGES = computed(() => [{ value: '', label: t('Not set', 'Sin indicar') }, ...TYPE_STAGES.map((s) => ({ value: s.value, label: s.value === 'adjustment' ? visitWord.value : t(s.en, s.es) }))])
const WHO = computed(() => [
  { value: 'all', label: t('Everyone', 'Todos') },
  { value: 'new_patients', label: t('New patients', 'Pacientes nuevos') },
  { value: 'existing_patients', label: t('Existing patients', 'Pacientes actuales') },
])
function appointmentsText(n: number) {
  return n === 1 ? t('1 appointment', '1 cita') : t(`${n.toLocaleString('es-ES')} appointments`, `${n.toLocaleString('es-ES')} citas`)
}
const subtitle = computed(() => {
  const s = saved.value
  if (!s) return ''
  return `${s.duration} min · ${formatMoney(parseEurosToCents(s.price) ?? 0)}`
})

// --- Tabs -------------------------------------------------------------------------
//
// Three tabs instead of one 4,000 px page. The tab is the URL's hash, so the
// links other pages already make (`#online` from Settings › Online booking)
// open on the right one, and reloading keeps it. «Where it is used» is gone:
// the numbers are in Reports, and what matters before archiving is said in
// the archive dialog.
type Tab = 'tipo' | 'online' | 'profesionales'
const TABS = computed<{ id: Tab; label: string }[]>(() => [
  { id: 'tipo', label: t('The type', 'El tipo') },
  { id: 'online', label: t('Online booking', 'Reserva online') },
  { id: 'profesionales', label: t('Per practitioner', 'Por profesional') },
])
const tab = computed<Tab>(() => {
  const h = route.hash.replace('#', '')
  return h === 'online' || h === 'profesionales' ? h : 'tipo'
})
function openTab(id: Tab) {
  router.replace({ hash: id === 'tipo' ? '' : `#${id}` })
}

// --- More actions (⋯) ----------------------------------------------------------------
const menuOpen = ref(false)
const menuRoot = ref<HTMLElement | null>(null)
function onDocClick(e: MouseEvent) {
  if (menuOpen.value && menuRoot.value && !menuRoot.value.contains(e.target as Node)) menuOpen.value = false
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') menuOpen.value = false
}
onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKey)
})
onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKey)
})
function openArchive() {
  menuOpen.value = false
  archiveOpen.value = true
}
function openDelete() {
  menuOpen.value = false
  deleteOpen.value = true
}

// --- Who does it ----------------------------------------------------------------------
//
// One switch per practitioner, on for everyone to start with. Stored as
// before: an empty practitioner_ids is "everyone", so someone who joins the
// team later does the types nobody was switched off on, and not the ones
// whose list was chosen by hand.
function doesIt(id: string) {
  const ids = form.value?.practitionerIds ?? []
  return ids.length === 0 || ids.includes(id)
}
function setDoesIt(id: string, on: boolean) {
  const f = form.value
  if (!f) return
  const current = f.practitionerIds.length ? f.practitionerIds : practitioners.value.map((p) => p.id)
  const next = on ? [...new Set([...current, id])] : current.filter((x) => x !== id)
  // Nobody would be stored as [], which means everyone: the last one stays on.
  if (next.length === 0) return
  // Everyone on again is "everyone", so a newcomer is included.
  f.practitionerIds = practitioners.value.every((p) => next.includes(p.id)) ? [] : next
}
const onlyOneDoesIt = computed(() => practitioners.value.filter((p) => doesIt(p.id)).length === 1)

// The automations that only send for this type, by name, for the archive warning.
const automationNames = computed(() => (usage.value?.automations ?? []).map((n) => `«${n}»`).join(', '))

// The English and French, folded under one line until someone wants to see them.
const translationsOpen = ref(false)

const inputClass = 'h-9 touch:h-11 rounded-ctl border bg-surface px-3 text-[15px] font-normal text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'
// One setting per row: what it is on the left, the control on the right.
const row = 'flex items-center gap-6 border-t border-line-row py-3.5'
const labelCol = 'flex min-w-0 flex-1 flex-col gap-0.5 text-[14.5px] text-ink-900'
const hint = 'text-[13px] font-normal leading-snug text-ink-500'
const errorText = 'text-[13px] font-normal text-danger-text'
</script>

<template>
  <div class="relative flex h-full flex-col">
    <div class="flex-1 overflow-y-auto">
      <div class="flex flex-col gap-6 p-4 pb-32 sm:px-6 sm:pt-6">
        <SettingsNav />
        <UiEmptyState v-if="loaded && missing" class="min-w-0 flex-1 !items-start !justify-start !px-0 !py-0" :title="t('This appointment type does not exist, or is not yours.', 'Este tipo de cita no existe o no es tuyo.')" data-cy="type-missing">
          <template #actions>
            <NuxtLink to="/settings/appointment-types" class="inline-flex h-9 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[13px] font-normal text-ink-500 hover:border-line-controlHover touch:h-11">{{ t('Back to appointment types', 'Volver a tipos de cita') }}</NuxtLink>
          </template>
        </UiEmptyState>
        <div v-else-if="!form" class="flex min-w-0 max-w-[720px] flex-1 flex-col gap-4" aria-hidden="true">
          <UiSkeleton class="h-24 w-full rounded-card" />
          <UiSkeleton class="h-64 w-full rounded-card" />
        </div>
        <main v-else-if="form" class="flex min-w-0 max-w-[720px] flex-1 flex-col gap-6" data-cy="type-page" :data-ready="loaded ? 'true' : undefined">
          <header class="flex flex-col gap-2.5">
            <NuxtLink to="/settings/appointment-types" class="inline-flex items-center gap-1.5 self-start text-[13px] text-ink-500 hover:text-ink-900" data-cy="type-back">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M10 3.5L5.5 8l4.5 4.5" /></svg>
              {{ t('Appointment Types', 'Tipos de cita') }}
            </NuxtLink>
            <div v-if="saved" class="flex items-center gap-3">
              <span class="h-3 w-3 shrink-0 rounded-full" :style="{ background: saved.color }" aria-hidden="true" />
              <h1 class="min-w-0 truncate text-[26px] font-medium tracking-tightTitle text-ink-900" data-cy="type-title">{{ saved.name }}</h1>
              <span v-if="archivedAt" class="text-[14px] text-ink-500" data-cy="type-archived-chip">{{ t('Archived', 'Archivado') }}</span>
              <div v-if="!archivedAt" ref="menuRoot" class="relative ml-auto">
                <button
                  type="button"
                  data-cy="type-more"
                  :aria-label="t('More actions: archive or delete', 'Más acciones: archivar o eliminar')"
                  :title="t('Archive or delete', 'Archivar o eliminar')"
                  :aria-expanded="menuOpen"
                  aria-haspopup="menu"
                  class="flex h-[34px] w-[34px] items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11"
                  :class="menuOpen ? 'bg-surface-subtle text-ink-900' : ''"
                  @click="menuOpen = !menuOpen"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="12.5" cy="8" r="1.3" /></svg>
                </button>
                <div v-if="menuOpen" role="menu" class="absolute right-0 top-10 z-20 flex w-[300px] flex-col rounded-card border border-line bg-surface p-1.5 shadow-popover">
                  <button
                    type="button"
                    role="menuitem"
                    data-cy="type-archive"
                    :disabled="dirty || !usage"
                    class="flex flex-col gap-0.5 rounded-ctl px-3 py-2.5 text-left text-[14.5px] text-ink-900 hover:bg-surface-subtle disabled:cursor-not-allowed disabled:text-ink-faint"
                    @click="openArchive"
                  >
                    {{ t('Archive', 'Archivar') }}
                    <span class="text-[13px] leading-snug text-ink-500">{{ dirty ? t('Save or discard your changes first.', 'Guarda o descarta los cambios antes.') : t(`No longer offered. Its ${usage?.appointments ?? 0} appointments keep it.`, `Deja de ofrecerse. Sus ${usage?.appointments ?? 0} citas se quedan.`) }}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-cy="type-delete"
                    :disabled="dirty || !usage || usage.appointments > 0"
                    class="flex flex-col gap-0.5 rounded-ctl px-3 py-2.5 text-left text-[14.5px] text-danger-text hover:bg-surface-subtle disabled:cursor-not-allowed disabled:text-ink-faint"
                    @click="openDelete"
                  >
                    {{ t('Delete', 'Eliminar') }}
                    <span v-if="(usage?.appointments ?? 0) > 0" class="text-[13px] leading-snug text-ink-500" data-cy="type-delete-unavailable">{{ t(`Not possible: ${appointmentsText(usage!.appointments)} use it. Archive it instead.`, `No se puede: ${appointmentsText(usage!.appointments)} lo usan. Archívalo.`) }}</span>
                    <span v-else class="text-[13px] leading-snug text-ink-500">{{ t('No appointment has used it, so it can be removed entirely.', 'Ninguna cita lo ha usado, así que se puede eliminar del todo.') }}</span>
                  </button>
                </div>
              </div>
            </div>
            <span v-if="saved" class="text-[14px] text-ink-500" data-cy="type-subtitle">{{ subtitle }}</span>
            <nav :aria-label="t('Parts of the appointment type', 'Partes del tipo de cita')" class="mt-2 flex gap-7 border-b border-line">
              <button
                v-for="x in TABS"
                :key="x.id"
                type="button"
                :data-cy="`type-tab-${x.id}`"
                :aria-current="tab === x.id ? 'page' : undefined"
                class="relative -mb-px pb-3 text-[14.5px]"
                :class="tab === x.id ? 'border-b-2 border-ink-900 font-medium text-ink-900' : 'text-ink-500 hover:text-ink-900'"
                @click="openTab(x.id)"
              >
                {{ x.label }}
              </button>
            </nav>
          </header>

          <p v-if="archivedAt" class="flex flex-wrap items-center gap-3 border-b border-line-row pb-4 text-[14px] text-ink-700" data-cy="type-archived-banner">
            <span class="flex-1">{{ t('Archived: not offered in the calendar, online booking or any picker. It stays on its appointments, in reports and in billing.', 'Archivado: no se ofrece en el calendario, la reserva online ni los selectores. Sigue en sus citas, en los informes y en los cobros.') }}</span>
            <UiBtn data-cy="type-page-reactivate" @click="reactivate">
              {{ t('Reactivate', 'Reactivar') }}
            </UiBtn>
          </p>

          <!-- El tipo -->
          <section v-show="tab === 'tipo'" aria-labelledby="h-basico" class="flex flex-col">
            <h2 id="h-basico" class="sr-only">{{ t('The type', 'El tipo') }}</h2>
            <label :class="row">
              <span :class="labelCol">
                {{ t('Name', 'Nombre') }}
                <span v-if="tried && problems.name === 'name_missing'" :class="errorText" data-cy="type-error-name">{{ t('A type needs a name.', 'El tipo necesita un nombre.') }}</span>
                <span v-else-if="problems.name === 'name_taken'" :class="errorText" data-cy="type-error-name">{{ t('Another type already has this name.', 'Otro tipo ya tiene este nombre.') }}</span>
                <span v-else :class="hint">{{ t('Patients see it when they book and in their reminders.', 'Lo ven los pacientes al reservar y en sus recordatorios.') }}</span>
              </span>
              <input v-model="form.name" data-cy="type-name" type="text" :class="[inputClass, 'w-[320px]', tried && problems.name ? 'border-danger-text' : 'border-line-control']" />
            </label>
            <label :class="row">
              <span :class="labelCol">
                {{ t('Duration', 'Duración') }}
                <span :class="problems.duration ? errorText : hint" :data-cy="problems.duration ? 'type-error-duration' : undefined">{{ t(`Between ${DURATION_MIN} and ${DURATION_MAX}.`, `Entre ${DURATION_MIN} y ${DURATION_MAX}.`) }}</span>
              </span>
              <span class="flex items-center gap-2">
                <input v-model="form.duration" data-cy="type-duration" type="number" :min="DURATION_MIN" :max="DURATION_MAX" step="5" inputmode="numeric" :class="[inputClass, 'w-[100px] text-right', problems.duration ? 'border-danger-text' : 'border-line-control']" />
                <span class="w-6 text-[14px] text-ink-500">min</span>
              </span>
            </label>
            <label :class="row">
              <span :class="labelCol">
                {{ t('Price', 'Precio') }}
                <span v-if="problems.price" :class="errorText" data-cy="type-error-price">{{ t('Not an amount.', 'No es un importe.') }}</span>
                <span v-else :class="hint">{{ t('What is charged when the appointment is closed. 0 if it is not charged.', 'Lo que se cobra al cerrar la cita. 0 si no se cobra.') }}</span>
              </span>
              <span class="flex items-center gap-2">
                <input v-model="form.price" data-cy="type-price" type="text" inputmode="decimal" :class="[inputClass, 'w-[100px] text-right', problems.price ? 'border-danger-text' : 'border-line-control']" />
                <span class="w-6 text-[14px] text-ink-500">{{ currencySymbol() }}</span>
              </span>
            </label>
            <label :class="row">
              <span :class="labelCol">
                {{ t('Concept on the factura', 'Concepto en la factura') }}
                <span :class="hint">{{ t('What the factura line says. Empty: the name. Changes apply to new facturas only.', 'Lo que pone la línea de la factura. Vacío: el nombre. Los cambios valen para las facturas nuevas.') }}</span>
              </span>
              <input v-model="form.invoiceConcept" data-cy="type-invoice-concept" type="text" maxlength="300" :placeholder="form.name" :class="[inputClass, 'w-[320px] border-line-control']" />
            </label>
            <div :class="[row, '!items-start']">
              <span :class="labelCol">
                {{ t('Colour in the calendar', 'Color en el calendario') }}
              </span>
              <CalendarColorPicker
                v-model="form.color"
                :label="t('Colour in the calendar', 'Color en el calendario')"
                swatch-cy="type-color"
                :preview="{ title: t('Patient name', 'Nombre del paciente'), meta: `10:00 · ${form.name || t('Appointment type', 'Tipo de cita')}` }"
              />
            </div>
            <label :class="row">
              <span :class="labelCol">
                {{ t('Which visit it is', 'Qué visita es') }}
                <span :class="hint">{{ t('How Statistics, the AI receptionist and automations know which is the first visit, the report or an adjustment.', 'Así saben Estadísticas, la recepcionista IA y las automatizaciones cuál es la primera visita, el informe o un ajuste.') }}</span>
              </span>
              <select v-model="form.stage" data-cy="type-stage" :class="[inputClass, 'w-[220px] border-line-control']">
                <option v-for="s in STAGES" :key="s.value" :value="s.value">{{ s.label }}</option>
              </select>
            </label>
            <label :class="row">
              <span :class="labelCol">
                {{ t('Where it happens', 'Dónde se hace') }}
                <span :class="hint">{{ t('Online: the patient gets a link and joins the video call from their phone or computer.', 'Online: el paciente recibe un enlace y entra a la videollamada desde el móvil o el ordenador.') }}</span>
              </span>
              <select v-model="form.visitMode" data-cy="type-visit-mode" :class="[inputClass, 'w-[220px] border-line-control']">
                <option value="in_clinic">{{ t('At the clinic', 'En la clínica') }}</option>
                <option value="online">{{ t('Online (video call)', 'Online (videoconsulta)') }}</option>
              </select>
            </label>
            <label v-if="form.visitMode === 'online'" :class="row">
              <span :class="labelCol">
                {{ t('Waiting room opens', 'La sala de espera se abre') }}
                <span :class="hint">{{ t('Before the time of the visit. The patient enters the call only when you start it.', 'Antes de la hora de la cita. El paciente entra a la llamada solo cuando tú la empiezas.') }}</span>
              </span>
              <span class="flex items-center gap-2">
                <input v-model="form.videoOpens" data-cy="type-video-opens" type="number" min="0" max="60" step="5" inputmode="numeric" :class="[inputClass, 'w-[100px] text-right border-line-control']" />
                <span class="text-[14px] text-ink-500">{{ t('min before', 'min antes') }}</span>
              </span>
            </label>
            <label v-if="String(form.places).trim() === ''" :class="row">
              <span :class="labelCol">
                {{ t('Patients of this type at the same time', 'Pacientes de este tipo a la misma hora') }}
                <span v-if="perSlotProblem" :class="errorText" data-cy="type-error-per-slot">{{ t('Between 1 and 50.', 'Entre 1 y 50.') }}</span>
                <span v-else-if="isOnDuty" :class="hint" data-cy="type-per-slot-duty">{{ t(`For each practitioner on duty. With 2 on duty, ${typePlaces * 2} fit.`, `Por cada profesional de turno. Con 2 de turno caben ${typePlaces * 2}.`) }}</span>
                <span v-else :class="hint">{{ t('With the same practitioner and at the same time. Empty: one.', 'Con el mismo profesional y a la misma hora. Vacío: uno.') }}</span>
              </span>
              <input v-model="form.perSlot" data-cy="type-per-slot" type="number" min="1" max="50" inputmode="numeric" placeholder="1" :class="[inputClass, 'w-[100px] text-right', perSlotProblem ? 'border-danger-text' : 'border-line-control']" />
            </label>
            <label v-if="String(form.places).trim() === ''" :class="row">
              <span :class="labelCol">
                {{ t('How much of the capacity it takes', 'Cuánto ocupa del cupo') }}
                <span v-if="unitsProblem" :class="errorText" data-cy="type-error-units">{{ t('Between 1 and 25.', 'Entre 1 y 25.') }}</span>
                <span v-else :class="hint">{{ t('Only with practitioners who have a capacity (“Visits at once, in total”, on their page). Empty: one.', 'Solo con profesionales que tienen cupo («Citas a la vez, en total», en su ficha). Vacío: uno.') }}</span>
              </span>
              <input v-model="form.units" data-cy="type-capacity-units" type="number" min="1" max="25" inputmode="numeric" placeholder="1" :class="[inputClass, 'w-[100px] text-right', unitsProblem ? 'border-danger-text' : 'border-line-control']" />
            </label>
            <label v-if="Number(form.perSlot || 1) <= 1" :class="row">
              <span :class="labelCol">
                {{ t('Group session', 'Sesión en grupo') }}
                <span v-if="placesProblem" :class="errorText" data-cy="type-error-places">{{ t('Between 2 and 200 places, or empty for an individual visit.', 'Entre 2 y 200 plazas, o vacío para una visita individual.') }}</span>
                <span v-else :class="hint">{{ t('With places, like an information talk: several patients in the same appointment. Empty: individual.', 'Con plazas, como una charla informativa: varios pacientes en la misma cita. Vacío: individual.') }}</span>
              </span>
              <span class="flex items-center gap-2">
                <input v-model="form.places" data-cy="type-places" type="number" min="2" max="200" inputmode="numeric" :placeholder="t('Individual', 'Individual')" :class="[inputClass, 'w-[100px] text-right', placesProblem ? 'border-danger-text' : 'border-line-control']" />
                <span class="text-[14px] text-ink-500">{{ t('places', 'plazas') }}</span>
              </span>
            </label>
            <SettingsClinicSwitches
              v-model="form.clinicIds"
              class="border-t border-line-row py-3.5"
              data-cy="type-clinics"
              :clinics="store.clinics"
              :title="t('Clinics that offer it', 'Clínicas que la ofrecen')"
              :description="t('Patients are only offered it there: on the booking page, in the app, through the API and by the AI receptionist. The team can still book it anywhere from the calendar.', 'A los pacientes solo se les ofrece ahí: en la página de reservas, en la app, por la API y con la recepcionista IA. Desde la agenda el equipo puede reservarla en cualquiera.')"
            />
            <fieldset v-if="openRoomClinics.length && !classType" class="flex flex-col border-t border-line-row py-3.5" data-cy="type-who">
              <legend class="float-left w-full text-[14.5px] text-ink-900">{{ t('Who with', 'Con quién') }}</legend>
              <label class="flex cursor-pointer items-start gap-3 border-b border-line-row py-3">
                <input v-model="form.onDuty" type="radio" name="type-who" :value="false" data-cy="type-who-one" class="mt-0.5 h-[18px] w-[18px] shrink-0 accent-ink-900" />
                <span :class="labelCol">
                  {{ t('With one practitioner', 'Con un profesional concreto') }}
                  <span :class="hint">{{ t('As today: in one person’s diary.', 'Como hoy: en la agenda de una persona.') }}</span>
                </span>
              </label>
              <label class="flex cursor-pointer items-start gap-3 pt-3">
                <input v-model="form.onDuty" type="radio" name="type-who" :value="true" data-cy="type-who-duty" class="mt-0.5 h-[18px] w-[18px] shrink-0 accent-ink-900" />
                <span :class="labelCol">
                  {{ t('With whoever is on duty', 'Con quien esté de turno') }}
                  <span :class="hint">{{ t(`At the locations with Open room (${openRoomClinics.join(', ')}). At the others it goes with a practitioner, as today.`, `En las sedes con Sala abierta (${openRoomClinics.join(', ')}). En las demás va con un profesional, como hoy.`) }}</span>
                </span>
              </label>
              <label v-if="form.onDuty" class="flex cursor-pointer items-start gap-3 pl-[30px] pt-4">
                <input v-model="form.onDutyChoice" type="checkbox" data-cy="type-duty-choice" class="mt-0.5 h-[18px] w-[18px] shrink-0 accent-ink-900" />
                <span :class="labelCol">
                  {{ t('The patient can ask for someone', 'El paciente puede pedir a alguien') }}
                  <span :class="hint">{{ t('When booking they see “Anyone” first and, below, each practitioner.', 'Al reservar ve «Cualquiera» primero y, debajo, cada profesional.') }}</span>
                </span>
              </label>
            </fieldset>
            <SettingsSwitchRow
              v-model="form.forMinors"
              tone="ink"
              data-cy="type-for-minors"
              :title="t('Only for patients under 18', 'Solo para menores de 18')"
              :description="t('The AI receptionist offers it only to someone booking for their child. Leave online booking off for it.', 'La recepcionista IA solo la ofrece a quien pide cita para su hijo o hija. No la actives para reserva online.')"
            />
            <SettingsSwitchRow
              v-model="form.forReferrals"
              tone="ink"
              class="border-b border-line-row"
              data-cy="type-for-referrals"
              :title="t('Only for patients referred by a patient', 'Solo para referidos de un paciente')"
              :description="t('The AI receptionist offers it only when someone says who referred them, and records it. Leave online booking off for it.', 'La recepcionista IA solo la ofrece cuando alguien dice quién le ha referido, y lo anota. No la actives para reserva online.')"
            />
          </section>

          <!-- Reserva online -->
          <section v-show="tab === 'online'" aria-labelledby="h-online" class="flex flex-col">
            <h2 id="h-online" class="sr-only">{{ t('Online booking', 'Reserva online') }}</h2>
            <SettingsSwitchRow
              v-model="form.online"
              tone="ink"
              data-cy="type-online"
              :title="t('Can be booked online', 'Se puede reservar online')"
              :description="t('On the booking page and in the patient app.', 'En la página de reservas y en la app de pacientes.')"
            />
            <template v-if="form.online">
              <div v-if="typeLink" :class="row" data-cy="type-booking-link">
                <span :class="labelCol">
                  {{ t('Booking link', 'Enlace de reserva') }}
                  <code class="truncate font-mono text-[12.5px] text-ink-500" :title="typeLink" data-cy="type-booking-link-url">{{ typeLink }}</code>
                  <span v-if="!saved?.online" :class="hint" data-cy="type-booking-link-unsaved">{{ t('It works once you save this type as bookable online.', 'Funciona cuando guardes este tipo como reservable online.') }}</span>
                  <NuxtLink :to="`/settings/online-booking?type=${typeId}#booking-link-builder`" :class="hint" class="self-start underline underline-offset-[3px] hover:text-ink-900" data-cy="type-booking-link-builder">{{ t('More options: where it goes, practitioner, language', 'Más opciones: dónde va, profesional, idioma') }}</NuxtLink>
                </span>
                <button
                  type="button"
                  data-cy="type-booking-link-copy"
                  :aria-label="typeLinkCopied ? t('Copied', 'Copiado') : t('Copy link', 'Copiar enlace')"
                  :title="typeLinkCopied ? t('Copied', 'Copiado') : t('Copy link', 'Copiar enlace')"
                  class="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11"
                  @click="copyTypeLink"
                >
                  <svg v-if="typeLinkCopied" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                  <svg v-else width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5v-.5a1 1 0 00-1-1h-6a1 1 0 00-1 1v6a1 1 0 001 1h.5" /></svg>
                </button>
              </div>
              <label :class="[row, '!items-start']">
                <span :class="labelCol">
                  {{ t('Description for patients', 'Descripción para pacientes') }}
                  <span :class="hint">{{ t('Under the name, to help them choose. Optional.', 'Bajo el nombre, para ayudarles a elegir. Opcional.') }}</span>
                </span>
                <textarea
                  v-model="form.description"
                  data-cy="type-online-description"
                  rows="3"
                  maxlength="1000"
                  :placeholder="t('E.g. First assessment: history, examination and X-ray review.', 'P. ej. Primera valoración: historia, exploración y revisión de radiografías.')"
                  class="min-h-[80px] w-[320px] resize-y rounded-ctl border border-line-control bg-surface px-3 py-2 text-[15px] font-normal text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                />
              </label>
              <!-- The name and description for the booking page in English
                   and French (translationsForm / fillTranslations). -->
              <div class="flex flex-col gap-3 border-t border-line-row py-3.5" data-cy="type-translations">
                <span :class="labelCol">
                  {{ t('In English and French', 'En inglés y francés') }}
                  <span :class="hint">
                    {{ t('Whoever books in English or French sees it translated, like the name.', 'Quien reserva en inglés o francés la ve traducida, igual que el nombre.') }}
                    <button type="button" class="underline underline-offset-[3px] hover:text-ink-900" data-cy="type-translations-toggle" :aria-expanded="translationsOpen" @click="translationsOpen = !translationsOpen">{{ translationsOpen ? t('Hide translations', 'Ocultar traducciones') : t('See translations', 'Ver traducciones') }}</button>
                  </span>
                  <span v-if="translationsOutdated" class="text-[13px] leading-snug text-ink-700" data-cy="type-translations-outdated">{{ t('You changed the name or description: saving translates it again.', 'Has cambiado el nombre o la descripción: al guardar se vuelve a traducir.') }}</span>
                </span>
                <template v-if="translationsOpen">
                  <div class="flex justify-end">
                    <UiBtn size="sm" :disabled="translating || !form.name.trim()" data-cy="type-translate" @click="translateNow">
                      {{ translating ? t('Translating…', 'Traduciendo…') : t('Translate with AI', 'Traducir con IA') }}
                    </UiBtn>
                  </div>
                  <div v-for="lang in TRANSLATED_LANGUAGES" :key="lang" class="flex flex-col gap-1.5" :lang="lang" :data-cy="`type-translation-${lang}`">
                    <span class="text-[13px] text-ink-500">{{ LANGUAGE_LABELS[lang] }}</span>
                    <input
                      v-model="form.translations[lang].name"
                      type="text"
                      :maxlength="SERVICE_NAME_MAX"
                      :placeholder="form.name"
                      :aria-label="t(`Name in ${LANGUAGE_LABELS[lang]}`, `Nombre en ${LANGUAGE_LABELS[lang]}`)"
                      :data-cy="`type-translation-${lang}-name`"
                      :class="[inputClass, 'border-line-control']"
                    />
                    <textarea
                      v-if="form.description.trim()"
                      v-model="form.translations[lang].description"
                      rows="2"
                      maxlength="1000"
                      :aria-label="t(`Description in ${LANGUAGE_LABELS[lang]}`, `Descripción en ${LANGUAGE_LABELS[lang]}`)"
                      :data-cy="`type-translation-${lang}-description`"
                      class="min-h-[60px] resize-y rounded-ctl border border-line-control bg-surface px-3 py-2 text-[15px] font-normal text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                    />
                  </div>
                </template>
              </div>
              <div :class="row">
                <span id="who-label" :class="labelCol">
                  {{ t('Who can book it', 'Quién puede reservarlo') }}
                  <span :class="hint">{{ t('New: never had an appointment, checked by email and phone.', 'Nuevos: nunca han tenido cita; se comprueba por email y teléfono.') }}</span>
                </span>
                <div role="radiogroup" aria-labelledby="who-label" class="inline-flex shrink-0 gap-0.5 rounded-ctl bg-surface-subtle p-0.5">
                  <button
                    v-for="w in WHO"
                    :key="w.value"
                    type="button"
                    role="radio"
                    data-cy="type-bookable-by"
                    :data-value="w.value"
                    :aria-checked="form.bookableBy === w.value"
                    class="h-[30px] rounded-ctlSm px-3 text-[13.5px] touch:h-11"
                    :class="form.bookableBy === w.value ? 'bg-ink-900 text-surface' : 'text-ink-500 hover:text-ink-900'"
                    @click="form.bookableBy = w.value"
                  >
                    {{ w.label }}
                  </button>
                </div>
              </div>
              <SettingsSwitchRow
                v-model="form.bypass"
                tone="ink"
                data-cy="type-bypass"
                :title="t('The patient does not choose a practitioner', 'El paciente no elige profesional')"
                :description="t('The first one free is assigned. Useful for first visits.', 'Se le asigna el primero libre. Útil para primeras visitas.')"
              />
              <label :class="row">
                <span :class="labelCol">
                  {{ t('How far ahead', 'Con cuánta antelación') }}
                  <span v-if="problems.maxDays" :class="errorText">{{ t('A whole number of days, at least 1.', 'Un número entero de días, al menos 1.') }}</span>
                  <span v-else :class="hint" data-cy="type-max-days-hint">
                    {{ t(`Empty: the clinic's ${accountMaxDays} days`, `Vacío: los ${accountMaxDays} días de la clínica`) }}
                    (<NuxtLink to="/settings/online-booking" class="underline underline-offset-[3px] hover:text-ink-900">{{ t('Online booking', 'Reserva online') }}</NuxtLink>).
                  </span>
                </span>
                <span class="flex items-center gap-2">
                  <input v-model="form.maxDays" data-cy="type-max-days" type="number" min="1" inputmode="numeric" :placeholder="String(accountMaxDays)" :class="[inputClass, 'w-[100px] text-right', problems.maxDays ? 'border-danger-text' : 'border-line-control']" />
                  <span class="text-[14px] text-ink-500">{{ t('days', 'días') }}</span>
                </span>
              </label>
              <div v-if="String(form.places).trim() === ''" class="flex flex-col gap-3 border-t border-line-row py-3.5" data-cy="type-windows">
                <div class="flex items-center gap-6">
                  <span :class="labelCol">
                    {{ t('When it is offered', 'Cuándo se ofrece') }}
                    <span v-if="form.windowsOn" :class="hint">{{ t('Online only inside these times, when the practitioner also works. The team can still book it at any time.', 'Online solo dentro de estas horas, si el profesional también trabaja. El equipo puede darla a cualquier hora.') }}</span>
                  </span>
                  <button v-if="form.windowsOn" type="button" data-cy="type-windows-clear" class="h-9 rounded-ctl px-3 text-[13.5px] text-ink-700 underline underline-offset-[3px] hover:bg-surface-subtle touch:h-11" @click="form.windowsOn = false">{{ t('At any free time', 'En cualquier hueco') }}</button>
                </div>
                <template v-if="form.windowsOn">
                  <SettingsClinicHoursEditor
                    :model-value="form.windowsAll"
                    :problems="windowProblems.all"
                    :empty-note="t('No times yet: until you add one it is not offered online, except with a practitioner who has times of their own.', 'Aún sin horas: hasta que añadas alguna no se ofrece online, salvo con un profesional que tenga las suyas.')"
                    @update:model-value="form.windowsAll = $event"
                  />
                  <div v-if="windowPractitioners.length > 1" class="flex flex-col gap-3 pt-1" data-cy="type-windows-practitioners">
                    <span class="text-[13px] text-ink-700">{{ t('Other times for one practitioner', 'Otras horas para un profesional') }}</span>
                    <div v-for="p in windowPractitioners" :key="p.id" class="flex flex-col gap-3 border-t border-line-row pt-3" data-cy="type-windows-practitioner">
                      <div class="flex flex-wrap items-center gap-3">
                        <span class="min-w-0 flex-1 text-[14px] text-ink-900">{{ p.full_name }}</span>
                        <button v-if="form.windowsOwn[p.id]" type="button" data-cy="type-windows-own-clear" class="h-9 rounded-ctl px-3 text-[13.5px] text-ink-700 underline underline-offset-[3px] hover:bg-surface-subtle touch:h-11" @click="clearOwnWindows(p.id)">{{ t('Same as everyone', 'Las mismas que el resto') }}</button>
                        <template v-else>
                          <span class="text-[13.5px] text-ink-500">{{ t('Same as everyone', 'Las mismas que el resto') }}</span>
                          <UiBtn data-cy="type-windows-own-set" @click="setOwnWindows(p.id)">{{ t('Set their own', 'Poner las suyas') }}</UiBtn>
                        </template>
                      </div>
                      <SettingsClinicHoursEditor
                        v-if="form.windowsOwn[p.id]"
                        :model-value="form.windowsOwn[p.id]"
                        :problems="windowProblems.own[p.id] ?? {}"
                        :empty-note="t('No times yet: it is not offered online with them.', 'Aún sin horas: con este profesional no se ofrece online.')"
                        @update:model-value="form.windowsOwn = { ...form.windowsOwn, [p.id]: $event }"
                      />
                    </div>
                  </div>
                </template>
                <div v-else class="flex items-center gap-6" data-cy="type-windows-none">
                  <span class="flex-1 text-[13px] leading-snug text-ink-500">{{ t("At any free time in the practitioner's hours. Set times if it is only booked online in certain slots, like first visits.", 'En cualquier hueco del horario del profesional. Pon unas horas si online solo se reserva en huecos concretos, como las primeras visitas.') }}</span>
                  <UiBtn data-cy="type-windows-set" @click="form.windowsOn = true">{{ t('Only at set times', 'Solo a unas horas') }}</UiBtn>
                </div>
              </div>
              <label v-if="String(form.places).trim() === ''" :class="row">
                <span :class="labelCol">
                  {{ t('Times shown per day', 'Huecos que se muestran por día') }}
                  <span v-if="slotsPerDayProblem" :class="errorText" data-cy="type-error-slots-per-day">{{ t('Between 1 and 24, or empty to show them all.', 'Entre 1 y 24, o vacío para mostrarlos todos.') }}</span>
                  <span v-else :class="hint">{{ t('Only this many free times a day, spread out, so the diary looks in demand. Empty: all.', 'Solo estos huecos al día, repartidos, para que la agenda se vea con demanda. Vacío: todos.') }}</span>
                </span>
                <input v-model="form.slotsPerDay" data-cy="type-slots-per-day" type="number" min="1" max="24" inputmode="numeric" :placeholder="t('All', 'Todos')" :class="[inputClass, 'w-[100px] text-right', slotsPerDayProblem ? 'border-danger-text' : 'border-line-control']" />
              </label>
              <SettingsSwitchRow
                v-model="form.payment"
                tone="ink"
                data-cy="type-payment"
                :disabled="!stripeConfigured && !form.payment"
                :title="t('Payment when booking', 'Pago al reservar')"
              >
                <template v-if="stripeConfigured">{{ t('By card, through Stripe. If the price is 0, nothing is charged.', 'Con tarjeta, por Stripe. Si el precio es 0, no se cobra nada.') }}</template>
                <template v-else>
                  <span data-cy="type-payment-needs-stripe">{{ t('Needs Stripe, which is not set up yet:', 'Necesita Stripe, que aún no está configurado:') }}</span>
                  <NuxtLink to="/settings/payments" class="underline underline-offset-[3px] hover:text-ink-900">{{ t('Settings › Payments', 'Ajustes › Pagos') }}</NuxtLink>.
                </template>
              </SettingsSwitchRow>
              <label v-if="form.payment" :class="row">
                <span :class="labelCol">
                  {{ t('Deposit', 'Señal') }}
                  <span v-if="problems.deposit === 'deposit_over_price'" :class="errorText" data-cy="type-error-deposit">{{ t(`It cannot be more than the price (${formatMoney(priceCents)}).`, `No puede ser mayor que el precio (${formatMoney(priceCents)}).`) }}</span>
                  <span v-else-if="problems.deposit" :class="errorText" data-cy="type-error-deposit">{{ t('Not an amount.', 'No es un importe.') }}</span>
                  <span v-else :class="hint">{{ t(`Empty: the full price (${formatMoney(priceCents)}). The rest is charged at the clinic.`, `Vacío: el precio completo (${formatMoney(priceCents)}). El resto se cobra en la clínica.`) }}</span>
                </span>
                <span class="flex items-center gap-2">
                  <input v-model="form.deposit" data-cy="type-deposit" type="text" inputmode="decimal" :class="[inputClass, 'w-[100px] text-right', problems.deposit ? 'border-danger-text' : 'border-line-control']" />
                  <span class="w-6 text-[14px] text-ink-500">{{ currencySymbol() }}</span>
                </span>
              </label>
              <template v-if="form.payment">
                <SettingsSwitchRow
                  v-model="form.release"
                  tone="ink"
                  data-cy="type-deposit-release"
                  :title="t('Release the time if it is not paid', 'Liberar la hora si no se paga')"
                >
                  {{ t('The visit is cancelled automatically and the time goes to the waiting list. A WhatsApp reminder goes before.', 'La cita se cancela sola y la hora pasa a la lista de espera. Antes se envía un recordatorio por WhatsApp.') }}
                </SettingsSwitchRow>
                <template v-if="form.release">
                  <label :class="row">
                    <span :class="labelCol">
                      {{ t('Hours to pay', 'Horas para pagar') }}
                      <span v-if="releaseProblem === 'hours'" :class="errorText" data-cy="type-error-deposit-hours">{{ t('Between 1 and 168 hours.', 'Entre 1 y 168 horas.') }}</span>
                      <span v-else :class="hint">{{ t('From the booking. Never later than two hours before the visit.', 'Desde la reserva. Nunca después de dos horas antes de la cita.') }}</span>
                    </span>
                    <span class="flex items-center gap-2">
                      <input v-model="form.hoursToPay" data-cy="type-deposit-hours" type="number" min="1" max="168" inputmode="numeric" :class="[inputClass, 'w-[100px] text-right', releaseProblem === 'hours' ? 'border-danger-text' : 'border-line-control']" />
                      <span class="w-6 text-[14px] text-ink-500">h</span>
                    </span>
                  </label>
                  <label :class="row">
                    <span :class="labelCol">
                      {{ t('Reminder before releasing', 'Recordar antes de liberar') }}
                      <span v-if="releaseProblem === 'reminder'" :class="errorText" data-cy="type-error-deposit-reminder">{{ t('Fewer hours than the time to pay.', 'Menos horas que el plazo para pagar.') }}</span>
                      <span v-else :class="hint">{{ t('Hours before the deadline. 0: no reminder.', 'Horas antes del límite. 0: sin recordatorio.') }}</span>
                    </span>
                    <span class="flex items-center gap-2">
                      <input v-model="form.reminderHours" data-cy="type-deposit-reminder" type="number" min="0" max="167" inputmode="numeric" :class="[inputClass, 'w-[100px] text-right', releaseProblem === 'reminder' ? 'border-danger-text' : 'border-line-control']" />
                      <span class="w-6 text-[14px] text-ink-500">h</span>
                    </span>
                  </label>
                </template>
                <SettingsSwitchRow
                  v-model="form.everyBooking"
                  tone="ink"
                  data-cy="type-deposit-every-booking"
                  :title="t('Also when booked by the receptionist or the desk', 'También al reservar la recepcionista o recepción')"
                >
                  {{ t('The pay link goes by WhatsApp with the booking. Off: only online bookings ask for it.', 'El enlace de pago se envía por WhatsApp con la reserva. Apagado: solo lo piden las reservas online.') }}
                </SettingsSwitchRow>
              </template>
            </template>
            <div class="border-t border-line-row" />
          </section>

          <!-- Por profesional -->
          <section v-show="tab === 'profesionales'" aria-labelledby="h-profesionales" class="flex flex-col gap-2.5">
            <h2 id="h-profesionales" class="sr-only">{{ t('Per practitioner', 'Por profesional') }}</h2>
            <p class="text-[13px] leading-snug text-ink-500">{{ t(`Who does this type. If someone takes longer, charges differently or sees more at once, enter theirs; left empty, the type's own is used: ${form.duration} min, ${formatMoney(priceCents)} and ${typePlaces} at a time.`, `Quién hace este tipo de cita. Si alguien tarda, cobra o atiende a la vez distinto, pon aquí lo suyo; si lo dejas vacío, usa lo del tipo: ${form.duration} min, ${formatMoney(priceCents)} y ${typePlaces} a la vez.`) }}</p>
            <p v-if="practitioners.length === 0" class="text-[14px] text-ink-500">{{ t('There are no active practitioners yet.', 'Todavía no hay profesionales activos.') }}</p>
            <div v-else role="table" :aria-label="t('Per practitioner', 'Por profesional')" data-cy="type-practitioners">
              <div role="row" class="grid items-center gap-3 pb-2 text-[12.5px] text-ink-500" :class="overrideGrid">
                <span role="columnheader">{{ t('Practitioner', 'Profesional') }}</span>
                <span role="columnheader">{{ t('Duration', 'Duración') }}</span>
                <span role="columnheader">{{ t('Price', 'Precio') }}</span>
                <span v-if="!classType" role="columnheader">{{ t('At a time', 'A la vez') }}</span>
                <span role="columnheader" class="text-right">{{ t('Does it', 'Lo hace') }}</span>
              </div>
              <div
                v-for="p in practitioners"
                :key="p.id"
                role="row"
                data-cy="type-override-row"
                :data-member-id="p.id"
                class="grid min-h-[52px] items-center gap-3 border-t border-line-row last:border-b"
                :class="overrideGrid"
              >
                <span role="cell" class="truncate text-[14.5px]" :class="doesIt(p.id) ? 'text-ink-900' : 'text-ink-500'">{{ p.full_name }}</span>
                <template v-if="doesIt(p.id)">
                  <span role="cell">
                    <input
                      v-model="form.overrides[p.id]!.duration"
                      data-cy="type-override-duration"
                      type="number"
                      inputmode="numeric"
                      :min="DURATION_MIN"
                      :max="DURATION_MAX"
                      :placeholder="String(form.duration)"
                      :aria-label="t(`Duration for ${p.full_name}`, `Duración de ${p.full_name}`)"
                      :class="[inputClass, 'w-full text-right', overrideProblems[p.id]?.duration ? 'border-danger-text' : 'border-line-control']"
                    />
                  </span>
                  <span role="cell" class="relative">
                    <input
                      v-model="form.overrides[p.id]!.price"
                      data-cy="type-override-price"
                      type="text"
                      inputmode="decimal"
                      :placeholder="form.price"
                      :aria-label="t(`Price for ${p.full_name}`, `Precio de ${p.full_name}`)"
                      :class="[inputClass, 'w-full text-right', overrideProblems[p.id]?.price ? 'border-danger-text' : 'border-line-control']"
                    />
                    <button
                      v-if="classType && hasOwn(p.id)"
                      type="button"
                      data-cy="type-override-clear"
                      :aria-label="t(`Remove ${p.full_name}'s own price`, `Quitar el precio propio de ${p.full_name}`)"
                      :title="t('Use the type\'s own', 'Usar lo del tipo')"
                      class="absolute -right-8 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle hover:text-ink-900"
                      @click="form.overrides[p.id] = { duration: '', price: '', places: '' }"
                    >
                      <UiCloseIcon />
                    </button>
                  </span>
                  <span v-if="!classType" role="cell" class="relative">
                    <input
                      v-model="form.overrides[p.id]!.places"
                      data-cy="type-override-places"
                      type="number"
                      inputmode="numeric"
                      min="1"
                      max="50"
                      :placeholder="String(typePlaces)"
                      :aria-label="t(`Patients at a time for ${p.full_name}`, `Pacientes a la vez de ${p.full_name}`)"
                      :class="[inputClass, 'w-full text-right', overrideProblems[p.id]?.places ? 'border-danger-text' : 'border-line-control']"
                    />
                    <button
                      v-if="hasOwn(p.id)"
                      type="button"
                      data-cy="type-override-clear"
                      :aria-label="t(`Remove ${p.full_name}'s own price`, `Quitar el precio propio de ${p.full_name}`)"
                      :title="t('Use the type\'s own', 'Usar lo del tipo')"
                      class="absolute -right-8 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-ctlSm text-ink-500 hover:bg-surface-subtle hover:text-ink-900"
                      @click="form.overrides[p.id] = { duration: '', price: '', places: '' }"
                    >
                      <UiCloseIcon />
                    </button>
                  </span>
                </template>
                <span v-else role="cell" class="text-[13px] text-ink-500" :class="classType ? 'col-span-2' : 'col-span-3'">{{ t('Does not do it', 'No lo hace') }}</span>
                <span role="cell" class="flex justify-end">
                  <UiSwitch
                    tone="ink"
                    data-cy="type-practitioner"
                    :data-member-id="p.id"
                    :aria-label="t(`${p.full_name} does it`, `${p.full_name} lo hace`)"
                    :title="doesIt(p.id) && onlyOneDoesIt ? t('Someone has to do it', 'Alguien tiene que hacerlo') : undefined"
                    :model-value="doesIt(p.id)"
                    :disabled="doesIt(p.id) && onlyOneDoesIt"
                    @update:model-value="setDoesIt(p.id, $event)"
                  />
                </span>
              </div>
            </div>
            <p v-if="Object.keys(overrideProblems).length > 0" :class="errorText" data-cy="type-error-overrides">{{ t(`Durations between ${DURATION_MIN} and ${DURATION_MAX} minutes, prices of 0 or more, between 1 and 50 at a time.`, `Duraciones entre ${DURATION_MIN} y ${DURATION_MAX} minutos, precios de 0 o más, entre 1 y 50 a la vez.`) }}</p>
            <p :class="hint">{{ t('Patients are only offered times with whoever does it: on the booking page, in the app, through the API and by the AI receptionist. The team can still book anyone from the calendar.', 'A los pacientes solo se les ofrecen horas con quien lo hace: en la página de reservas, en la app, por la API y con la recepcionista IA. Desde la agenda el equipo puede reservar con cualquiera.') }}</p>
          </section>
        </main>
      </div>
    </div>

    <!-- One save for the whole page. -->
    <div
      v-if="dirty"
      role="region"
      :aria-label="t('Unsaved changes', 'Cambios sin guardar')"
      data-cy="type-save-bar"
      class="absolute bottom-6 left-1/2 flex w-[min(820px,calc(100%-32px))] -translate-x-1/2 items-center gap-2.5 rounded-card bg-ink-900 py-3 pl-5 pr-3 text-surface-page shadow-popover"
    >
      <span class="flex-1 text-[14px] font-normal">{{ t('Unsaved changes', 'Cambios sin guardar') }}</span>
      <button type="button" data-cy="type-discard" class="h-9 touch:h-11 rounded-ctl border border-surface-page/30 px-3.5 text-[14px] font-normal" @click="discard">
        {{ t('Discard', 'Descartar') }}
      </button>
      <UiBtn variant="primary" data-cy="type-save" :disabled="saving" @click="save">
        {{ saving ? t('Saving…', 'Guardando…') : t('Save changes', 'Guardar cambios') }}
      </UiBtn>
    </div>

    <UiConfirmDialog
      v-if="archiveOpen && saved"
      :title="t(`Archive «${saved.name}»?`, `¿Archivar «${saved.name}»?`)"
      :confirm-label="t('Archive', 'Archivar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="closing"
      @confirm="archive"
      @cancel="archiveOpen = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">
        {{ t(`No longer offered in the calendar, online booking or the pickers. Its ${usage?.appointments ?? 0} appointments keep it and still count in reports.`, `Deja de ofrecerse en el calendario, la reserva online y los selectores. Sus ${usage?.appointments ?? 0} citas lo conservan y siguen contando en los informes.`) }}
      </p>
      <p v-if="usage && (usage.upcoming > 0 || usage.waitlist > 0 || usage.automations.length > 0 || archiveStopsReceptionist)" class="rounded-ctl border border-warning-border bg-warning-bg px-3.5 py-3 text-[13.5px] leading-snug text-warning-text" data-cy="type-archive-in-use">
        <strong>{{ t('Still in use:', 'Sigue en uso:') }}</strong>
        {{
          [
            usage.upcoming > 0 ? t(`${usage.upcoming} appointments from today on (they are kept)`, `${usage.upcoming} citas a partir de hoy (se mantienen)`) : null,
            usage.waitlist > 0 ? t(`${usage.waitlist} on the waitlist`, `${usage.waitlist} en lista de espera`) : null,
            usage.automations.length > 0 ? t(`${automationNames}, which only sends for this type and will stop for new appointments`, `${automationNames}, que solo se envía para este tipo y dejará de enviarse en citas nuevas`) : null,
            archiveStopsReceptionist ? t('the AI receptionist will stop offering it', 'la recepcionista IA dejará de ofrecerlo') : null,
          ]
            .filter(Boolean)
            .join(', ')
        }}.
      </p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="deleteOpen && saved"
      tone="danger"
      :title="t(`Delete «${saved.name}»?`, `¿Eliminar «${saved.name}»?`)"
      :confirm-label="t('Delete type', 'Eliminar tipo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :confirm-word="saved.name"
      :busy="closing"
      @confirm="remove"
      @cancel="deleteOpen = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('No appointment has used it, so it can be removed entirely, with its per-practitioner prices. This cannot be undone.', 'Ninguna cita lo ha usado, así que se puede eliminar del todo, con sus precios por profesional. Esto no se puede deshacer.') }}</p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="depositOverOpen"
      :title="t('The deposit is more than the price', 'La señal es mayor que el precio')"
      :confirm-label="t('Fix it', 'Corregir')"
      :cancel-label="t('Close', 'Cerrar')"
      @confirm="depositOverOpen = false"
      @cancel="depositOverOpen = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500" data-cy="type-deposit-over">
        {{ t(`The deposit (${formatMoney(parseEurosToCents(form?.deposit ?? '') ?? 0)}) cannot be more than the price (${formatMoney(priceCents)}). Lower it, or leave it empty to charge the full price when booking.`, `La señal (${formatMoney(parseEurosToCents(form?.deposit ?? '') ?? 0)}) no puede superar el precio (${formatMoney(priceCents)}). Bájala, o déjala vacía para cobrar el precio completo al reservar.`) }}
      </p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="leaveOpen"
      :title="t('Leave without saving?', '¿Salir sin guardar?')"
      :confirm-label="t('Leave without saving', 'Salir sin guardar')"
      :cancel-label="t('Keep editing', 'Seguir editando')"
      @confirm="leaveAnyway"
      @cancel="stayHere"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('The changes on this page have not been saved.', 'Los cambios de esta página no se han guardado.') }}</p>
    </UiConfirmDialog>
  </div>
</template>
