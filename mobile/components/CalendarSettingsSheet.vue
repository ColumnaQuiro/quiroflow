<script setup lang="ts">
// The agenda's gear (design E5): the app's half of the web calendar's settings.
//
// "Tu vista" is this phone's own (utils/calendarView, the same key and shape
// the web keeps in a browser): how big a visit is drawn, with a live preview
// through the grid's own block; which flags a visit carries and in what
// order; and how the agenda behaves -- the view it opens on, whose diary, the
// working week, the now line, visits at the same time in rows, privacy mode,
// the day's counters, and what a tap on a visit opens.
//
// "De la clínica" is shared with the web and with everyone in the clinic:
// which steps a visit goes through and how the cash is closed. Offered to
// whoever may change it (the Settings page permission it belongs to; the
// database's guard refuses the write otherwise), as its own page.
import { CALENDAR_FLOW_STEPS, type CalendarFlowStep } from '../../composables/useCalendarClinicSettings'
import { STAGE_TONE, STAGE_TONE_CLASS } from '../../composables/useAppointmentStage'
import { applyCalendarAvisos, type CalendarAviso, type CalendarMark, type CalendarSize, type CalendarStatusLook, type CalendarViewPrefs } from '../../utils/calendarView'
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
  'update:startView': [view: AgendaView]
  'update:who': [who: string]
  close: []
}>()
const t = useT()
const { privacy, togglePrivacy } = usePrivacyMode()

const page = ref<'view' | 'counters' | 'clinic'>('view')
const set = (patch: Partial<CalendarViewPrefs>) => emit('update:view', patch)
const statusLooks = computed<{ key: CalendarStatusLook; label: string }[]>(() => [
  { key: 'icon', label: t('Icon', 'Icono') },
  { key: 'dashed', label: t('Dashed border', 'Borde discontinuo') },
])

// -- Size, with the grid's own block drawing two invented visits ----------------
const sizes = computed<{ key: CalendarSize; label: string; note: string }[]>(() => [
  { key: 'compact', label: t('Compact', 'Compacta'), note: t('Just the name, with the stage and the flags as coloured stripes. Most of the day fits.', 'Solo el nombre y rayas de color con el estado y los avisos. Cabe casi todo el día.') },
  { key: 'normal', label: t('Normal', 'Normal'), note: t('Name and the important flags; stage and time. The rest in +N.', 'Nombre y avisos importantes; estado y hora. Lo demás en +N.') },
  { key: 'wide', label: t('Large', 'Amplia'), note: t('Every flag as an icon, and the type and practitioner too.', 'Todos los avisos como iconos, y además tipo y profesional.') },
])
const compact = computed(() => props.view.size === 'compact')
const PREVIEW_HEIGHT: Record<CalendarSize, number> = { compact: 30, normal: 46, wide: 66 }
const samples = computed<BlockView[]>(() => [
  {
    id: 'preview-1',
    name: 'Lucía Ferrer',
    shortName: 'L. Ferrer',
    firstName: 'Lucía',
    lastName: 'Ferrer',
    stage: 'checkout',
    arrivedAt: '11:22',
    timeLabel: '11:20',
    typeName: t('Adjustment', 'Ajuste'),
    typeColor: null,
    practitionerName: 'Martín',
    owesCents: 3000,
    bono: { packageName: 'Bono 10', remaining: 5, total: 10, drawn: false, choices: 1 },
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
    typeColor: null,
    practitionerName: 'Martín',
    owesCents: 0,
    bono: { packageName: 'Bono 10', remaining: 1, total: 10, drawn: false, choices: 1 },
    hasNote: false,
    pendingForms: 0,
    redFlags: t('Sample', 'Ejemplo'),
    movedCount: 0,
    noNext: false,
  },
])
const previews = computed(() => samples.value.map((v) => applyCalendarAvisos(v, props.view)))

