<script setup lang="ts">
import type { BusinessHours } from '~/utils/businessHours'
import { WEEK, dayRangesText } from '~/utils/clinicHours'
import { formatEur } from '~/utils/billing'
import { orderTypes } from '~/utils/appointmentTypes'
import { nextDate, startOfLocalDate } from '~/utils/clinicClock'
import { bookingEmbedSnippet, bookingLinkIds, bookingPageUrl } from '~/utils/bookingLink'
import { CLINIC_BRAND_PRESETS, clinicBrandPalette } from '~/utils/clinicBrandPalette'
import type { Tables, TablesUpdate } from '~/types/database.types'

// «Lujo y simplicidad» (canvas 0, 9 Dec 2026): the link and whether patients
// can book at all sit at the top, then four tabs. What the page looks like is
// beside it, on a phone. Every change is saved as it is made.
const supabase = useSupabaseClient()
const store = useAccountStore()
const config = useRuntimeConfig()
const route = useRoute()
const router = useRouter()
const t = useT()
const { showToast } = useToast()

// --- tabs ----------------------------------------------------------------------------
type Tab = 'general' | 'aspecto' | 'descuentos' | 'avanzado'
const TABS = computed<{ id: Tab; label: string }[]>(() => [
  { id: 'general', label: t('General', 'General') },
  { id: 'aspecto', label: t('Look', 'Aspecto') },
  { id: 'descuentos', label: t('Discounts', 'Descuentos') },
  { id: 'avanzado', label: t('Advanced', 'Avanzado') },
])
// The page used to be one long column with anchors, and links elsewhere still
// point at them (#referrals from Reports, #booking-link-builder from a type).
const LEGACY_HASH: Record<string, Tab> = {
  where: 'general', rules: 'general', notify: 'general',
  look: 'aspecto', texts: 'aspecto',
  codes: 'descuentos', referrals: 'descuentos',
  tracking: 'avanzado', 'booking-link-builder': 'avanzado',
}
// The server never sees the hash, so the first render is General everywhere
// and the tab in the address takes over once mounted (no hydration mismatch).
const hashReady = ref(false)
onMounted(() => (hashReady.value = true))
const tab = computed<Tab>(() => {
  const h = hashReady.value ? route.hash.replace('#', '') : ''
  if (h === 'aspecto' || h === 'descuentos' || h === 'avanzado') return h
  return LEGACY_HASH[h] ?? 'general'
})
function openTab(id: Tab) {
  router.replace({ query: route.query, hash: id === 'general' ? '' : `#${id}` })
}

// --- account-wide settings, saved as they change ---------------------------------------
const maxDaysAhead = ref<number | string>(90)
// The least notice, in hours: 0 lets a patient take the next free slot.
const minNoticeHours = ref<number | string>(0)
const gtmId = ref('')
const successUrl = ref('')
const backgroundColor = ref('')
const hideLogo = ref(false)
const hideHeading = ref(false)
const hideLanguagePicker = ref(false)
const practitionerOrder = ref<'default' | 'alphabetical'>('default')
const textOverrides = ref<Record<string, string>>({})
// The referral programme: each patient gets a link to this booking page, and
// a newcomer who books through it is recorded as referred by them
// (server/utils/bookingReferral.ts). The reward is only words shown to the
// patient; the clinic gives it, and marks it in Reports > Referrals.
const referralsOn = ref(false)
const referralReward = ref('')
// Settings > Brand: the logo and colour the booking page draws with.
const brandColor = ref<string | null>(null)
const brandLogoPath = ref<string | null>(null)

const loading = ref(true)

async function loadAccountSettings() {
  loading.value = true
  const { data } = await supabase
    .from('accounts')
    .select(
      'online_booking_max_days_ahead, online_booking_min_notice_hours, online_booking_gtm_id, online_booking_success_url, online_booking_background_color, online_booking_hide_logo, online_booking_hide_heading, online_booking_hide_language_picker, online_booking_practitioner_order, online_booking_text_overrides, referral_program_enabled, referral_reward_text, patient_app_brand_color, patient_app_brand_logo_path',
    )
    .eq('id', store.accountId!)
    .maybeSingle()
  maxDaysAhead.value = data?.online_booking_max_days_ahead ?? 90
  minNoticeHours.value = data?.online_booking_min_notice_hours ?? 0
  gtmId.value = data?.online_booking_gtm_id ?? ''
  successUrl.value = data?.online_booking_success_url ?? ''
  backgroundColor.value = data?.online_booking_background_color ?? ''
  hideLogo.value = data?.online_booking_hide_logo ?? false
  hideHeading.value = data?.online_booking_hide_heading ?? false
  hideLanguagePicker.value = data?.online_booking_hide_language_picker ?? false
  practitionerOrder.value = (data?.online_booking_practitioner_order as 'default' | 'alphabetical') ?? 'default'
  const overrides = { ...((data?.online_booking_text_overrides as Record<string, string>) ?? {}) }
  // This page used to save the practitioner heading as 'choose_practitioner',
  // a key the booking page never looked up (it reads 'select_heading'), so the
  // override never showed. Carried across here and written back on save.
  if (overrides.choose_practitioner && !overrides.select_heading) overrides.select_heading = overrides.choose_practitioner
  delete overrides.choose_practitioner
  textOverrides.value = overrides
  referralsOn.value = data?.referral_program_enabled ?? false
  referralReward.value = data?.referral_reward_text ?? ''
  brandColor.value = data?.patient_app_brand_color ?? null
  brandLogoPath.value = data?.patient_app_brand_logo_path ?? null
  saved.value = { ...(columns() as Record<string, unknown>), online_booking_success_url: data?.online_booking_success_url ?? null }
  loading.value = false
}
onMounted(loadAccountSettings)

// What each control means as a column. A value that cannot be stored yet (a
// cleared number box) is left out, so it is not saved until it can be.
function columns(): TablesUpdate<'accounts'> {
  const c: TablesUpdate<'accounts'> = {
    online_booking_gtm_id: gtmId.value.trim() || null,
    online_booking_background_color: backgroundColor.value.trim() || null,
    online_booking_hide_logo: hideLogo.value,
    online_booking_hide_heading: hideHeading.value,
    online_booking_hide_language_picker: hideLanguagePicker.value,
    online_booking_practitioner_order: practitionerOrder.value,
    online_booking_text_overrides: textOverrides.value,
    referral_program_enabled: referralsOn.value,
    referral_reward_text: referralReward.value.trim() || null,
  }
  const days = Math.round(Number(maxDaysAhead.value))
  if (maxDaysAhead.value !== '' && Number.isFinite(days) && days >= 1) c.online_booking_max_days_ahead = days
  const hours = Math.round(Number(minNoticeHours.value))
  if (minNoticeHours.value !== '' && Number.isFinite(hours) && hours >= 0) c.online_booking_min_notice_hours = Math.min(720, hours)
  return c
}

