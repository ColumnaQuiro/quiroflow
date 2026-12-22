<script setup lang="ts">
import type { TablesUpdate } from '~/types/database.types'
import { hasBusinessHoursConfigured, type BusinessHours } from '~/utils/businessHours'
import { fullWeek, hoursProblems, normalizeHours } from '~/utils/clinicHours'
import { COUNTRIES_BY_NAME, countryByCode } from '~/utils/countries'
import { looksLikePhoneNumber } from '~/utils/phone'

// One location, in «lujo y simplicidad» (canvas Ajustes 4, approved 11 Dec
// 2026): two tabs where there was one 3,900 px page.
//
//   La sede                name, address, phone, email, country; then
//                          «Facturas y recepción»: a line for its fiscal data
//                          (edited in Facturación only), its logo, and the
//                          check-in portal.
//   Horario y calendario   opening hours, closures and holidays, and the
//                          calendar's time zone and slot.
//
// Archive and delete moved to the ⋯ beside the name. Everything saves as it
// is changed -- a choice at once, a text field when it is left, the week a
// moment after the last edit -- and only the column that changed is written,
// so the activity log records what someone actually did.

const supabase = useSupabaseClient()
const store = useAccountStore()
const route = useRoute()
const router = useRouter()
const t = useT()
const { can } = usePermission()
const { showToast } = useToast()
const clinicId = route.params.id as string

// The fiscal data's old anchor here now opens it where it is edited.
if (route.hash === '#fiscal') await navigateTo(`/settings/invoicing#fiscal-${clinicId}`, { replace: true })

interface Form {
  name: string
  address: string
  country: string
  phone: string
  email: string
  // As stored. The editor gets a full, sorted week to work on, and this only
  // changes when it emits one: normalising on load made every save write the
  // hours back whatever was edited.
  business_hours: BusinessHours
  timezone: string
  slot_duration_minutes: number
}
type ClinicUpdate = TablesUpdate<'clinics'>

const loaded = ref(false)
const missing = ref(false)
const form = ref<Form | null>(null)
// What is stored, field by field: the baseline each autosave compares with.
const saved = ref<Form | null>(null)
const onlineBooking = ref(false)
const openRoom = ref(false)
const logoPath = ref<string | null>(null)
const archivedAt = ref<string | null>(null)
const fiscal = ref<{ legal_name: string | null; tax_id: string | null; invoice_footer_text: string | null }>({ legal_name: null, tax_id: null, invoice_footer_text: null })

const practitioners = ref<{ id: string; full_name: string; ownHours: boolean }[]>([])
const upcomingCount = ref(0)
const appointmentCount = ref(0)
// One taxpayer per account: every factura carries the oldest clinic's legal
// name and NIF, whichever location it is issued from.
const fiscalClinic = ref<{ id: string; name: string; legal_name: string | null; tax_id: string | null } | null>(null)
const facturaCount = ref(0)
const isFiscal = computed(() => !fiscalClinic.value || fiscalClinic.value.id === clinicId)
const otherActiveCount = ref(0)

function toForm(c: any): Form {
  return {
    name: c.name ?? '',
    address: c.address ?? '',
    country: c.country ?? 'ES',
    phone: c.phone ?? '',
    email: c.email ?? '',
    business_hours: (c.business_hours ?? {}) as BusinessHours,
    timezone: c.timezone ?? 'Europe/Madrid',
    slot_duration_minutes: c.slot_duration_minutes ?? 15,
  }
}

async function load() {
  const { data: c, error } = await supabase
    .from('clinics')
    .select('id, name, address, country, phone, email, business_hours, timezone, slot_duration_minutes, legal_name, tax_id, invoice_footer_text, logo_storage_path, online_booking_enabled, open_room, archived_at, account_id')
    .eq('id', clinicId)
    .maybeSingle()
  if (error || !c) {
    missing.value = true
    loaded.value = true
    return
  }
  form.value = toForm(c)
  saved.value = toForm(c)
  fiscal.value = { legal_name: c.legal_name, tax_id: c.tax_id, invoice_footer_text: c.invoice_footer_text }
  onlineBooking.value = c.online_booking_enabled
  openRoom.value = c.open_room
  logoPath.value = c.logo_storage_path
  archivedAt.value = c.archived_at
  loaded.value = true
  loadContext()
}

