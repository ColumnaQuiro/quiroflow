<script setup lang="ts">
import type { BlockView } from './AppointmentBlock.vue'
import type { DisplayKey } from './DisplayOptions.vue'
import { STAGE_TONE, STAGE_TONE_CLASS } from '../../composables/useAppointmentStage'
import { STAGE_FILTERS, type StageFilter } from '../../utils/appointmentStage'
import { CALENDAR_PALETTE } from '../../utils/calendarPalette'
import { applyCalendarAvisos, defaultCalendarView, type CalendarAviso, type CalendarMark, type CalendarSize, type CalendarStatusLook, type CalendarViewPrefs } from '../../utils/calendarView'

// "Ajustes del calendario": the calendar's gear, as one panel over the grid.
//
// Three columns, after the approved design (D1):
//   1. Avisos en la cita (tu vista): a visit drawn at the chosen size, the
//      main marks (money, stage, bono, red flag), each with its switch, and
//      the optional ones this person can switch off and put in order.
//   2. Calendario (tu vista): the size, side by side or in rows, what a click
//      opens, the now-line, the display switches, the month strip's marking
//      and the day's counts under the grid.
//   3. De la clínica: the visit's steps and the cash close, shared by
//      everyone (CalendarClinicSettingsFields). Only for owners and whoever
//      has the permission of the Settings page it belongs to.
//
// Columns 1 and 2 are this person's, in this browser (utils/calendarView and
// the calendar's own display switches); everything saves as it changes.

const props = defineProps<{
  /** The person's view (utils/calendarView). */
  modelValue: CalendarViewPrefs
  /** The calendar's display switches, and their labels in its words. */
  settings: Record<DisplayKey, boolean>
  toggles: { key: DisplayKey; label: string }[]
  /** Side by side or one under the other; null where it does not apply (month). */
  stackMode: 'columns' | 'rows' | null
}>()
const emit = defineEmits<{
  'update:modelValue': [value: CalendarViewPrefs]
  toggle: [key: DisplayKey]
  'update:stackMode': [mode: 'columns' | 'rows']
  close: []
}>()

const t = useT()
const { can } = usePermission()
const { stageLabel, filterLabel } = useStageLabels()

const dialog = ref<HTMLElement | null>(null)
useFocusTrap(dialog, () => emit('close'))

// The clinic's column only for those who can change some of it: the steps
// (clinic_config) or the cash close (billing_config), as the fields check.
const showClinic = computed(() => can('settings_access') && (can('clinic_config') || can('billing_config')))
const clinicSaving = ref(false)

function set(patch: Partial<CalendarViewPrefs>) {
  emit('update:modelValue', { ...props.modelValue, ...patch, marks: { ...props.modelValue.marks, ...(patch.marks ?? {}) }, avisos: { ...props.modelValue.avisos, ...(patch.avisos ?? {}) } })
}

// --- Size ---
const sizes = computed<{ key: CalendarSize; label: string; note: string }[]>(() => [
  { key: 'compact', label: t('Compact', 'Compacta'), note: t('One line: the name. Every flag that is on shows as a coloured stripe underneath; many more visits fit on screen.', 'Una línea: el nombre. Todos los avisos encendidos salen como rayas de color debajo; caben muchas más citas en pantalla.') },
  { key: 'normal', label: t('Normal', 'Normal'), note: t('Name and flags on top, stage and time underneath. Flags that do not fit are left out, the last ones first.', 'Nombre y avisos arriba, estado y hora abajo. Los avisos que no caben se quedan fuera, los últimos primero.') },
  { key: 'wide', label: t('Large', 'Amplia'), note: t('Like Normal, but taller: the type of visit and the practitioner fit as well. Less of the day on screen.', 'Como Normal, pero más alta: caben también el tipo de visita y el profesional. Se ve menos tiempo.') },
])
const currentSize = computed(() => sizes.value.find((s) => s.key === props.modelValue.size) ?? sizes.value[1]!)
const compact = computed(() => props.modelValue.size === 'compact')

