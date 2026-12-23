<script setup lang="ts">
import type { BlockView } from './AppointmentBlock.vue'
import type { FlagIconKind } from './FlagIcon.vue'
import { CALENDAR_PALETTE } from '../../utils/calendarPalette'
import { SETTINGS_ICON_PATH } from '../../utils/navIcons'
import { applyCalendarAvisos, CALENDAR_AVISOS, type CalendarAviso, type CalendarColor, type CalendarSize, type CalendarViewPrefs } from '../../utils/calendarView'

export type ShowKey = 'cancelled' | 'noShows' | 'rescheduled' | 'deleted' | 'processed'

// "Ajustes del calendario": the calendar's gear, as one panel over the grid.
//
// Two columns, after the approved canvas ("Ajustes del calendario: versión
// simple", 6 Dec 2026 -- clinics said the old three columns had too much
// nobody understood):
//   1. Qué se ve en la cita (tu vista): a visit drawn at the chosen size and
//      one fixed list of what a visit may say, each with its icon and switch,
//      the practitioner's initial last (moved here on 15 Dec 2026, canvas
//      «Calendario · Diseño actual»: it is one more thing a visit shows).
//   2. Calendario (tu vista): the size, the colour (Suave / Intenso, 11 Dec
//      2026), side by side or in rows and
//      «Solo horario de apertura» (out on 6 Dec, back on 15 Dec 2026: a
//      clinic opening at 17:00 faced nine grey hours); under it, for
//      owners and whoever has the permission, De la clínica
//      (CalendarClinicSettingsFields), shared by everyone.
//
// Under Calendario, «Qué citas se ven»: cancelled, no-show, moved, deleted
// and processed visits (the last added on 15 Dec 2026), each on or off (on =
// on screen). What each one does is in its «i», not in grey text under it:
// the same canvas asked for the panel to read as its settings. They went to the toolbar's filter on
// 6 Dec and nobody found them there -- an icon with no word, absent in Mes and
// Lista -- so they came back on 14 Dec (canvas «Opciones del calendario:
// canceladas, no vino y movidas», option A). They are a preference set once,
// not a filter of the moment; the filter keeps only the day's counts.
//
// What used to be here and is not: the privacy mode (an eye in the toolbar),
// the day's counts (the toolbar's filter), the now-line, the blocked times and marking the patient's days
// (always on), and the reset link. Everything saves as it changes.

const props = defineProps<{
  /** The person's view (utils/calendarView). */
  modelValue: CalendarViewPrefs
  /** Side by side or one under the other; null where it does not apply (month). */
  stackMode: 'columns' | 'rows' | null
  /** Which visits are on screen, all read the same way round (on = shown). */
  show: Record<ShowKey, boolean>
  /** Fit the grid to the hours anyone on screen works. */
  openHoursOnly: boolean
}>()
const emit = defineEmits<{
  'update:modelValue': [value: CalendarViewPrefs]
  'update:stackMode': [mode: 'columns' | 'rows']
  toggleShow: [key: ShowKey]
  toggleOpenHours: []
  close: []
}>()

const t = useT()
const { can } = usePermission()

const dialog = ref<HTMLElement | null>(null)
useFocusTrap(dialog, () => emit('close'))

// The clinic's part only for those who can change it (clinic_config, as the
// fields check).
const showClinic = computed(() => can('settings_access') && (can('clinic_config') || can('billing_config')))
const clinicSaving = ref(false)

function set(patch: Partial<CalendarViewPrefs>) {
  emit('update:modelValue', { ...props.modelValue, ...patch, avisos: { ...props.modelValue.avisos, ...(patch.avisos ?? {}) } })
}

const sizes = computed<{ key: CalendarSize; label: string }[]>(() => [
  { key: 'compact', label: t('Compact', 'Compacta') },
  { key: 'normal', label: t('Normal', 'Normal') },
])
const colors = computed<{ key: CalendarColor; label: string }[]>(() => [
  { key: 'soft', label: t('Soft', 'Suave') },
  { key: 'solid', label: t('Strong', 'Intenso') },
])
const colorInfo = computed(() => t("Soft: a light tint and a bar in the type's colour. Strong: the type's colour fills the whole visit, and stays, softer, once it is processed.", 'Suave: un tinte claro y una barra del color del tipo. Intenso: el color del tipo llena toda la cita y se mantiene, más suave, cuando ya está procesada.'))
const stackModes = computed(() => [
  { key: 'columns' as const, label: t('Columns', 'Columnas') },
  { key: 'rows' as const, label: t('Rows', 'Filas') },
])