async function loadContext() {
  const now = new Date().toISOString()
  const [links, upcoming, all, others, fiscalRow, facturas] = await Promise.all([
    supabase.from('team_member_clinics').select('business_hours, team_members(id, full_name, is_practitioner, deleted_at, business_hours)').eq('clinic_id', clinicId),
    supabase
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('clinic_id', clinicId)
      .is('deleted_at', null)
      .not('status', 'in', '(cancelled,no_show)')
      .gt('starts_at', now),
    supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('clinic_id', clinicId),
    supabase.from('clinics').select('id', { count: 'exact', head: true }).is('archived_at', null).neq('id', clinicId),
    // The oldest clinic, archived or not: the query fill_factura_issuer and
    // record_factura_alta run for the obligado.
    supabase.from('clinics').select('id, name, legal_name, tax_id').order('created_at').limit(1).maybeSingle(),
    supabase.from('facturas').select('id', { count: 'exact', head: true }),
  ])
  fiscalClinic.value = fiscalRow.data ?? null
  facturaCount.value = facturas.count ?? 0
  // A week set for THIS clinic is theirs here just as much as a week of their
  // own is (practitionerHoursAt): either way these hours do not apply to them.
  practitioners.value = ((links.data ?? []) as any[])
    .filter((l) => l.team_members && l.team_members.is_practitioner && !l.team_members.deleted_at)
    .map((l) => ({
      id: l.team_members.id,
      full_name: l.team_members.full_name,
      ownHours: hasBusinessHoursConfigured(l.team_members.business_hours as BusinessHours | null) || hasBusinessHoursConfigured(l.business_hours as BusinessHours | null),
    }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name, 'es'))
  upcomingCount.value = upcoming.count ?? 0
  appointmentCount.value = all.count ?? 0
  otherActiveCount.value = others.count ?? 0
}

onMounted(load)

// --- Saving as it changes -------------------------------------------------------
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

async function write(update: ClinicUpdate) {
  saveState.value = 'saving'
  // Read back: an update a policy refuses is not an error, it changes nothing.
  const { data, error } = await supabase.from('clinics').update(update).eq('id', clinicId).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error', 8000)
    return false
  }
  saveState.value = 'saved'
  // The switcher, the calendar's grid and the booking hours read the store's
  // copy; patch it rather than reloading the whole account.
  const inStore = store.clinics.find((c) => c.id === clinicId)
  if (inStore) {
    const { name, address, business_hours, slot_duration_minutes } = update
    const patch = { name, address, business_hours, slot_duration_minutes }
    Object.assign(inStore, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)))
  }
  return true
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const emailBad = computed(() => !!form.value?.email.trim() && !EMAIL.test(form.value.email.trim()))
const phoneBad = computed(() => !!form.value?.phone.trim() && !looksLikePhoneNumber(form.value.phone.trim(), store.defaultPhoneCountry))
const nameMissing = computed(() => !!form.value && !form.value.name.trim())

// A text field, when it is left: written trimmed, empty as null (the name
// cannot be empty), and not at all while it is wrong.
async function saveText(key: 'name' | 'address' | 'phone' | 'email') {
  const f = form.value
  const before = saved.value
  if (!f || !before) return
  const value = f[key].trim()
  if (value === before[key].trim()) return
  if ((key === 'name' && nameMissing.value) || (key === 'email' && emailBad.value) || (key === 'phone' && phoneBad.value)) return
  if (await write({ [key]: key === 'name' ? value : value || null })) {
    before[key] = value
    if (key === 'name') f.name = value
  }
}
async function saveChoice<K extends 'country' | 'timezone' | 'slot_duration_minutes'>(key: K, value: Form[K]) {
  const f = form.value
  const before = saved.value
  if (!f || !before || before[key] === value) return
  f[key] = value
  if (await write({ [key]: value })) before[key] = value
  else f[key] = before[key]
}

// --- Opening hours -----------------------------------------------------------------
// A week with no window on any day is "no hours set", however it is stored --
// {}, seven empty days, or a day or two missing -- so those compare equal.
function comparableHours(hours: BusinessHours | null | undefined): BusinessHours | null {
  return hasBusinessHoursConfigured(hours) ? normalizeHours(hours) : null
}
// The editor always works on a full week; form.business_hours only becomes
// one when it emits a change.
const editorHours = computed(() => fullWeek(form.value?.business_hours))
const problems = computed(() => (form.value ? hoursProblems(editorHours.value) : {}))
// A moment after the last edit, and only a week with nothing wrong in it:
// saving each keystroke of a time would write half-typed hours.
let hoursTimer: ReturnType<typeof setTimeout> | undefined
function onHours(week: BusinessHours) {
  if (!form.value) return
  form.value.business_hours = week
  clearTimeout(hoursTimer)
  hoursTimer = setTimeout(saveHours, 700)
}
async function saveHours() {
  clearTimeout(hoursTimer)
  hoursTimer = undefined
  const f = form.value
  const before = saved.value
  if (!f || !before || Object.keys(problems.value).length) return
  if (JSON.stringify(comparableHours(f.business_hours)) === JSON.stringify(comparableHours(before.business_hours))) return
  // The column is not null: a week with nothing set is written as seven empty
  // days, its default.
  const week = normalizeHours(f.business_hours)
  if (await write({ business_hours: week })) before.business_hours = week
}
// Leaving within that moment still saves it.
onBeforeRouteLeave(() => {
  if (hoursTimer) saveHours()
})
onBeforeUnmount(() => clearTimeout(hoursTimer))