// --- The preview: two invented visits, through the same block the grid draws ---
const PREVIEW_HEIGHT: Record<CalendarSize, number> = { compact: 30, normal: 48, wide: 66 }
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
    owesCents: 4500,
    bono: { packageName: 'Bono 10', remaining: 5, total: 10, drawn: true, choices: 1 },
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
    arrivedAt: '10:41',
    timeLabel: '10:45',
    typeName: t('Review', 'Revisión'),
    typeColor: null,
    practitionerName: 'Elena',
    owesCents: 0,
    bono: { packageName: 'Bono 10', remaining: 1, total: 10, drawn: false, choices: 1 },
    hasNote: false,
    pendingForms: 2,
    redFlags: '·',
    movedCount: 0,
    noNext: false,
  },
  {
    id: 'preview-3',
    name: 'Marcos Gil',
    shortName: 'M. Gil',
    firstName: 'Marcos',
    lastName: 'Gil',
    stage: 'pending',
    arrivedAt: null,
    timeLabel: '12:10',
    typeName: t('Adjustment', 'Ajuste'),
    // A type's colour, as a clinic picks it: the badge is shown on a filled block.
    typeColor: CALENDAR_PALETTE[0]!.hex,
    practitionerName: 'Martín',
    owesCents: 0,
    bono: null,
    hasNote: false,
    pendingForms: 0,
    redFlags: null,
    movedCount: 0,
    noNext: false,
  },
])
const previews = computed(() => samples.value.map((v) => applyCalendarAvisos(v, props.modelValue)))

const statusLooks = computed<{ key: CalendarStatusLook; label: string }[]>(() => [
  { key: 'icon', label: t('Icon', 'Icono') },
  { key: 'dashed', label: t('Dashed border', 'Borde discontinuo') },
])
const statusLookNote = computed(() =>
  props.modelValue.statusLook === 'icon'
    ? t('Every visit keeps its type’s colour; an icon says whether it is unconfirmed, booked online or wants to move.', 'Cada cita conserva el color de su tipo; un icono dice si está sin confirmar, si se reservó online o si quiere cambiar.')
    : t('Unconfirmed visits are white with a dashed border in their type’s colour; wanting to move, amber.', 'Las citas sin confirmar salen en blanco con borde discontinuo del color del tipo; las que quieren cambiar, en ámbar.'),
)
const legendNote = computed(() =>
  props.modelValue.statusLook === 'icon'
    ? t('Clock: not confirmed · Globe: booked online · Arrows: wants to move. Red is only ever money.', 'Reloj: sin confirmar · Globo: reservada online · Flechas: quiere cambiar. El rojo es solo dinero.')
    : t('Dashed border: not confirmed yet. Red is only ever money.', 'Borde discontinuo: sin confirmar. El rojo es solo dinero.'),
)

// --- The flags ---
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
const optionalTitle = computed(() => (compact.value ? t('Also as a stripe', 'También como raya') : t('Also, where they fit', 'También, si caben')))
const optionalNote = computed(() =>
  compact.value
    ? t('In this order, left to right, after the main ones.', 'En este orden, de izquierda a derecha, después de los principales.')
    : t('Where a visit has no room for all of them, the ones at the top stay. "Bono ending" turns the bono amber.', 'Si en una cita no caben todos, se quedan los de arriba. «Bono por terminar» pone el bono en ámbar.'),
)

function toggleMark(k: CalendarMark) {
  set({ marks: { ...props.modelValue.marks, [k]: !props.modelValue.marks[k] } })
}
function toggleAviso(k: CalendarAviso) {
  set({ avisos: { ...props.modelValue.avisos, [k]: !props.modelValue.avisos[k] } })
}