const showRows = computed<{ key: ShowKey; label: string; hint: string }[]>(() => [
  { key: 'cancelled', label: t('Cancelled', 'Canceladas'), hint: t('Struck through, in the slot they left', 'Tachadas, en el hueco que dejaron') },
  { key: 'noShows', label: t('No-shows', 'No vino'), hint: t('Dimmed, with their flag', 'Apagadas, con su aviso') },
  { key: 'rescheduled', label: t('Moved', 'Movidas'), hint: t('The grey mark where the visit used to be', 'La marca gris donde estaba antes la cita') },
  { key: 'deleted', label: t('Deleted', 'Eliminadas'), hint: t('Only to check what was deleted', 'Solo para revisar lo que se borró') },
  { key: 'processed', label: t('Processed', 'Procesadas'), hint: t('Charged and closed, struck through. Switch it off to see only what is left to do.', 'Cobradas y cerradas, tachadas. Apágalo para ver solo lo que queda por hacer.') },
])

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
const avisos = computed(() => CALENDAR_AVISOS.map((k) => ({ key: k, icon: k as FlagIconKind, label: avisoLabel.value[k], on: props.modelValue.avisos[k] })))
function toggleAviso(k: CalendarAviso) {
  set({ avisos: { ...props.modelValue.avisos, [k]: !props.modelValue.avisos[k] } })
}

// --- The preview: three invented visits, through the same block the grid draws ---
const PREVIEW_HEIGHT: Record<CalendarSize, number> = { compact: 30, normal: 48 }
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
    owesCents: 4500,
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
    arrivedAt: '10:41',
    timeLabel: '10:45',
    typeName: t('Review', 'Revisión'),
    typeColor: null,
    practitionerName: 'Elena',
    owesCents: 0,
    bono: null,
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
</script>