// What the database holds, so a save writes only what changed: the settings
// guard asks for the permission of every column an update changes.
// A plain record in a shallowRef: the accounts row type, unwrapped by a ref,
// is more than the type checker will instantiate (TS2589).
const saved = shallowRef<Record<string, unknown>>({})
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

async function writeAccount(update: TablesUpdate<'accounts'>) {
  if (!Object.keys(update).length) return true
  saveState.value = 'saving'
  // Read back: an update a policy refuses is not an error, it changes nothing.
  const { data, error } = await supabase.from('accounts').update(update).eq('id', store.accountId!).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return false
  }
  saved.value = { ...saved.value, ...(update as Record<string, unknown>) }
  saveState.value = 'saved'
  return true
}

async function saveChanges() {
  const now = columns()
  const changed: TablesUpdate<'accounts'> = {}
  for (const [key, value] of Object.entries(now)) {
    if (JSON.stringify(value) !== JSON.stringify(saved.value[key])) (changed as Record<string, unknown>)[key] = value
  }
  await writeAccount(changed)
}

// Typed text waits until the typing stops; a switch saves at once.
let pending: ReturnType<typeof setTimeout> | null = null
function scheduleSave(delay: number) {
  if (pending) clearTimeout(pending)
  pending = setTimeout(() => {
    pending = null
    saveChanges()
  }, delay)
}
watch([hideLogo, hideHeading, hideLanguagePicker, practitionerOrder, referralsOn], () => {
  if (!loading.value) scheduleSave(0)
})
watch([maxDaysAhead, minNoticeHours, gtmId, backgroundColor, referralReward, textOverrides], () => {
  if (!loading.value) scheduleSave(700)
}, { deep: true })
onBeforeUnmount(() => {
  if (pending) {
    clearTimeout(pending)
    saveChanges()
  }
})

