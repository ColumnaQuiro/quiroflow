<script setup lang="ts">
import type { NoShowRisk } from '../../utils/noShowRisk'
import { pendingFormsLabel } from '../../utils/appointmentStage'
import { myDayNoteLine } from '../../utils/myDayBoard'

// One visit in Mi Día's list. The whole row opens the visit; what sits on
// the right -- "Ha llegado", the details icon -- does its own thing.
//
//   normal -- time · name, then the type and the listing, then a grey line
//             with the appointment's note or the patient's own (if any).
//   dense  -- one 44px line, for a day with more than four visits an hour:
//             icons without words, "Ha llegado" only on hover.
//
// Monochrome: line icons in grey, no coloured pills. A visit already dealt
// with (in "Antes") is grey; one that did not come is struck through.
export interface MyDayRowVisit {
  id: string
  starts_at: string
  status: string
  checked_in_at: string | null
  note?: string | null
  /** For the «Ejemplo» mark (useSampleData); a row without it shows none. */
  patient_id?: string
  patients: { first_name: string; last_name: string | null; red_flags?: string | null; sticky_note?: string | null } | null
  appointment_types: { name: string } | null
}

const props = withDefaults(
  defineProps<{
    visit: MyDayRowVisit
    dense?: boolean
    /** The clinic marks arrivals (accounts.calendar_flow_steps). */
    marksArrival?: boolean
    /** The listing to show: this visit's, or failing that the patient's last. */
    listing?: string
    formsPending?: number
    risk?: NoShowRisk | null
    renewal?: boolean
    privacyMode?: boolean
    /** Clinical roles read the red flags' text; others only that there are some. */
    canReadFlags?: boolean
    /** Can change the appointment (check-in); a read-only calendar cannot. */
    canAct?: boolean
    /** "Ahora" / "En sala", at the right of a dense row. */
    stateLabel?: string
    /** The open visit, in the list beside it. */
    selected?: boolean
    opening?: boolean
  }>(),
  { dense: false, marksArrival: false, listing: '', formsPending: 0, risk: null, renewal: false, privacyMode: false, canReadFlags: false, canAct: true, stateLabel: '', selected: false, opening: false },
)
const emit = defineEmits<{ open: []; details: []; arrived: [] }>()
const t = useT()

