<script setup lang="ts">
import { formatEur, formatTime } from '~/utils/billing'
import type { BlockView } from '~/components/calendar/AppointmentBlock.vue'
import type { StageFacts } from '~/composables/useAppointmentStage'
import { pendingFormsLabel } from '~/utils/appointmentStage'

// What a glance at a visit needs, and nothing to do: the card is read-only.
// It used to carry a note field, a sticky-note textarea, and Check in /
// Reschedule / Open chart buttons, which made it a second, smaller
// appointment screen that vanished the moment the pointer drifted off it --
// with a half-typed note in it. Every action now lives in the panel a click
// (or Enter) opens, and this card tells you what that panel will say.
//
// The pointer can move on to the card and it stays (pages/calendar.vue,
// onHoverCardEnter): a long one scrolls, and a click on it opens the panel.
//
// Order, as on the canvas: who, when, where the patient is, money, this
// visit's bono, the notes, and how to open it. Two notes, labelled apart: the
// one written on this appointment ("bring the MRI") and the patient's sticky
// note, which follows them to every visit. The appointment's was only in the
// panel, so a reminder left on a visit went unseen until someone opened it. Keyboard focus
// on a block shows the same card; touch screens get none, and a tap opens
// the panel, whose header repeats all of it.

interface HoverAppointment extends StageFacts {
  id: string
  patient_id: string
  starts_at: string
  ends_at: string
  /** The appointment's own note (appointments.note). */
  note?: string | null
  patients: { first_name: string; last_name: string | null; sticky_note: string | null; photo_storage_path?: string | null } | null
  appointment_types: { name: string } | null
  appointment_type_id?: string | null
  team_members: { full_name: string } | null
}

const props = defineProps<{
  appointment: HoverAppointment
  view: BlockView
  roomName?: string | null
  /** This visit's price, for "nothing owed · 45 € at checkout". */
  priceCents?: number | null
  /** The visit has already been paid for or drawn from a bono. */
  paid?: boolean
}>()

const t = useT()
const { formatShortDate } = useDates()
const typeNotes = useAppointmentTypeNotes()
onMounted(() => typeNotes.load())
const { can } = usePermission()
const { stageLine } = useStageLabels()
const { facts } = useAppointmentFacts(() => props.appointment)
const { availableCents, activePackages } = usePatientFinancialSummary(() => props.appointment.patient_id)
// The one bono this visit names, when it is someone else's shared with the
// patient (a family bono): whose it is. The calendar's own range read counts
// shared bonos but carries no owner, and this summary is already loaded for
// the money line above, so it answers. Matched by name among the patient's
// live bonos; a name that belongs to one of their own as well is theirs.
const sharedBonoOwner = computed(() => {
  const bono = props.view.bono
  if (!bono || bono.choices > 1) return null
  const same = activePackages.value.filter((p) => p.package_name === bono.packageName)
  if (same.length === 0 || same.some((p) => !p.shared)) return null
  return same[0]!.ownerName ?? null
})

const appointmentNote = computed(() => props.appointment.note?.trim() || '')
const patientNote = computed(() => props.appointment.patients?.sticky_note?.trim() || '')
const inBuilding = computed(() => ['arrived', 'withp', 'checkout'].includes(props.view.stage))
const visitsLine = computed(() => {
  const f = facts.value
  if (!f) return ''
  const visits = t(`${f.visits} ${f.visits === 1 ? 'visit' : 'visits'}`, `${f.visits} ${f.visits === 1 ? 'visita' : 'visitas'}`)
  const next = f.nextVisitAt
    ? t(`next ${formatShortDate(f.nextVisitAt)} ${formatTime(f.nextVisitAt)}`, `próxima ${formatShortDate(f.nextVisitAt)} ${formatTime(f.nextVisitAt)}`)
    : t('no next visit', 'sin próxima cita')
  return `${visits} · ${next}`
})
const line = computed(() => stageLine(props.appointment, props.view.stage))
const lastMove = computed(() => facts.value?.reschedules[0] ?? null)
const unpaidDates = computed(() => (facts.value?.unpaid ?? []).map((u) => formatShortDate(u.at)).join(', '))
const unpaidCount = computed(() => facts.value?.unpaid.length ?? 0)

