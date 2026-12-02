<script setup lang="ts">
import type { Json, TablesUpdate } from '~/types/database.types'
import { formatEur } from '~/utils/billing'
import { CALENDAR_PALETTE } from '~/utils/calendarPalette'
import { DURATION_MAX, DURATION_MIN, TYPE_STAGES, centsToInput, parseEurosToCents, parseMinutes, typeProblems } from '~/utils/appointmentTypes'
import { receptionistOffersType } from '~/utils/receptionistTypes'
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
const store = useAccountStore()
const route = useRoute()
const router = useRouter()
const t = useT()
const { showToast } = useToast()
const typeId = route.params.id as string

// Durations are string | number: v-model on a number input returns a number
// once typed and the string it was given before.
interface OverrideForm { duration: string | number; price: string }
interface Form {
  name: string
  duration: string | number
  price: string
  color: string
  stage: string
  forMinors: boolean
  forReferrals: boolean
  /** appointment_types.practitioner_ids: who does it; empty for everyone. */
  practitionerIds: string[]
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
  payment: boolean
  deposit: string
  /** The team-only note (appointment_type_staff_notes); '' for none. */
  staffNote: string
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

function toForm(row: any, overrides: { team_member_id: string; duration_minutes: number | null; price_cents: number | null }[], people: Practitioner[], staffNote = ''): Form {
  const byMember = Object.fromEntries(overrides.map((o) => [o.team_member_id, o]))
  return {
    name: row.name ?? '',
    duration: String(row.duration_minutes ?? 30),
    price: centsToInput(row.default_price_cents ?? 0),
    color: row.color ?? CALENDAR_PALETTE[0]!.hex,
    stage: row.stage ?? '',
    forMinors: !!row.for_minors,
    forReferrals: !!row.for_referrals,
    // Only people still on the team: someone who left is no choice to show.
    practitionerIds: ((row.practitioner_ids ?? []) as string[]).filter((id) => people.some((p) => p.id === id)),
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
    payment: !!row.online_payment_required,
    deposit: centsToInput(row.online_deposit_cents),
    staffNote,
    overrides: Object.fromEntries(
      people.map((p) => {
        const o = byMember[p.id]
        return [p.id, { duration: o?.duration_minutes != null ? String(o.duration_minutes) : '', price: centsToInput(o?.price_cents) }]
      }),
    ),
  }
}

async function load() {
  if (!store.accountId) await store.load()
  const [typeRes, peopleRes, ovrRes, othersRes, accountRes, noteRes] = await Promise.all([
    supabase.from('appointment_types').select('*').eq('id', typeId).maybeSingle(),
    // Active practitioners only: an override for someone who has left or does
    // not treat would be a price nobody can be booked at.
    supabase.from('team_members').select('id, full_name').eq('is_practitioner', true).is('deleted_at', null).order('full_name'),
    supabase.from('appointment_type_overrides').select('team_member_id, duration_minutes, price_cents').eq('appointment_type_id', typeId),
    supabase.from('appointment_types').select('id, name').is('archived_at', null).neq('id', typeId),
    supabase.from('accounts').select('online_booking_max_days_ahead, stripe_publishable_key').eq('id', store.accountId!).maybeSingle(),
    supabase.from('appointment_type_staff_notes').select('note').eq('id', typeId).maybeSingle(),
  ])
  const firstError = typeRes.error ?? peopleRes.error ?? ovrRes.error ?? othersRes.error
  if (firstError || !typeRes.data) {
    if (firstError) showToast(firstError.message, 'error')
    missing.value = true
    loaded.value = true
    return
  }
  practitioners.value = peopleRes.data ?? []
  otherActive.value = othersRes.data ?? []
  accountMaxDays.value = accountRes.data?.online_booking_max_days_ahead ?? 90
  // Payment requires Stripe to be set up for the account at all (Settings >
  // Payments) -- the same precondition card-on-file has, so the switch is
  // disabled rather than silently breaking checkout.
  stripeConfigured.value = !!accountRes.data?.stripe_publishable_key
  archivedAt.value = typeRes.data.archived_at
  form.value = toForm(typeRes.data, ovrRes.data ?? [], practitioners.value, noteRes.data?.note ?? '')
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
  if (f.color !== before.color) out.color = f.color
  if (f.stage !== before.stage) out.stage = f.stage || null
  if (f.forMinors !== before.forMinors) out.for_minors = f.forMinors
  if (f.forReferrals !== before.forReferrals) out.for_referrals = f.forReferrals
  if (!same([...f.practitionerIds].sort(), [...before.practitionerIds].sort())) out.practitioner_ids = f.practitionerIds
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
  return out
})
const overrideChanges = computed(() => {
  const before = saved.value?.overrides ?? {}
  return Object.entries(form.value?.overrides ?? {}).filter(([id, o]) => !same(o, before[id] ?? { duration: '', price: '' }))
})
const noteChanged = computed(() => !!form.value && !!saved.value && form.value.staffNote.trim() !== saved.value.staffNote.trim())
const dirty = computed(() => Object.keys(changes.value).length > 0 || overrideChanges.value.length > 0 || noteChanged.value)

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
const overrideProblems = computed(() => {
  const out: Record<string, { duration?: boolean; price?: boolean }> = {}
  for (const [id, o] of Object.entries(form.value?.overrides ?? {})) {
    const d = parseMinutes(o.duration)
    const p = parseEurosToCents(o.price)
    const bad = {
      duration: d !== null && (Number.isNaN(d) || d < DURATION_MIN || d > DURATION_MAX),
      price: p !== null && (Number.isNaN(p) || p < 0),
    }
    if (bad.duration || bad.price) out[id] = bad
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
const canSave = computed(() => Object.keys(problems.value).length === 0 && Object.keys(overrideProblems.value).length === 0 && !placesProblem.value && !perSlotProblem.value && !slotsPerDayProblem.value && !windowsInvalid.value)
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
      if (duration === null && price === null) {
        return supabase.from('appointment_type_overrides').delete().eq('appointment_type_id', typeId).eq('team_member_id', memberId)
      }
      return supabase
        .from('appointment_type_overrides')
        .upsert(
          { account_id: store.accountId!, appointment_type_id: typeId, team_member_id: memberId, duration_minutes: duration, price_cents: price },
          { onConflict: 'appointment_type_id,team_member_id' },
        )
    })
  // The team's note: its own table, so a patient never reads it. Emptied
  // means no row, as with the overrides.
  const note = f.staffNote.trim()
  if (note !== before.staffNote.trim()) {
    writes.push(
      note
        ? supabase.from('appointment_type_staff_notes').upsert({ id: typeId, account_id: store.accountId!, note, updated_at: new Date().toISOString() }, { onConflict: 'id' })
        : supabase.from('appointment_type_staff_notes').delete().eq('id', typeId),
    )
  }
  const results = await Promise.all(writes)
  saving.value = false
  if (note !== before.staffNote.trim()) useAppointmentTypeNotes().load(true)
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
const STAGES = computed(() => [{ value: '', label: t('No stage', 'Sin etapa') }, ...TYPE_STAGES.map((s) => ({ value: s.value, label: t(s.en, s.es) }))])
const WHO = computed(() => [
  { value: 'all', label: t('Everyone', 'Todos') },
  { value: 'new_patients', label: t('New patients only', 'Solo pacientes nuevos') },
  { value: 'existing_patients', label: t('Existing patients only', 'Solo pacientes actuales') },
])
function appointmentsText(n: number) {
  return n === 1 ? t('1 appointment', '1 cita') : t(`${n.toLocaleString('es-ES')} appointments`, `${n.toLocaleString('es-ES')} citas`)
}
const subtitle = computed(() => {
  const s = saved.value
  if (!s) return ''
  const price = parseEurosToCents(s.price) ?? 0
  return [`${s.duration} min`, formatEur(price), usage.value ? appointmentsText(usage.value.appointments) : null].filter(Boolean).join(' · ')
})
const SECTIONS = computed(() => [
  { id: 'basico', label: t('The type', 'El tipo de cita') },
  { id: 'online', label: t('Online booking', 'Reserva online') },
  { id: 'profesionales', label: t('Per practitioner', 'Por profesional') },
  { id: 'uso', label: t('Where it is used', 'Dónde se usa') },
  ...(archivedAt.value ? [] : [{ id: 'cerrar', label: t('Archive or delete', 'Archivar o eliminar') }]),
])
function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '·'
}