const withOwnHours = computed(() => practitioners.value.filter((p) => p.ownHours))
const withoutOwnHours = computed(() => practitioners.value.filter((p) => !p.ownHours))
// Closures are whole days in the zone the clinic is saved in.
const savedTimezone = computed(() => saved.value?.timezone ?? 'Europe/Madrid')
// Bumped when official holidays are closed or reopened, so the closures list re-reads.
const closuresVersion = ref(0)
const closures = ref<{ startAdding: () => void } | null>(null)

// --- Sala abierta --------------------------------------------------------------------
// The switch is the location's; which types go «de turno» is each type's own
// (Ajustes › Tipos de cita › Con quién). Switched on with no type chosen yet it
// would change nothing anywhere, so the first time asks for them, with the
// repeat visits ticked and the ones that need one person left out.
interface DutyType { id: string; name: string; stage: string | null; on_duty: boolean }
// A type nobody gave a stage goes by its name.
const goesOnDuty = (x: { name: string; stage: string | null }) =>
  x.stage ? x.stage === 'adjustment' || x.stage === 'revision' : /^(ajuste|adjust|revisi[oó]n|review)/i.test(x.name.trim())
const dutyTypes = ref<DutyType[]>([])
const dutyPicked = ref<string[]>([])
const dutyDialog = ref(false)
const dutyBusy = ref(false)
async function setOpenRoom(on: boolean) {
  if (dutyBusy.value) return
  invalidateOnDuty()
  if (!on) {
    if (await write({ open_room: false })) openRoom.value = false
    return
  }
  dutyBusy.value = true
  const { data, error } = await supabase.from('appointment_types').select('id, name, stage, on_duty, class_capacity, sort_order').is('archived_at', null)
  dutyBusy.value = false
  if (error) {
    showToast(error.message, 'error', 8000)
    return
  }
  const types = orderTypes((data ?? []).filter((x) => x.class_capacity == null))
  if (types.length === 0 || types.some((x) => x.on_duty)) {
    if (await write({ open_room: true })) openRoom.value = true
    return
  }
  dutyTypes.value = types
  dutyPicked.value = types.filter(goesOnDuty).map((x) => x.id)
  dutyDialog.value = true
}
async function confirmOpenRoom() {
  dutyBusy.value = true
  if (dutyPicked.value.length) {
    const { data, error } = await supabase.from('appointment_types').update({ on_duty: true }).in('id', dutyPicked.value).select('id')
    if (error || data?.length !== dutyPicked.value.length) {
      dutyBusy.value = false
      showToast(error?.message ?? t('This change was not saved.', 'No se ha guardado el cambio.'), 'error', 8000)
      return
    }
    invalidateAppointmentTypeDirectory()
  }
  if (await write({ open_room: true })) openRoom.value = true
  dutyBusy.value = false
  dutyDialog.value = false
}

// --- Logo (saved as soon as it is uploaded) ------------------------------------------
async function onLogoUploaded() {
  const { data } = await supabase.from('clinics').select('logo_storage_path').eq('id', clinicId).maybeSingle()
  logoPath.value = data?.logo_storage_path ?? null
  const inStore = store.clinics.find((c) => c.id === clinicId)
  if (inStore) inStore.logo_storage_path = logoPath.value
  saveState.value = 'saved'
}
async function removeLogo() {
  if (!(await write({ logo_storage_path: null }))) return
  logoPath.value = null
  const inStore = store.clinics.find((c) => c.id === clinicId)
  if (inStore) inStore.logo_storage_path = null
}

// --- Fiscal data: one line, edited in Facturación --------------------------------------
const fiscalLine = computed(() => {
  const footer = fiscal.value.invoice_footer_text?.trim() ? t('with an invoice footer', 'con pie de factura') : t('no invoice footer', 'sin pie de factura')
  if (!isFiscal.value && fiscalClinic.value) {
    const who = fiscalClinic.value.legal_name || fiscalClinic.value.name
    return t(`Issued as ${who}${fiscalClinic.value.tax_id ? ` · ${fiscalClinic.value.tax_id}` : ''} · ${footer}`, `Se emiten como ${who}${fiscalClinic.value.tax_id ? ` · ${fiscalClinic.value.tax_id}` : ''} · ${footer}`)
  }
  return [fiscal.value.legal_name || t('No legal name', 'Sin razón social'), fiscal.value.tax_id || t('no NIF', 'sin NIF'), footer].join(' · ')
})
const fiscalIncomplete = computed(() => isFiscal.value && (!fiscal.value.legal_name?.trim() || !fiscal.value.tax_id?.trim()))