// Reordering: drag the handle (mouse or finger), or Up/Down with the handle
// focused. The order is saved as it changes.
const list = ref<HTMLElement | null>(null)
const dragging = ref<CalendarAviso | null>(null)
function moveTo(k: CalendarAviso, to: number) {
  const order = props.modelValue.avisoOrder.filter((x) => x !== k)
  const at = Math.max(0, Math.min(order.length, to))
  if (props.modelValue.avisoOrder.indexOf(k) === at) return
  order.splice(at, 0, k)
  set({ avisoOrder: order })
}
function startDrag(e: PointerEvent, k: CalendarAviso) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  dragging.value = k
  ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  e.preventDefault()
}
function onDrag(e: PointerEvent) {
  const k = dragging.value
  if (!k || !list.value) return
  const rows = [...list.value.querySelectorAll<HTMLElement>('[data-aviso-row]')]
  let target = rows.length - 1
  for (const [i, row] of rows.entries()) {
    const r = row.getBoundingClientRect()
    if (e.clientY < r.top + r.height / 2) {
      target = i
      break
    }
  }
  moveTo(k, target)
}
function endDrag() {
  dragging.value = null
}
function onHandleKey(e: KeyboardEvent, k: CalendarAviso) {
  const i = props.modelValue.avisoOrder.indexOf(k)
  const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : null
  if (to === null) return
  e.preventDefault()
  moveTo(k, to)
  // The row moved in the DOM, which can take the focus with it.
  nextTick(() => list.value?.querySelector<HTMLElement>(`[data-aviso-handle="${k}"]`)?.focus())
}

// --- Calendario ---
const stackModes = computed(() => [
  { key: 'columns' as const, label: t('Columns', 'Columnas') },
  { key: 'rows' as const, label: t('Rows', 'Filas') },
])
const capitalise = (s: string) => s.charAt(0).toLocaleUpperCase('es') + s.slice(1)
const counts = computed(() => STAGE_FILTERS.map((f) => ({ key: f, label: capitalise(filterLabel(f)), on: !props.modelValue.hiddenCounts.includes(f) })))
function toggleCount(f: StageFilter) {
  const hidden = props.modelValue.hiddenCounts
  set({ hiddenCounts: hidden.includes(f) ? hidden.filter((x) => x !== f) : STAGE_FILTERS.filter((x) => x === f || hidden.includes(x)) })
}

