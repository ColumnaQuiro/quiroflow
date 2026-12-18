<script setup lang="ts">
// The agenda's gear (design E5): the app's half of the web calendar's settings.
//
// "Tu vista" is this phone's own (utils/calendarView, the same key and shape
// the web keeps in a browser): how big a visit is drawn and how strongly it
// wears its type's colour (Suave / Intenso, as on the web; 18 Dec 2026), with a live preview
// through the grid's own block; which flags a visit carries (one fixed list,
// since the simpler gear of 6 Dec 2026); and how the agenda behaves -- the
// view it opens on, whose diary, the working week and visits at the same time
// in rows; and «Qué citas se ven» (no-shows, back in the gear on 14 Dec, and
// processed visits from 15 Dec, as on the web). The practitioner's initial is
// the last thing a visit shows, in that list, as on the web since 15 Dec. Privacy mode and the filter (the day's counters) are the agenda
// bar's own buttons, as on the web. The now line is always on, and every counter of the
// day is shown, as on the web.
//
// "De la clínica" is shared with the web and with everyone in the clinic:
// whether the desk marks the arrival and how the cash is closed. Offered to
// whoever may change it (the Settings page permission it belongs to; the
// database's guard refuses the write otherwise), as its own page.
import { CALENDAR_FLOW_STEPS, type CalendarFlowStep } from '../../composables/useCalendarClinicSettings'
import { applyCalendarAvisos, CALENDAR_AVISOS, type CalendarAviso, type CalendarColor, type CalendarSize, type CalendarViewPrefs } from '../../utils/calendarView'
import { CALENDAR_PALETTE } from '../../utils/calendarPalette'
import type { FlagIconKind } from '../../components/calendar/FlagIcon.vue'
import type { StageFilter } from '../../utils/appointmentStage'
import type { BlockView } from '../../components/calendar/AppointmentBlock.vue'

type AgendaView = 'day' | 'three' | 'week'
const props = defineProps<{
  view: CalendarViewPrefs
  accountId: string | null
  canSteps: boolean
  canCash: boolean
  rowsMode: boolean
  /** The day in a column per room; null when the clinic has no rooms to split by. */
  roomColumns?: boolean | null
  workWeek: boolean
  hideNoShows: boolean
  hideProcessed: boolean
  startView: AgendaView
  viewOptions: AgendaView[]
  /** Whose diary is open; null when this person sees only their own. */
  who: string | null
  whoOptions: { value: string; label: string }[]
  /** The day's counters the agenda shows, by the web's key. */
  counters: { key: StageFilter; label: string }[]
}>()
const emit = defineEmits<{
  'update:view': [patch: Partial<CalendarViewPrefs>]
  'update:rowsMode': [on: boolean]
  'update:roomColumns': [on: boolean]
  'update:workWeek': [on: boolean]
  'update:hideNoShows': [on: boolean]
  'update:hideProcessed': [on: boolean]
  'update:startView': [view: AgendaView]
  'update:who': [who: string]
  close: []
}>()
const t = useT()

const page = ref<'view' | 'counters' | 'clinic'>('view')
const set = (patch: Partial<CalendarViewPrefs>) => emit('update:view', patch)