const inputClass = 'h-9 touch:h-11 rounded-ctl border bg-surface px-3 text-[15px] font-normal text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'
const hint = 'text-[12.5px] font-normal leading-snug text-ink-muted'
const errorText = 'text-[12.5px] font-semibold text-danger-text'
</script>

<template>
  <div class="relative flex h-full flex-col">
    <header class="flex shrink-0 flex-col gap-1.5 border-b border-line bg-surface px-4 py-3 sm:px-6">
      <nav :aria-label="t('Breadcrumb', 'Ruta')" class="flex items-center gap-1.5 text-[13px] text-ink-muted">
        <NuxtLink to="/settings" class="hover:underline">{{ t('Settings', 'Ajustes') }}</NuxtLink>
        <span aria-hidden="true">›</span>
        <NuxtLink to="/settings/appointment-types" class="font-semibold text-brand-text hover:underline" data-cy="type-back">{{ t('Appointment Types', 'Tipos de cita') }}</NuxtLink>
      </nav>
      <div v-if="saved" class="flex flex-wrap items-center gap-3">
        <span class="h-[18px] w-[18px] shrink-0 rounded-full" :style="{ background: saved.color }" aria-hidden="true" />
        <h1 class="text-[18px] font-[640] tracking-tightTitle text-ink-900" data-cy="type-title">{{ saved.name }}</h1>
        <UiPill tone="neutral" v-if="archivedAt" data-cy="type-archived-chip">{{ t('Archived', 'Archivado') }}</UiPill>
      </div>
      <span v-if="saved" class="text-[13px] text-ink-muted" data-cy="type-subtitle">{{ subtitle }}</span>
    </header>

    <div class="flex-1 overflow-y-auto">
      <div class="flex gap-8 p-4 pb-32 sm:px-6 sm:pt-6">
        <SettingsNav />
        <UiEmptyState v-if="loaded && missing" class="min-w-0 flex-1 !items-start !justify-start !px-0 !py-0" :title="t('This appointment type does not exist, or is not yours.', 'Este tipo de cita no existe o no es tuyo.')" data-cy="type-missing">
          <template #actions>
            <NuxtLink to="/settings/appointment-types" class="inline-flex h-9 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[13px] font-medium text-ink-500 hover:border-line-controlHover touch:h-11">{{ t('Back to appointment types', 'Volver a tipos de cita') }}</NuxtLink>
          </template>
        </UiEmptyState>
        <div v-else-if="!form" class="flex min-w-0 max-w-[720px] flex-1 flex-col gap-4" aria-hidden="true">
          <UiSkeleton class="h-48 w-full rounded-card" />
          <UiSkeleton class="h-32 w-full rounded-card" />
          <UiSkeleton class="h-32 w-full rounded-card" />
        </div>
        <template v-else-if="form">
          <nav :aria-label="t('Sections', 'Secciones')" class="sticky top-0 hidden w-[180px] shrink-0 flex-col gap-0.5 self-start 2xl:flex">
            <a v-for="s in SECTIONS" :key="s.id" :href="`#${s.id}`" class="flex min-h-10 items-center rounded-ctlSm px-3 text-[14px] text-ink-700 hover:bg-surface-subtle">{{ s.label }}</a>
          </nav>

          <main class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-5" data-cy="type-page" :data-ready="loaded ? 'true' : undefined">
            <p v-if="archivedAt" class="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface-subtle px-4 py-3 text-[14px] text-ink-700" data-cy="type-archived-banner">
              <span class="flex-1">{{ t('Archived: not offered in the calendar, online booking or any picker. It stays on its appointments, in reports and in billing.', 'Archivado: no se ofrece en el calendario, la reserva online ni los selectores. Sigue en sus citas, en los informes y en los cobros.') }}</span>
              <UiBtn data-cy="type-page-reactivate" @click="reactivate">
                {{ t('Reactivate', 'Reactivar') }}
              </UiBtn>
            </p>

            <!-- El tipo de cita -->
            <section id="basico" aria-labelledby="h-basico" class="flex scroll-mt-4 flex-col gap-4 rounded-card border border-line bg-surface p-6">
              <div class="flex flex-col gap-1">
                <h2 id="h-basico" class="text-[16px] font-bold text-ink-900">{{ t('The appointment type', 'El tipo de cita') }}</h2>
                <p class="text-[13px] text-ink-muted">{{ t('What the team sees in the calendar and the patient when booking.', 'Lo que ve el equipo en el calendario y el paciente al reservar.') }}</p>
              </div>
              <label class="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-700">
                {{ t('Name', 'Nombre') }}
                <input v-model="form.name" data-cy="type-name" type="text" :class="[inputClass, tried && problems.name ? 'border-danger-text' : 'border-line-control']" />
                <span v-if="tried && problems.name === 'name_missing'" :class="errorText" data-cy="type-error-name">{{ t('A type needs a name.', 'El tipo necesita un nombre.') }}</span>
                <span v-else-if="problems.name === 'name_taken'" :class="errorText" data-cy="type-error-name">{{ t('Another type already has this name.', 'Otro tipo ya tiene este nombre.') }}</span>
                <span v-else :class="hint">{{ t('It cannot repeat another type\'s name.', 'No puede repetirse con otro tipo.') }}</span>
              </label>
              <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label class="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-700">
                  {{ t('Duration', 'Duración') }}
                  <span class="flex items-center gap-2">
                    <input v-model="form.duration" data-cy="type-duration" type="number" :min="DURATION_MIN" :max="DURATION_MAX" step="5" inputmode="numeric" :class="[inputClass, 'w-[120px]', problems.duration ? 'border-danger-text' : 'border-line-control']" />
                    <span class="text-[14px] font-normal text-ink-500">{{ t('minutes', 'minutos') }}</span>
                  </span>
                  <span :class="problems.duration ? errorText : hint" :data-cy="problems.duration ? 'type-error-duration' : undefined">{{ t(`Between ${DURATION_MIN} and ${DURATION_MAX}.`, `Entre ${DURATION_MIN} y ${DURATION_MAX}.`) }}</span>
                </label>
                <label class="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-700">
                  {{ t('Price', 'Precio') }}
                  <span class="flex items-center gap-2">
                    <input v-model="form.price" data-cy="type-price" type="text" inputmode="decimal" :class="[inputClass, 'w-[140px]', problems.price ? 'border-danger-text' : 'border-line-control']" />
                    <span class="text-[14px] font-normal text-ink-500">€</span>
                  </span>
                  <span v-if="problems.price" :class="errorText" data-cy="type-error-price">{{ t('Not an amount.', 'No es un importe.') }}</span>
                  <span v-else :class="hint">{{ t('What is charged when the appointment is closed. 0 if it is not charged.', 'Lo que se cobra al cerrar la cita. 0 si no se cobra.') }}</span>
                </label>
              </div>
              <div class="flex flex-col gap-2">
                <span class="text-[13px] font-semibold text-ink-700">{{ t('Colour in the calendar', 'Color en el calendario') }}</span>
                <CalendarColorPicker
                  v-model="form.color"
                  :label="t('Colour in the calendar', 'Color en el calendario')"
                  swatch-cy="type-color"
                  :preview="{ title: t('Patient name', 'Nombre del paciente'), meta: `10:00 · ${form.name || t('Appointment type', 'Tipo de cita')}` }"
                />
              </div>
              <label class="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-700">
                {{ t('Treatment stage', 'Etapa del tratamiento') }}
                <select v-model="form.stage" data-cy="type-stage" :class="[inputClass, 'border-line-control']">
                  <option v-for="s in STAGES" :key="s.value" :value="s.value">{{ s.label }}</option>
                </select>
                <span :class="hint">{{ t('For the Statistics report: first visit, first visit with offer, report, revision, maintenance, adjustment or other. Without a stage, these appointments are not counted there.', 'Para el informe de Estadísticas: primera visita, primera visita con oferta, informe, revisión, mantenimiento, ajuste u otra. Sin etapa, estas citas no cuentan ahí.') }}</span>
              </label>
              <SettingsSwitchRow
                v-model="form.forMinors"
                data-cy="type-for-minors"
                :title="t('Only for patients under 18', 'Solo para menores de 18')"
                :description="t('The AI receptionist offers it when someone books for their child, and never to an adult. The booking page does not ask for age, so leave online booking off for it.', 'La recepcionista IA la ofrece cuando alguien pide cita para su hijo o hija, y nunca a un adulto. La página de reservas no pregunta la edad, así que no la actives para reserva online.')"
              />
              <SettingsSwitchRow
                v-model="form.forReferrals"
                data-cy="type-for-referrals"
                :title="t('Only for patients referred by a patient', 'Solo para referidos de un paciente')"
                :description="t('The AI receptionist offers it only when someone says which patient referred them, or books for someone new they bring, and records the referral on their record. The booking page does not ask, so leave online booking off for it.', 'La recepcionista IA la ofrece solo cuando alguien dice qué paciente le ha referido, o pide cita para alguien nuevo que trae, y anota el referido en su ficha. La página de reservas no lo pregunta, así que no la actives para reserva online.')"
              />
              <label v-if="String(form.places).trim() === ''" class="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-700">
                {{ t('Patients at a time', 'Pacientes a la vez') }}
                <span class="flex items-center gap-2">
                  <input v-model="form.perSlot" data-cy="type-per-slot" type="number" min="1" max="50" inputmode="numeric" placeholder="1" :class="[inputClass, 'w-[120px]', perSlotProblem ? 'border-danger-text' : 'border-line-control']" />
                  <span class="text-[13px] font-normal text-ink-muted">{{ t('with the same practitioner', 'con el mismo profesional') }}</span>
                </span>
                <span v-if="perSlotProblem" :class="errorText" data-cy="type-error-per-slot">{{ t('Between 1 and 50.', 'Entre 1 y 50.') }}</span>
                <span v-else :class="hint">{{ t('How many patients of this type can be booked at the same time. With 8, online booking, the app and the AI receptionist keep offering that time until 8 have booked it. Anything else at that time still needs the practitioner free.', 'Cuántos pacientes de este tipo se pueden reservar a la misma hora. Con 8, la reserva online, la app y la recepcionista IA siguen ofreciendo esa hora hasta que la reserven 8. Otra cita a esa hora sigue necesitando al profesional libre.') }}</span>
              </label>
              <label v-if="Number(form.perSlot || 1) <= 1" class="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-700">
                {{ t('Group class', 'Clase en grupo') }}
                <span class="flex items-center gap-2">
                  <input v-model="form.places" data-cy="type-places" type="number" min="2" max="200" inputmode="numeric" :placeholder="t('Individual', 'Individual')" :class="[inputClass, 'w-[120px]', placesProblem ? 'border-danger-text' : 'border-line-control']" />
                  <span class="text-[13px] font-normal text-ink-muted">{{ t('places', 'plazas') }}</span>
                </span>
                <span v-if="placesProblem" :class="errorText" data-cy="type-error-places">{{ t('Between 2 and 200 places, or empty for an individual visit.', 'Entre 2 y 200 plazas, o vacío para una visita individual.') }}</span>
                <span v-else :class="hint">{{ t('With places, this type is a class: you put sessions on the calendar ("New class") and each patient takes a place, booked, reminded and billed like a visit. Online booking offers the sessions with the places left.', 'Con plazas, este tipo es una clase: pones sesiones en la agenda («Nueva clase») y cada paciente ocupa una plaza, que se reserva, recuerda y cobra como una visita. La reserva online ofrece las sesiones con las plazas que quedan.') }}</span>
              </label>
              <label class="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-700">
                {{ t('Note for the team', 'Nota para el equipo') }}
                <textarea v-model="form.staffNote" data-cy="type-staff-note" rows="2" maxlength="500" :placeholder="t('E.g. check finances, hand over the VIP vouchers', 'P. ej. revisar pagos, entregar los vales VIP')" class="min-h-[64px] resize-y rounded-ctl border border-line-control bg-surface px-3 py-2 text-[15px] font-normal text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" />
                <span :class="hint">{{ t('Shown to the team when this type is booked and on every visit of it. Patients never see it, unlike the name.', 'Se muestra al equipo al reservar este tipo y en cada visita. Los pacientes no la ven nunca, al contrario que el nombre.') }}</span>
              </label>
            </section>

            <!-- Reserva online -->
            <section id="online" aria-labelledby="h-online" class="flex scroll-mt-4 flex-col gap-1 rounded-card border border-line bg-surface p-6">
              <div class="flex flex-col gap-1 pb-3">
                <h2 id="h-online" class="text-[16px] font-bold text-ink-900">{{ t('Online booking', 'Reserva online') }}</h2>
                <p class="text-[13px] text-ink-muted">{{ t('How this type is booked from the booking page and the app.', 'Cómo se reserva este tipo desde la página de reservas y la app.') }}</p>
              </div>
              <SettingsSwitchRow
                v-model="form.online"
                data-cy="type-online"
                :title="t('Can be booked online', 'Se puede reservar online')"
                :description="t('It appears on the booking page and in the patient app.', 'Aparece en la página de reservas y en la app de pacientes.')"
              />
              <template v-if="form.online">
                <div v-if="typeLink" class="flex flex-col gap-1.5 border-t border-line-row pb-3 pt-3" data-cy="type-booking-link">
                  <strong class="text-[13px] font-semibold text-ink-700">{{ t('Booking link for this service', 'Enlace de reserva de este servicio') }}</strong>
                  <div class="flex flex-wrap items-center gap-2">
                    <code class="min-w-0 flex-1 truncate rounded-ctlSm bg-surface-page px-2.5 py-2 font-mono text-[12.5px] text-ink-500" :title="typeLink" data-cy="type-booking-link-url">{{ typeLink }}</code>
                    <UiBtn class="w-24" data-cy="type-booking-link-copy" @click="copyTypeLink">{{ typeLinkCopied ? t('Copied', 'Copiado') : t('Copy', 'Copiar') }}</UiBtn>
                  </div>
                  <span v-if="!saved?.online" :class="hint" data-cy="type-booking-link-unsaved">{{ t('It works once you save this type as bookable online.', 'Funciona cuando guardes este tipo como reservable online.') }}</span>
                  <span :class="hint">
                    {{ t('Opens the booking page on this service. For Google Maps, a button on your website or an ad.', 'Abre la página de reservas en este servicio. Para Google Maps, un botón de tu web o un anuncio.') }}
                    <NuxtLink :to="`/settings/online-booking?type=${typeId}#booking-link-builder`" class="font-semibold text-brand-text hover:underline" data-cy="type-booking-link-builder">{{ t('More options (where it goes, practitioner, language) →', 'Más opciones (dónde va, profesional, idioma) →') }}</NuxtLink>
                  </span>
                </div>
                <label class="flex flex-col gap-1.5 border-t border-line-row pb-3 pt-3 text-[13px] font-semibold text-ink-700">
                  {{ t('Description for patients', 'Descripción para pacientes') }}
                  <textarea
                    v-model="form.description"
                    data-cy="type-online-description"
                    rows="3"
                    maxlength="1000"
                    :placeholder="t('E.g. First assessment: history, examination and X-ray review. Bring any reports you have.', 'P. ej. Primera valoración: historia, exploración y revisión de radiografías. Trae los informes que tengas.')"
                    class="min-h-[80px] resize-y rounded-ctl border border-line-control bg-surface px-3 py-2 text-[15px] font-normal text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                  />
                  <span :class="hint">{{ t('Shown under the name on the booking page and in the patient app, to help them choose. Optional.', 'Se muestra bajo el nombre en la página de reservas y en la app de pacientes, para ayudarles a elegir. Opcional.') }}</span>
                </label>
                <!-- The name and description for the booking page in English
                     and French (translationsForm / fillTranslations). -->
                <div class="flex flex-col gap-2 border-t border-line-row pb-3 pt-3" data-cy="type-translations">
                  <div class="flex flex-wrap items-center gap-2">
                    <strong class="flex-1 text-[13px] font-semibold text-ink-700">{{ t('In other languages', 'En otros idiomas') }}</strong>
                    <UiBtn size="sm" :disabled="translating || !form.name.trim()" data-cy="type-translate" @click="translateNow">
                      {{ translating ? t('Translating…', 'Traduciendo…') : t('Translate with AI', 'Traducir con IA') }}
                    </UiBtn>
                  </div>
                  <span :class="hint">{{ t('For patients who see the booking page in English or French. Translated with AI when you save; if one does not sound right, correct it here.', 'Para pacientes que ven la página de reservas en inglés o francés. Se traduce con IA al guardar; si algo no te convence, corrígelo aquí.') }}</span>
                  <span v-if="translationsOutdated" class="text-[12.5px] font-semibold leading-snug text-ink-700" data-cy="type-translations-outdated">{{ t('You changed the name or description: saving translates it again.', 'Has cambiado el nombre o la descripción: al guardar se vuelve a traducir.') }}</span>
                  <div v-for="lang in TRANSLATED_LANGUAGES" :key="lang" class="flex flex-col gap-1.5" :lang="lang" :data-cy="`type-translation-${lang}`">
                    <span class="text-[12.5px] font-semibold text-ink-500">{{ LANGUAGE_LABELS[lang] }}</span>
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
                </div>
                <div class="flex flex-col gap-2 border-t border-line-row py-3">
                  <strong id="who-label" class="text-[14.5px] text-ink-900">{{ t('Who can book it', 'Quién puede reservarlo') }}</strong>
                  <div role="radiogroup" aria-labelledby="who-label" class="flex flex-col gap-1 rounded-ctl bg-chip-bg p-[3px] sm:flex-row">
                    <button
                      v-for="w in WHO"
                      :key="w.value"
                      type="button"
                      role="radio"
                      data-cy="type-bookable-by"
                      :data-value="w.value"
                      :aria-checked="form.bookableBy === w.value"
                      class="h-9 touch:h-11 flex-1 rounded-[9px] px-2 text-[13.5px] font-semibold"
                      :class="form.bookableBy === w.value ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-500'"
                      @click="form.bookableBy = w.value"
                    >
                      {{ w.label }}
                    </button>
                  </div>
                  <span class="text-[13px] text-ink-500">{{ t('"New" means someone who has never had an appointment; it is checked by email and phone when booking.', '«Nuevos» son quienes nunca han tenido una cita; se comprueba por email y teléfono al reservar.') }}</span>
                </div>
                <SettingsSwitchRow
                  v-model="form.bypass"
                  data-cy="type-bypass"
                  :title="t('The patient does not choose a practitioner', 'El paciente no elige profesional')"
                  :description="t('The first one free is assigned. Useful for first visits.', 'Se le asigna el primero libre. Útil para primeras visitas.')"
                />
                <label class="flex flex-col gap-1.5 border-t border-line-row pb-1 pt-3 text-[13px] font-semibold text-ink-700">
                  {{ t('How far ahead it can be booked', 'Con cuánta antelación se puede reservar') }}
                  <span class="flex items-center gap-2">
                    <input v-model="form.maxDays" data-cy="type-max-days" type="number" min="1" inputmode="numeric" :placeholder="String(accountMaxDays)" :class="[inputClass, 'w-[120px]', problems.maxDays ? 'border-danger-text' : 'border-line-control']" />
                    <span class="text-[14px] font-normal text-ink-500">{{ t('days at most', 'días como máximo') }}</span>
                  </span>
                  <span v-if="problems.maxDays" :class="errorText">{{ t('A whole number of days, at least 1.', 'Un número entero de días, al menos 1.') }}</span>
                  <span v-else :class="hint" data-cy="type-max-days-hint">
                    {{ t(`Empty: the clinic's ${accountMaxDays} days`, `Vacío: los ${accountMaxDays} días de la clínica`) }}
                    (<NuxtLink to="/settings/online-booking" class="text-brand-text hover:underline">{{ t('Settings › Online booking', 'Ajustes › Reserva online') }}</NuxtLink>).
                  </span>
                </label>
                <div v-if="String(form.places).trim() === ''" class="flex flex-col gap-3 border-t border-line-row py-3" data-cy="type-windows">
                  <div class="flex items-center gap-3">
                    <strong class="flex-1 text-[14.5px] text-ink-900">{{ t('When it is offered', 'Cuándo se ofrece') }}</strong>
                    <button v-if="form.windowsOn" type="button" data-cy="type-windows-clear" class="h-9 touch:h-11 rounded-ctl px-3 text-[13.5px] font-semibold text-brand-text hover:bg-surface-subtle" @click="form.windowsOn = false">{{ t('At any free time', 'En cualquier hueco') }}</button>
                  </div>
                  <template v-if="form.windowsOn">
                    <span :class="hint">{{ t('Online it is only offered inside these times, and only when the practitioner is also working. The team can still book it at any time from the calendar.', 'Online solo se ofrece dentro de estas horas, y solo cuando el profesional también trabaja. El equipo puede seguir dándola a cualquier hora desde la agenda.') }}</span>
                    <SettingsClinicHoursEditor
                      :model-value="form.windowsAll"
                      :problems="windowProblems.all"
                      :empty-note="t('No times yet: until you add one it is not offered online, except with a practitioner who has times of their own.', 'Aún sin horas: hasta que añadas alguna no se ofrece online, salvo con un profesional que tenga las suyas.')"
                      @update:model-value="form.windowsAll = $event"
                    />
                    <div v-if="windowPractitioners.length > 1" class="flex flex-col gap-3 pt-1" data-cy="type-windows-practitioners">
                      <span class="text-[13px] font-semibold text-ink-700">{{ t('Other times for one practitioner', 'Otras horas para un profesional') }}</span>
                      <div v-for="p in windowPractitioners" :key="p.id" class="flex flex-col gap-3 rounded-ctl border border-line px-3.5 py-3" data-cy="type-windows-practitioner">
                        <div class="flex flex-wrap items-center gap-3">
                          <span class="min-w-0 flex-1 text-[14px] font-semibold text-ink-900">{{ p.full_name }}</span>
                          <button v-if="form.windowsOwn[p.id]" type="button" data-cy="type-windows-own-clear" class="h-9 touch:h-11 rounded-ctl px-3 text-[13.5px] font-semibold text-brand-text hover:bg-surface-subtle" @click="clearOwnWindows(p.id)">{{ t('Same as everyone', 'Las mismas que el resto') }}</button>
                          <template v-else>
                            <span class="text-[13.5px] text-ink-700">{{ t('Same as everyone', 'Las mismas que el resto') }}</span>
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
                  <div v-else class="flex flex-wrap items-center gap-3 rounded-ctl border border-line bg-surface-subtle px-3.5 py-3" data-cy="type-windows-none">
                    <span class="min-w-[220px] flex-1 text-[13.5px] leading-snug text-ink-700">{{ t("At any free time in the practitioner's hours. Set times if it is only booked online in certain slots, like first visits.", 'En cualquier hueco del horario del profesional. Pon unas horas si online solo se reserva en huecos concretos, como las primeras visitas.') }}</span>
                    <UiBtn data-cy="type-windows-set" @click="form.windowsOn = true">{{ t('Only at set times', 'Solo a unas horas') }}</UiBtn>
                  </div>
                </div>
                <label v-if="String(form.places).trim() === ''" class="flex flex-col gap-1.5 border-t border-line-row pb-1 pt-3 text-[13px] font-semibold text-ink-700">
                  {{ t('Times shown per day', 'Huecos que se muestran por día') }}
                  <span class="flex items-center gap-2">
                    <input v-model="form.slotsPerDay" data-cy="type-slots-per-day" type="number" min="1" max="24" inputmode="numeric" :placeholder="t('All', 'Todos')" :class="[inputClass, 'w-[120px]', slotsPerDayProblem ? 'border-danger-text' : 'border-line-control']" />
                    <span class="text-[14px] font-normal text-ink-500">{{ t('at most', 'como máximo') }}</span>
                  </span>
                  <span v-if="slotsPerDayProblem" :class="errorText" data-cy="type-error-slots-per-day">{{ t('Between 1 and 24, or empty to show them all.', 'Entre 1 y 24, o vacío para mostrarlos todos.') }}</span>
                  <span v-else :class="hint">{{ t('On the booking page, of the free times each day only this many are shown, spread across the day, so the diary looks in demand. When one is booked, another free time takes its place. Empty: every free time. The team can still book any time from the calendar.', 'En la página de reservas, de los huecos libres de cada día solo se muestran estos, repartidos a lo largo del día, para que la agenda se vea con demanda. Cuando se reserva uno, otro hueco libre ocupa su lugar. Vacío: todos los huecos libres. Desde la agenda podéis seguir dando cualquier hora.') }}</span>
                </label>
                <SettingsSwitchRow
                  v-model="form.payment"
                  data-cy="type-payment"
                  :disabled="!stripeConfigured && !form.payment"
                  :title="t('Payment when booking', 'Pago al reservar')"
                >
                  <template v-if="stripeConfigured">{{ t('By card, through Stripe (connected). If the price is 0, nothing is charged.', 'Con tarjeta, por Stripe (conectado). Si el precio es 0, no se cobra nada.') }}</template>
                  <template v-else>
                    <span data-cy="type-payment-needs-stripe">{{ t('Needs Stripe, which is not set up yet:', 'Necesita Stripe, que aún no está configurado:') }}</span>
                    <NuxtLink to="/settings/payments" class="font-semibold text-brand-text hover:underline">{{ t('Settings › Payments', 'Ajustes › Pagos') }}</NuxtLink>.
                  </template>
                </SettingsSwitchRow>
                <label v-if="form.payment" class="flex flex-col gap-1.5 pb-1 text-[13px] font-semibold text-ink-700">
                  {{ t('Deposit', 'Señal') }}
                  <span class="flex items-center gap-2">
                    <input v-model="form.deposit" data-cy="type-deposit" type="text" inputmode="decimal" :class="[inputClass, 'w-[140px]', problems.deposit ? 'border-danger-text' : 'border-line-control']" />
                    <span class="text-[14px] font-normal text-ink-500">{{ t('€ when booking', '€ al reservar') }}</span>
                  </span>
                  <span v-if="problems.deposit === 'deposit_over_price'" :class="errorText" data-cy="type-error-deposit">{{ t(`It cannot be more than the price (${formatEur(priceCents)}).`, `No puede ser mayor que el precio (${formatEur(priceCents)}).`) }}</span>
                  <span v-else-if="problems.deposit" :class="errorText" data-cy="type-error-deposit">{{ t('Not an amount.', 'No es un importe.') }}</span>
                  <span v-else :class="hint">{{ t(`Empty: the full price is charged (${formatEur(priceCents)}). It cannot be more than the price. The rest is charged at the clinic.`, `Vacío: se cobra el precio completo (${formatEur(priceCents)}). No puede ser mayor que el precio. El resto se cobra en la clínica.`) }}</span>
                </label>
              </template>
            </section>

            <!-- Por profesional -->
            <section id="profesionales" aria-labelledby="h-profesionales" class="flex scroll-mt-4 flex-col gap-4 rounded-card border border-line bg-surface p-6">
              <div class="flex flex-col gap-1">
                <h2 id="h-profesionales" class="text-[16px] font-bold text-ink-900">{{ t('Per practitioner', 'Por profesional') }}</h2>
                <p class="text-[13px] text-ink-muted">{{ t('If someone takes longer or charges differently. Empty: the duration and price above are used.', 'Si alguien tarda o cobra distinto. Vacío: usa la duración y el precio de arriba.') }}</p>
              </div>
              <p v-if="practitioners.length === 0" class="text-[14px] text-ink-muted">{{ t('There are no active practitioners yet.', 'Todavía no hay profesionales activos.') }}</p>
              <fieldset v-else class="flex flex-col gap-2" data-cy="type-practitioners">
                <legend class="text-[14.5px] font-semibold text-ink-900">{{ t('Who does it', 'Quién lo hace') }}</legend>
                <div class="flex flex-wrap gap-2">
                  <label
                    v-for="p in practitioners"
                    :key="p.id"
                    class="flex h-9 touch:h-11 cursor-pointer items-center gap-2 rounded-ctl border px-3 text-[13.5px] font-semibold"
                    :class="form.practitionerIds.includes(p.id) ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control text-ink-700'"
                  >
                    <input v-model="form.practitionerIds" type="checkbox" :value="p.id" data-cy="type-practitioner" :data-member-id="p.id" class="h-4 w-4 accent-brand" />
                    {{ p.full_name }}
                  </label>
                </div>
                <span :class="hint">{{ form.practitionerIds.length
                  ? t('Patients are only offered times with these people: on the booking page, through the API and by the AI receptionist. You can still book anyone from the calendar.', 'A los pacientes solo se les ofrecen horas con estas personas: en la página de reservas, por la API y con la recepcionista IA. Desde la agenda puedes seguir reservando con cualquiera.')
                  : t('Nobody ticked: everyone does it.', 'Nadie marcado: lo hacen todos.') }}</span>
              </fieldset>
              <div v-if="practitioners.length > 0" class="overflow-hidden rounded-ctl border border-line">
                <div class="hidden grid-cols-[1.6fr_1fr_1fr_60px] items-center bg-surface-subtle text-[11px] font-[640] uppercase tracking-[.07em] text-ink-muted sm:grid">
                  <span class="px-3.5 py-2.5">{{ t('Practitioner', 'Profesional') }}</span>
                  <span class="px-3.5 py-2.5">{{ t('Duration (min)', 'Duración (min)') }}</span>
                  <span class="px-3.5 py-2.5">{{ t('Price (€)', 'Precio (€)') }}</span>
                  <span />
                </div>
                <div
                  v-for="p in practitioners"
                  :key="p.id"
                  data-cy="type-override-row"
                  :data-member-id="p.id"
                  class="grid grid-cols-[1fr_1fr_52px] items-center gap-x-2 border-t border-line-row px-2 py-2 first:border-t-0 sm:grid-cols-[1.6fr_1fr_1fr_60px] sm:gap-x-0 sm:px-0 sm:first:border-t"
                >
                  <span class="col-span-3 flex items-center gap-2.5 px-1.5 pb-1.5 text-[14px] font-semibold text-ink-900 sm:col-span-1 sm:px-3.5 sm:pb-0">
                    <span class="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-brand-tint text-[12px] font-bold text-brand-text" aria-hidden="true">{{ initials(p.full_name) }}</span>
                    {{ p.full_name }}
                  </span>
                  <span class="sm:px-3.5">
                    <input
                      v-model="form.overrides[p.id]!.duration"
                      data-cy="type-override-duration"
                      type="number"
                      inputmode="numeric"
                      :min="DURATION_MIN"
                      :max="DURATION_MAX"
                      :placeholder="String(form.duration)"
                      :aria-label="t(`Duration for ${p.full_name}`, `Duración de ${p.full_name}`)"
                      :class="[inputClass, 'w-full', overrideProblems[p.id]?.duration ? 'border-danger-text' : 'border-line-control']"
                    />
                  </span>
                  <span class="sm:px-3.5">
                    <input
                      v-model="form.overrides[p.id]!.price"
                      data-cy="type-override-price"
                      type="text"
                      inputmode="decimal"
                      :placeholder="form.price"
                      :aria-label="t(`Price for ${p.full_name}`, `Precio de ${p.full_name}`)"
                      :class="[inputClass, 'w-full', overrideProblems[p.id]?.price ? 'border-danger-text' : 'border-line-control']"
                    />
                  </span>
                  <span class="flex justify-center">
                    <button
                      v-if="form.overrides[p.id]!.duration || form.overrides[p.id]!.price"
                      type="button"
                      data-cy="type-override-clear"
                      :aria-label="t(`Remove ${p.full_name}'s own price`, `Quitar el precio propio de ${p.full_name}`)"
                      class="flex h-9 touch:h-11 w-9 touch:w-11 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-ink-700"
                      @click="form.overrides[p.id] = { duration: '', price: '' }"
                    >
                      <UiCloseIcon />
                    </button>
                  </span>
                </div>
              </div>
              <p v-if="Object.keys(overrideProblems).length > 0" :class="errorText" data-cy="type-error-overrides">{{ t(`Durations between ${DURATION_MIN} and ${DURATION_MAX} minutes, prices of 0 or more.`, `Duraciones entre ${DURATION_MIN} y ${DURATION_MAX} minutos, precios de 0 o más.`) }}</p>
              <p :class="hint">{{ t('Only active practitioners appear. Used by the calendar, online booking, the patient app and the API.', 'Solo aparecen profesionales activos. Lo usan el calendario, la reserva online, la app de pacientes y la API.') }}</p>
            </section>

            <!-- Dónde se usa -->
            <section id="uso" aria-labelledby="h-uso" class="flex scroll-mt-4 flex-col gap-4 rounded-card border border-line bg-surface p-6">
              <div class="flex flex-col gap-1">
                <h2 id="h-uso" class="text-[16px] font-bold text-ink-900">{{ t('Where it is used', 'Dónde se usa') }}</h2>
                <p class="text-[13px] text-ink-muted">{{ t('Before changing or archiving it.', 'Antes de cambiarlo o archivarlo.') }}</p>
              </div>
              <div v-if="!usage" class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <UiSkeleton v-for="i in 4" :key="i" class="h-16 rounded-ctl" />
              </div>
              <div v-else class="grid grid-cols-1 gap-2.5 sm:grid-cols-2" data-cy="type-usage">
                <div class="flex flex-col gap-0.5 rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700" data-cy="type-usage-appointments">
                  <strong>{{ appointmentsText(usage.appointments) }}</strong>
                  <span class="text-ink-500">{{ t(`${usage.upcoming} of them from today on`, `${usage.upcoming} de ellas a partir de hoy`) }}</span>
                </div>
                <div class="flex flex-col gap-0.5 rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700" data-cy="type-usage-waitlist">
                  <strong>{{ t(`${usage.waitlist} on the waitlist`, `${usage.waitlist} en la lista de espera`) }}</strong>
                  <span class="text-ink-500">{{ t('waiting for a slot of this type', 'esperan un hueco de este tipo') }}</span>
                </div>
                <div class="flex flex-col gap-0.5 rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700" data-cy="type-usage-automations">
                  <strong>{{ usage.automations.length === 1 ? t('1 automation', '1 automatización') : t(`${usage.automations.length} automations`, `${usage.automations.length} automatizaciones`) }}</strong>
                  <span class="text-ink-500">
                    <template v-if="usage.automations.length > 0">{{ usage.automations.map((n) => `«${n}»`).join(', ') }} {{ usage.automations.length === 1 ? t('filters by this type', 'filtra por este tipo') : t('filter by this type', 'filtran por este tipo') }}</template>
                    <template v-else>{{ t('none filters by this type', 'ninguna filtra por este tipo') }}</template>
                  </span>
                </div>
                <!-- Not shown for an archived type: the receptionist never
                offers one, whatever its list says, and the line would only
                invite changing a list that has no effect on it. -->
                <NuxtLink
                  v-if="!archivedAt"
                  to="/growth/receptionist#bookable-types"
                  class="flex min-h-9 touch:min-h-11 flex-col gap-0.5 rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700 hover:border-line-controlHover"
                  data-cy="type-usage-receptionist"
                >
                  <strong>{{ t('AI receptionist', 'Recepcionista IA') }}</strong>
                  <span class="text-ink-500">
                    {{ !receptionistOffers
                      ? t('does not offer it', 'no lo ofrece')
                      : receptionistIds.length
                        ? t('may offer it when booking', 'puede ofrecerlo al reservar')
                        : t('may offer it when booking, like every active type', 'puede ofrecerlo al reservar, como todos los tipos activos') }}
                  </span>
                  <span class="text-[12.5px] font-semibold text-brand-text">{{ t('Choose which types it offers', 'Elegir qué tipos ofrece') }} →</span>
                </NuxtLink>
              </div>
            </section>

            <!-- Archivar o eliminar -->
            <section v-if="!archivedAt" id="cerrar" aria-labelledby="h-cerrar" class="flex scroll-mt-4 flex-col gap-3 rounded-card border border-line bg-surface p-6">
              <div class="flex flex-col gap-1">
                <h2 id="h-cerrar" class="text-[16px] font-bold text-ink-900">{{ t('Archive or delete', 'Archivar o eliminar') }}</h2>
                <p class="text-[13px] text-ink-muted">{{ t('Archiving loses none of its history.', 'Nada de su historial se pierde al archivar.') }}</p>
              </div>
              <p v-if="dirty" class="text-[13px] text-ink-500">{{ t('Save or discard your changes first.', 'Guarda o descarta los cambios antes.') }}</p>
              <div class="flex flex-wrap items-center gap-4 rounded-ctl border border-line px-4 py-3.5">
                <div class="flex min-w-[240px] flex-1 flex-col gap-0.5">
                  <strong class="text-[14px] text-ink-900">{{ t('Archive', 'Archivar') }}</strong>
                  <span class="text-[13px] leading-snug text-ink-500">{{ t(`No longer offered in the calendar, online booking or the pickers. It stays on its ${usage?.appointments ?? 0} appointments, in reports and in billing, and can be reactivated.`, `Deja de ofrecerse en el calendario, la reserva online y los selectores. Sigue en sus ${usage?.appointments ?? 0} citas, en los informes y en los cobros, y se puede reactivar.`) }}</span>
                </div>
                <button type="button" data-cy="type-archive" :disabled="dirty || !usage" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-4 text-[14px] font-semibold text-ink-700 hover:bg-surface-subtle disabled:cursor-not-allowed disabled:text-ink-faint" @click="archiveOpen = true">
                  {{ t('Archive…', 'Archivar…') }}
                </button>
              </div>
              <div class="flex flex-wrap items-center gap-4 rounded-ctl border border-line px-4 py-3.5">
                <div class="flex min-w-[240px] flex-1 flex-col gap-0.5">
                  <strong class="text-[14px] text-ink-900">{{ t('Delete', 'Eliminar') }}</strong>
                  <span v-if="(usage?.appointments ?? 0) > 0" class="text-[13px] leading-snug text-ink-500" data-cy="type-delete-unavailable">
                    {{ t(`Not available: ${appointmentsText(usage!.appointments)} use it. Only a type no appointment has ever used can be deleted.`, `No disponible: ${appointmentsText(usage!.appointments)} lo usan. Solo se puede eliminar un tipo que ninguna cita haya usado.`) }}
                  </span>
                  <span v-else class="text-[13px] leading-snug text-ink-500">{{ t('No appointment has used it, so it can be removed entirely.', 'Ninguna cita lo ha usado, así que se puede eliminar del todo.') }}</span>
                </div>
                <button
                  type="button"
                  data-cy="type-delete"
                  :disabled="dirty || !usage || usage.appointments > 0"
                  class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-4 text-[14px] font-semibold text-danger-text hover:bg-surface-subtle disabled:cursor-not-allowed disabled:border-line disabled:text-ink-faint"
                  @click="deleteOpen = true"
                >
                  {{ t('Delete…', 'Eliminar…') }}
                </button>
              </div>
            </section>
          </main>
        </template>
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
      <span class="flex-1 text-[14px] font-semibold">{{ t('Unsaved changes', 'Cambios sin guardar') }}</span>
      <button type="button" data-cy="type-discard" class="h-9 touch:h-11 rounded-ctl border border-surface-page/30 px-3.5 text-[14px] font-semibold" @click="discard">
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
            usage.automations.length > 0 ? t(`${usage.automations.length} automations that filter by this type and will stop firing for new appointments`, `${usage.automations.length} automatizaciones que filtran por este tipo y dejarán de dispararse para citas nuevas`) : null,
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
        {{ t(`The deposit (${formatEur(parseEurosToCents(form?.deposit ?? '') ?? 0)}) cannot be more than the price (${formatEur(priceCents)}). Lower it, or leave it empty to charge the full price when booking.`, `La señal (${formatEur(parseEurosToCents(form?.deposit ?? '') ?? 0)}) no puede superar el precio (${formatEur(priceCents)}). Bájala, o déjala vacía para cobrar el precio completo al reservar.`) }}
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