<template>
  <div class="fixed inset-0 z-50 flex justify-end bg-scrim/40" v-backdrop-close="() => emit('close')">
    <aside
      ref="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="calendar-settings-title"
      aria-describedby="calendar-settings-sub"
      class="flex h-full w-full flex-col bg-surface shadow-drawer md:w-[min(880px,calc(100vw-48px))]"
      data-cy="calendar-display-panel"
    >
      <header class="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3.5 md:px-7 md:py-4">
        <svg class="hidden shrink-0 text-ink-700 sm:block" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="SETTINGS_ICON_PATH" /></svg>
        <div class="min-w-0 flex-1">
          <h2 id="calendar-settings-title" class="text-[17px] font-semibold tracking-tightTitle text-ink-900 md:text-[19px]">{{ t('Calendar settings', 'Ajustes del calendario') }}</h2>
          <p id="calendar-settings-sub" class="mt-0.5 text-[12.5px] leading-snug text-ink-muted">
            {{ t('Your view is only yours. "Clinic" changes it for the whole team.', 'Tu vista es solo tuya. «De la clínica» cambia para todo el equipo.') }}
          </p>
        </div>
        <button type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle touch:h-11 touch:w-11" :aria-label="t('Close', 'Cerrar')" data-cy="calendar-settings-close" @click="emit('close')">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </header>

      <div class="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-2 md:overflow-hidden">
        <!-- 1 · Qué se ve en la cita -->
        <section class="flex min-w-0 flex-col gap-3.5 border-b border-line px-4 py-5 md:overflow-y-auto md:border-b-0 md:border-r md:px-[26px]" aria-labelledby="calendar-settings-avisos" data-cy="calendar-view-settings">
          <h3 id="calendar-settings-avisos" class="text-[14.5px] font-semibold text-ink-900">{{ t('What a visit shows', 'Qué se ve en la cita') }}</h3>

          <!-- The grid's own block, with invented patients: what it draws is exactly what the calendar will. -->
          <div class="flex flex-col gap-2 rounded-card bg-surface-subtle p-3" aria-hidden="true" data-cy="calendar-settings-preview">
            <div v-for="v in previews" :key="v.id" :style="{ height: `${PREVIEW_HEIGHT[modelValue.size]}px` }">
              <CalendarAppointmentBlock :view="v" density="day" :height="PREVIEW_HEIGHT[modelValue.size]" :size="modelValue.size" :color="modelValue.color" />
            </div>
          </div>

          <ul class="flex flex-col" :aria-label="t('What a visit shows', 'Qué se ve en la cita')" data-cy="calendar-avisos">
            <li v-for="a in avisos" :key="a.key" class="border-b border-line-divider">
              <button
                type="button"
                role="switch"
                :aria-checked="a.on"
                class="flex min-h-10 w-full items-center gap-3 text-left text-[13.5px] text-ink-800 touch:min-h-12"
                :data-cy="`calendar-aviso-${a.key}`"
                @click="toggleAviso(a.key)"
              >
                <span class="flex w-7 shrink-0 justify-center text-ink-700"><CalendarFlagIcon :kind="a.icon" :size="18" /></span>
                <span class="flex-1">{{ a.label }}</span>
                <span class="relative inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full transition-colors" :class="a.on ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true"><span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="a.on ? 'translate-x-[15px]' : 'translate-x-[3px]'" /></span>
              </button>
            </li>
            <li>
              <button
                type="button"
                role="switch"
                :aria-checked="modelValue.practitionerBadge"
                class="flex min-h-10 w-full items-center gap-3 text-left text-[13.5px] text-ink-800 touch:min-h-12"
                data-cy="calendar-practitioner-badge"
                @click="set({ practitionerBadge: !modelValue.practitionerBadge })"
              >
                <!-- The initial in its ring, as the block draws it. -->
                <span class="flex w-7 shrink-0 justify-center text-ink-700" aria-hidden="true"><span class="flex h-[17px] w-[17px] items-center justify-center rounded-full border-[1.25px] border-current text-[9.5px] font-semibold leading-none">M</span></span>
                <span class="flex-1">{{ t("Practitioner's initial on the visit", 'Inicial del profesional en la cita') }}</span>
                <span class="relative inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full transition-colors" :class="modelValue.practitionerBadge ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true"><span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="modelValue.practitionerBadge ? 'translate-x-[15px]' : 'translate-x-[3px]'" /></span>
              </button>
            </li>
          </ul>
        </section>

        <!-- 2 · Calendario, and De la clínica under it -->
        <section class="flex min-w-0 flex-col gap-1.5 px-4 py-5 md:overflow-y-auto md:px-[26px]" aria-labelledby="calendar-settings-calendar">
          <h3 id="calendar-settings-calendar" class="mb-1.5 text-[14.5px] font-semibold text-ink-900">{{ t('Calendar', 'Calendario') }}</h3>

          <div class="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1.5">
            <span class="flex-1 text-[13.5px] text-ink-800">{{ t('Visit size', 'Tamaño de las citas') }}</span>
            <div role="group" :aria-label="t('Visit size', 'Tamaño de las citas')" class="inline-flex rounded-ctl bg-chip-bg p-0.5" data-cy="calendar-size">
              <button
                v-for="s in sizes"
                :key="s.key"
                type="button"
                class="h-7 rounded-ctlSm px-3 text-[12.5px] font-normal touch:h-10"
                :class="modelValue.size === s.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted hover:text-ink-700'"
                :aria-pressed="modelValue.size === s.key"
                :data-cy="`calendar-size-${s.key}`"
                @click="set({ size: s.key })"
              >
                {{ s.label }}
              </button>
            </div>
          </div>

          <div class="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1.5">
            <span class="flex flex-1 items-center gap-1 text-[13.5px] text-ink-800">{{ t('Visit colour', 'Color de las citas') }}<UiInfoTip :text="colorInfo" /></span>
            <div role="group" :aria-label="t('Visit colour', 'Color de las citas')" class="inline-flex rounded-ctl bg-chip-bg p-0.5" data-cy="calendar-color">
              <button
                v-for="c in colors"
                :key="c.key"
                type="button"
                class="h-7 rounded-ctlSm px-3 text-[12.5px] font-normal touch:h-10"
                :class="modelValue.color === c.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted hover:text-ink-700'"
                :aria-pressed="modelValue.color === c.key"
                :data-cy="`calendar-color-${c.key}`"
                @click="set({ color: c.key })"
              >
                {{ c.label }}
              </button>
            </div>
          </div>

          <div v-if="stackMode" class="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1.5">
            <span class="flex-1 text-[13.5px] text-ink-800">{{ t('Visits at the same time', 'Citas a la misma hora') }}</span>
            <div role="group" :aria-label="t('Visits at the same time', 'Citas a la misma hora')" class="inline-flex rounded-ctl bg-chip-bg p-0.5" data-cy="stack-mode">
              <button
                v-for="m in stackModes"
                :key="m.key"
                type="button"
                class="flex h-7 items-center gap-1.5 rounded-ctlSm px-3 text-[12.5px] font-normal touch:h-10"
                :class="stackMode === m.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted hover:text-ink-700'"
                :aria-pressed="stackMode === m.key"
                :data-cy="`stack-mode-${m.key}`"
                @click="emit('update:stackMode', m.key)"
              >
                <svg v-if="m.key === 'columns'" class="shrink-0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h5v16H3zM9.5 4h5v16h-5zM16 4h5v16h-5z" /></svg>
                <svg v-else class="shrink-0" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true"><path d="M3 3h18v5H3zM3 9.5h18v5H3zM3 16h18v5H3z" /></svg>
                {{ m.label }}
              </button>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            :aria-checked="openHoursOnly"
            class="flex min-h-10 w-full items-center justify-between gap-3 text-left text-[13.5px] text-ink-800 touch:min-h-12"
            data-cy="display-openHoursOnly"
            @click="emit('toggleOpenHours')"
          >
            {{ t('Opening hours only', 'Solo horario de apertura') }}
            <span class="relative inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full transition-colors" :class="openHoursOnly ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true"><span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="openHoursOnly ? 'translate-x-[15px]' : 'translate-x-[3px]'" /></span>
          </button>

          <!-- Qué citas se ven: which visits are on screen at all. -->
          <div class="mt-4 border-t border-line pt-4" data-cy="calendar-show">
            <h3 class="mb-1 text-[14.5px] font-semibold text-ink-900">{{ t('Which visits show', 'Qué citas se ven') }}</h3>
            <ul class="flex flex-col">
              <!-- The name is the switch's label (click it to flip), its «i» says what it does. -->
              <li v-for="(r, i) in showRows" :key="r.key" class="flex min-h-10 items-center gap-1 touch:min-h-12" :class="i < showRows.length - 1 ? 'border-b border-line-divider' : ''">
                <label :for="`calendar-show-${r.key}`" class="cursor-pointer text-[13.5px] text-ink-800">{{ r.label }}</label>
                <UiInfoTip :text="r.hint" />
                <span class="flex-1" />
                <button
                  :id="`calendar-show-${r.key}`"
                  type="button"
                  role="switch"
                  :aria-checked="show[r.key]"
                  :aria-description="r.hint"
                  class="flex h-10 shrink-0 items-center pl-3 touch:h-12"
                  :data-cy="`calendar-show-${r.key}`"
                  @click="emit('toggleShow', r.key)"
                >
                  <span class="relative inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full transition-colors" :class="show[r.key] ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true"><span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="show[r.key] ? 'translate-x-[15px]' : 'translate-x-[3px]'" /></span>
                </button>
              </li>
            </ul>
          </div>

          <!-- De la clínica: shared by everyone, for those who may change it. -->
          <div v-if="showClinic" class="mt-4 border-t border-line pt-4" data-cy="calendar-clinic-settings">
            <div class="mb-2 flex items-center gap-2">
              <svg class="text-ink-muted" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM8 11V7a4 4 0 0 1 8 0v4" /></svg>
              <h3 class="text-[14.5px] font-semibold text-ink-900">{{ t('Clinic', 'De la clínica') }}</h3>
            </div>
            <CalendarClinicSettingsFields @saving="(v: boolean) => (clinicSaving = v)" />
          </div>
        </section>
      </div>

      <footer class="flex shrink-0 items-center gap-3 border-t border-line px-4 py-3 md:px-7">
        <span class="grow" />
        <span v-if="clinicSaving" class="text-[12px] text-ink-faint" aria-live="polite">{{ t('Saving…', 'Guardando…') }}</span>
        <button type="button" class="flex h-9 items-center rounded-ctl bg-brand px-4 text-[13.5px] font-semibold text-brand-on hover:bg-brand-hover touch:h-11" data-cy="calendar-settings-done" @click="emit('close')">{{ t('Done', 'Hecho') }}</button>
      </footer>
    </aside>
  </div>
</template>