// -- Size, with the grid's own block drawing two invented visits ----------------
const sizes = computed<{ key: CalendarSize; label: string; note: string }[]>(() => [
  { key: 'compact', label: t('Compact', 'Compacta'), note: t('Just the name, with the flags as coloured stripes. Most of the day fits.', 'Solo el nombre y los avisos como rayas de color. Cabe casi todo el día.') },
  { key: 'normal', label: t('Normal', 'Normal'), note: t('Name and flags on top, time and type underneath. The rest in +N.', 'Nombre y avisos arriba, hora y tipo abajo. Lo demás en +N.') },
])
// Suave / Intenso, as on the web (11 Dec 2026): how strongly a visit wears its
// type's colour. The agenda already draws whichever is stored; this is the
// phone's way to choose it.
const colors = computed<{ key: CalendarColor; label: string }[]>(() => [
  { key: 'soft', label: t('Soft', 'Suave') },
  { key: 'solid', label: t('Strong', 'Intenso') },
])
const PREVIEW_HEIGHT: Record<CalendarSize, number> = { compact: 30, normal: 46 }
const samples = computed<BlockView[]>(() => [
  {
    id: 'preview-1',
    name: 'Lucía Ferrer',
    shortName: 'L. Ferrer',
    firstName: 'Lucía',
    lastName: 'Ferrer',
    stage: 'confirmed',
    arrivedAt: null,
    timeLabel: '11:20',
    typeName: t('Adjustment', 'Ajuste'),
    typeColor: CALENDAR_PALETTE[0]!.hex,
    practitionerName: 'Martín',
    owesCents: 3000,
    bono: null,
    hasNote: false,
    pendingForms: 1,
    redFlags: null,
    movedCount: 0,
    noNext: true,
  },
  {
    id: 'preview-2',
    name: 'Clara Pons',
    shortName: 'C. Pons',
    firstName: 'Clara',
    lastName: 'Pons',
    stage: 'arrived',
    arrivedAt: '11:38',
    timeLabel: '11:40',
    typeName: t('Review', 'Revisión'),
    typeColor: CALENDAR_PALETTE[3]!.hex,
    practitionerName: 'Martín',
    owesCents: 0,
    bono: null,
    hasNote: false,
    pendingForms: 0,
    redFlags: t('Sample', 'Ejemplo'),
    movedCount: 0,
    noNext: false,
  },
])
const previews = computed(() => samples.value.map((v) => applyCalendarAvisos(v, props.view)))

// -- The flags: one fixed list, each with its icon and switch --------------------
const avisoLabel = computed<Record<CalendarAviso, string>>(() => ({
  pending: t('Not confirmed', 'Sin confirmar'),
  resched: t('Wants to move', 'Quiere cambiar'),
  owes: t('Owes money', 'Debe dinero'),
  redFlag: t('Red flag', 'Bandera roja'),
  forms: t('Forms not completed', 'Formularios pendientes'),
  noNext: t('No next visit booked', 'Sin próxima cita'),
  birthday: t('Birthday', 'Cumpleaños'),
  note: t('Appointment note', 'Nota de la cita'),
}))
const avisos = computed(() => CALENDAR_AVISOS.map((k) => ({ key: k, icon: k as FlagIconKind, label: avisoLabel.value[k], on: props.view.avisos[k] })))
function toggleAviso(k: CalendarAviso) {
  set({ avisos: { ...props.view.avisos, [k]: !props.view.avisos[k] } })
}

// -- Calendario · tu vista ---------------------------------------------------------
const viewLabel = (v: AgendaView) => (v === 'day' ? t('Day', 'Día') : v === 'three' ? t('3 days', '3 días') : t('Week', 'Semana'))
const whoLabel = computed(() => props.whoOptions.find((o) => o.value === props.who)?.label ?? '')