function resetView() {
  emit('update:modelValue', defaultCalendarView())
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex justify-end bg-scrim/40" v-backdrop-close="() => emit('close')">
    <aside
      ref="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="calendar-settings-title"
      aria-describedby="calendar-settings-sub"
      class="flex h-full w-full flex-col bg-surface shadow-drawer md:w-[min(760px,calc(100vw-48px))]"
      :class="showClinic ? 'lg:w-[min(1240px,calc(100vw-56px))]' : 'lg:w-[min(880px,calc(100vw-56px))]'"
      data-cy="calendar-display-panel"
    >
      <header class="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3.5 md:px-7 md:py-4">
        <span class="hidden h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-ink-900 text-surface sm:flex" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
        </span>
        <div class="min-w-0 flex-1">
          <h2 id="calendar-settings-title" class="text-[17px] font-semibold tracking-tightTitle text-ink-900 md:text-[19px]">{{ t('Calendar settings', 'Ajustes del calendario') }}</h2>
          <p id="calendar-settings-sub" class="mt-0.5 text-[12px] leading-snug text-ink-muted">
            {{ t('Your view is only yours: the front desk and each chiropractor have their own. The clinic settings change it for everyone.', 'Tu vista la ves solo tú: recepción y cada quiropráctico tienen la suya. Lo de la clínica cambia para todos.') }}
          </p>
        </div>
        <button type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle touch:h-11 touch:w-11" :aria-label="t('Close', 'Cerrar')" data-cy="calendar-settings-close" @click="emit('close')">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </header>

      <div class="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:overflow-hidden" :class="showClinic ? 'lg:grid-cols-3' : 'lg:grid-cols-2'">
        <!-- 1 · Avisos en la cita -->
        <section class="flex min-w-0 flex-col gap-2.5 border-b border-line px-4 py-4 md:px-[22px] lg:overflow-y-auto lg:border-b-0 lg:border-r" aria-labelledby="calendar-settings-avisos" data-cy="calendar-view-settings">
          <div>
            <div class="flex items-center gap-2">
              <h3 id="calendar-settings-avisos" class="text-[14px] font-semibold text-ink-900">{{ t('Flags on a visit', 'Avisos en la cita') }}</h3>
              <span class="rounded-pill bg-chip-bg px-[7px] py-[2px] text-[10.5px] font-normal text-chip-text">{{ t('Your view', 'Tu vista') }}</span>
            </div>
            <p class="mt-0.5 text-[12px] leading-snug text-ink-muted">{{ t('Switch off what you do not want on the calendar; the visit itself still shows it. Drag the ones below to put them in order.', 'Apaga lo que no quieras ver en el calendario; al abrir la cita sigue saliendo. Arrastra los de abajo para ordenarlos.') }}</p>
          </div>

          <!-- How a visit not firm yet is told apart: a badge on its colour, or the old dashed border. -->
          <div class="flex flex-col gap-2 rounded-card border border-brand-tintBorder px-3 py-2.5" data-cy="calendar-status-look">
            <span id="calendar-status-look-label" class="text-[13px] text-ink-900">{{ t('Visits not confirmed', 'Citas por confirmar') }}</span>
            <div role="radiogroup" aria-labelledby="calendar-status-look-label" class="grid grid-cols-2 gap-1 rounded-ctl bg-chip-bg p-[3px]">
              <button
                v-for="o in statusLooks"
                :key="o.key"
                type="button"
                role="radio"
                :aria-checked="modelValue.statusLook === o.key"
                class="flex h-8 items-center justify-center gap-1.5 rounded-ctlSm text-[12.5px] touch:h-11"
                :class="modelValue.statusLook === o.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted hover:text-ink-700'"
                :data-cy="`calendar-status-look-${o.key}`"
                @click="set({ statusLook: o.key })"
              >
                <CalendarStatusBadge v-if="o.key === 'icon'" kind="pending" :size="14" :title="o.label" />
                <span v-else class="h-3 w-[18px] rounded-[3px] border-[1.5px] border-dashed border-brand bg-surface" aria-hidden="true" />
                {{ o.label }}
              </button>
            </div>
            <span class="text-[12px] leading-snug text-ink-muted">{{ statusLookNote }}</span>
            <button
              v-if="modelValue.statusLook === 'icon'"
              type="button"
              role="switch"
              :aria-checked="modelValue.confirmedCheck"
              class="flex min-h-8 items-center gap-2 text-left text-[12.5px] text-ink-700 touch:min-h-11"
              data-cy="calendar-confirmed-check"
              @click="set({ confirmedCheck: !modelValue.confirmedCheck })"
            >
              <span class="flex-1">{{ t('Also a check on confirmed visits', 'También el ✓ en las confirmadas') }}</span>
              <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="modelValue.confirmedCheck ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
                <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="modelValue.confirmedCheck ? 'translate-x-[14px]' : 'translate-x-0.5'" />
              </span>
            </button>
          </div>

          <div class="flex flex-col gap-2 rounded-card bg-surface-subtle px-3 pb-3 pt-2.5" data-cy="calendar-settings-preview">
            <div class="flex items-baseline gap-2">
              <span class="flex-1 text-[10.5px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t(`How it looks · ${currentSize.label}`, `Así se ve · ${currentSize.label}`) }}</span>
              <span class="text-[11px] text-ink-faint">{{ t('Changes with "Visit size"', 'Cambia con «Tamaño de las citas»') }}</span>
            </div>
            <!-- The grid's own block, with invented patients: what it draws
                 is exactly what the calendar will. -->
            <div class="flex flex-col gap-2" aria-hidden="true">
              <div v-for="v in previews" :key="v.id" :style="{ height: `${PREVIEW_HEIGHT[modelValue.size]}px` }">
                <CalendarAppointmentBlock :view="v" density="day" :height="PREVIEW_HEIGHT[modelValue.size]" :size="modelValue.size" />
              </div>
            </div>
            <p class="text-[11px] leading-snug text-ink-muted">{{ legendNote }}</p>
          </div>

          <div class="mt-1 flex items-center px-2">
            <span class="flex-1 text-[10.5px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ t('Main flags', 'Principales') }}</span>
            <span class="w-16 text-center text-[10.5px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ markHeader }}</span>
            <span class="w-7" aria-hidden="true" />
          </div>
          <ul class="rounded-card border border-line p-1" data-cy="calendar-avisos-always" :aria-label="t('Main flags', 'Principales')">
            <li v-for="a in marks" :key="a.key" class="flex h-9 items-center gap-2 px-2 text-[13px] touch:h-11" :data-cy="`calendar-mark-row-${a.key}`">
              <span class="w-3" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate font-normal" :class="modelValue.marks[a.key] ? 'text-ink-700' : 'text-ink-muted'">{{ a.label }}</span>
              <span class="flex w-16 justify-center transition-opacity" :class="modelValue.marks[a.key] ? '' : 'opacity-40'" aria-hidden="true">
                <template v-if="compact && a.key !== 'redFlag'">
                  <span
                    class="h-1 w-5 rounded-sm"
                    :class="a.key === 'owes' ? 'bg-danger-text' : a.key === 'bono' ? 'bg-brand' : STAGE_TONE_CLASS[STAGE_TONE.checkout]"
                  />
                </template>
                <CalendarAlertChip v-else-if="a.key === 'owes'" kind="owes" text="30,00 €" :size="16" :label="a.label" />
                <span v-else-if="a.key === 'stage'" class="inline-flex items-center gap-1 rounded-full p-[2px] text-[11px] font-normal" :class="STAGE_TONE_CLASS[STAGE_TONE.checkout]" :title="stageLabel('checkout')"><CalendarStageIcon stage="checkout" /></span>
                <CalendarAlertChip v-else-if="a.key === 'bono'" kind="bono" text="5/10" :size="16" :label="a.label" />
                <CalendarAlertChip v-else kind="redFlag" :size="16" :label="a.label" />
              </span>
              <button
                type="button"
                role="switch"
                :aria-checked="modelValue.marks[a.key]"
                :aria-label="a.label"
                class="flex h-7 w-7 shrink-0 items-center justify-center"
                :data-cy="`calendar-mark-${a.key}`"
                @click="toggleMark(a.key)"
              >
                <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="modelValue.marks[a.key] ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
                  <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="modelValue.marks[a.key] ? 'translate-x-[14px]' : 'translate-x-0.5'" />
                </span>
              </button>
            </li>
          </ul>

          <div class="mt-1 flex items-center px-2">
            <span class="flex-1 text-[10.5px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ optionalTitle }}</span>
            <span class="w-16 text-center text-[10.5px] font-medium uppercase tracking-[.07em] text-ink-muted">{{ markHeader }}</span>
            <span class="w-7" aria-hidden="true" />
          </div>
          <ul ref="list" class="rounded-card border border-line p-1" data-cy="calendar-avisos-optional" :aria-label="optionalTitle">
            <li
              v-for="(k, i) in modelValue.avisoOrder"
              :key="k"
              class="flex h-9 items-center gap-2 rounded-ctl px-2 text-[13px] touch:h-11"
              :class="dragging === k ? 'bg-brand-tint shadow-popover' : ''"
              data-aviso-row
              :data-cy="`calendar-aviso-row-${k}`"
            >
              <button
                type="button"
                class="flex h-7 w-4 shrink-0 cursor-grab touch-none items-center justify-center rounded-ctlSm text-ink-faint hover:text-ink-600 focus-visible:text-ink-600 active:cursor-grabbing"
                :aria-label="t(`Move “${avisoLabel[k]}”, position ${i + 1} of ${modelValue.avisoOrder.length}. Up and down arrows move it.`, `Mover «${avisoLabel[k]}», posición ${i + 1} de ${modelValue.avisoOrder.length}. Las flechas arriba y abajo lo mueven.`)"
                :data-aviso-handle="k"
                :data-cy="`calendar-aviso-handle-${k}`"
                @pointerdown="startDrag($event, k)"
                @pointermove="onDrag"
                @pointerup="endDrag"
                @pointercancel="endDrag"
                @keydown="onHandleKey($event, k)"
              >
                <svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor" aria-hidden="true"><circle cx="2" cy="2" r="1.2" /><circle cx="6" cy="2" r="1.2" /><circle cx="2" cy="7" r="1.2" /><circle cx="6" cy="7" r="1.2" /><circle cx="2" cy="12" r="1.2" /><circle cx="6" cy="12" r="1.2" /></svg>
              </button>
              <span class="min-w-0 flex-1 truncate font-normal" :class="modelValue.avisos[k] ? 'text-ink-700' : 'text-ink-muted'">{{ avisoLabel[k] }}</span>
              <span class="flex w-16 justify-center transition-opacity" :class="modelValue.avisos[k] ? '' : 'opacity-40'" aria-hidden="true">
                <template v-if="compact">
                  <span class="h-1 w-5 rounded-sm" :class="k === 'forms' ? 'bg-warning-text' : k === 'noNext' ? 'bg-ink-500' : k === 'birthday' ? 'bg-info-accent' : 'bg-warning-accent'" />
                </template>
                <CalendarAlertChip v-else-if="k === 'forms'" kind="forms" text="2" :size="16" :label="avisoLabel[k]" />
                <CalendarAlertChip v-else-if="k === 'noNext'" kind="noNext" :size="16" :label="avisoLabel[k]" />
                <CalendarAlertChip v-else-if="k === 'birthday'" kind="birthday" :size="16" :label="avisoLabel[k]" />
                <CalendarAlertChip v-else kind="bonoEnding" text="1/10" :size="16" :label="avisoLabel[k]" />
              </span>
              <button
                type="button"
                role="switch"
                :aria-checked="modelValue.avisos[k]"
                :aria-label="avisoLabel[k]"
                class="flex h-7 w-7 shrink-0 items-center justify-center"
                :data-cy="`calendar-aviso-${k}`"
                @click="toggleAviso(k)"
              >
                <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="modelValue.avisos[k] ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
                  <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="modelValue.avisos[k] ? 'translate-x-[14px]' : 'translate-x-0.5'" />
                </span>
              </button>
            </li>
          </ul>
          <p class="px-2 text-[11.5px] leading-snug text-ink-muted">{{ optionalNote }}</p>
        </section>

        <!-- 2 · Calendario -->
        <section class="flex min-w-0 flex-col border-b border-line px-4 md:px-[22px] lg:overflow-y-auto lg:border-b-0" :class="showClinic ? 'lg:border-r' : ''" aria-labelledby="calendar-settings-calendar">
          <div class="flex flex-col gap-1 border-b border-line-divider py-4">
            <div class="mb-1 flex items-center gap-2">
              <h3 id="calendar-settings-calendar" class="text-[14px] font-semibold text-ink-900">{{ t('Calendar', 'Calendario') }}</h3>
              <span class="rounded-pill bg-chip-bg px-[7px] py-[2px] text-[10.5px] font-normal text-chip-text">{{ t('Your view', 'Tu vista') }}</span>
            </div>

            <div class="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1.5">
              <span class="flex-1 text-[13px] text-ink-700">{{ t('Visit size', 'Tamaño de las citas') }}</span>
              <div role="group" :aria-label="t('Visit size', 'Tamaño de las citas')" class="inline-flex rounded-[9px] bg-chip-bg p-0.5" data-cy="calendar-size">
                <button
                  v-for="s in sizes"
                  :key="s.key"
                  type="button"
                  class="h-7 rounded-ctlSm px-2.5 text-[12px] font-normal touch:h-10"
                  :class="modelValue.size === s.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted hover:text-ink-700'"
                  :aria-pressed="modelValue.size === s.key"
                  :data-cy="`calendar-size-${s.key}`"
                  @click="set({ size: s.key })"
                >
                  {{ s.label }}
                </button>
              </div>
            </div>
            <p class="mb-1 text-[11.5px] leading-snug text-ink-muted">{{ currentSize.note }}</p>

            <div v-if="stackMode" class="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1.5">
              <span class="flex-1 text-[13px] text-ink-700">{{ t('Visits at the same time', 'Citas a la misma hora') }}</span>
              <div role="group" :aria-label="t('Visits at the same time', 'Citas a la misma hora')" class="inline-flex rounded-[9px] bg-chip-bg p-0.5" data-cy="stack-mode">
                <button
                  v-for="m in stackModes"
                  :key="m.key"
                  type="button"
                  class="flex h-7 items-center gap-1.5 rounded-ctlSm px-2.5 text-[12px] font-normal touch:h-10"
                  :class="stackMode === m.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted hover:text-ink-700'"
                  :aria-pressed="stackMode === m.key"
                  :data-cy="`stack-mode-${m.key}`"
                  @click="emit('update:stackMode', m.key)"
                >
                  <svg v-if="m.key === 'columns'" class="shrink-0" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="1.5" y="2.5" width="3.6" height="11" rx="1" /><rect x="6.2" y="2.5" width="3.6" height="11" rx="1" /><rect x="10.9" y="2.5" width="3.6" height="11" rx="1" /></svg>
                  <svg v-else class="shrink-0" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="3.6" rx="1" /><rect x="1.5" y="6.2" width="13" height="3.6" rx="1" /><rect x="1.5" y="10.9" width="13" height="3.6" rx="1" /></svg>
                  {{ m.label }}
                </button>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              :aria-checked="modelValue.nowLine"
              class="flex min-h-9 w-full items-center justify-between gap-3 text-left text-[13px] text-ink-700 touch:min-h-11"
              data-cy="calendar-now-line"
              @click="set({ nowLine: !modelValue.nowLine })"
            >
              {{ t('Current time line', 'Línea de la hora actual') }}
              <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="modelValue.nowLine ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
                <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="modelValue.nowLine ? 'translate-x-[14px]' : 'translate-x-0.5'" />
              </span>
            </button>
            <button
              type="button"
              role="switch"
              :aria-checked="modelValue.practitionerBadge"
              class="flex min-h-9 w-full items-center justify-between gap-3 text-left text-[13px] text-ink-700 touch:min-h-11"
              data-cy="calendar-practitioner-badge"
              @click="set({ practitionerBadge: !modelValue.practitionerBadge })"
            >
              <span class="flex flex-col">
                {{ t('Practitioner on the visit', 'Profesional en la cita') }}
                <span class="text-[12px] text-ink-muted">{{ t('Their initial in their colour, on the whole-clinic tab', 'Su inicial en su color, en la pestaña de toda la clínica') }}</span>
              </span>
              <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="modelValue.practitionerBadge ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
                <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="modelValue.practitionerBadge ? 'translate-x-[14px]' : 'translate-x-0.5'" />
              </span>
            </button>
          </div>

          <div class="flex flex-col gap-0.5 border-b border-line-divider py-4">
            <h3 class="mb-1 text-[13.5px] font-semibold text-ink-900">{{ t('Show', 'Mostrar') }}</h3>
            <button
              v-for="toggle in toggles"
              :key="toggle.key"
              type="button"
              role="switch"
              :aria-checked="settings[toggle.key]"
              :data-cy="`display-${toggle.key}`"
              class="flex min-h-9 w-full items-center justify-between gap-3 text-left text-[13px] text-ink-700 touch:min-h-11"
              @click="emit('toggle', toggle.key)"
            >
              {{ toggle.label }}
              <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="settings[toggle.key] ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
                <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="settings[toggle.key] ? 'translate-x-[14px]' : 'translate-x-0.5'" />
              </span>
            </button>
          </div>

          <div class="flex flex-col gap-0.5 py-4">
            <div class="mb-1 flex items-center gap-2">
              <h3 class="text-[13.5px] font-semibold text-ink-900">{{ t('Month strip and counts', 'Franja del mes y contadores') }}</h3>
              <span class="rounded-pill bg-chip-bg px-[7px] py-[2px] text-[10.5px] font-normal text-chip-text">{{ t('Your view', 'Tu vista') }}</span>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="modelValue.markPatientDays"
              class="flex min-h-9 w-full items-center justify-between gap-3 text-left text-[13px] text-ink-700 touch:min-h-11"
              data-cy="calendar-mark-patient-days"
              @click="set({ markPatientDays: !modelValue.markPatientDays })"
            >
              {{ t("Mark the patient's days when hovering a visit", 'Marcar los días del paciente al pasar el ratón') }}
              <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="modelValue.markPatientDays ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
                <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="modelValue.markPatientDays ? 'translate-x-[14px]' : 'translate-x-0.5'" />
              </span>
            </button>
            <p class="mt-2 text-[12px] text-ink-muted">{{ t('Counts of the day, under the grid', 'Contadores del día, debajo del calendario') }}</p>
            <div class="mt-1.5 flex flex-wrap gap-1.5" role="group" :aria-label="t('Counts of the day', 'Contadores del día')">
              <button
                v-for="c in counts"
                :key="c.key"
                type="button"
                :aria-pressed="c.on"
                class="flex h-[26px] items-center rounded-ctl border px-2.5 text-[12px] font-normal touch:h-10"
                :class="c.on ? 'border-brand-tintBorder bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-600 hover:bg-surface-subtle'"
                :data-cy="`calendar-count-${c.key}`"
                @click="toggleCount(c.key)"
              >
                {{ c.label }}
              </button>
            </div>
          </div>
        </section>

        <!-- 3 · De la clínica -->
        <section v-if="showClinic" class="flex min-w-0 flex-col bg-surface-subtle/50 px-4 py-4 md:px-[22px] lg:overflow-y-auto" aria-labelledby="calendar-settings-clinic" data-cy="calendar-clinic-settings">
          <div class="flex items-center gap-2">
            <svg class="text-ink-muted" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
            <h3 id="calendar-settings-clinic" class="text-[14px] font-semibold text-ink-900">{{ t('Clinic settings', 'De la clínica') }}</h3>
          </div>
          <p class="mb-4 mt-0.5 text-[12px] leading-snug text-ink-muted">{{ t('Changes it for the whole team. Only owners and whoever has the permission see this.', 'Cambia para todo el equipo. Solo lo ven los dueños y quien tenga permiso.') }}</p>
          <CalendarClinicSettingsFields @saving="(v: boolean) => (clinicSaving = v)" />
        </section>
      </div>

      <footer class="flex shrink-0 items-center gap-3 border-t border-line px-4 py-3 md:px-7">
        <button type="button" class="text-[12.5px] font-normal text-brand-text hover:underline" data-cy="calendar-view-reset" @click="resetView">{{ t('Reset your view', 'Volver a la vista de siempre') }}</button>
        <span class="grow" />
        <span class="text-[12px] text-ink-faint" aria-live="polite">{{ clinicSaving ? t('Saving…', 'Guardando…') : t('Saved as you go', 'Se guarda solo') }}</span>
        <button type="button" class="flex h-9 items-center rounded-ctl bg-brand px-4 text-[13.5px] font-semibold text-brand-on hover:bg-brand-hover touch:h-11" data-cy="calendar-settings-done" @click="emit('close')">{{ t('Done', 'Hecho') }}</button>
      </footer>
    </aside>
  </div>
</template>