// -- The flags --------------------------------------------------------------------
const markHeader = computed(() => (compact.value ? t('Stripe', 'Raya') : t('Icon', 'Icono')))
const marks = computed<{ key: CalendarMark; label: string }[]>(() => [
  { key: 'owes', label: t('Owes money', 'Debe dinero') },
  { key: 'stage', label: t('Stage of the visit', 'Estado de la visita') },
  { key: 'bono', label: t('Bono and sessions', 'Bono y sesiones') },
  { key: 'redFlag', label: t('Red flag', 'Bandera roja') },
])
const avisoLabel = computed<Record<CalendarAviso, string>>(() => ({
  forms: t('Forms not completed', 'Formularios pendientes'),
  noNext: t('No next visit booked', 'Sin próxima cita'),
  bonoEnding: t('Bono ending', 'Bono por terminar'),
  birthday: t('Birthday', 'Cumpleaños'),
}))
const optionalTitle = computed(() => (compact.value ? t('Also as a stripe', 'También como raya') : props.view.size === 'wide' ? t('Also as an icon', 'También como icono') : t('Behind +N', 'Detrás de +N')))
function toggleMark(k: CalendarMark) {
  set({ marks: { ...props.view.marks, [k]: !props.view.marks[k] } })
}
function toggleAviso(k: CalendarAviso) {
  set({ avisos: { ...props.view.avisos, [k]: !props.view.avisos[k] } })
}
// Up and down rather than a drag: on a phone a 44pt button is the reliable
// way to put one above another, and it reads the same to VoiceOver.
function moveAviso(k: CalendarAviso, by: -1 | 1) {
  const order = [...props.view.avisoOrder]
  const i = order.indexOf(k)
  const j = i + by
  if (i < 0 || j < 0 || j >= order.length) return
  ;[order[i], order[j]] = [order[j]!, order[i]!]
  set({ avisoOrder: order })
}

// -- Calendario · tu vista ---------------------------------------------------------
const viewLabel = (v: AgendaView) => (v === 'day' ? t('Day', 'Día') : v === 'three' ? t('3 days', '3 días') : t('Week', 'Semana'))
const whoLabel = computed(() => props.whoOptions.find((o) => o.value === props.who)?.label ?? '')
const countersOn = computed(() => props.counters.filter((c) => !props.view.hiddenCounts.includes(c.key)).length)
function toggleCounter(k: StageFilter) {
  const hidden = props.view.hiddenCounts.includes(k) ? props.view.hiddenCounts.filter((x) => x !== k) : [...props.view.hiddenCounts, k]
  set({ hiddenCounts: hidden })
}

