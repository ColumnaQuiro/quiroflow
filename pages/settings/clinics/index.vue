<script setup lang="ts">
import { dayKeyFor, hasBusinessHoursConfigured, type BusinessHours } from '~/utils/businessHours'
import { dayRangesText } from '~/utils/clinicHours'
import { utcOffsetLabel, zoneFromId } from '~/utils/timeZones'

// Settings -> Clinics: the locations, each opening onto its own page
// (/settings/clinics/<id>) where everything about it is edited in one place.
// Archived locations sit apart at the bottom, with their history intact.
//
// «Lujo y simplicidad» (canvas Ajustes 4, 11 Dec 2026): hairline rows, the
// online booking state as a dot and words instead of pills, and the fiscal
// issuer said once in a line under the list rather than tagged on a row.

const supabase = useSupabaseClient()
const store = useAccountStore()
const router = useRouter()
const t = useT()
const { showToast } = useToast()

interface ClinicRow {
  id: string
  name: string
  address: string | null
  phone: string | null
  business_hours: BusinessHours | null
  timezone: string
  online_booking_enabled: boolean
  tax_id: string | null
  archived_at: string | null
  created_at: string
}

const clinics = ref<ClinicRow[]>([])
const allowance = ref<number | null>(null)
const archivedCounts = ref<Record<string, { appointments: number; patients: number }>>({})
const ready = ref(false)

const active = computed(() => clinics.value.filter((c) => !c.archived_at))
// Facturas carry the oldest clinic's legal name and NIF (fill_factura_issuer),
// so that is the only one whose NIF matters -- and the only one a missing NIF
// is worth flagging on.
const fiscalClinic = computed(() => [...clinics.value].sort((a, b) => a.created_at.localeCompare(b.created_at))[0] ?? null)
const showArchived = ref(false)
const archived = computed(() => clinics.value.filter((c) => c.archived_at))
const planFull = computed(() => allowance.value !== null && active.value.length >= allowance.value)

async function load() {
  const [{ data, error }, { data: cap }] = await Promise.all([
    supabase.from('clinics').select('id, name, address, phone, business_hours, timezone, online_booking_enabled, tax_id, archived_at, created_at').order('name'),
    supabase.rpc('clinic_location_allowance', { target_account_id: store.accountId! }),
  ])
  if (error) {
    showToast(error.message, 'error')
    return
  }
  clinics.value = (data ?? []) as unknown as ClinicRow[]
  // null: no cap -- a free trial, or a comped account.
  allowance.value = typeof cap === 'number' ? cap : null
  loadArchivedCounts()
}

async function loadArchivedCounts() {
  const out: Record<string, { appointments: number; patients: number }> = {}
  await Promise.all(
    archived.value.map(async (c) => {
      const [{ count: appointments }, { count: patients }] = await Promise.all([
        supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('clinic_id', c.id),
        supabase.from('patients').select('id', { count: 'exact', head: true }).eq('clinic_id', c.id),
      ])
      out[c.id] = { appointments: appointments ?? 0, patients: patients ?? 0 }
    }),
  )
  archivedCounts.value = out
}

onMounted(async () => {
  if (!store.accountId) await store.load()
  await load()
  ready.value = true
})

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '·'
}

function metaLine(c: ClinicRow) {
  const today = dayRangesText(c.business_hours, dayKeyFor(new Date()), t('and', 'y'))
  const zone = zoneFromId(c.timezone)
  return [
    c.address ?? t('No address', 'Sin dirección'),
    c.phone ?? t('No phone', 'Sin teléfono'),
    !hasBusinessHoursConfigured(c.business_hours) ? t('No opening hours set', 'Sin horario') : today ? t(`Today ${today}`, `Hoy ${today}`) : t('Closed today', 'Hoy cerrada'),
    `${zone.city} (${utcOffsetLabel(c.timezone)})`,
  ].join(' · ')
}

function formatDay(iso: string) {
  return new Date(iso).toLocaleDateString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'short', year: 'numeric' })
}

// --- Add a location --------------------------------------------------------------
const addOpen = ref(false)
const newName = ref('')
const newZone = ref('Europe/Madrid')
const adding = ref(false)
const addError = ref('')

function openAdd() {
  newName.value = ''
  newZone.value = active.value[0]?.timezone ?? 'Europe/Madrid'
  addError.value = ''
  addOpen.value = true
}

async function addClinic() {
  addError.value = ''
  if (!newName.value.trim() || adding.value) return
  adding.value = true
  const { data, error } = await supabase
    .from('clinics')
    .insert({ account_id: store.accountId!, name: newName.value.trim(), timezone: newZone.value })
    .select('id')
    .single()
  adding.value = false
  if (error) {
    // PT402 is the plan's location cap (enforce_clinic_location_cap); its
    // message already says what to do.
    addError.value = error.message
    return
  }
  addOpen.value = false
  await store.load()
  router.push(`/settings/clinics/${data!.id}`)
}

