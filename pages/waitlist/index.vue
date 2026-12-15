<script setup lang="ts">
import { sanitizeSearchToken, searchNameFilter } from '~/utils/searchText'
import { orderTypes } from '~/utils/appointmentTypes'
import { waitlistTimeFromForm, waitlistTimeHHMM, waitlistTimeLabel, waitlistTimeMode, type WaitlistTimeMode } from '~/utils/waitlistOffer'

interface PatientOption { id: string; first_name: string; last_name: string | null }
interface AppointmentTypeOption { id: string; name: string; sort_order: number | null }
interface TeamMemberOption { id: string; full_name: string }
interface WaitlistRow {
  id: string
  status: 'waiting' | 'offered' | 'booked' | 'expired' | 'cancelled'
  created_at: string
  /** 'patient' when they joined it themselves from the app or portal; 'receptionist' when the AI receptionist added them. */
  source?: string | null
  /** When they can come, in words. */
  notes?: string | null
  appointment_type_id: string | null
  practitioner_id: string | null
  /** The hours they can come, on the clinic's clock (null = any time): a freed slot outside them is not offered to them. */
  preferred_time_from: string | null
  preferred_time_to: string | null
  offer_expires_at: string | null
  offered_starts_at: string | null
  patients: { id: string; first_name: string; last_name: string | null } | null
  appointment_types: { name: string } | null
  team_members: { full_name: string } | null
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const STATUS_LABEL: Record<WaitlistRow['status'], [string, string]> = {
  waiting: ['Waiting', 'Esperando'],
  offered: ['Offer sent', 'Oferta enviada'],
  booked: ['Booked', 'Reservada'],
  expired: ['Offer expired', 'Oferta caducada'],
  cancelled: ['Cancelled', 'Cancelada'],
}
// Status is a dot and a word: filled ink while something is live (an offer
// out, a booking made), hollow grey while waiting or over.
const STATUS_LIVE: Record<WaitlistRow['status'], boolean> = {
  waiting: false,
  offered: true,
  booked: true,
  expired: false,
  cancelled: false,
}

const rows = ref<WaitlistRow[]>([])
const loading = ref(true)
const loadError = ref(false)
// Waiting = everyone still after a slot, offered or not; Offered = only those
// with an offer out; All = with the ones booked, expired and cancelled.
type Show = 'active' | 'offered' | 'all'
const show = ref<Show>('active')
const visibleRows = computed(() => (show.value === 'offered' ? rows.value.filter((r) => r.status === 'offered') : rows.value))
const activeCount = computed(() => rows.value.filter((r) => r.status === 'waiting' || r.status === 'offered').length)
const offeredCount = computed(() => rows.value.filter((r) => r.status === 'offered').length)

// The filter can be changed back before the first list arrives; only the
// newest request may fill the table.
let loadToken = 0
async function load() {
  const token = ++loadToken
  loading.value = true
  let query = supabase
    .from('waitlist_entries')
    // appointment_types named by column: waitlist_entries points at it twice
    // (appointment_type_id, offered_appointment_type_id), and the bare embed
    // is refused as ambiguous (PGRST201) -- the WHOLE select, so this page
    // read nothing and said "No one on the waitlist" whatever was on it.
    .select('id, status, source, notes, created_at, offer_expires_at, offered_starts_at, appointment_type_id, practitioner_id, preferred_time_from, preferred_time_to, patients(id, first_name, last_name), appointment_types:appointment_type_id(name), team_members:practitioner_id(full_name)')
    .order('created_at', { ascending: true })
  if (show.value !== 'all') query = query.in('status', ['waiting', 'offered'])
  const { data, error } = await query
  if (token !== loadToken) return
  // A failed read is said, and does not pass for an empty list.
  loadError.value = !!error
  if (error) console.error('[waitlist] load error', error)
  else rows.value = (data as unknown as WaitlistRow[]) ?? []
  loading.value = false
}
onMounted(load)
// Offered is a subset of what Waiting loads: no fetch between those two.
watch(show, (next, prev) => {
  if (next === 'all' || prev === 'all') load()
})

// -- Add to waitlist, or change a waiting entry ---------------------------
const addOpen = ref(false)
// The entry being changed; null when adding someone.
const editing = ref<WaitlistRow | null>(null)
const patientQuery = ref('')
const patientResults = ref<PatientOption[]>([])
const selectedPatient = ref<PatientOption | null>(null)
const appointmentTypes = ref<AppointmentTypeOption[]>([])
const teamMembers = ref<TeamMemberOption[]>([])
const appointmentTypeId = ref('')
const practitionerId = ref('')
const timeMode = ref<WaitlistTimeMode>('any')
const timeFrom = ref('')
const timeTo = ref('')
const saving = ref(false)
const error = ref('')

onMounted(async () => {
  const [{ data: types }, { data: members }] = await Promise.all([
    // Archived types are not offered for a new entry (Settings -> Appointment Types).
    supabase.from('appointment_types').select('id, name, sort_order').is('archived_at', null),
    supabase.from('team_members').select('id, full_name').order('full_name'),
  ])
  appointmentTypes.value = orderTypes(types ?? [])
  teamMembers.value = members ?? []
})

let searchDebounce: ReturnType<typeof setTimeout> | undefined
watch(patientQuery, (q) => {
  clearTimeout(searchDebounce)
  if (!q.trim()) {
    patientResults.value = []
    return
  }
  searchDebounce = setTimeout(async () => {
    const token = sanitizeSearchToken(q.trim())
    const { data } = await supabase.from('patients').select('id, first_name, last_name').or(searchNameFilter(token)).limit(10)
    patientResults.value = data ?? []
  }, 250)
})
function pickPatient(p: PatientOption) {
  selectedPatient.value = p
  patientQuery.value = ''
  patientResults.value = []
}
// Back to the search box, with focus in it: the button that was pressed is gone.
async function changePatient() {
  selectedPatient.value = null
  await nextTick()
  document.getElementById(`${fieldId}-patientQuery`)?.focus()
}
function openAdd() {
  addOpen.value = true
  editing.value = null
  selectedPatient.value = null
  patientQuery.value = ''
  appointmentTypeId.value = ''
  practitionerId.value = ''
  timeMode.value = 'any'
  timeFrom.value = ''
  timeTo.value = ''
  error.value = ''
}
// The same panel, filled in: what they want and when they can come -- e.g. an
// entry the AI receptionist added with "de 11 a 1" only in its notes.
function openEdit(row: WaitlistRow) {
  addOpen.value = true
  editing.value = row
  selectedPatient.value = row.patients ? { id: row.patients.id, first_name: row.patients.first_name, last_name: row.patients.last_name } : null
  patientQuery.value = ''
  appointmentTypeId.value = row.appointment_type_id ?? ''
  practitionerId.value = row.practitioner_id ?? ''
  timeMode.value = waitlistTimeMode(row)
  timeFrom.value = waitlistTimeHHMM(row.preferred_time_from)
  timeTo.value = waitlistTimeHHMM(row.preferred_time_to)
  error.value = ''
}
async function addToWaitlist() {
  if (!selectedPatient.value) {
    error.value = t('Select a patient.', 'Selecciona un paciente.')
    return
  }
  if (!store.currentClinicId) {
    error.value = t('No clinic selected.', 'No hay ninguna clínica seleccionada.')
    return
  }
  const hours = waitlistTimeFromForm(timeMode.value, timeFrom.value, timeTo.value)
  if ('error' in hours) {
    error.value = hours.error === 'order'
      ? t('The first time has to be before the second.', 'La primera hora tiene que ser anterior a la segunda.')
      : t('Choose the time.', 'Elige la hora.')
    return
  }
  saving.value = true
  const wants = {
    appointment_type_id: appointmentTypeId.value || null,
    practitioner_id: practitionerId.value || null,
    ...hours,
  }
  if (editing.value) {
    // Only while still waiting, as removing: an entry offered a slot since the
    // list loaded keeps the offer it was made.
    const { data, error: updateError } = await supabase.from('waitlist_entries').update(wants).eq('id', editing.value.id).eq('status', 'waiting').select('id')
    saving.value = false
    if (updateError) {
      error.value = updateError.message
      return
    }
    if (!data?.length) {
      error.value = t('Not changed: they have just been offered a slot.', 'No se ha cambiado: se le acaba de ofrecer un hueco.')
      return
    }
  } else {
    const { error: insertError } = await supabase.from('waitlist_entries').insert({
      account_id: store.accountId!,
      clinic_id: store.currentClinicId,
      patient_id: selectedPatient.value.id,
      ...wants,
      created_by: store.teamMember?.id ?? null,
    })
    saving.value = false
    if (insertError) {
      error.value = insertError.message
      return
    }
  }
  addOpen.value = false
  editing.value = null
  await load()
}

// The app's own confirm dialog, as on Recalls, rather than the browser's.
const removing = ref<WaitlistRow | null>(null)
const removeBusy = ref(false)
async function cancelEntry() {
  const row = removing.value
  if (!row) return
  removeBusy.value = true
  // Only while still waiting: an entry offered a slot since the list loaded
  // must not be cancelled from under its live claim link. A refused or
  // missed update is said, not shown as done.
  const { data, error } = await supabase.from('waitlist_entries').update({ status: 'cancelled' }).eq('id', row.id).eq('status', 'waiting').select('id')
  removeBusy.value = false
  removing.value = null
  if (error) showToast(error.message, 'error')
  else if (!data?.length) showToast(t('Not removed: they have just been offered a slot.', 'No se ha quitado: se le acaba de ofrecer un hueco.'), 'error')
  await load()
}

function patientOptionName(p: PatientOption) {
  return `${p.first_name} ${p.last_name ?? ''}`.trim()
}
function patientName(row: WaitlistRow) {
  return row.patients ? `${row.patients.first_name} ${row.patients.last_name ?? ''}`.trim() : t('Unknown patient', 'Paciente desconocido')
}
function formatDate(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

// Modal dialogs on this screen: focus stays inside while open, Escape closes,
// focus returns to what opened it (useFocusTrap, following each v-if).
const addTitleId = useId()
const addPanel = ref<HTMLElement | null>(null)
useFocusTrap(addPanel, () => (addOpen.value = false), () => addOpen.value)

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()

function formatDay(iso: string) {
  return new Date(iso).toLocaleDateString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'short' })
}
function formatTime(iso: string | null) {
  return iso ? new Date(iso).toLocaleTimeString(t('en-GB', 'es-ES'), { hour: '2-digit', minute: '2-digit' }) : ''
}
const SHOW_OPTIONS = computed(() => [
  { key: 'active' as const, label: t('Waiting', 'Esperando'), count: activeCount.value },
  { key: 'offered' as const, label: t('Offer sent', 'Con oferta'), count: offeredCount.value },
  { key: 'all' as const, label: t('All', 'Todas'), count: null },
])
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Waitlist', 'Lista de espera')" />

    <div class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-5 sm:px-10 sm:pt-7">
      <div class="flex min-h-[34px] items-center">
        <button
          type="button"
          data-cy="waitlist-add"
          :aria-label="t('Add to waitlist', 'Añadir a la lista de espera')"
          :data-tip="t('Add to waitlist', 'Añadir a la lista de espera')"
          class="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-11 touch:w-11"
          @click="openAdd"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" class="h-4 w-4"><path d="M8 3v10M3 8h10" /></svg>
        </button>
      </div>

      <WaitlistOfferSettings />

      <section class="mt-8 flex flex-col gap-3" :aria-label="t('Waitlist', 'Lista de espera')">
        <div role="group" :aria-label="t('Show', 'Mostrar')" class="flex flex-wrap gap-0.5">
          <button
            v-for="o in SHOW_OPTIONS"
            :key="o.key"
            type="button"
            :aria-pressed="show === o.key"
            :data-cy="`waitlist-show-${o.key}`"
            class="inline-flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[13px] touch:h-11"
            :class="show === o.key ? 'bg-surface-subtle font-medium text-ink-900' : 'text-ink-700 hover:bg-surface-subtle'"
            @click="show = o.key"
          >
            {{ o.label }}
            <span v-if="o.count !== null && !loading && show !== 'all'" class="text-[12px] font-normal tabular-nums text-ink-muted">{{ o.count }}</span>
          </button>
        </div>

        <p v-if="!loading && loadError" role="alert" class="flex flex-wrap items-center gap-2 py-3 text-[13px] text-ink-900" data-cy="waitlist-load-error">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="shrink-0"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
          {{ t(`Couldn't load the waitlist. Nothing has been changed.`, 'No se ha podido cargar la lista de espera. No se ha cambiado nada.') }}
          <button type="button" class="underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" @click="load()">{{ t('Try again', 'Reintentar') }}</button>
        </p>
        <p v-else-if="!loading && visibleRows.length === 0" class="py-3 text-[13px] text-ink-muted" data-cy="waitlist-empty">{{ t('No one on the waitlist', 'Nadie en la lista de espera') }}</p>
        <div v-else class="overflow-x-auto">
          <table class="w-full min-w-[720px] text-[13px]">
            <thead class="text-left text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">
              <tr class="border-b border-line">
                <th class="px-3 pb-2.5 font-medium">{{ t('Patient', 'Paciente') }}</th>
                <th class="px-3 pb-2.5 font-medium">{{ t('Wants', 'Quiere') }}</th>
                <th class="w-[170px] px-3 pb-2.5 font-medium">{{ t('Suits them', 'Le va bien') }}</th>
                <th class="w-[100px] px-3 pb-2.5 font-medium">{{ t('Since', 'Desde') }}</th>
                <th class="w-[240px] px-3 pb-2.5 font-medium">{{ t('Status', 'Estado') }}</th>
                <th class="w-[84px] px-3 pb-2.5"><span class="sr-only">{{ t('Actions', 'Acciones') }}</span></th>
              </tr>
            </thead>
            <tbody>
              <template v-if="loading">
                <tr v-for="i in 3" :key="i" class="border-b border-line-row">
                  <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-32 rounded-ctlSm" /></td>
                  <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-40 rounded-ctlSm" /></td>
                  <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-20 rounded-ctlSm" /></td>
                  <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-12 rounded-ctlSm" /></td>
                  <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-24 rounded-ctlSm" /></td>
                  <td class="px-3 py-3" />
                </tr>
              </template>
              <tr v-for="row in loading ? [] : visibleRows" :key="row.id" class="border-b border-line-row align-top">
                <td class="px-3 py-3">
                  <NuxtLink v-if="row.patients" :to="`/patients/${row.patients.id}`" class="text-[13.5px] text-ink-900 hover:underline">{{ patientName(row) }}</NuxtLink>
                  <span v-else class="text-[13.5px] text-ink-900">{{ patientName(row) }}</span>
                  <!-- Its own line: run on after the name, it wrapped mid-phrase
                       under it in a narrow column. -->
                  <span v-if="row.source === 'patient'" class="block text-[12px] text-ink-muted" data-cy="waitlist-self-added">{{ t('Joined themselves', 'Se apuntó el paciente') }}</span>
                  <span v-else-if="row.source === 'receptionist'" class="block text-[12px] text-ink-muted" data-cy="waitlist-receptionist-added">{{ t('Added by the AI receptionist', 'Apuntado por la recepcionista IA') }}</span>
                  <div v-if="row.notes" class="mt-0.5 text-[12px] text-ink-muted" data-cy="waitlist-notes">{{ row.notes }}</div>
                </td>
                <td class="px-3 py-3 text-ink-700">
                  {{ row.appointment_types?.name ?? t('Any type', 'Cualquier tipo') }} ·
                  {{ row.team_members?.full_name ?? t('Any practitioner', 'Cualquier profesional') }}
                </td>
                <td class="px-3 py-3">
                  <span :class="waitlistTimeLabel(row, t) ? 'whitespace-nowrap text-ink-700' : 'text-ink-muted'" data-cy="waitlist-row-time">{{ waitlistTimeLabel(row, t) ?? t('Any time', 'Cualquier hora') }}</span>
                </td>
                <td class="whitespace-nowrap px-3 py-3 tabular-nums text-ink-700">{{ formatDay(row.created_at) }}</td>
                <td class="px-3 py-3">
                  <span class="inline-flex items-start gap-2" :class="STATUS_LIVE[row.status] ? 'text-ink-900' : 'text-ink-muted'">
                    <span aria-hidden="true" class="mt-[5px] h-[7px] w-[7px] shrink-0 rounded-full" :class="STATUS_LIVE[row.status] ? 'bg-ink-900' : 'border-[1.5px] border-ink-faint'" />
                    <span>
                      {{ t(...STATUS_LABEL[row.status]) }}
                      <span v-if="row.status === 'offered'" class="block text-[12px] text-ink-muted">{{ formatDate(row.offered_starts_at) }} · {{ t('expires', 'caduca') }} {{ formatTime(row.offer_expires_at) }}</span>
                    </span>
                  </span>
                </td>
                <td class="whitespace-nowrap px-3 py-2.5 text-right">
                  <template v-if="row.status === 'waiting'">
                    <UiIconBtn icon="pencil" :label="t('Change what they want and when they can come', 'Cambiar qué quiere y cuándo puede venir')" data-cy="waitlist-edit" @click="openEdit(row)" />
                    <UiIconBtn icon="trash" tone="danger" :label="t('Remove from waitlist', 'Quitar de la lista de espera')" @click="removing = row" />
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <WaitlistEarlierFirstVisits />
    </div>

    <div v-if="addOpen" class="fixed inset-0 z-50 flex justify-end bg-scrim/40" v-backdrop-close="() => { addOpen = false }">
      <div ref="addPanel" role="dialog" aria-modal="true" :aria-labelledby="addTitleId" class="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-line bg-surface p-4 shadow-popover sm:p-6">
        <div class="flex items-center justify-between">
          <h2 :id="addTitleId" class="text-[15px] font-semibold text-ink-900">{{ editing ? t('Change waitlist entry', 'Cambiar en la lista de espera') : t('Add to waitlist', 'Añadir a la lista de espera') }}</h2>
          <button type="button" :aria-label="t('Close', 'Cerrar')" class="-mr-2 flex h-9 w-9 items-center justify-center rounded-ctlSm text-ink-faint hover:bg-surface-subtle hover:text-ink-600 touch:h-11 touch:w-11" @click="addOpen = false"><UiCloseIcon /></button>
        </div>

        <form class="mt-4 space-y-4" @submit.prevent="addToWaitlist">
          <div>
            <label :for="`${fieldId}-patientQuery`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Patient', 'Paciente') }}</label>
            <!-- The chosen patient is shown as chosen. It used to be only the
                 search box's grey placeholder, which reads as nothing picked. -->
            <div v-if="selectedPatient" class="mt-1 flex h-9 items-center gap-2 rounded-ctl bg-surface-subtle pl-3 pr-1 touch:h-11" data-cy="waitlist-add-patient">
              <span class="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-900">{{ patientOptionName(selectedPatient) }}</span>
              <UiBtn v-if="!editing" variant="ghost" size="sm" @click="changePatient">{{ t('Change', 'Cambiar') }}</UiBtn>
            </div>
            <template v-else>
              <input :id="`${fieldId}-patientQuery`"
                v-model="patientQuery"
                type="search"
                name="search"
                data-1p-ignore
                data-lpignore="true"
                autocomplete="off"
                :placeholder="t('Search by name…', 'Buscar por nombre…')"
                class="mt-1 h-9 w-full rounded-ctl border border-line-control bg-surface px-3 text-[13px] text-ink-900 placeholder:text-ink-faint2 focus:border-brand focus:outline-none touch:h-11"
              />
              <!-- Buttons, so a result can be reached and picked from the keyboard. -->
              <ul v-if="patientQuery" class="mt-1 max-h-48 overflow-y-auto rounded-ctl border border-line py-1">
                <li v-for="p in patientResults" :key="p.id">
                  <button type="button" class="flex min-h-9 w-full items-center px-3 text-left text-[13px] text-ink-700 hover:bg-surface-subtle focus-visible:bg-surface-subtle focus-visible:outline-none touch:min-h-11" @click="pickPatient(p)">
                    {{ patientOptionName(p) }}
                  </button>
                </li>
                <li v-if="patientResults.length === 0" class="px-3 py-2 text-[13px] text-ink-faint">{{ t('No matches', 'Sin resultados') }}</li>
              </ul>
            </template>
          </div>

          <div>
            <label :for="`${fieldId}-appointmentTypeId`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Appointment type', 'Tipo de cita') }}</label>
            <select :id="`${fieldId}-appointmentTypeId`" v-model="appointmentTypeId" class="mt-1 h-9 w-full rounded-ctl border border-line-control bg-surface px-3 text-[13px] text-ink-900 focus:border-brand focus:outline-none touch:h-11">
              <option value="">{{ t('Any type', 'Cualquier tipo') }}</option>
              <option v-for="a in appointmentTypes" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </div>

          <div>
            <label :for="`${fieldId}-practitionerId`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Practitioner', 'Profesional') }}</label>
            <select :id="`${fieldId}-practitionerId`" v-model="practitionerId" class="mt-1 h-9 w-full rounded-ctl border border-line-control bg-surface px-3 text-[13px] text-ink-900 focus:border-brand focus:outline-none touch:h-11">
              <option value="">{{ t('Any practitioner', 'Cualquier profesional') }}</option>
              <option v-for="m in teamMembers" :key="m.id" :value="m.id">{{ m.full_name }}</option>
            </select>
          </div>

          <WaitlistTimeWindowField v-model:mode="timeMode" v-model:from="timeFrom" v-model:to="timeTo" />

          <p class="text-[12px] text-ink-muted2">
            {{
              t(
                "When a matching appointment is cancelled, this patient is offered the slot automatically (oldest entry first), with a link to claim it.",
                'Cuando se cancela una cita que coincide, se le ofrece automáticamente esta plaza (por orden de antigüedad), con un enlace para reservarla.',
              )
            }}
          </p>

          <p v-if="error" class="text-[13px] text-danger-text">{{ error }}</p>

          <div class="flex justify-end gap-2 pt-2">
            <UiBtn variant="secondary" type="button" :disabled="saving" @click="addOpen = false">{{ t('Cancel', 'Cancelar') }}</UiBtn>
            <UiBtn variant="primary" type="submit" :disabled="saving" data-cy="waitlist-save">{{ editing ? (saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar')) : saving ? t('Adding…', 'Añadiendo…') : t('Add', 'Añadir') }}</UiBtn>
          </div>
        </form>
      </div>
    </div>

    <UiConfirmDialog
      v-if="removing"
      :title="t(`Remove ${patientName(removing)} from the waitlist?`, `¿Quitar a ${patientName(removing)} de la lista de espera?`)"
      :confirm-label="t('Remove', 'Quitar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="removeBusy"
      @confirm="cancelEntry"
      @cancel="removing = null"
    />
  </div>
</template>