// --- Archive / delete -------------------------------------------------------------
const archiveOpen = ref(false)
const deleteOpen = ref(false)
const closing = ref(false)
// Why it cannot be deleted, if it cannot: the reasons the old page gave beside its button.
const deleteUnavailable = computed(() => {
  if (isFiscal.value && facturaCount.value > 0) return t('Not available: facturas are issued under this location’s legal name and NIF. Archive it instead if it closes.', 'No disponible: las facturas se emiten con la razón social y el NIF de esta sede. Archívala si cierra.')
  if (appointmentCount.value > 0) return t(`Not available: this location has ${appointmentCount.value} appointments. Only a location with none, like one created by mistake, can be deleted.`, `No disponible: esta sede tiene ${appointmentCount.value} citas. Solo se puede eliminar una sede sin ninguna cita, como una creada por error.`)
  if (otherActiveCount.value === 0) return t('Not available: it is your only location.', 'No disponible: es tu única sede.')
  return ''
})

async function afterClosing(message: string) {
  if (store.currentClinicId === clinicId) {
    const next = store.clinics.find((c) => c.id !== clinicId)
    if (next) store.setCurrentClinic(next.id)
  }
  await store.load()
  showToast(message)
  router.push('/settings/clinics')
}

async function archive() {
  closing.value = true
  // Off online booking too, so nothing can be booked there from here on.
  const { error } = await supabase.from('clinics').update({ archived_at: new Date().toISOString(), online_booking_enabled: false }).eq('id', clinicId)
  closing.value = false
  if (error) {
    showToast(error.message, 'error', 8000)
    return
  }
  archiveOpen.value = false
  await afterClosing(t(`${saved.value?.name} archived.`, `${saved.value?.name} archivada.`))
}

async function remove() {
  closing.value = true
  const { error } = await supabase.from('clinics').delete().eq('id', clinicId)
  closing.value = false
  if (error) {
    showToast(error.message, 'error', 8000)
    return
  }
  deleteOpen.value = false
  await afterClosing(t(`${saved.value?.name} deleted.`, `${saved.value?.name} eliminada.`))
}

async function reactivate() {
  const { error } = await supabase.from('clinics').update({ archived_at: null }).eq('id', clinicId)
  if (error) {
    showToast(error.message, 'error', 8000)
    return
  }
  archivedAt.value = null
  await store.load()
  showToast(t('Active again.', 'Vuelve a estar activa.'))
}

// --- Tabs ------------------------------------------------------------------------------
// The old page's anchors still land: #horario, #cierres and #zona on the
// second tab, everything else on the first.
type Tab = 'sede' | 'horario'
const TABS = computed<{ id: Tab; label: string }[]>(() => [
  { id: 'sede', label: t('The location', 'La sede') },
  { id: 'horario', label: t('Hours and calendar', 'Horario y calendario') },
])
const tab = computed<Tab>(() => (['#horario', '#cierres', '#zona', '#sala-abierta'].includes(route.hash) ? 'horario' : 'sede'))
function openTab(id: string) {
  router.replace({ hash: id === 'sede' ? '' : `#${id}` })
}

const SLOTS = [10, 15, 20, 30, 60]
const inputClass = 'h-9 w-full rounded-ctl border bg-surface px-3 text-[14.5px] text-ink-900 focus:border-ink-500 focus:outline-none touch:h-11'
const field = 'flex flex-col gap-1.5 text-[14px] text-ink-900'
const fieldLabel = 'inline-flex items-center gap-1'
const errorText = 'text-[13px] text-danger-text'
const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2'
const rowLabel = 'flex items-center gap-1 text-[14.5px] text-ink-900 sm:w-[260px] sm:shrink-0'
const h2 = 'flex items-center gap-1 pb-3 text-[16px] font-medium text-ink-900'
</script>