// The booking page only follows this if it parses as an http(s) URL (a
// javascript: one would run as script on a public page), so a bare
// "mysite.com/gracias" would otherwise save happily and then silently do
// nothing. Assume https when no scheme is given, and refuse anything that
// still isn't a web address rather than storing a value that can't work.
const successUrlError = ref('')
function normalizedSuccessUrl(): { ok: true; value: string | null } | { ok: false } {
  const raw = successUrl.value.trim()
  if (!raw) return { ok: true, value: null }
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`
  try {
    const parsed = new URL(withScheme)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false }
    return { ok: true, value: parsed.href }
  } catch {
    return { ok: false }
  }
}
async function saveSuccessUrl() {
  const result = normalizedSuccessUrl()
  if (!result.ok) {
    successUrlError.value = t('This must be a web address, e.g. https://mysite.com/gracias', 'Debe ser una dirección web, p. ej. https://mysite.com/gracias')
    return
  }
  successUrlError.value = ''
  successUrl.value = result.value ?? ''
  if (result.value === (saved.value.online_booking_success_url ?? null)) return
  await writeAccount({ online_booking_success_url: result.value })
}

// --- the link ---------------------------------------------------------------------------
// The builders read window.location, which does not exist while the page
// renders on the server. What uses them renders once mounted.
const mounted = ref(false)
onMounted(() => (mounted.value = true))

function bookingUrl(slug: string) {
  return bookingPageUrl(slug, config.public.appDomain, window.location)
}
const shownUrl = computed(() => (mounted.value && store.accountSlug ? bookingUrl(store.accountSlug).replace(/^https?:\/\//, '') : ''))
// An appointment type's page links here with ?type=<id>#booking-link-builder,
// to make a link for that service: the builder opens with it ticked.
const builderTypes = bookingLinkIds(route.query.type as string | string[] | undefined)
function copy(text: string, what: 'link' | 'code') {
  navigator.clipboard?.writeText(text)
  showToast(what === 'link' ? t('Link copied', 'Enlace copiado') : t('Code copied', 'Código copiado'))
}
// The full page's embed; SettingsBookingLinkBuilder makes narrower ones.
function embedSnippet(slug: string) {
  return bookingEmbedSnippet(window.location.origin, slug)
}

// --- clinics ----------------------------------------------------------------------------
// The hours themselves are edited on each clinic's own page
// (Settings -> Clinics -> <clinic>): they are the calendar's and the API's too,
// not only online booking's. Shown here in one line.
type BookingClinic = Pick<Tables<'clinics'>, 'id' | 'name' | 'online_booking_enabled' | 'timezone' | 'logo_storage_path'> & { business_hours: BusinessHours | null }

const bookingClinics = ref<BookingClinic[]>([])
const savingClinics = ref(false)
const clinicsLoaded = ref(false)

async function loadBookingClinics() {
  const { data } = await supabase.from('clinics').select('id, name, online_booking_enabled, business_hours, timezone, logo_storage_path').is('archived_at', null).order('name')
  bookingClinics.value = (data as unknown as BookingClinic[]) ?? []
  clinicsLoaded.value = true
}
onMounted(loadBookingClinics)

async function setBookingEnabled(list: BookingClinic[], enabled: boolean) {
  if (!list.length) return true
  savingClinics.value = true
  // Read back: an update RLS refuses is not an error, it changes nothing --
  // and without this the switch flipped on screen and was off again on reload.
  const { data: rows, error: updateError } = await supabase.from('clinics').update({ online_booking_enabled: enabled }).in('id', list.map((c) => c.id)).select('id')
  savingClinics.value = false
  if (updateError || (rows?.length ?? 0) < list.length) {
    showToast(updateError?.message ?? t('This change was not saved: your role cannot change clinics.', 'No se ha guardado: tu rol no puede cambiar las sedes.'), 'error')
    await loadBookingClinics()
    return false
  }
  for (const c of list) c.online_booking_enabled = enabled
  return true
}

// Mon–Thu 9:00–14:00 and 16:00–20:00 · Fri 9:00–19:00: days in a row with the
// same hours said once.
function hoursSummary(c: BookingClinic) {
  const days = WEEK.map((d) => ({ label: t(d.en.slice(0, 3), d.es.slice(0, 3).toLowerCase()), text: dayRangesText(c.business_hours, d.key, t('and', 'y')) }))
  const parts: string[] = []
  let i = 0
  while (i < days.length) {
    const text = days[i]!.text
    let j = i
    while (j + 1 < days.length && days[j + 1]!.text === text) j++
    if (text) parts.push(`${j > i ? `${days[i]!.label}–${days[j]!.label}` : days[i]!.label} ${text}`)
    i = j + 1
  }
  return parts.length ? parts.join(' · ') : t('Closed every day', 'Cerrada todos los días')
}

// --- what can be booked -----------------------------------------------------------------
// Each type's booking rules are edited on the type's own page
// (Settings -> Appointment Types -> <type>, Online booking tab).
type BookableType = Pick<Tables<'appointment_types'>, 'id' | 'name' | 'online_booking_enabled' | 'sort_order' | 'duration_minutes' | 'default_price_cents'>
const types = ref<BookableType[]>([])

async function loadTypes() {
  const { data } = await supabase.from('appointment_types').select('id, name, online_booking_enabled, sort_order, duration_minutes, default_price_cents').is('archived_at', null)
  types.value = orderTypes(data ?? [])
}
onMounted(loadTypes)

const onlineTypes = computed(() => types.value.filter((x) => x.online_booking_enabled))
const openClinics = computed(() => bookingClinics.value.filter((c) => c.online_booking_enabled))
const multiClinic = computed(() => bookingClinics.value.length > 1)

// --- open or closed ---------------------------------------------------------------------
// Open when patients can book something somewhere. Closed says why, and the
// button next to it is the one thing that opens it.
const status = computed<'open' | 'closed' | 'no-types'>(() => {
  if (onlineTypes.value.length === 0) return 'no-types'
  return openClinics.value.length > 0 ? 'open' : 'closed'
})
const statusDetail = computed(() => {
  if (status.value === 'no-types') return t('No appointment type is bookable online yet.', 'Ningún tipo de cita se reserva online todavía.')
  if (status.value === 'closed') return t('Patients cannot book from your website or the app.', 'Los pacientes no pueden reservar desde tu web ni desde la app.')
  if (multiClinic.value && openClinics.value.length < bookingClinics.value.length) return t(`At ${openClinics.value.map((c) => c.name).join(', ')}.`, `En ${openClinics.value.map((c) => c.name).join(', ')}.`)
  return ''
})
async function openBooking() {
  await setBookingEnabled(bookingClinics.value.filter((c) => !c.online_booking_enabled), true)
}
const closing = ref(false)
async function confirmClose() {
  const ok = await setBookingEnabled(openClinics.value, false)
  if (ok) closing.value = false
}

// --- the phone ---------------------------------------------------------------------------
// An illustration of the page, drawn with the clinic's own colour the way the
// booking page works it out (utils/clinicBrandPalette.ts).
const shades = computed(() => clinicBrandPalette(brandColor.value || CLINIC_BRAND_PRESETS[0])!.light)
const rgb = (v: number[]) => `rgb(${v.join(' ')})`
const logoPath = computed(() => brandLogoPath.value ?? bookingClinics.value.find((c) => c.logo_storage_path)?.logo_storage_path ?? null)
const logoUrl = computed(() => (logoPath.value ? supabase.storage.from('clinic-logos').getPublicUrl(logoPath.value).data.publicUrl : null))

// The logo and colour, written from Aspecto (SettingsBrandFields). The booking
// page reads them through get_public_booking_info; the app reads the same
// columns with the «Marca propia» add-on.
async function saveBrand(update: Record<string, unknown>) {
  const ok = await writeAccount(update as TablesUpdate<'accounts'>)
  if (ok) {
    if ('patient_app_brand_color' in update) brandColor.value = (update.patient_app_brand_color as string | null) ?? null
    if ('patient_app_brand_logo_path' in update) brandLogoPath.value = (update.patient_app_brand_logo_path as string | null) ?? null
  }
  return ok
}
const initials = computed(() => (store.accountName ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || 'Q')
const previewTypes = computed(() => (onlineTypes.value.length ? onlineTypes.value : types.value).slice(0, 2))
const PREVIEW_DAYS = [
  { d: 'LU', n: 14 }, { d: 'MA', n: 15 }, { d: 'MI', n: 16 }, { d: 'JU', n: 17 }, { d: 'VI', n: 18 }, { d: 'SA', n: 19 },
]
const PREVIEW_SLOTS = ['9:00', '9:45', '10:30', '12:15', '16:00', '17:30']

// --- texts ----------------------------------------------------------------------------------
// Every key the booking page looks up, in the order a patient meets them. A
// key here that the page does not read is an override that silently does
// nothing -- which 'choose_practitioner' was until it became 'select_heading'.
const OVERRIDABLE_STRINGS = [
  { key: 'heading', default: 'Reservar una cita' },
  { key: 'select_heading', default: 'Elija un profesional' },
  { key: 'any_practitioner_label', default: 'Cualquier profesional' },
  { key: 'any_practitioner_description', default: 'Reserve con el profesional que tenga libre la hora que elija.' },
  { key: 'choose_datetime', default: 'Elija su fecha y hora' },
  { key: 'enter_details', default: 'Introduzca sus datos' },
  { key: 'confirm_button', default: 'Reservar cita' },
  { key: 'success_heading', default: '¡Cita reservada!' },
  { key: 'app_promo_heading', default: 'Descargue la app de QuiroFlow' },
]
const textsOpen = ref(false)
const changedTexts = computed(() => OVERRIDABLE_STRINGS.filter((s) => textOverrides.value[s.key]?.trim()).length)
function setOverride(key: string, value: string) {
  const next = { ...textOverrides.value }
  if (value.trim()) next[key] = value
  else delete next[key]
  textOverrides.value = next
}

// --- discount codes, saved as they change ---------------------------------------------------
const codes = ref<Tables<'online_booking_discount_codes'>[]>([])
const newCode = ref('')
const newPercentOff = ref('')
const newAmountOff = ref('')
const newExpiresAt = ref('')
const newMaxUses = ref('')
const addingCode = ref(false)
const codeError = ref('')

async function loadCodes() {
  const { data } = await supabase.from('online_booking_discount_codes').select('*').order('created_at', { ascending: false })
  codes.value = data ?? []
}
onMounted(loadCodes)

async function addCode() {
  codeError.value = ''
  if (!newCode.value.trim()) return
  addingCode.value = true
  const { error } = await supabase.from('online_booking_discount_codes').insert({
    account_id: store.accountId!,
    code: newCode.value.trim().toUpperCase(),
    percent_off: newPercentOff.value ? parseInt(newPercentOff.value, 10) : null,
    amount_off_cents: newAmountOff.value ? Math.round(parseFloat(newAmountOff.value) * 100) : null,
    // Valid through the whole chosen day at the clinic. new Date('2026-10-31')
    // is UTC midnight, which in Madrid stopped the code at 01:00/02:00 ON the
    // 31st and then said it had expired that day.
    expires_at: newExpiresAt.value ? startOfLocalDate(nextDate(newExpiresAt.value), codesTimeZone.value).toISOString() : null,
    max_uses: newMaxUses.value ? parseInt(newMaxUses.value, 10) : null,
  })
  addingCode.value = false
  if (error) {
    codeError.value = error.message
    return
  }
  newCode.value = ''
  newPercentOff.value = ''
  newAmountOff.value = ''
  newExpiresAt.value = ''
  newMaxUses.value = ''
  await loadCodes()
}

// Discount codes are account-wide; the day a code runs to is the clinic's.
const codesTimeZone = computed(() => bookingClinics.value[0]?.timezone ?? 'Europe/Madrid')

async function toggleCodeActive(c: Tables<'online_booking_discount_codes'>) {
  const { data, error } = await supabase.from('online_booking_discount_codes').update({ active: !c.active }).eq('id', c.id).select('active')
  if (error || !data?.length) {
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error')
    return
  }
  c.active = data[0]!.active
}

// Asked in an in-app dialog: a deleted code stops working for anyone
// holding it, and there is no undo.
const deletingCode = ref<Tables<'online_booking_discount_codes'> | null>(null)
async function confirmRemoveCode() {
  const c = deletingCode.value
  if (!c) return
  const { data, error } = await supabase.from('online_booking_discount_codes').delete().eq('id', c.id).select('id')
  if (error || !data?.length) {
    showToast(error?.message ?? t('The code was not deleted.', 'No se ha eliminado el código.'), 'error')
    return
  }
  deletingCode.value = null
  await loadCodes()
}

// Discount code, in words: "10% off", "5,00 € off", or both.
function codeOff(c: Tables<'online_booking_discount_codes'>) {
  const parts = [c.percent_off ? t(`${c.percent_off}% off`, `${c.percent_off}% de descuento`) : '', c.amount_off_cents ? t(`${formatEur(c.amount_off_cents)} off`, `${formatEur(c.amount_off_cents)} de descuento`) : '']
  return parts.filter(Boolean).join(' + ') || t('No discount set', 'Sin descuento')
}
function codeMeta(c: Tables<'online_booking_discount_codes'>) {
  const used = c.max_uses ? t(`${c.times_used} of ${c.max_uses} used`, `${c.times_used} de ${c.max_uses} usados`) : t(`${c.times_used} used`, `${c.times_used} usados`)
  if (!c.expires_at) return used
  // The last day it works: the instant stored is the start of the day after.
  const day = new Date(new Date(c.expires_at).getTime() - 1).toLocaleDateString(t('en-GB', 'es-ES'), { timeZone: codesTimeZone.value })
  return new Date(c.expires_at).getTime() < Date.now() ? t(`${used} · expired ${day}`, `${used} · caducó el ${day}`) : t(`${used} · expires ${day}`, `${used} · caduca el ${day}`)
}

const row = 'flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line-row py-3.5'
const labelCol = 'flex min-w-[200px] flex-1 flex-col gap-0.5 text-[14.5px] text-ink-900'
const hint = 'text-[13px] leading-snug text-ink-500'
const h2 = 'pb-1.5 text-[17px] font-medium tracking-tightTitle text-ink-900'
const iconBtn = 'inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11'
const inputClass = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-900 focus:outline-none focus:ring-1 focus:ring-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Online Booking', 'Reserva online')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="relative flex min-w-0 max-w-[1000px] flex-1 flex-col gap-7" data-cy="booking-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-col gap-3.5">
            <div class="flex flex-wrap items-center gap-1.5">
              <h2 class="mr-auto hidden text-[22px] font-medium tracking-tightTitle text-ink-900 lg:block">{{ t('Online Booking', 'Reserva online') }}</h2>
              <template v-if="store.accountSlug && mounted">
                <span class="mr-1 min-w-0 truncate font-mono text-[12.5px] text-ink-500" data-cy="booking-url">{{ shownUrl }}</span>
                <button type="button" :class="iconBtn" :aria-label="t('Copy the link', 'Copiar el enlace')" :title="t('Copy the link', 'Copiar el enlace')" data-cy="booking-copy-link" @click="copy(bookingUrl(store.accountSlug), 'link')">
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" /></svg>
                </button>
                <a :href="bookingUrl(store.accountSlug)" target="_blank" rel="noopener" :class="iconBtn" :aria-label="t('Open the booking page', 'Abrir la página de reservas')" :title="t('Open the booking page', 'Abrir la página de reservas')" data-cy="booking-open-page">
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h4v4M13 3L7.5 8.5M11 9.5V13H3V5h3.5" /></svg>
                </a>
              </template>
            </div>

            <!-- Whether anybody can book at all, and the one button that changes it. -->
            <UiSkeleton v-if="!clinicsLoaded" class="h-[58px] rounded-card" />
            <div v-else role="status" class="flex flex-wrap items-center gap-3 rounded-card border border-line py-3 pl-4 pr-3" data-cy="booking-status" :data-status="status">
              <span aria-hidden="true" class="h-2 w-2 shrink-0 rounded-full" :class="status === 'open' ? 'bg-success-text shadow-[0_0_0_4px_rgb(var(--color-success-bg))]' : 'bg-danger-text shadow-[0_0_0_4px_rgb(var(--color-danger-bg))]'" />
              <div class="flex min-w-[200px] flex-1 flex-col">
                <span class="text-[14.5px] font-medium text-ink-900">{{ status === 'open' ? t('Bookings open', 'Reservas abiertas') : t('Bookings closed', 'Reservas cerradas') }}</span>
                <span v-if="statusDetail" class="text-[13px] text-ink-500">{{ statusDetail }}</span>
              </div>
              <NuxtLink v-if="status === 'no-types'" to="/settings/appointment-types" class="inline-flex h-8 items-center rounded-ctl bg-ink-900 px-3.5 text-[13.5px] font-medium text-surface hover:bg-ink-700 touch:h-11" data-cy="booking-choose-types">
                {{ t('Choose types', 'Elegir tipos') }}
              </NuxtLink>
              <button v-else-if="status === 'closed'" type="button" :disabled="savingClinics || bookingClinics.length === 0" class="inline-flex h-8 items-center rounded-ctl bg-ink-900 px-3.5 text-[13.5px] font-medium text-surface hover:bg-ink-700 disabled:opacity-50 touch:h-11" data-cy="booking-open" @click="openBooking">
                {{ t('Enable', 'Habilitar') }}
              </button>
              <button v-else type="button" :disabled="savingClinics" class="inline-flex h-8 items-center rounded-ctl px-3 text-[13.5px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-50 touch:h-11" data-cy="booking-close" @click="closing = true">
                {{ t('Close', 'Cerrar') }}
              </button>
            </div>
          </header>

          <nav :aria-label="t('Parts of online booking', 'Partes de la reserva online')" class="-mt-1 flex gap-7 overflow-x-auto border-b border-line">
            <button
              v-for="x in TABS"
              :key="x.id"
              type="button"
              :data-cy="`booking-tab-${x.id}`"
              :aria-current="tab === x.id ? 'page' : undefined"
              class="relative -mb-px shrink-0 pb-3 text-[14.5px]"
              :class="tab === x.id ? 'border-b-2 border-ink-900 font-medium text-ink-900' : 'text-ink-500 hover:text-ink-900'"
              @click="openTab(x.id)"
            >
              {{ x.label }}
            </button>
          </nav>

          <div class="flex flex-wrap items-start gap-14">
            <div class="flex min-w-0 flex-[1_1_420px] flex-col gap-8">
              <template v-if="loading">
                <UiSkeleton class="h-40 w-full rounded-card" />
              </template>

              <!-- General -->
              <template v-else-if="tab === 'general'">
                <section aria-labelledby="h-what">
                  <h3 id="h-what" :class="h2">{{ t('What can be booked', 'Qué se puede reservar') }}</h3>
                  <div v-for="c in bookingClinics" :key="c.id" :class="row" data-cy="booking-clinic" :data-clinic-id="c.id">
                    <div :class="labelCol">
                      {{ c.name }}
                      <span :class="hint" data-cy="booking-clinic-hours">{{ hoursSummary(c) }}</span>
                    </div>
                    <NuxtLink :to="`/settings/clinics/${c.id}#horario`" class="text-[13px] text-ink-900 underline-offset-[3px] hover:underline" data-cy="booking-clinic-edit-hours">
                      {{ t('Edit hours', 'Editar horario') }}
                    </NuxtLink>
                    <!-- One clinic opens and closes from the box at the top; with
                         several, each can be open or not on its own. -->
                    <SettingsToggle
                      v-if="multiClinic"
                      tone="ink"
                      data-cy="booking-clinic-toggle"
                      :model-value="c.online_booking_enabled"
                      :disabled="savingClinics"
                      :aria-label="t(`Online booking at ${c.name}`, `Reserva online en ${c.name}`)"
                      @update:model-value="(on: boolean) => setBookingEnabled([c], on)"
                    />
                  </div>
                  <p v-if="bookingClinics.length === 0" :class="[row, hint]">{{ t('No clinics yet.', 'Todavía no hay clínicas.') }}</p>
                  <div :class="row" data-cy="booking-types-note">
                    <div :class="labelCol">
                      {{ t('Appointment types', 'Tipos de cita') }}
                      <span :class="hint" data-cy="booking-types-count">{{ t(`${onlineTypes.length} of ${types.length} are booked online`, `${onlineTypes.length} de ${types.length} se reservan online`) }}</span>
                    </div>
                    <NuxtLink to="/settings/appointment-types" class="text-[13px] text-ink-900 underline-offset-[3px] hover:underline" data-cy="booking-types-choose">{{ t('Choose', 'Elegir') }}</NuxtLink>
                  </div>
                </section>

                <section aria-labelledby="h-rules">
                  <h3 id="h-rules" :class="h2">{{ t('Rules', 'Reglas') }}</h3>
                  <div :class="row">
                    <label for="max-days" :class="labelCol">
                      {{ t('How far ahead', 'Hasta cuándo') }}
                      <span :class="hint">{{ t('The furthest ahead a patient can book. An appointment type can set its own.', 'Lo más lejos que un paciente puede reservar. Un tipo de cita puede tener su propio plazo.') }}</span>
                    </label>
                    <span class="flex items-center gap-2 text-[13px] text-ink-500">
                      <input id="max-days" v-model.number="maxDaysAhead" type="number" min="1" data-cy="booking-max-days" :class="[inputClass, 'w-20 text-right']" />
                      <span class="w-9">{{ t('days', 'días') }}</span>
                    </span>
                  </div>
                  <div :class="row">
                    <label for="min-notice" :class="labelCol">
                      {{ t('Minimum notice', 'Antelación mínima') }}
                      <span :class="hint">{{ t('0 offers the next free time. Your team can still book any time from the calendar.', 'Con 0 se ofrece la próxima hora libre. Desde la agenda podéis seguir citando a cualquier hora.') }}</span>
                    </label>
                    <span class="flex items-center gap-2 text-[13px] text-ink-500">
                      <input id="min-notice" v-model.number="minNoticeHours" type="number" min="0" max="720" step="1" data-cy="booking-min-notice" :class="[inputClass, 'w-20 text-right']" />
                      <span class="w-9">{{ t('hours', 'horas') }}</span>
                    </span>
                  </div>
                  <div :class="row">
                    <div :class="labelCol">
                      <span id="order-label">{{ t('Practitioner order', 'Orden de los profesionales') }}</span>
                      <span :class="hint">{{ t('How practitioners are listed when a patient picks one.', 'Cómo se listan los profesionales cuando el paciente elige uno.') }}</span>
                    </div>
                    <div role="radiogroup" aria-labelledby="order-label" class="inline-flex gap-0.5 rounded-[9px] bg-surface-subtle p-0.5">
                      <button
                        v-for="o in [{ value: 'default', label: t('As added', 'Por alta') }, { value: 'alphabetical', label: t('A to Z', 'A–Z') }]"
                        :key="o.value"
                        type="button"
                        role="radio"
                        :data-cy="`booking-order-${o.value}`"
                        :aria-checked="practitionerOrder === o.value"
                        class="h-[30px] rounded-[7px] px-3 text-[13.5px] touch:h-11"
                        :class="practitionerOrder === o.value ? 'bg-ink-900 text-surface' : 'text-ink-500 hover:text-ink-900'"
                        @click="practitionerOrder = o.value as 'default' | 'alphabetical'"
                      >
                        {{ o.label }}
                      </button>
                    </div>
                  </div>
                </section>

                <!-- The alerts themselves are in Settings > Team alerts, beside the
                     same alert for a new lead. -->
                <p id="notify" :class="hint" data-cy="booking-alerts-moved">
                  {{ t('Who is told about a new booking:', 'A quién se avisa de una reserva nueva:') }}
                  <NuxtLink to="/settings/messages?open=staff_booking" data-cy="booking-team-alerts-link" class="text-ink-900 underline underline-offset-[3px]">{{ t('Team alerts', 'Avisos al equipo') }}</NuxtLink>
                </p>
              </template>

              <!-- Look -->
              <template v-else-if="tab === 'aspecto'">
                <section aria-labelledby="h-brand">
                  <h3 id="h-brand" :class="h2">{{ t('Logo and colour', 'Logo y color') }}</h3>
                  <!-- Free, here. The same logo and colour go into the patient
                       app with the «Marca propia» add-on (App de pacientes › Marca). -->
                  <SettingsBrandFields
                    cy-prefix="booking-brand"
                    :logo-path="brandLogoPath"
                    :color="brandColor"
                    :fallback-logo-path="bookingClinics.find((c) => c.logo_storage_path)?.logo_storage_path ?? null"
                    :save="saveBrand"
                  />
                </section>

                <section aria-labelledby="h-shown">
                  <h3 id="h-shown" :class="h2">{{ t('What is shown', 'Qué se muestra') }}</h3>
                  <!-- Each "show" switch stores its hide_ column, so a page saved
                       before the switch existed keeps showing it. -->
                  <div
                    v-for="s in [
                      { key: 'logo', label: t('Logo', 'Logotipo'), hint: '', shown: !hideLogo, set: (on: boolean) => (hideLogo = !on) },
                      { key: 'heading', label: t('Heading and clinic name', 'Título y nombre de la clínica'), hint: t('Turn off when your website already has its own title above the booking page.', 'Desactívalo si tu web ya pone su propio título encima de la reserva.'), shown: !hideHeading, set: (on: boolean) => (hideHeading = !on) },
                      { key: 'language', label: t('Language picker', 'Selector de idioma'), hint: t('Turned off, the page follows your website’s language (when embedded) or else the patient’s browser.', 'Desactivado, la página sigue el idioma de tu web (si la insertas) o, si no, el del navegador del paciente.'), shown: !hideLanguagePicker, set: (on: boolean) => (hideLanguagePicker = !on) },
                    ]"
                    :key="s.key"
                    :class="row"
                  >
                    <div :class="labelCol">
                      <span :id="`${s.key}-label`">{{ s.label }}</span>
                      <span v-if="s.hint" :class="hint">{{ s.hint }}</span>
                    </div>
                    <SettingsToggle tone="ink" :data-cy="`booking-show-${s.key}`" :model-value="s.shown" :aria-labelledby="`${s.key}-label`" @update:model-value="s.set" />
                  </div>
                </section>

                <section aria-labelledby="h-texts">
                  <h3 id="h-texts" :class="h2">{{ t('Texts', 'Textos') }}</h3>
                  <div :class="row">
                    <div :class="labelCol">
                      {{ t('The page’s own words', 'Los textos de la página') }}
                      <span :class="hint" data-cy="booking-texts-count">{{ t(`${changedTexts} changed of ${OVERRIDABLE_STRINGS.length}`, `${changedTexts} cambiados de ${OVERRIDABLE_STRINGS.length}`) }}</span>
                    </div>
                    <button type="button" class="text-[13px] text-ink-900 underline-offset-[3px] hover:underline" :aria-expanded="textsOpen" data-cy="booking-texts-toggle" @click="textsOpen = !textsOpen">
                      {{ textsOpen ? t('Hide', 'Ocultar') : t('See all', 'Ver todos') }}
                    </button>
                  </div>
                  <template v-if="textsOpen">
                    <p :class="hint" class="pb-3">{{ t('Leave a line empty to keep the original. They replace the Spanish page: a patient booking in English or French sees its own translation.', 'Deja una línea vacía para mantener el original. Sustituyen la página en español: quien reserva en inglés o francés ve su traducción.') }}</p>
                    <div v-for="s in OVERRIDABLE_STRINGS" :key="s.key" class="grid grid-cols-1 items-center gap-2 border-t border-line-row py-2.5 sm:grid-cols-2 sm:gap-4" :data-text-key="s.key">
                      <label :for="`text-${s.key}`" class="line-clamp-2 text-[13.5px] text-ink-500">{{ s.default }}</label>
                      <input :id="`text-${s.key}`" :value="textOverrides[s.key] ?? ''" type="text" :placeholder="s.default" data-cy="booking-text" :class="[inputClass, 'w-full']" @input="setOverride(s.key, ($event.target as HTMLInputElement).value)" />
                    </div>
                  </template>
                </section>
              </template>

              <!-- Discounts -->
              <template v-else-if="tab === 'descuentos'">
                <section id="codes" aria-labelledby="h-codes">
                  <h3 id="h-codes" :class="h2">{{ t('Discount codes', 'Códigos de descuento') }}</h3>
                  <p v-if="codes.length === 0" :class="[row, hint]">{{ t('No discount codes yet.', 'Todavía no hay códigos de descuento.') }}</p>
                  <div v-for="c in codes" :key="c.id" :class="row" data-cy="booking-code">
                    <code class="font-mono text-[13.5px] text-ink-900">{{ c.code }}</code>
                    <div :class="labelCol">
                      {{ codeOff(c) }}
                      <span :class="hint">{{ codeMeta(c) }}</span>
                    </div>
                    <SettingsToggle tone="ink" :model-value="c.active" :aria-label="t(`${c.code} active`, `${c.code} activo`)" @update:model-value="toggleCodeActive(c)" />
                    <button type="button" :class="iconBtn" :aria-label="t(`Delete ${c.code}`, `Eliminar ${c.code}`)" data-cy="code-delete" @click="deletingCode = c">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                    </button>
                  </div>
                  <form class="grid grid-cols-2 items-end gap-2.5 border-t border-line-row py-3.5 sm:grid-cols-[1.3fr_.7fr_.7fr_1fr_.8fr_auto]" @submit.prevent="addCode">
                    <label class="col-span-2 flex flex-col gap-1.5 text-[12.5px] text-ink-500 sm:col-span-1">{{ t('Code', 'Código') }}<input v-model="newCode" type="text" required placeholder="BIENVENIDA" :class="[inputClass, 'uppercase']" /></label>
                    <label class="flex flex-col gap-1.5 text-[12.5px] text-ink-500">{{ t('% off', '% dto.') }}<input v-model="newPercentOff" type="number" min="1" max="100" :class="inputClass" /></label>
                    <label class="flex flex-col gap-1.5 text-[12.5px] text-ink-500">{{ t('€ off', '€ dto.') }}<input v-model="newAmountOff" type="number" min="0" step="0.01" :class="inputClass" /></label>
                    <label class="flex flex-col gap-1.5 text-[12.5px] text-ink-500">{{ t('Expires', 'Caduca') }}<input v-model="newExpiresAt" type="date" :class="inputClass" /></label>
                    <label class="flex flex-col gap-1.5 text-[12.5px] text-ink-500">{{ t('Max uses', 'Usos máx.') }}<input v-model="newMaxUses" type="number" min="1" placeholder="∞" :class="inputClass" /></label>
                    <UiBtn type="submit" :disabled="addingCode">{{ addingCode ? t('Adding…', 'Añadiendo…') : t('Add', 'Añadir') }}</UiBtn>
                    <p v-if="codeError" class="col-span-full text-[12.5px] text-danger-text">{{ codeError }}</p>
                  </form>
                </section>

                <section id="referrals" aria-labelledby="h-referrals" data-cy="settings-referrals">
                  <h3 id="h-referrals" :class="h2">{{ t('Referral programme', 'Programa de recomendación') }}</h3>
                  <div :class="row">
                    <div :class="labelCol">
                      <span id="referrals-label">{{ t('Each patient gets their own link', 'Cada paciente tiene su propio enlace') }}</span>
                      <span :class="hint">{{ t('In the app and the portal. Someone new who books through it is saved as referred by them, and the "patient referred" automations run.', 'En la app y el portal. Quien reserve por primera vez con él queda guardado como recomendado por esa persona, y se lanzan las automatizaciones de «paciente recomendado».') }}</span>
                    </div>
                    <SettingsToggle v-model="referralsOn" tone="ink" aria-labelledby="referrals-label" data-cy="settings-referrals-toggle" />
                  </div>
                  <div v-if="referralsOn" :class="row">
                    <label for="referral-reward" :class="labelCol">
                      {{ t('What they get', 'Qué reciben') }}
                      <span :class="hint">{{ t('Shown to the patient beside their link. You give it; mark it in Reports › Referrals.', 'Se muestra al paciente junto a su enlace. Lo das tú; márcalo en Informes › Recomendaciones.') }}</span>
                    </label>
                    <input id="referral-reward" v-model="referralReward" type="text" maxlength="160" :placeholder="t('A free session when your friend comes to their first visit', 'Una sesión gratis cuando tu amigo venga a su primera visita')" :class="[inputClass, 'w-full sm:w-[320px]']" data-cy="settings-referrals-reward" />
                  </div>
                </section>
              </template>

              <!-- Advanced -->
              <template v-else>
                <section v-if="store.accountSlug && mounted" aria-labelledby="h-embed" data-test="booking-embed-card">
                  <h3 id="h-embed" :class="h2">{{ t('On your website', 'En tu web') }}</h3>
                  <div :class="row">
                    <div :class="labelCol">
                      {{ t('Embed code', 'Código para insertar') }}
                      <span :class="hint">{{ t('The script tells paid bookings (Google, Meta) apart from the rest. Already embedded the widget by hand? Adding just the script tag is enough.', 'El script distingue las reservas de pago (Google, Meta) del resto. ¿Ya insertaste el widget a mano? Basta con añadir la etiqueta script.') }}</span>
                    </div>
                  </div>
                  <div class="flex items-start gap-1.5 pb-3.5">
                    <textarea
                      :value="embedSnippet(store.accountSlug)"
                      data-test="booking-embed-snippet"
                      readonly
                      rows="2"
                      :aria-label="t('Website embed code', 'Código para insertar en tu web')"
                      class="min-w-0 flex-1 resize-none rounded-ctlSm border-0 bg-surface-subtle px-2.5 py-2 font-mono text-[12px] leading-relaxed text-ink-500"
                    />
                    <button type="button" :class="iconBtn" :aria-label="t('Copy the code', 'Copiar el código')" :title="t('Copy the code', 'Copiar el código')" data-cy="booking-copy-embed" @click="copy(embedSnippet(store.accountSlug), 'code')">
                      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" /></svg>
                    </button>
                  </div>
                  <div :class="row">
                    <label for="background" :class="labelCol">
                      {{ t('Page background', 'Fondo de la página') }}
                      <span :class="hint">{{ t('What shows around the booking page, to blend into the website that embeds it.', 'Lo que se ve alrededor de la reserva, para integrarla en la web que la inserta.') }}</span>
                    </label>
                    <span class="flex items-center gap-2">
                      <input type="color" :value="backgroundColor || '#f7f8fa'" :aria-label="t('Page background', 'Fondo de la página')" class="h-9 w-11 cursor-pointer rounded-ctl border border-line-control bg-surface p-1 touch:h-11" @input="backgroundColor = ($event.target as HTMLInputElement).value" />
                      <input id="background" v-model="backgroundColor" type="text" placeholder="#F7F8FA" data-cy="booking-color-background" :class="[inputClass, 'w-28 tabular-nums text-[13px]']" />
                    </span>
                  </div>
                  <SettingsBookingLinkBuilder
                    :slug="store.accountSlug"
                    :page-url="bookingUrl(store.accountSlug)"
                    :clinics="openClinics"
                    :types="onlineTypes"
                    :initial-types="builderTypes"
                  />
                </section>

                <section id="tracking" aria-labelledby="h-track">
                  <h3 id="h-track" :class="h2">{{ t('Tracking', 'Seguimiento') }}</h3>
                  <div :class="row">
                    <label for="gtm" :class="labelCol">
                      Google Tag Manager
                      <span :class="hint">{{ t('For measuring ads, loaded on the booking page. Leave empty if you don’t run any.', 'Para medir anuncios; se carga en la página de reservas. Déjalo vacío si no tienes.') }}</span>
                    </label>
                    <input id="gtm" v-model="gtmId" type="text" placeholder="GTM-XXXXXXX" :class="[inputClass, 'w-full tabular-nums text-[13px] sm:w-[260px]']" />
                  </div>
                  <div :class="row">
                    <label for="success-url" :class="labelCol">
                      {{ t('Thank-you page', 'Página de agradecimiento') }}
                      <span :class="hint">{{ t('Send patients to your own page after booking, instead of the built-in confirmation, to fire a conversion there. The booking, type, value and currency are added to the address.', 'Envía a los pacientes a tu propia página tras reservar, en lugar de la confirmación integrada, para registrar la conversión allí. La reserva, el tipo, el importe y la moneda se añaden a la dirección.') }}</span>
                    </label>
                    <span class="flex w-full flex-col gap-1 sm:w-[260px]">
                      <input id="success-url" v-model="successUrl" type="text" placeholder="https://mysite.com/gracias" data-cy="booking-success-url" :class="[inputClass, 'w-full']" :aria-invalid="!!successUrlError" @change="saveSuccessUrl" />
                      <span v-if="successUrlError" class="text-[12.5px] text-danger-text" data-cy="booking-success-url-error">{{ successUrlError }}</span>
                    </span>
                  </div>
                </section>
              </template>
            </div>

            <!-- What a patient sees, drawn with the clinic's colour. An
                 illustration of the page, not the page itself. -->
            <figure v-if="tab === 'general' || tab === 'aspecto'" class="sticky top-6 m-0 hidden w-[300px] shrink-0 flex-col gap-2.5 xl:flex" aria-hidden="true" data-cy="booking-phone">
              <figcaption :class="hint">{{ t('What the patient sees', 'Así lo ve el paciente') }}</figcaption>
              <div class="h-[600px] w-[300px] rounded-[40px] border border-line p-3 shadow-[0_20px_40px_-24px_rgba(21,23,30,.25)]">
                <div class="flex h-full flex-col overflow-hidden rounded-[30px]" :style="{ background: backgroundColor || '#F7F8FA' }">
                  <div v-if="!hideLogo || !hideHeading" class="flex flex-col items-center gap-2 bg-white px-[18px] pb-3.5 pt-6">
                    <template v-if="!hideLogo">
                      <img v-if="logoUrl" :src="logoUrl" alt="" class="h-10 w-auto max-w-[120px] object-contain" />
                      <span v-else class="flex h-10 w-10 items-center justify-center rounded-[12px] text-[15px] font-semibold" :style="{ background: rgb(shades.brand), color: rgb(shades.on) }">{{ initials }}</span>
                    </template>
                    <template v-if="!hideHeading">
                      <p class="text-[15px] font-semibold text-[#15171E]">{{ textOverrides.heading || 'Reservar una cita' }}</p>
                      <p class="text-[11.5px] text-[#6A6E7F]">{{ store.accountName }}</p>
                    </template>
                  </div>
                  <div class="flex flex-col gap-2 px-3.5 pt-3.5">
                    <p class="text-[11px] text-[#6A6E7F]">1 · {{ t('Choose the visit', 'Elige la visita') }}</p>
                    <div
                      v-for="(x, i) in previewTypes"
                      :key="x.id"
                      class="flex items-center justify-between rounded-[12px] border px-3 py-2.5 text-[12.5px] text-[#15171E]"
                      :style="i === 0 ? { borderColor: rgb(shades.brand), background: rgb(shades.tint) } : { borderColor: '#ECEEF3', background: '#fff' }"
                    >
                      <span>{{ x.name }}<br /><span class="text-[#6A6E7F]">{{ x.duration_minutes }} min</span></span>
                      <span v-if="x.default_price_cents">{{ formatEur(x.default_price_cents) }}</span>
                    </div>
                    <p class="mt-1.5 text-[11px] text-[#6A6E7F]">2 · {{ t('Choose day and time', 'Elige día y hora') }}</p>
                    <div class="flex justify-between">
                      <span
                        v-for="(d, i) in PREVIEW_DAYS"
                        :key="d.n"
                        class="flex w-[34px] flex-col items-center gap-0.5 rounded-[10px] py-[7px] text-[10.5px]"
                        :style="i === 1 ? { background: rgb(shades.brand), color: rgb(shades.on) } : { color: '#6A6E7F' }"
                      >{{ d.d }}<b class="text-[13px]" :style="i === 1 ? {} : { color: i === 5 ? '#C7CAD3' : '#15171E' }">{{ d.n }}</b></span>
                    </div>
                    <div class="grid grid-cols-3 gap-1.5">
                      <span v-for="s in PREVIEW_SLOTS" :key="s" class="flex h-[30px] items-center justify-center rounded-[8px] border bg-white text-[12px]" :style="{ borderColor: rgb(shades.tintBorder), color: rgb(shades.text) }">{{ s }}</span>
                    </div>
                  </div>
                  <div class="mt-auto p-3.5">
                    <div class="flex h-10 items-center justify-center rounded-[10px] text-[13px] font-medium" :style="{ background: rgb(shades.brand), color: rgb(shades.on) }">{{ t('Continue', 'Continuar') }}</div>
                  </div>
                </div>
              </div>
            </figure>
          </div>

          <p
            v-if="saveState !== 'idle'"
            class="fixed bottom-5 right-6 z-10 flex items-center gap-1.5 rounded-ctl bg-surface/90 px-2 py-1 text-[13px]"
            :class="saveState === 'error' ? 'text-danger-text' : 'text-ink-500'"
            role="status"
            data-cy="booking-saved"
            :data-state="saveState"
          >
            <svg v-if="saveState === 'saved'" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
            {{ saveState === 'saving' ? t('Saving…', 'Guardando…') : saveState === 'saved' ? t('Saved', 'Guardado') : t('Not saved', 'No guardado') }}
          </p>
        </div>
      </div>
    </div>
    <UiConfirmDialog
      v-if="deletingCode"
      tone="danger"
      :title="t(`Delete the code ${deletingCode.code}?`, `¿Eliminar el código ${deletingCode.code}?`)"
      :confirm-label="t('Delete code', 'Eliminar código')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmRemoveCode"
      @cancel="deletingCode = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('Anyone holding it can no longer use it. Bookings already made with it keep their discount. To pause it instead, switch it off.', 'Quien lo tenga ya no podrá usarlo. Las reservas ya hechas conservan su descuento. Para pausarlo, desactívalo.') }}</p>
    </UiConfirmDialog>
    <UiConfirmDialog
      v-if="closing"
      tone="danger"
      :title="t('Close online booking?', '¿Cerrar la reserva online?')"
      :confirm-label="t('Close bookings', 'Cerrar reservas')"
      :cancel-label="t('Cancel', 'Cancelar')"
      data-cy="booking-close-dialog"
      @confirm="confirmClose"
      @cancel="closing = false"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('Patients stop being able to book from your website and the app. Appointments already booked stay as they are, and your team can still book from the calendar.', 'Los pacientes dejarán de poder reservar desde tu web y la app. Las citas ya reservadas se quedan como están y el equipo puede seguir citando desde la agenda.') }}</p>
    </UiConfirmDialog>
  </div>
</template>