// -- De la clínica ---------------------------------------------------------------------
const { settings, ensure, save } = useCalendarClinicSettings(computed(() => props.accountId))
onMounted(() => void ensure(true))
const steps = computed<{ key: CalendarFlowStep; label: string }[]>(() => [
  { key: 'arrived', label: t('Arrival', 'Llegada') },
  { key: 'withp', label: t('In session', 'En consulta') },
  { key: 'checkout', label: t('To checkout', 'Pasa a cobro') },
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
          <!-- The grid's own block, with invented patients: what it draws is exactly what the agenda will. -->
          <div class="mx-4 mt-2.5 flex flex-col gap-2 rounded-card bg-surface-subtle p-2.5" data-cy="agenda-settings-preview">
            <div class="flex gap-2" aria-hidden="true">
              <div v-for="v in previews" :key="v.id" class="min-w-0 flex-1" :style="{ height: `${PREVIEW_HEIGHT[view.size]}px` }">
                <CalendarAppointmentBlock :view="v" density="day" :height="PREVIEW_HEIGHT[view.size]" :size="view.size" />
              </div>
            </div>
            <p class="text-[12px] leading-snug text-ink-muted">{{ sizes.find((s) => s.key === view.size)?.note }}</p>
          </div>

          <!-- Visits not confirmed: a badge on their colour, or the old dashed border (utils/calendarView statusLook). -->
          <p id="agenda-status-look-label" class="px-4 pb-2 pt-5 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Visits not confirmed', 'Citas por confirmar') }}</p>
          <div class="px-4" data-cy="agenda-status-look">
            <div role="radiogroup" aria-labelledby="agenda-status-look-label" class="grid grid-cols-2 gap-1 rounded-ctl bg-chip-bg p-[3px]">
              <button
                v-for="o in statusLooks"
                :key="o.key"
                type="button"
                role="radio"
                :aria-checked="view.statusLook === o.key"
                class="flex h-10 items-center justify-center gap-1.5 rounded-ctlSm text-[14px] font-normal"
                :class="view.statusLook === o.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted'"
                :data-cy="`agenda-status-look-${o.key}`"
                @click="set({ statusLook: o.key })"
              >
                <CalendarStatusBadge v-if="o.key === 'icon'" kind="pending" :size="15" :title="o.label" />
                <span v-else class="h-3 w-[18px] rounded-[3px] border-[1.5px] border-dashed border-brand bg-surface" aria-hidden="true" />
                {{ o.label }}
              </button>
            </div>
            <button
              v-if="view.statusLook === 'icon'"
              type="button"
              role="switch"
              :aria-checked="view.confirmedCheck"
              class="mt-1 flex min-h-12 w-full items-center gap-2.5 text-left text-[14.5px] text-ink-900"
              data-cy="agenda-confirmed-check"
              @click="set({ confirmedCheck: !view.confirmedCheck })"
            >
              <span class="flex-1">{{ t('Also a check on confirmed visits', 'También el ✓ en las confirmadas') }}</span>
              <span class="relative inline-flex h-[26px] w-11 items-center rounded-full transition-colors" :class="view.confirmedCheck ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true"><span class="inline-block h-5 w-5 transform rounded-full bg-white transition-transform" :class="view.confirmedCheck ? 'translate-x-[21px]' : 'translate-x-[3px]'" /></span>
            </button>
          </div>

          <!-- The main marks, each with its switch -->
          <div class="flex items-center px-4 pb-1.5 pt-5">
            <span class="flex-1 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Main flags', 'Principales') }}</span>
            <span class="w-14 text-center text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ markHeader }}</span>
            <span class="w-[52px]" aria-hidden="true" />
          </div>
          <ul data-cy="agenda-avisos-always">
            <li v-for="a in marks" :key="a.key" class="flex min-h-12 items-center gap-2.5 border-b border-line-row px-4" :data-cy="`agenda-mark-row-${a.key}`">
              <span class="min-w-0 flex-1 truncate text-[14.5px]" :class="view.marks[a.key] ? 'text-ink-900' : 'text-ink-muted'">{{ a.label }}</span>
              <span class="flex w-14 justify-center transition-opacity" :class="view.marks[a.key] ? '' : 'opacity-40'" aria-hidden="true">
                <span v-if="compact && a.key !== 'redFlag'" class="h-1 w-5 rounded-sm" :class="a.key === 'owes' ? 'bg-danger-text' : a.key === 'bono' ? 'bg-brand' : STAGE_TONE_CLASS[STAGE_TONE.checkout]" />
                <CalendarAlertChip v-else-if="a.key === 'owes'" kind="owes" text="30,00 €" :size="17" :label="a.label" />
                <span v-else-if="a.key === 'stage'" class="inline-flex items-center rounded-full p-[3px]" :class="STAGE_TONE_CLASS[STAGE_TONE.checkout]"><CalendarStageIcon stage="checkout" /></span>
                <CalendarAlertChip v-else-if="a.key === 'bono'" kind="bono" text="5/10" :size="17" :label="a.label" />
                <CalendarAlertChip v-else kind="redFlag" :size="17" :label="a.label" />
              </span>
              <button type="button" role="switch" :aria-checked="view.marks[a.key]" :aria-label="a.label" class="flex h-11 w-[52px] shrink-0 items-center justify-end" :data-cy="`agenda-mark-${a.key}`" @click="toggleMark(a.key)">
                <span class="relative inline-flex h-[26px] w-11 items-center rounded-full transition-colors" :class="view.marks[a.key] ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true"><span class="inline-block h-5 w-5 transform rounded-full bg-white transition-transform" :class="view.marks[a.key] ? 'translate-x-[21px]' : 'translate-x-[3px]'" /></span>
              </button>
            </li>
          </ul>

          <!-- The optional ones: in order, each on or off -->
          <div class="flex items-center px-4 pb-1.5 pt-5">
            <span class="flex-1 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ optionalTitle }}</span>
            <span class="w-14 text-center text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ markHeader }}</span>
            <span class="w-[52px]" aria-hidden="true" />
          </div>
          <ul data-cy="agenda-avisos-optional">
            <li v-for="(k, i) in view.avisoOrder" :key="k" class="flex min-h-12 items-center gap-1 border-b border-line-row pl-1.5 pr-4" :data-cy="`agenda-aviso-row-${k}`">
              <span class="flex shrink-0 flex-col">
                <button type="button" class="flex h-6 w-11 items-end justify-center text-ink-muted disabled:opacity-25" :disabled="i === 0" :aria-label="t(`Move “${avisoLabel[k]}” up`, `Subir «${avisoLabel[k]}»`)" :data-cy="`agenda-aviso-up-${k}`" @click="moveAviso(k, -1)"><AppChevron dir="up" :size="14" /></button>
                <button type="button" class="flex h-6 w-11 items-start justify-center text-ink-muted disabled:opacity-25" :disabled="i === view.avisoOrder.length - 1" :aria-label="t(`Move “${avisoLabel[k]}” down`, `Bajar «${avisoLabel[k]}»`)" :data-cy="`agenda-aviso-down-${k}`" @click="moveAviso(k, 1)"><AppChevron dir="down" :size="14" /></button>
              </span>
              <span class="min-w-0 flex-1 truncate text-[14.5px]" :class="view.avisos[k] ? 'text-ink-900' : 'text-ink-muted'">{{ avisoLabel[k] }}</span>
              <span class="flex w-14 justify-center transition-opacity" :class="view.avisos[k] ? '' : 'opacity-40'" aria-hidden="true">
                <span v-if="compact" class="h-1 w-5 rounded-sm" :class="k === 'forms' ? 'bg-warning-text' : k === 'noNext' ? 'bg-ink-500' : k === 'birthday' ? 'bg-info-accent' : 'bg-warning-accent'" />
                <CalendarAlertChip v-else-if="k === 'forms'" kind="forms" text="2" :size="17" :label="avisoLabel[k]" />
                <CalendarAlertChip v-else-if="k === 'noNext'" kind="noNext" :size="17" :label="avisoLabel[k]" />
                <CalendarAlertChip v-else-if="k === 'birthday'" kind="birthday" :size="17" :label="avisoLabel[k]" />
                <CalendarAlertChip v-else kind="bonoEnding" text="1/10" :size="17" :label="avisoLabel[k]" />
              </span>
              <button type="button" role="switch" :aria-checked="view.avisos[k]" :aria-label="avisoLabel[k]" class="flex h-11 w-[52px] shrink-0 items-center justify-end" :data-cy="`agenda-aviso-${k}`" @click="toggleAviso(k)">
                <span class="relative inline-flex h-[26px] w-11 items-center rounded-full transition-colors" :class="view.avisos[k] ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true"><span class="inline-block h-5 w-5 transform rounded-full bg-white transition-transform" :class="view.avisos[k] ? 'translate-x-[21px]' : 'translate-x-[3px]'" /></span>
              </button>
            </li>
          </ul>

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
          <button type="button" role="switch" :aria-checked="hideNoShows" :class="row" data-cy="agenda-settings-hide-noshows" @click="emit('update:hideNoShows', !hideNoShows)">
            <span class="flex-1">{{ t('Hide no-shows', 'Ocultar no presentadas') }}</span>
            <AppToggleKnob :on="hideNoShows" />
          </button>
          <button type="button" role="switch" :aria-checked="view.nowLine" :class="row" data-cy="agenda-settings-nowline" @click="set({ nowLine: !view.nowLine })">
            <span class="flex-1">{{ t('Current time line', 'Línea de la hora actual') }}</span>
            <AppToggleKnob :on="view.nowLine" />
          </button>
          <button type="button" role="switch" :aria-checked="view.practitionerBadge" :class="row" data-cy="agenda-settings-practitioner-badge" @click="set({ practitionerBadge: !view.practitionerBadge })">
            <span class="flex-1">{{ t('Practitioner initial on the visit', 'Inicial del profesional en la cita') }}</span>
            <AppToggleKnob :on="view.practitionerBadge" />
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
          <button type="button" role="switch" :aria-checked="privacy" :class="row" data-cy="agenda-privacy" @click="togglePrivacy">
            <span class="flex-1">{{ t('Privacy mode: names as initials', 'Modo privacidad: nombres como iniciales') }}</span>
            <AppToggleKnob :on="privacy" />
          </button>
          <button type="button" :class="row" class="border-b-0" data-cy="agenda-settings-counters" @click="page = 'counters'">
            <span class="flex-1">{{ t("The day's counters", 'Contadores del día') }}</span>
            <span class="text-[13px] text-ink-muted">{{ countersOn }} ›</span>
          </button>

          <button v-if="canSteps || canCash" type="button" class="mx-3 mt-3.5 flex min-h-14 w-[calc(100%-1.5rem)] items-center gap-3 rounded-card bg-surface-subtle px-3.5 py-2.5 text-left" data-cy="agenda-settings-clinic" @click="page = 'clinic'">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-muted" aria-hidden="true"><path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6" /></svg>
            <span class="min-w-0 flex-1">
              <span class="block text-[14.5px] font-normal text-ink-900">{{ t('Clinic settings', 'De la clínica') }}</span>
              <span class="block text-[12.5px] text-ink-muted">{{ t('Steps of a visit, closing the cash · for everyone', 'Pasos de la visita, cierre de caja · para todos') }}</span>
            </span>
            <AppChevron :size="14" class="shrink-0 text-ink-muted" />
          </button>
        </template>

        <!-- ===== Contadores del día ===== -->
        <template v-else-if="page === 'counters'">
          <p class="px-4 pb-2 pt-4 text-[12.5px] leading-snug text-ink-muted">{{ t('Each one filters the day: the rest dims.', 'Cada uno filtra el día: lo demás se atenúa.') }}</p>
          <button v-for="c in counters" :key="c.key" type="button" role="switch" :aria-checked="!view.hiddenCounts.includes(c.key)" :class="row" :data-cy="`agenda-settings-counter-${c.key}`" @click="toggleCounter(c.key)">
            <span class="flex-1">{{ c.label }}</span>
            <AppToggleKnob :on="!view.hiddenCounts.includes(c.key)" />
          </button>
        </template>

        <!-- ===== De la clínica ===== -->
        <template v-else>
          <p class="px-4 pb-1.5 pt-4 text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Steps of a visit', 'Pasos de la visita') }}</p>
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