<template>
  <div class="relative flex h-full flex-col">
    <UiPageHeader :title="t('Clinics', 'Clínicas')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-32 sm:px-6 sm:pt-6">
        <UiEmptyState v-if="loaded && missing" class="min-w-0 flex-1 !items-start !justify-start !px-0 !py-0" :title="t('This clinic does not exist, or is not yours.', 'Esta clínica no existe o no es tuya.')" data-cy="clinic-missing">
          <template #actions>
            <NuxtLink to="/settings/clinics" class="inline-flex h-9 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[13px] font-normal text-ink-500 hover:border-line-controlHover touch:h-11">{{ t('Back to clinics', 'Volver a clínicas') }}</NuxtLink>
          </template>
        </UiEmptyState>
        <div v-else-if="!form" class="flex min-w-0 max-w-[880px] flex-1 flex-col gap-4" aria-hidden="true">
          <UiSkeleton class="h-24 w-full rounded-ctl" />
          <UiSkeleton class="h-64 w-full rounded-ctl" />
        </div>
        <main v-else-if="form && saved" class="flex min-w-0 max-w-[880px] flex-1 flex-col gap-10" data-cy="clinic-page" :data-ready="loaded ? 'true' : undefined">
          <SettingsDetailHeader
            :back="{ to: '/settings/clinics', label: t('Clinics', 'Clínicas'), cy: 'clinic-back' }"
            :title="saved.name || t('Untitled', 'Sin nombre')"
            title-cy="clinic-title"
            :tabs="TABS"
            :tab="tab"
            @tab="openTab"
          >
            <template #meta>
              <span v-if="archivedAt" data-cy="clinic-archived-chip">{{ t('Archived', 'Archivada') }}</span>
              <NuxtLink v-else to="/settings/online-booking" class="inline-flex items-center gap-[7px] hover:text-ink-900" data-cy="clinic-online-status">
                <span class="h-[7px] w-[7px] rounded-full" :class="onlineBooking ? 'bg-success-accent' : 'bg-ink-faint3'" aria-hidden="true" />
                {{ onlineBooking ? t('Online booking open', 'Reserva online abierta') : t('Online booking closed', 'Reserva online cerrada') }}
              </NuxtLink>
            </template>
            <template v-if="!archivedAt" #actions>
              <UiMenu :label="t('More actions: archive or delete', 'Más acciones: archivar o eliminar')" cy="clinic-more">
                <UiMenuItem data-cy="clinic-archive" :note="t('Leaves the clinic switcher, the calendar and online booking. Its appointments, patients and facturas are kept, and you can reactivate it whenever you like.', 'Desaparece del selector de clínica, del calendario y de la reserva online. Sus citas, pacientes y facturas se conservan, y puedes reactivarla cuando quieras.')" @select="archiveOpen = true">
                  {{ t('Archive', 'Archivar') }}
                </UiMenuItem>
                <UiMenuItem data-cy="clinic-delete" danger :disabled="!!deleteUnavailable" :note="deleteUnavailable || t('It has no appointments, so it can be removed entirely.', 'No tiene citas, así que se puede eliminar del todo.')" :note-cy="deleteUnavailable ? 'clinic-delete-unavailable' : undefined" @select="deleteOpen = true">
                  {{ t('Delete', 'Eliminar') }}
                </UiMenuItem>
              </UiMenu>
            </template>
          </SettingsDetailHeader>

          <p v-if="archivedAt" class="-mt-4 flex flex-wrap items-center gap-3 border-b border-line-row pb-4 text-[14px] text-ink-700">
            <span class="flex-1">{{ t('Archived: hidden from the clinic switcher, the calendar and online booking. Its history is kept.', 'Archivada: no aparece en el selector de clínica, el calendario ni la reserva online. Su historial se conserva.') }}</span>
            <UiBtn data-cy="clinic-page-reactivate" @click="reactivate">{{ t('Reactivate', 'Reactivar') }}</UiBtn>
          </p>

          <!-- La sede -->
          <template v-if="tab === 'sede'">
            <section aria-labelledby="h-sede">
              <h2 id="h-sede" :class="h2">{{ t('The location', 'La sede') }}</h2>
              <div class="grid grid-cols-1 gap-x-6 gap-y-5 border-t border-line-row pt-4 sm:grid-cols-2">
                <label :class="field">
                  <span :class="fieldLabel">{{ t('Name', 'Nombre') }}<UiInfoTip :text="t('Your team sees it in the clinic switcher, and patients in online booking.', 'Lo ve tu equipo en el selector de clínica y los pacientes en la reserva online.')" /></span>
                  <input v-model="form.name" data-cy="clinic-name" type="text" :class="[inputClass, nameMissing ? 'border-danger-text' : 'border-line-control']" @change="saveText('name')" />
                  <span v-if="nameMissing" :class="errorText">{{ t('A location needs a name.', 'La sede necesita un nombre.') }}</span>
                </label>
                <label :class="field">
                  <span :class="fieldLabel">{{ t('Address', 'Dirección') }}<UiInfoTip :text="t('Printed on your facturas and receipts, and shown in online booking.', 'Aparece en tus facturas y recibos, y en la reserva online.')" /></span>
                  <input v-model="form.address" data-cy="clinic-address" type="text" autocomplete="street-address" :class="[inputClass, 'border-line-control']" @change="saveText('address')" />
                </label>
                <label :class="field">
                  <span :class="fieldLabel">{{ t('Phone', 'Teléfono') }}<UiInfoTip :text="t('Shown to patients once they have booked online and at the foot of confirmation and reminder emails; templates can use it as “Clinic phone”. Empty shows nothing.', 'Se muestra al paciente cuando reserva online y al pie de los emails de confirmación y recordatorio; las plantillas pueden usarlo como «Teléfono de la clínica». Vacío no muestra nada.')" /></span>
                  <input v-model="form.phone" data-cy="clinic-phone" type="tel" autocomplete="tel" :class="[inputClass, phoneBad ? 'border-danger-text' : 'border-line-control']" @change="saveText('phone')" />
                  <span v-if="phoneBad" :class="errorText">{{ t('That does not look like a phone number.', 'Eso no parece un número de teléfono.') }}</span>
                </label>
                <label :class="field">
                  <span :class="fieldLabel">{{ t('Email', 'Correo') }}</span>
                  <input v-model="form.email" data-cy="clinic-email" type="email" autocomplete="email" :class="[inputClass, emailBad ? 'border-danger-text' : 'border-line-control']" @change="saveText('email')" />
                  <span v-if="emailBad" :class="errorText">{{ t('That does not look like an email address.', 'Eso no parece un email.') }}</span>
                </label>
                <label :class="field">
                  <span :class="fieldLabel">{{ t('Country', 'País') }}<UiInfoTip :text="t('Where this location is. The dial code a number gets when it has none is set in Settings → Messages.', 'Dónde está esta sede. El prefijo que recibe un número sin él se elige en Ajustes → Mensajes.')" /></span>
                  <select :value="form.country" data-cy="clinic-country" :class="[inputClass, 'border-line-control']" @change="saveChoice('country', ($event.target as HTMLSelectElement).value)">
                    <!-- A stored code this list does not know still shows, rather than reading as blank. -->
                    <option v-if="!countryByCode(form.country).dial" :value="form.country">{{ form.country }}</option>
                    <option v-for="c in COUNTRIES_BY_NAME" :key="c.code" :value="c.code">{{ c.flag }} {{ c.name }}</option>
                  </select>
                </label>
              </div>
            </section>

            <section aria-labelledby="h-recepcion">
              <h2 id="h-recepcion" :class="h2">{{ t('Invoices and front desk', 'Facturas y recepción') }}</h2>
              <div :class="row" data-cy="clinic-fiscal-line">
                <span :class="rowLabel">{{ t('Fiscal data', 'Datos fiscales') }}<UiInfoTip :text="t('Edited in Invoicing, one row per location. Every factura carries the legal name and NIF of the first location, whichever one issues it.', 'Se editan en Facturación, una fila por sede. Todas las facturas llevan la razón social y el NIF de la primera sede, sea cual sea la que la emite.')" /></span>
                <span class="flex min-w-0 flex-1 items-center gap-2">
                  <span class="min-w-0 truncate text-[14.5px]" :class="fiscalIncomplete ? 'text-warning-text' : 'text-ink-900'" data-cy="clinic-fiscal-summary">{{ fiscalLine }}</span>
                  <NuxtLink
                    v-if="can('billing_config')"
                    :to="`/settings/invoicing#fiscal-${clinicId}`"
                    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11"
                    :aria-label="t('Edit the fiscal data in Invoicing', 'Editar los datos fiscales en Facturación')"
                    :title="t('Edit in Invoicing', 'Editar en Facturación')"
                    data-cy="clinic-fiscal-edit"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7" /><path d="M8 7h9v9" /></svg>
                  </NuxtLink>
                </span>
              </div>
              <div :class="row">
                <span :class="rowLabel">{{ t('Logo', 'Logo') }}<UiInfoTip :text="t('On this location’s facturas and receipts. Online booking shows the one in Brand when there is one, and this one otherwise.', 'En las facturas y recibos de esta sede. La reserva online muestra el de Marca si lo hay, y si no, este.')" /></span>
                <SettingsClinicLogoUpload :clinic-id="clinicId" :logo-storage-path="logoPath" @uploaded="onLogoUploaded" @remove="removeLogo" />
              </div>
              <div v-if="!archivedAt" id="llegada" class="border-b border-line-row">
                <SettingsClinicCheckInPortal :clinic-id="clinicId" @saving="saveState = 'saving'" @saved="saveState = 'saved'" @failed="saveState = 'error'" />
              </div>
            </section>
          </template>

          <!-- Horario y calendario -->
          <template v-else>
            <section id="horario" aria-labelledby="h-horario">
              <h2 id="h-horario" :class="h2">
                {{ t('Opening hours', 'Horario de apertura') }}
                <UiInfoTip :text="t('Used by the calendar, by online booking with “any practitioner”, by the API, and by any practitioner without hours of their own.', 'Lo usan el calendario, la reserva online con «cualquier profesional», la API y quien no tenga horario propio.')" />
              </h2>
              <SettingsWeekHours
                :model-value="editorHours"
                :problems="problems"
                :empty-note="t('No opening hours yet. The calendar marks no time as closed, and online booking only offers practitioners who have hours of their own. Switch on the days you open.', 'Aún sin horario. El calendario no marca ninguna hora como cerrada, y la reserva online solo ofrece a los profesionales con horario propio. Activa los días que abrís.')"
                @update:model-value="onHours"
              />
              <!-- A practitioner's own hours are authoritative -- not narrowed
              by these (practitionerWindowsForDay, utils/businessHours.ts) --
              so say who these actually apply to. -->
              <p v-if="practitioners.length > 0" class="pt-3 text-[13.5px] text-ink-500" data-cy="clinic-own-hours">
                <template v-if="withOwnHours.length === practitioners.length">{{ practitioners.length === 1 ? t('Its practitioner has hours of their own, so these do not apply to them.', 'Su profesional tiene horario propio, así que este no le aplica.') : t(`All ${practitioners.length} practitioners have hours of their own, so these do not apply to them.`, `Los ${practitioners.length} profesionales tienen horario propio, así que este no les aplica.`) }}</template>
                <template v-else-if="withOwnHours.length > 0">{{ t(`${withOwnHours.length} of ${practitioners.length} practitioners have their own hours. These apply to ${withoutOwnHours.map((p) => p.full_name).join(', ')}.`, `${withOwnHours.length} de ${practitioners.length} profesionales tienen horario propio. Este se aplica a ${withoutOwnHours.map((p) => p.full_name).join(', ')}.`) }}</template>
                <template v-else>{{ t('No practitioner here has hours of their own, so these apply to all of them.', 'Ningún profesional de esta sede tiene horario propio, así que este les aplica a todos.') }}</template>
                <NuxtLink to="/settings/team" class="ml-1 text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('See in Team', 'Ver en Equipo') }}</NuxtLink>
              </p>
            </section>

            <section id="cierres" aria-labelledby="h-cierres">
              <div class="flex items-center gap-3 pb-3">
                <h2 id="h-cierres" :class="[h2, 'flex-1 !pb-0']">
                  {{ t('Holidays and closures', 'Cierres y festivos') }}
                  <UiInfoTip :text="t('Whole days the location is shut, for everyone. Shown in the calendar and taken out of online booking. Saved as soon as it is added.', 'Días enteros en que la sede cierra, para todo el equipo. Se ven en el calendario y salen de la reserva online. Se guarda al añadirlo.')" />
                </h2>
                <UiBtn data-cy="closure-add" @click="closures?.startAdding()">{{ t('Add closure', 'Añadir cierre') }}</UiBtn>
              </div>
              <SettingsClinicHolidays :clinic-id="clinicId" :timezone="savedTimezone" @changed="closuresVersion++" />
              <SettingsClinicClosures ref="closures" :key="closuresVersion" :clinic-id="clinicId" :timezone="savedTimezone" />
            </section>

            <section id="zona" aria-labelledby="h-calendario">
              <h2 id="h-calendario" :class="h2">{{ t('Calendar', 'Calendario') }}</h2>
              <div :class="[row, '!items-start']">
                <span :class="[rowLabel, 'pt-2']">{{ t('Time zone', 'Zona horaria') }}<UiInfoTip :text="t('The location’s local time. Changing it moves no appointment: each keeps its exact moment. It sets the hours online booking offers and the time in confirmation and reminder emails.', 'La hora de la sede. Cambiarla no mueve ninguna cita: cada una conserva su momento exacto. Decide las horas que ofrece la reserva online y la hora de los emails de confirmación y recordatorio.')" /></span>
                <div class="min-w-[240px] flex-1">
                  <SettingsTimeZonePicker :model-value="form.timezone" @update:model-value="saveChoice('timezone', $event)" />
                </div>
              </div>
              <div :class="[row, 'border-b']">
                <span id="slot-label" :class="rowLabel">{{ t('Calendar slot', 'Franja del calendario') }}<UiInfoTip :text="t('How finely the calendar grid is divided, and the steps when picking a time. It does not change how long an appointment lasts: appointment types decide that.', 'Cada cuánto se divide la cuadrícula del calendario y los pasos al elegir hora. No cambia lo que dura una cita: eso lo deciden los tipos de cita.')" /></span>
                <span role="radiogroup" aria-labelledby="slot-label" class="inline-flex flex-wrap rounded-[9px] bg-chip-bg p-[3px]">
                  <button
                    v-for="m in SLOTS"
                    :key="m"
                    type="button"
                    role="radio"
                    data-cy="clinic-slot"
                    :data-minutes="m"
                    :aria-checked="form.slot_duration_minutes === m"
                    class="h-[30px] rounded-[7px] px-3.5 text-[14px] touch:h-11"
                    :class="form.slot_duration_minutes === m ? 'bg-surface font-medium text-ink-900 shadow-card' : 'text-ink-500'"
                    @click="saveChoice('slot_duration_minutes', m)"
                  >
                    {{ m }} min
                  </button>
                </span>
              </div>
              <div v-if="!archivedAt" id="sala-abierta" class="border-b border-line-row">
                <SettingsSwitchRow :model-value="openRoom" tone="ink" :divided="false" :disabled="dutyBusy" data-cy="clinic-open-room" :title="t('Open room', 'Sala abierta')" @update:model-value="setOpenRoom">
                  {{ t('The patient books a time at the location, not with a person, and whoever is on duty sees them. How many fit at each time comes from the team’s hours and each type’s patients at a time.', 'El paciente reserva una hora en la sede, no con una persona, y le atiende quien esté de turno. Cuántos caben a cada hora sale de los horarios del equipo y de los pacientes a la vez de cada tipo.') }}
                  <NuxtLink v-if="openRoom" to="/settings/appointment-types" class="mt-1 block w-fit text-ink-900 underline decoration-line-control underline-offset-[3px]" data-cy="clinic-open-room-types">{{ t('Choose which appointment types are on duty', 'Elegir qué tipos de cita van de turno') }}</NuxtLink>
                </SettingsSwitchRow>
              </div>
            </section>
          </template>
        </main>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />

    <UiConfirmDialog
      v-if="dutyDialog"
      :title="t('Which types are seen by whoever is on duty?', '¿Qué tipos de cita van de turno?')"
      :confirm-label="t('Switch on open room', 'Encender Sala abierta')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="dutyBusy"
      :disabled="dutyPicked.length === 0"
      @confirm="confirmOpenRoom"
      @cancel="dutyDialog = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('The rest stay with one practitioner, as today. You can change it later in each type.', 'El resto sigue con un profesional concreto, como hoy. Lo puedes cambiar después en cada tipo.') }}</p>
      <div class="flex flex-col">
        <label v-for="type in dutyTypes" :key="type.id" class="flex min-h-[44px] cursor-pointer items-center gap-3 border-t border-line-row text-[14.5px] text-ink-900 first:border-t-0">
          <input v-model="dutyPicked" type="checkbox" :value="type.id" data-cy="open-room-type" class="h-[18px] w-[18px] shrink-0 accent-ink-900" />
          <span class="min-w-0 flex-1 truncate">{{ type.name }}</span>
        </label>
      </div>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="archiveOpen && form"
      :title="t(`Archive ${saved?.name}?`, `¿Archivar ${saved?.name}?`)"
      :confirm-label="t('Archive', 'Archivar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="closing || upcomingCount > 0 || otherActiveCount === 0"
      @confirm="archive"
      @cancel="archiveOpen = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('It leaves the clinic switcher, the calendar and online booking. Its appointments, patients and facturas are kept.', 'Deja de aparecer en el selector de clínica, el calendario y la reserva online. Sus citas, pacientes y facturas se conservan.') }}</p>
      <p v-if="isFiscal && facturaCount > 0" class="text-[14px] leading-relaxed text-ink-500" data-cy="clinic-archive-fiscal">{{ t('Its legal name and NIF stay on every factura: archiving a location does not change who issues them.', 'Su razón social y su NIF siguen en todas las facturas: archivar una sede no cambia quién las emite.') }}</p>
      <p v-if="upcomingCount > 0" class="rounded-ctl border border-warning-border bg-warning-bg px-3.5 py-3 text-[13.5px] leading-snug text-warning-text" data-cy="clinic-archive-upcoming">
        <strong>{{ t(`It has ${upcomingCount} appointments from today on.`, `Tiene ${upcomingCount} citas a partir de hoy.`) }}</strong>
        {{ t('Move them to another location or cancel them before archiving, so no patient is left booked at a closed location.', 'Muévelas a otra sede o cancélalas antes de archivar, para que ningún paciente se quede con una cita en una sede cerrada.') }}
      </p>
      <p v-else-if="otherActiveCount === 0" class="rounded-ctl border border-warning-border bg-warning-bg px-3.5 py-3 text-[13.5px] leading-snug text-warning-text">
        {{ t('It is your only active location. Add or reactivate another first.', 'Es tu única sede activa. Añade o reactiva otra antes.') }}
      </p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="deleteOpen && form"
      tone="danger"
      :title="t(`Delete ${saved?.name}?`, `¿Eliminar ${saved?.name}?`)"
      :confirm-label="t('Delete location', 'Eliminar sede')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :confirm-word="saved?.name"
      :busy="closing"
      @confirm="remove"
      @cancel="deleteOpen = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('It has no appointments, so it can be removed entirely. Its calendar resources, closures, waitlist entries and which practitioners work there go with it; its patients stay, with no location set. This cannot be undone.', 'No tiene citas, así que se puede eliminar del todo. Sus recursos de calendario, cierres, lista de espera y qué profesionales trabajan allí se eliminan con ella; sus pacientes se quedan, sin sede asignada. Esto no se puede deshacer.') }}</p>
    </UiConfirmDialog>
  </div>
</template>