// --- Reactivate --------------------------------------------------------------------
const reactivating = ref<string | null>(null)
async function reactivate(c: ClinicRow) {
  reactivating.value = c.id
  const { error } = await supabase.from('clinics').update({ archived_at: null }).eq('id', c.id)
  reactivating.value = null
  if (error) {
    // The plan's cap applies to bringing one back, too.
    showToast(error.message, 'error', 8000)
    return
  }
  showToast(t(`${c.name} is active again.`, `${c.name} vuelve a estar activa.`))
  await Promise.all([load(), store.load()])
}
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Clinics', 'Clínicas')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col" data-cy="clinics-page" :data-ready="ready ? 'true' : undefined">
          <div class="flex items-center gap-3">
            <h2 class="hidden flex-1 text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Clinics', 'Clínicas') }}</h2>
            <UiBtn variant="primary" class="ml-auto" data-cy="clinic-add" @click="openAdd">
              {{ t('Add location', 'Añadir sede') }}
            </UiBtn>
          </div>
          <p class="mt-1.5 text-[13.5px] text-ink-muted">
            {{ t('The locations you work from, each with its own hours and contact details. Who works at each one is set per person in', 'Las sedes desde las que trabajáis, cada una con su horario y su contacto. Quién trabaja en cada sede se decide por persona en') }}
            <NuxtLink to="/settings/team" class="text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('Team', 'Equipo') }}</NuxtLink>.
          </p>

          <p v-if="allowance !== null" class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-ink-500" data-cy="clinics-plan">
            <span>{{ t(`${active.length} of ${allowance} locations included in your plan`, `${active.length} de ${allowance} sedes incluidas en tu plan`) }}</span>
            <span
              role="progressbar"
              :aria-label="t('Locations in use', 'Sedes usadas')"
              :aria-valuenow="active.length"
              aria-valuemin="0"
              :aria-valuemax="allowance"
              class="h-1 w-24 overflow-hidden rounded-full bg-line-row"
            >
              <span class="block h-full bg-ink-900" :style="{ width: `${Math.min(100, (active.length / Math.max(1, allowance)) * 100)}%` }" />
            </span>
            <NuxtLink to="/subscription" class="text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('See plans', 'Ver planes') }}</NuxtLink>
          </p>

          <section aria-labelledby="h-clinics" class="mt-4">
            <h3 id="h-clinics" class="sr-only">{{ t('Locations', 'Sedes') }}</h3>
            <div v-if="!ready" aria-hidden="true">
              <div v-for="i in 2" :key="i" class="flex h-[68px] items-center gap-4 border-t border-line-row">
                <UiSkeleton class="h-9 w-9 rounded-ctl" />
                <UiSkeleton class="h-3.5 w-56 rounded-ctlSm" />
              </div>
            </div>
            <NuxtLink
              v-for="(c, i) in active"
              :key="c.id"
              :to="`/settings/clinics/${c.id}`"
              data-cy="clinic-card"
              :data-clinic-id="c.id"
              class="flex min-h-[68px] items-center gap-4 border-t border-line-row py-3 hover:bg-surface-subtle"
              :class="i === active.length - 1 ? 'border-b' : ''"
            >
              <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl bg-chip-bg text-[13px] font-medium text-ink-700" aria-hidden="true">{{ initials(c.name) }}</span>
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="text-[14.5px] text-ink-900">{{ c.name }}</span>
                <span class="truncate text-[13px] text-ink-500">{{ metaLine(c) }}</span>
              </span>
              <span class="hidden shrink-0 items-center gap-[7px] text-[13px] text-ink-500 sm:inline-flex" data-cy="clinic-card-online">
                <span class="h-[7px] w-[7px] rounded-full" :class="c.online_booking_enabled ? 'bg-success-accent' : 'bg-ink-faint3'" aria-hidden="true" />
                {{ c.online_booking_enabled ? t('Online booking open', 'Reserva online abierta') : t('Online booking closed', 'Reserva online cerrada') }}
              </span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-faint3" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </NuxtLink>
          </section>

          <p v-if="ready && active.length" class="mt-4 flex flex-wrap items-center gap-x-1 text-[13.5px] text-ink-500">
            <span v-if="fiscalClinic && active.length > 1" data-cy="clinic-card-fiscal">{{ t(`Facturas are issued under ${fiscalClinic.name}’s legal name and NIF;`, `Las facturas se emiten con la razón social y el NIF de ${fiscalClinic.name};`) }}</span>
            <!-- Its own sentence when the line above it is not shown (one location). -->
            <span v-if="fiscalClinic && !fiscalClinic.tax_id" class="text-warning-text" data-cy="clinic-card-missing-nif">{{ active.length > 1 ? t('the tax ID is missing, in', 'falta el NIF, en') : t('The tax ID is missing, in', 'Falta el NIF, en') }}</span>
            <span v-else>{{ active.length > 1 ? t('fiscal data for each location, in', 'los datos fiscales de cada sede, en') : t('Fiscal data for each location, in', 'Los datos fiscales de cada sede, en') }}</span>
            <span><NuxtLink to="/settings/invoicing#fiscal" class="text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('Invoicing', 'Facturación') }}</NuxtLink>.</span>
            <button v-if="archived.length" type="button" class="ml-auto text-ink-900 underline decoration-line-control underline-offset-[3px]" data-cy="clinics-archived-toggle" :aria-expanded="showArchived" @click="showArchived = !showArchived">
              {{ t(`Archived (${archived.length})`, `Archivadas (${archived.length})`) }}
            </button>
          </p>

          <section v-if="archived.length > 0 && showArchived" class="mt-6" data-cy="clinics-archived" aria-labelledby="h-archived">
            <h3 id="h-archived" class="pb-3 text-[16px] font-medium text-ink-900">{{ t('Archived', 'Archivadas') }}</h3>
            <div
              v-for="(c, i) in archived"
              :key="c.id"
              class="flex min-h-[60px] items-center gap-4 border-t border-line-row py-2.5"
              :class="i === archived.length - 1 ? 'border-b' : ''"
              data-cy="clinic-archived-row"
              :data-clinic-id="c.id"
            >
              <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl bg-chip-bg text-[13px] font-medium text-ink-500" aria-hidden="true">{{ initials(c.name) }}</span>
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <NuxtLink :to="`/settings/clinics/${c.id}`" class="text-[14.5px] text-ink-700 hover:text-ink-900">{{ c.name }}</NuxtLink>
                <span class="text-[13px] text-ink-500">
                  {{ t(`Archived ${formatDay(c.archived_at!)}`, `Archivada el ${formatDay(c.archived_at!)}`) }}<template v-if="archivedCounts[c.id]"> · {{ t(`${archivedCounts[c.id].appointments} appointments and ${archivedCounts[c.id].patients} patients kept`, `${archivedCounts[c.id].appointments} citas y ${archivedCounts[c.id].patients} pacientes conservados`) }}</template>
                </span>
              </span>
              <UiBtn data-cy="clinic-reactivate" :disabled="reactivating === c.id" @click="reactivate(c)">
                {{ t('Reactivate', 'Reactivar') }}
              </UiBtn>
            </div>
          </section>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="addOpen && planFull"
      :title="t('Your plan has no more locations', 'Tu plan no incluye más sedes')"
      :confirm-label="t('Go to Subscription', 'Ir a Suscripción')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="router.push('/subscription')"
      @cancel="addOpen = false"
    >
      <p class="text-[14px] leading-relaxed text-ink-500" data-cy="clinic-add-plan-full">
        {{ t(`Your plan includes ${allowance} location(s) and all are in use. To open another, add a location or change plan in Subscription, or archive one you no longer use.`, `Tu plan incluye ${allowance} sede(s) y todas están en uso. Para abrir otra, añade una sede o cambia de plan en Suscripción, o archiva una que ya no uséis.`) }}
      </p>
    </UiConfirmDialog>
    <UiConfirmDialog
      v-else-if="addOpen"
      :title="t('Add location', 'Añadir sede')"
      :confirm-label="adding ? t('Adding…', 'Añadiendo…') : t('Add location', 'Añadir sede')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="adding || !newName.trim()"
      @confirm="addClinic"
      @cancel="addOpen = false"
    >
      <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
        {{ t('Name', 'Nombre') }}
        <input
          v-model="newName"
          data-cy="clinic-add-name"
          type="text"
          class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] font-normal text-ink-900 focus:border-ink-500 focus:outline-none"
          @keydown.enter.prevent="addClinic"
        />
      </label>
      <div class="flex flex-col gap-1.5">
        <span class="text-[13px] font-normal text-ink-700">{{ t('Time zone', 'Zona horaria') }}</span>
        <SettingsTimeZonePicker v-model="newZone" />
        <span class="text-[12.5px] text-ink-muted">{{ t('Hours, contact and billing details are filled in next, on the location\'s own page.', 'Horario, contacto y datos fiscales se completan después, en la ficha de la sede.') }}</span>
      </div>
      <p v-if="allowance !== null" class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700">
        {{ t(`${allowance - active.length} location(s) left in your plan.`, `Te quedan ${allowance - active.length} sede(s) en tu plan.`) }}
      </p>
      <p v-if="addError" class="text-[13px] font-normal text-danger-text" data-cy="clinic-add-error">{{ addError }}</p>
    </UiConfirmDialog>
  </div>
</template>