// The stage swatch: the same shape the block's border takes.
const swatchClass = computed(() => {
  switch (props.view.stage) {
    case 'pending':
    case 'online':
    case 'resched':
      return 'h-2 w-2.5 rounded-[2px] border-[1.5px] border-dashed border-warning-accent'
    case 'arrived':
      return 'h-2 w-2 rounded-full bg-success-accent'
    case 'withp':
      return 'h-2 w-2 rounded-full bg-info-accent'
    case 'checkout':
      return 'h-2 w-2 rounded-full bg-warning-accent'
    default:
      return 'h-2 w-2 rounded-full bg-ink-faint3'
  }
})
const lineClass = computed(() => {
  switch (props.view.stage) {
    case 'pending':
    case 'online':
    case 'resched':
    case 'checkout':
      return 'text-warning-text'
    case 'arrived':
      return 'text-success-text'
    case 'withp':
      return 'text-info-text'
    default:
      return 'text-ink-900'
  }
})
</script>

<template>
  <div role="tooltip" data-cy="appt-hover" class="hovercard-pop flex max-h-[calc(100vh-16px)] w-[296px] flex-col overflow-y-auto overflow-x-hidden overscroll-contain rounded-card border border-line-control bg-surface shadow-popover">
    <div class="flex items-center gap-2.5 px-3.5 pb-3 pt-3.5">
      <PatientsAvatar
        :first-name="appointment.patients?.first_name"
        :last-name="appointment.patients?.last_name"
        :photo-path="appointment.patients?.photo_storage_path"
        :size="44"
        :tone="inBuilding ? 'brand' : 'muted'"
      />
      <div class="flex min-w-0 flex-col gap-px">
        <span class="truncate text-[15px] font-semibold text-ink-900">{{ view.name }}</span>
        <span class="truncate text-[12px] text-ink-muted" data-cy="appt-hover-visits">{{ visitsLine || '\u00A0' }}</span>
      </div>
    </div>

    <div class="px-3.5 pb-3 text-[12.5px] leading-normal text-ink-700">
      <div><strong class="tabular-nums font-normal">{{ formatTime(appointment.starts_at) }}–{{ formatTime(appointment.ends_at) }}</strong><template v-if="appointment.appointment_types"> · {{ appointment.appointment_types.name }}</template></div>
      <div class="text-ink-muted">{{ appointment.team_members?.full_name ?? t('No practitioner', 'Sin profesional') }} · {{ roomName ?? t('No room', 'Sin sala') }}</div>
    </div>

    <div class="flex flex-col border-t border-line-divider">
      <div class="flex items-start gap-2 px-3.5 py-2.5 text-[12.5px]" data-cy="appt-hover-stage">
        <span class="mt-[5px] shrink-0" :class="swatchClass" aria-hidden="true" />
        <span class="flex flex-col gap-px">
          <strong :class="lineClass">{{ line.title }}</strong>
          <span v-if="line.sub" class="text-ink-muted">{{ line.sub }}</span>
        </span>
      </div>

      <div v-if="view.pendingForms > 0" class="flex items-start gap-2 border-t border-line-divider px-3.5 py-2.5 text-[12.5px]" data-cy="appt-hover-forms">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="mt-[3px] shrink-0 text-warning-text" aria-hidden="true"><path d="M9 4h6v3H9z" /><path d="M9 5.5H6v15h12v-15h-3" /><path d="M12 11v3.5M12 17.5h.01" /></svg>
        <span class="flex flex-col gap-px">
          <strong class="text-warning-text">{{ pendingFormsLabel(view.pendingForms, t) }}</strong>
          <span class="text-ink-muted">{{ t('Sent and still awaiting the patient', 'Enviado y aún pendiente del paciente') }}</span>
        </span>
      </div>

      <!-- The appointment type's note for the team (Settings > Appointment types). -->
      <div v-if="typeNotes.noteFor(appointment.appointment_type_id)" class="flex items-start gap-2 border-t border-line-divider px-3.5 py-2.5 text-[12.5px]" data-cy="appt-hover-type-note">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="mt-[3px] shrink-0 text-warning-text" aria-hidden="true"><path d="M5 4h10l4 4v12H5z" /><path d="M9 12h6M9 16h4" /></svg>
        <span class="flex flex-col gap-px">
          <strong class="text-warning-text">{{ t('For the team', 'Para el equipo') }}</strong>
          <span class="whitespace-pre-line text-ink-700">{{ typeNotes.noteFor(appointment.appointment_type_id) }}</span>
        </span>
      </div>

      <!-- Red flags and tags. The flags' text is clinical, so only a role
           with visit notes reads it; everyone sees that there are some. -->
      <div v-if="view.redFlags || view.tags?.length" class="flex flex-col gap-1.5 border-t border-line-divider px-3.5 py-2.5 text-[12.5px]" data-cy="appt-hover-patient-alerts">
        <div v-if="view.redFlags" class="flex items-start gap-2" data-cy="appt-hover-red-flags">
          <CalendarRedFlagIcon class="mt-[3px] shrink-0 text-danger-text" :label="t('Red flags', 'Señales rojas')" />
          <span class="flex min-w-0 flex-col gap-px">
            <strong class="text-danger-text">{{ t('Red flags', 'Señales rojas') }}</strong>
            <span v-if="can('visit_notes_access')" class="whitespace-pre-line text-ink-700">{{ view.redFlags }}</span>
            <span v-else class="text-ink-muted">{{ t('On the clinical record', 'En la ficha clínica') }}</span>
          </span>
        </div>
        <div v-if="view.tags?.length" class="flex flex-wrap gap-1" data-cy="appt-hover-tags">
          <span v-for="tag in view.tags" :key="tag" class="rounded-pill border border-line bg-chip-bg px-2 py-px text-[11.5px] font-normal text-ink-700">{{ tag }}</span>
        </div>
      </div>

      <div v-if="lastMove" class="flex items-start gap-2 border-t border-line-divider px-3.5 py-2.5 text-[12.5px]" data-cy="appt-hover-moved">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="mt-[3px] shrink-0 text-ink-muted" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></svg>
        <span class="flex flex-col gap-px">
          <strong class="text-ink-900">{{ t(`Moved ${facts!.reschedules.length} ${facts!.reschedules.length === 1 ? 'time' : 'times'}`, `Movida ${facts!.reschedules.length} ${facts!.reschedules.length === 1 ? 'vez' : 'veces'}`) }}</strong>
          <span class="text-ink-muted">{{ t(`Last: from ${formatShortDate(lastMove.from)} ${formatTime(lastMove.from)} to ${formatShortDate(lastMove.to)} ${formatTime(lastMove.to)}`, `Última: del ${formatShortDate(lastMove.from)} ${formatTime(lastMove.from)} al ${formatShortDate(lastMove.to)} ${formatTime(lastMove.to)}`) }}</span>
        </span>
      </div>

      <!-- Money: the patient's balance, and the visits it is made of. -->
      <div v-if="view.owesCents > 0" class="flex items-start gap-2 border-y border-danger-border bg-danger-bg px-3.5 py-2.5 text-[12.5px]" data-cy="appt-hover-owes">
        <span class="mt-[5px] h-2 w-2 shrink-0 rounded-full bg-danger-text" aria-hidden="true" />
        <span class="flex flex-col gap-px">
          <strong class="text-danger-text">{{ t(`Owes ${formatEur(view.owesCents)}`, `Debe ${formatEur(view.owesCents)}`) }}</strong>
          <span v-if="unpaidCount > 0" class="text-ink-500">{{ t(`${unpaidCount} unpaid ${unpaidCount === 1 ? 'visit' : 'visits'} · ${unpaidDates}`, `${unpaidCount} ${unpaidCount === 1 ? 'visita' : 'visitas'} sin cobrar · ${unpaidDates}`) }}</span>
        </span>
      </div>
      <div v-else class="flex items-center gap-2 border-t border-line-divider px-3.5 py-2.5 text-[12.5px] text-ink-muted" data-cy="appt-hover-owes">
        <span class="h-2 w-2 shrink-0 rounded-full bg-ink-faint3" aria-hidden="true" />
        <template v-if="availableCents > 0"><span class="font-normal text-success-text">{{ t(`${formatEur(availableCents)} available`, `${formatEur(availableCents)} disponible`) }}</span></template>
        <template v-else>{{ t('Nothing owed', 'Sin saldo pendiente') }}</template><template v-if="!paid && !view.bono && priceCents"> · {{ t(`${formatEur(priceCents)} at checkout`, `${formatEur(priceCents)} al cobrar`) }}</template>
      </div>

      <div v-if="view.bono" class="flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-[12.5px]" :class="view.owesCents > 0 ? '' : 'border-t border-line-divider'" data-cy="appt-hover-bono">
        <span class="h-2 w-2 shrink-0 rounded-[2px] bg-brand" aria-hidden="true" />
        <!-- Two or more live bonos: which one pays is chosen at checkout, so none is named here. -->
        <span v-if="view.bono.choices > 1" class="text-ink-700">{{ t('This visit:', 'Esta visita:') }} <strong>{{ t(`${view.bono.choices} bonos`, `${view.bono.choices} bonos`) }}</strong><span class="text-ink-muted"> · {{ t('choose which one at checkout', 'elige cuál al cobrar') }}</span></span>
        <span v-else class="text-ink-700">{{ t('This visit:', 'Esta visita:') }} <strong>{{ view.bono.packageName }}</strong><span class="text-ink-muted"> · {{ t(`${view.bono.remaining} left`, `quedan ${view.bono.remaining}`) }}</span></span>
        <!-- The block no longer turns the bono amber on its last session (6 Dec 2026): it says so here. -->
        <UiPill v-if="view.bono.choices <= 1 && view.bono.remaining <= 1" tone="warning" data-cy="appt-hover-bono-last">{{ view.bono.remaining <= 0 ? t('No sessions left', 'Sin sesiones') : t('Last session', 'Última sesión') }}</UiPill>
        <UiPill v-if="sharedBonoOwner" tone="info" data-cy="appt-hover-bono-shared">{{ t(`Shared by ${sharedBonoOwner}`, `Compartido por ${sharedBonoOwner}`) }}</UiPill>
      </div>
    </div>

    <div v-if="appointmentNote || patientNote" class="mx-2.5 mb-2.5 mt-1 flex flex-col gap-2 rounded-ctl border border-warning-border bg-warning-bg px-3 py-2.5 text-[12.5px] leading-[1.45] text-ink-700" data-cy="appt-hover-notes">
      <div v-if="appointmentNote" data-cy="appt-hover-appt-note">
        <div class="mb-0.5 text-[11px] font-semibold uppercase text-warning-text">{{ t('Appointment note', 'Nota de la cita') }}</div>
        <p class="whitespace-pre-line break-words">{{ appointmentNote }}</p>
      </div>
      <div v-if="patientNote" :class="appointmentNote ? 'border-t border-warning-border pt-2' : ''" data-cy="appt-hover-note">
        <div class="mb-0.5 text-[11px] font-semibold uppercase text-warning-text">{{ t('Patient note', 'Nota del paciente') }}</div>
        <p class="whitespace-pre-line break-words">{{ patientNote }}</p>
      </div>
    </div>

    <div class="flex items-center gap-1.5 border-t border-line-divider px-3.5 py-2 text-[11.5px] text-ink-muted">
      {{ t('Click or', 'Clic o') }}
      <kbd class="rounded border border-line-control bg-surface-subtle px-[5px] py-px font-mono text-[11px]">{{ t('Enter', 'Intro') }}</kbd>
      {{ t('to open the appointment', 'para abrir la cita') }}
    </div>
  </div>
</template>

<style scoped>
.hovercard-pop {
  animation: hovercard-in 120ms ease-out;
}
@keyframes hovercard-in {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