// -- De la clínica ---------------------------------------------------------------------
const { settings, ensure, save } = useCalendarClinicSettings(computed(() => props.accountId))
onMounted(() => void ensure(true))
const steps = computed<{ key: CalendarFlowStep; label: string }[]>(() => [
  { key: 'arrived', label: t('Mark arrival', 'Marcar la llegada') },
  { key: 'withp', label: t('Mark "In session"', 'Marcar «En consulta»') },
])
const saving = ref(false)
const error = ref('')
async function apply(patch: Parameters<typeof save>[0]) {
  if (saving.value) return
  saving.value = true
  error.value = ''
  const err = await save(patch)
  saving.value = false
  if (err) error.value = t(`Not saved: ${err}`, `No se ha guardado: ${err}`)
}
function toggleStep(step: CalendarFlowStep) {
  const on = settings.value.flowSteps.includes(step)
  void apply({ flowSteps: CALENDAR_FLOW_STEPS.filter((s) => (s === step ? !on : settings.value.flowSteps.includes(s))) })
}
const title = computed(() => (page.value === 'clinic' ? t('Clinic settings', 'De la clínica') : page.value === 'counters' ? t("The day's counters", 'Contadores del día') : t('Calendar settings', 'Ajustes del calendario')))
const row = 'flex min-h-12 w-full items-center gap-2.5 border-b border-line-row px-4 text-left text-[14.5px] text-ink-900'
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="agenda-settings-sheet" v-backdrop-close="() => emit('close')">
    <div
      v-sheet-drag="() => emit('close')"
      class="flex max-h-[calc(100%-24px)] w-full flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-popover md:max-h-[88%] md:max-w-[460px] md:rounded-[18px]"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
    >
      <div class="mx-auto mb-1 mt-2 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <div class="flex shrink-0 items-center gap-2 border-b border-line px-4 pb-2.5 pt-1">
        <button v-if="page !== 'view'" type="button" class="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-900" :aria-label="t('Back', 'Atrás')" data-cy="agenda-settings-back" @click="page = 'view'">
          <AppChevron dir="left" :size="20" />
        </button>
        <div class="min-w-0 flex-1">
          <p class="text-[19px] font-semibold text-ink-900">{{ title }}</p>
          <p v-if="page === 'view'" class="text-[12.5px] leading-snug text-ink-muted">{{ t('Your view is yours alone. Clinic settings change it for everyone.', 'Tu vista la ves solo tú. Lo de la clínica cambia para todos.') }}</p>
          <p v-else-if="page === 'clinic'" class="text-[12.5px] leading-snug text-ink-muted">{{ t('These change the calendar for everyone in the clinic.', 'Esto cambia el calendario para toda la clínica.') }}</p>
        </div>
        <button type="button" class="h-11 shrink-0 rounded-ctl bg-brand px-4 text-[14px] font-normal text-brand-on" data-cy="agenda-settings-done" @click="emit('close')">{{ t('Done', 'Hecho') }}</button>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto" style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)">
        <!-- ===== Tu vista ===== -->
        <template v-if="page === 'view'">
          <p class="px-4 pb-2 pt-4 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Visit size · your view', 'Tamaño de las citas · tu vista') }}</p>
          <div class="px-4">
            <div role="group" :aria-label="t('Visit size', 'Tamaño de las citas')" class="grid grid-cols-3 gap-1 rounded-ctl bg-chip-bg p-[3px]">
              <button
                v-for="s in sizes"
                :key="s.key"
                type="button"
                class="h-10 rounded-ctlSm text-[14px] font-normal"
                :class="view.size === s.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted'"
                :aria-pressed="view.size === s.key"
                :data-cy="`agenda-size-${s.key}`"
                @click="set({ size: s.key })"
              >
                {{ s.label }}
              </button>
            </div>
          </div>
          <p class="px-4 pb-2 pt-4 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Visit colour', 'Color de las citas') }}</p>
          <div class="px-4">
            <div role="group" :aria-label="t('Visit colour', 'Color de las citas')" class="grid grid-cols-3 gap-1 rounded-ctl bg-chip-bg p-[3px]" data-cy="agenda-color">
              <button
                v-for="c in colors"
                :key="c.key"
                type="button"
                class="h-10 rounded-ctlSm text-[14px] font-normal"
                :class="view.color === c.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted'"
                :aria-pressed="view.color === c.key"
                :data-cy="`agenda-color-${c.key}`"
                @click="set({ color: c.key })"
              >
                {{ c.label }}
              </button>
            </div>
          </div>
          <!-- The grid's own block, with invented patients: what it draws is exactly what the agenda will. -->
          <div class="mx-4 mt-2.5 flex flex-col gap-2 rounded-card bg-surface-subtle p-2.5" data-cy="agenda-settings-preview">
            <div class="flex gap-2" aria-hidden="true">
              <div v-for="v in previews" :key="v.id" class="min-w-0 flex-1" :style="{ height: `${PREVIEW_HEIGHT[view.size]}px` }">
                <CalendarAppointmentBlock :view="v" density="day" :height="PREVIEW_HEIGHT[view.size]" :size="view.size" :color="view.color" />
              </div>
            </div>
            <p class="text-[12px] leading-snug text-ink-muted">{{ sizes.find((s) => s.key === view.size)?.note }}</p>
          </div>

          <!-- What a visit shows: one list, each flag with its icon and switch. -->
          <p class="px-4 pb-1.5 pt-5 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('What a visit shows', 'Qué se ve en la cita') }}</p>
          <ul data-cy="agenda-avisos">
            <li v-for="a in avisos" :key="a.key">
              <button type="button" role="switch" :aria-checked="a.on" :class="row" :data-cy="`agenda-aviso-${a.key}`" @click="toggleAviso(a.key)">
                <span class="flex w-6 shrink-0 justify-center text-ink-700"><CalendarFlagIcon :kind="a.icon" :size="18" /></span>
                <span class="flex-1">{{ a.label }}</span>
                <AppToggleKnob :on="a.on" />
              </button>
            </li>
            <li>
              <button type="button" role="switch" :aria-checked="view.practitionerBadge" :class="row" data-cy="agenda-settings-practitioner-badge" @click="set({ practitionerBadge: !view.practitionerBadge })">
                <!-- The initial in its ring, as the block draws it. -->
                <span class="flex w-6 shrink-0 justify-center text-ink-700" aria-hidden="true"><span class="flex h-[17px] w-[17px] items-center justify-center rounded-full border-[1.25px] border-current text-[9.5px] font-semibold leading-none">M</span></span>
                <span class="flex-1">{{ t('Practitioner initial on the visit', 'Inicial del profesional en la cita') }}</span>
                <AppToggleKnob :on="view.practitionerBadge" />
              </button>
            </li>
          </ul>

          <!-- Qué citas se ven -->
          <p class="px-4 pb-1.5 pt-5 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Which visits show', 'Qué citas se ven') }}</p>
          <button type="button" role="switch" :aria-checked="!hideNoShows" :class="row" data-cy="agenda-settings-show-noshows" @click="emit('update:hideNoShows', !hideNoShows)">
            <span class="flex-1">{{ t('No-shows', 'No vino') }}</span>
            <AppToggleKnob :on="!hideNoShows" />
          </button>
          <button type="button" role="switch" :aria-checked="!hideProcessed" :class="row" data-cy="agenda-settings-show-processed" @click="emit('update:hideProcessed', !hideProcessed)">
            <span class="flex-1">{{ t('Processed', 'Procesadas') }}</span>
            <AppToggleKnob :on="!hideProcessed" />
          </button>

          <!-- Calendario · tu vista -->
          <p class="px-4 pb-1.5 pt-5 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Calendar · your view', 'Calendario · tu vista') }}</p>
          <label :class="row" class="relative">
            <span class="flex-1">{{ t('View on opening', 'Vista al abrir') }}</span>
            <span class="text-[13px] text-ink-muted">{{ viewLabel(startView) }} ›</span>
            <select :value="startView" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" :aria-label="t('View on opening', 'Vista al abrir')" data-cy="agenda-settings-start-view" @change="emit('update:startView', ($event.target as HTMLSelectElement).value as AgendaView)">
              <option v-for="v in viewOptions" :key="v" :value="v">{{ viewLabel(v) }}</option>
            </select>
          </label>
          <label v-if="who !== null && whoOptions.length" :class="row" class="relative">
            <span class="flex-1">{{ t('Showing', 'Ver a') }}</span>
            <span class="max-w-[55%] truncate text-[13px] text-ink-muted">{{ whoLabel }} ›</span>
            <select :value="who" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" :aria-label="t('Showing', 'Ver a')" data-cy="agenda-settings-who" @change="emit('update:who', ($event.target as HTMLSelectElement).value)">
              <option v-for="o in whoOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </label>
          <button type="button" role="switch" :aria-checked="workWeek" :class="row" data-cy="agenda-settings-workweek" @click="emit('update:workWeek', !workWeek)">
            <span class="flex-1">{{ t('Working week only', 'Semana laboral (lun–vie)') }}</span>
            <AppToggleKnob :on="workWeek" />
          </button>
          <button type="button" role="switch" :aria-checked="rowsMode" :class="row" data-cy="agenda-stack-rows" @click="emit('update:rowsMode', !rowsMode)">
            <span class="flex-1">{{ t('Visits at the same time one under the other', 'Citas a la misma hora, en filas') }}</span>
            <AppToggleKnob :on="rowsMode" />
          </button>
          <button v-if="roomColumns !== null && roomColumns !== undefined" type="button" role="switch" :aria-checked="roomColumns" :class="row" data-cy="agenda-settings-rooms" @click="emit('update:roomColumns', !roomColumns)">
            <span class="min-w-0 flex-1">
              <span class="block">{{ t('A column per room', 'Una columna por sala') }}</span>
              <span class="block text-[12px] leading-snug text-ink-muted">{{ t('On the day, when most visits have a room and the rooms fit across', 'En el día, si la mayoría de citas tiene sala y caben las salas') }}</span>
            </span>
            <AppToggleKnob :on="roomColumns" />
          </button>

          <button v-if="canSteps || canCash" type="button" class="mx-3 mt-3.5 flex min-h-14 w-[calc(100%-1.5rem)] items-center gap-3 rounded-card bg-surface-subtle px-3.5 py-2.5 text-left" data-cy="agenda-settings-clinic" @click="page = 'clinic'">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-muted" aria-hidden="true"><path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6" /></svg>
            <span class="min-w-0 flex-1">
              <span class="block text-[14.5px] font-normal text-ink-900">{{ t('Clinic settings', 'De la clínica') }}</span>
              <span class="block text-[12.5px] text-ink-muted">{{ t('Marking arrivals, closing the cash · for everyone', 'Marcar la llegada, cierre de caja · para todos') }}</span>
            </span>
            <AppChevron :size="14" class="shrink-0 text-ink-muted" />
          </button>
        </template>

        <!-- ===== De la clínica ===== -->
        <template v-else>
          <p class="px-4 pb-1.5 pt-4 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('The visit', 'La visita') }}</p>
          <button
            v-for="s in steps"
            :key="s.key"
            type="button"
            role="switch"
            :aria-checked="settings.flowSteps.includes(s.key)"
            :disabled="!canSteps || saving"
            :class="row"
            class="disabled:opacity-60"
            :data-cy="`agenda-step-${s.key}`"
            @click="toggleStep(s.key)"
          >
            <span class="flex-1">{{ s.label }}</span>
            <AppToggleKnob :on="settings.flowSteps.includes(s.key)" />
          </button>
          <p class="px-4 pt-2 text-[12px] leading-snug text-ink-muted">{{ t('Charging is always there, and charging a visit marks that the patient came.', 'Cobrar está siempre, y cobrar una visita ya marca que el paciente vino.') }}</p>

          <p class="px-4 pb-1.5 pt-5 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Closing the cash', 'Cierre de caja') }}</p>
          <button type="button" role="switch" :aria-checked="settings.requiresProcessed" :disabled="!canCash || saving" :class="row" class="disabled:opacity-60" data-cy="agenda-cash-requires-processed" @click="apply({ requiresProcessed: !settings.requiresProcessed })">
            <span class="flex-1">{{ t('Do not close with visits left unprocessed', 'No dejar cerrar con visitas sin procesar') }}</span>
            <AppToggleKnob :on="settings.requiresProcessed" />
          </button>
          <button type="button" role="switch" :aria-checked="settings.countCash" :disabled="!canCash || saving" :class="row" class="disabled:opacity-60" data-cy="agenda-cash-count" @click="apply({ countCash: !settings.countCash })">
            <span class="flex-1">{{ t('Count the cash when closing', 'Cuadrar el efectivo al cerrar') }}</span>
            <AppToggleKnob :on="settings.countCash" />
          </button>
          <p class="px-4 pt-2 text-[12px] leading-snug text-ink-muted">{{ t("Only today's cash is counted, never the change already in the drawer.", 'Solo se cuenta el efectivo de hoy, nunca el cambio que ya estaba en el cajón.') }}</p>
          <p v-if="error" role="alert" class="px-4 pt-2 text-[13px] text-danger-text">{{ error }}</p>
        </template>
      </div>
    </div>
  </div>
</template>