function hhmm(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
const name = computed(() => `${props.visit.patients?.first_name ?? ''} ${props.visit.patients?.last_name ?? ''}`.trim())
const typeName = computed(() => props.visit.appointment_types?.name ?? t('No type', 'Sin tipo'))
const redFlags = computed(() => props.visit.patients?.red_flags?.trim() ?? '')
const flagTitle = computed(() => (props.canReadFlags ? `${t('Red flags', 'Señales rojas')}: ${redFlags.value}` : t('Red flags on the record', 'Señales rojas en la ficha')))
// The appointment's own note first: it is about today.
const noteLine = computed(() => myDayNoteLine(props.visit, t))
const state = computed(() => (props.visit.status === 'completed' ? 'done' : props.visit.status === 'no_show' ? 'noshow' : props.visit.checked_in_at ? 'arrived' : 'pending'))
const settled = computed(() => state.value === 'done' || state.value === 'noshow')
const arrivedLabel = computed(() => (props.visit.checked_in_at ? `${t('Arrived', 'Ha llegado')} ${hhmm(props.visit.checked_in_at)}` : ''))
</script>

<template>
  <li
    class="group relative flex items-center border-b border-line-row"
    :class="[
      dense ? 'h-11 gap-4 px-1' : 'gap-4 px-1 py-3.5',
      selected ? 'bg-brand-tint' : 'hover:bg-surface-subtle',
    ]"
    data-cy="myday-row"
    :data-state="state"
    :data-name="name"
  >
    <!-- The row's own button sits behind the content, so a click anywhere
    that is not one of the controls opens the visit. -->
    <button
      type="button"
      class="absolute inset-0 z-0 rounded-ctl focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
      :aria-label="`${hhmm(visit.starts_at)} ${privacyMode ? '' : name}`"
      :aria-current="selected || undefined"
      data-cy="myday-row-open"
      @click="emit('open')"
    />
    <span
      class="pointer-events-none relative shrink-0 tabular-nums"
      :class="[dense ? 'w-11 text-[13px]' : 'w-12 text-[13.5px]', stateLabel && dense ? 'font-semibold text-ink-900' : settled ? 'text-ink-faint' : 'text-ink-600']"
    >{{ hhmm(visit.starts_at) }}</span>

    <span v-if="dense" class="pointer-events-none relative flex min-w-0 flex-1 items-baseline gap-2.5 overflow-hidden whitespace-nowrap">
      <span
        class="shrink-0 text-[14px]"
        :class="[settled ? 'text-ink-muted2' : 'text-ink-900', { 'line-through': state === 'noshow', 'font-medium': !!stateLabel, 'blur-sm select-none': privacyMode }]"
        data-cy="worklist-name"
      >{{ name }}</span>
      <PatientsSampleMark :patient-id="visit.patient_id" />
      <span class="truncate text-[12.5px] text-ink-muted2">{{ typeName }}<template v-if="listing"> · <span data-cy="worklist-listing">{{ listing }}</span></template></span>
    </span>
    <span v-else class="pointer-events-none relative min-w-0 flex-1">
      <span
        class="block break-words text-[15px] leading-snug"
        :class="[settled ? 'text-ink-muted2' : 'text-ink-900', { 'line-through': state === 'noshow', 'blur-sm select-none': privacyMode }]"
        data-cy="worklist-name"
      >{{ name }} <PatientsSampleMark :patient-id="visit.patient_id" class="relative -top-px ml-0.5" /></span>
      <span class="mt-0.5 block truncate text-[12.5px] text-ink-muted2">{{ typeName }}<template v-if="listing"> · <span data-cy="worklist-listing">{{ listing }}</span></template></span>
      <span v-if="noteLine" class="mt-0.5 block max-w-[440px] truncate text-[12.5px] text-ink-faint" :class="{ 'blur-sm select-none': privacyMode }" data-cy="worklist-note">{{ noteLine }}</span>
    </span>

    <span class="relative flex shrink-0 items-center gap-2.5 text-ink-600">
      <span v-if="redFlags" class="inline-flex" :title="flagTitle" data-cy="worklist-red-flags">
        <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" role="img" :aria-label="flagTitle"><path d="M4 14V2.5M4 3h7.5l-1.5 2.75L11.5 8.5H4" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </span>
      <span v-if="formsPending > 0" class="inline-flex items-center gap-1.5 text-[12.5px]" :title="pendingFormsLabel(formsPending, t)" data-cy="worklist-forms">
        <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" role="img" :aria-label="pendingFormsLabel(formsPending, t)"><rect x="3.5" y="3" width="9" height="11" rx="1.5" /><path d="M6 3V2h4v1M6 7h4M6 10h2.5" stroke-linecap="round" /></svg>
        <span v-if="!dense">{{ pendingFormsLabel(formsPending, t) }}</span>
      </span>
      <PractitionerNoShowRiskPill v-if="!dense && visit.status === 'booked' && !visit.checked_in_at" :risk="risk" plain />
      <span v-if="renewal && !settled" class="inline-flex items-center gap-1.5 text-[12.5px]" :title="t('The care plan is ending: review it at this visit', 'El plan de tratamiento se acaba: revísalo en esta visita')" data-cy="worklist-renewal">
        <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.55M13 2.5V5h-2.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
        <span v-if="!dense">{{ t('Review', 'Revisión') }}</span>
      </span>

      <!-- Arrival, only where the clinic marks it. Marked: a light grey
      circle with a dark tick, and the time; pressed again it is undone. -->
      <template v-if="marksArrival && visit.status === 'booked' && canAct">
        <button
          v-if="visit.checked_in_at"
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-ctl px-1.5 text-[12.5px] text-ink-700 hover:bg-surface-subtle2 touch:h-10"
          :title="`${arrivedLabel} · ${t('Undo', 'Deshacer')}`"
          :aria-label="`${arrivedLabel} · ${t('Undo', 'Deshacer')}`"
          data-cy="myday-row-arrived"
          @click="emit('arrived')"
        >
          <span class="flex h-5 w-5 items-center justify-center rounded-full bg-surface-subtle2 text-ink-900">
            <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2.5 6.2l2.4 2.4 4.6-5.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </span>
          <span class="tabular-nums">{{ hhmm(visit.checked_in_at) }}</span>
        </button>
        <button
          v-else
          type="button"
          class="inline-flex items-center rounded-ctl border border-line-control px-2.5 text-ink-700 hover:bg-surface-subtle2"
          :class="dense ? 'h-7 text-[12.5px] opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100 touch:h-10' : 'h-8 text-[13px] touch:h-10'"
          data-cy="myday-row-arrive"
          @click="emit('arrived')"
        >{{ t('Arrived', 'Ha llegado') }}</button>
      </template>
      <span v-if="dense && stateLabel" class="min-w-[56px] text-right text-[12px] text-ink-muted2">{{ stateLabel }}</span>

      <button
        type="button"
        data-cy="practitioner-open-appointment"
        class="flex h-8 w-8 items-center justify-center rounded-ctl text-ink-600 opacity-0 hover:bg-surface-subtle2 focus-visible:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100 touch:h-10 touch:w-10"
        :class="{ 'animate-pulse opacity-100': opening }"
        :aria-busy="opening || undefined"
        :title="t('Appointment details', 'Detalles de la cita')"
        :aria-label="t('Appointment details', 'Detalles de la cita')"
        @click="emit('details')"
      >
        <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" stroke-linecap="round" /></svg>
      </button>
    </span>
  </li>
</template>
