<script setup lang="ts">
import type { AppointmentStage } from '~/utils/appointmentStage'
import { STAGE_TONE, STAGE_TONE_CLASS } from '~/composables/useAppointmentStage'

// How the calendar draws itself, and what its marks mean, inside the "Today"
// drawer on a phone. On a tablet or a computer the same switches are in the
// calendar's settings panel (CalendarSettingsPanel). It used to be two cards in a permanent 238px column
// beside the grid; nobody reads a legend all day, so it no longer costs the
// grid that width.

export type DisplayKey = 'privacyMode' | 'showAvailability' | 'showCancelled' | 'hideNoShows' | 'hideRescheduled' | 'hideDeleted' | 'openHoursOnly'

const props = defineProps<{
  settings: Record<DisplayKey, boolean>
  toggles: { key: DisplayKey; label: string }[]
  /** Side by side or one under the other; null where it does not apply (month). */
  stackMode: 'columns' | 'rows' | null
  /** How this person draws a visit not firm yet (utils/calendarView): the key says the same. */
  statusLook?: 'icon' | 'dashed'
}>()
const emit = defineEmits<{ toggle: [key: DisplayKey]; 'update:stackMode': [mode: 'columns' | 'rows'] }>()
const t = useT()
const { stageLabel } = useStageLabels()

const STAGE_KEY: AppointmentStage[] = ['pending', 'online', 'resched', 'confirmed', 'arrived', 'withp', 'checkout', 'completed', 'noshow']
const UNFIRM: AppointmentStage[] = ['pending', 'online', 'resched']
// In the icon look a visit not firm yet keeps its colour and the badge says it.
const badgeFor = (stage: AppointmentStage) => (props.statusLook !== 'dashed' && (UNFIRM.includes(stage) || stage === 'confirmed') ? (stage as 'pending' | 'online' | 'resched' | 'confirmed') : null)
const swatch = (stage: AppointmentStage) =>
  props.statusLook !== 'dashed' && UNFIRM.includes(stage)
    ? 'border border-line-control bg-brand-tint'
    : ['pending', 'online'].includes(stage)
    ? 'border-[1.5px] border-dashed border-ink-faint'
    : stage === 'resched'
      ? 'border-[1.5px] border-dashed border-warning-accent bg-warning-bg'
      : stage === 'completed'
        ? 'border border-line bg-surface-subtle'
        : stage === 'noshow'
          ? 'border border-line-control bg-brand-tint opacity-60'
          : 'border border-line-control bg-brand-tint'
const modes = computed(() => [
  { key: 'columns' as const, label: t('Columns', 'En columnas') },
  { key: 'rows' as const, label: t('Rows', 'En filas') },
])
</script>

<template>
  <div class="text-[12.5px]">
    <template v-if="stackMode">
      <p class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Visits at the same time', 'Citas a la misma hora') }}</p>
      <div role="group" :aria-label="t('Visits at the same time', 'Citas a la misma hora')" class="mt-2 grid h-8 grid-cols-2 gap-0.5 rounded-ctl border border-line-control bg-surface p-0.5 touch:h-11" data-cy="stack-mode">
        <button
          v-for="m in modes"
          :key="m.key"
          type="button"
          class="flex h-full min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[5px] px-2 font-normal"
          :class="stackMode === m.key ? 'bg-chip-bg text-ink-900' : 'text-ink-muted hover:bg-surface-subtle'"
          :aria-pressed="stackMode === m.key"
          :data-cy="`stack-mode-${m.key}`"
          @click="emit('update:stackMode', m.key)"
        >
          <svg v-if="m.key === 'columns'" class="shrink-0" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="1.5" y="2.5" width="3.6" height="11" rx="1" /><rect x="6.2" y="2.5" width="3.6" height="11" rx="1" /><rect x="10.9" y="2.5" width="3.6" height="11" rx="1" /></svg>
          <svg v-else class="shrink-0" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="3.6" rx="1" /><rect x="1.5" y="6.2" width="13" height="3.6" rx="1" /><rect x="1.5" y="10.9" width="13" height="3.6" rx="1" /></svg>
          <span class="truncate">{{ m.label }}</span>
        </button>
      </div>
      <div class="-mx-3.5 my-3 h-px bg-line-divider" />
    </template>

    <p class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Show', 'Mostrar') }}</p>
    <div class="mt-1">
      <button
        v-for="toggle in toggles"
        :key="toggle.key"
        type="button"
        role="switch"
        :aria-checked="settings[toggle.key]"
        :data-cy="`display-${toggle.key}`"
        class="flex h-8 w-full items-center justify-between gap-2 text-left text-ink-600 touch:h-11"
        @click="emit('toggle', toggle.key)"
      >
        {{ toggle.label }}
        <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="settings[toggle.key] ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
          <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="settings[toggle.key] ? 'translate-x-[14px]' : 'translate-x-0.5'" />
        </span>
      </button>
    </div>

    <div class="-mx-3.5 my-3 h-px bg-line-divider" />

    <p class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('Key', 'Leyenda') }}</p>
    <p class="mt-1 text-[11.5px] leading-snug text-ink-muted">{{ statusLook === 'dashed' ? t('Dashed border: not confirmed yet. Red: money owed.', 'Borde discontinuo: sin confirmar. Rojo: dinero pendiente.') : t('Amber icon: not firm yet. Red: money owed.', 'Icono ámbar: aún no está firme. Rojo: dinero pendiente.') }}</p>
    <div class="mt-2 space-y-1.5">
      <div v-for="stage in STAGE_KEY" :key="stage" class="flex items-center gap-2 text-ink-600">
        <span class="h-3 w-4 shrink-0 rounded-[3px]" :class="swatch(stage)" aria-hidden="true" />
        <CalendarStatusBadge v-if="badgeFor(stage)" :kind="badgeFor(stage)!" :size="14" :label="stageLabel(stage)" :title="stageLabel(stage)" />
        <span v-else class="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-normal" :class="stage === 'noshow' ? 'text-warning-accent' : STAGE_TONE_CLASS[STAGE_TONE[stage]]">
          <CalendarStageIcon :stage="stage" />{{ stageLabel(stage) }}
        </span>
      </div>
    </div>
    <!-- The alerts a block draws (AlertChip), as it draws them. The € dot is
         week view's and narrow columns' stand-in for the owes chip. -->
    <ul class="mt-3 space-y-1.5 text-ink-600" data-cy="calendar-icon-key">
      <li class="flex items-center gap-2">
        <span class="flex w-12 shrink-0 justify-center"><CalendarAlertChip kind="owes" text="30,00 €" :size="16" :label="t('Owes money', 'Debe dinero')" /></span>
        {{ t('Owes money (the whole balance)', 'Debe dinero (todo su saldo)') }}
      </li>
      <li class="flex items-center gap-2">
        <span class="flex w-12 shrink-0 justify-center"><CalendarAlertChip kind="bono" text="5/10" :size="16" :label="t('Bono', 'Bono')" /></span>
        {{ t('Bono: sessions left of the total', 'Bono: sesiones que quedan del total') }}
      </li>
      <li class="flex items-center gap-2">
        <span class="flex w-12 shrink-0 justify-center"><CalendarAlertChip kind="bonoEnding" text="1/10" :size="16" :label="t('Bono ending', 'Bono por terminar')" /></span>
        {{ t('Bono on its last session', 'Bono en su última sesión') }}
      </li>
      <li class="flex items-center gap-2">
        <span class="flex w-12 shrink-0 justify-center"><CalendarAlertChip kind="noNext" :size="16" :label="t('No next visit booked', 'Sin próxima cita reservada')" /></span>
        {{ t('No next visit booked', 'Sin próxima cita reservada') }}
      </li>
      <li class="flex items-center gap-2">
        <span class="flex w-12 shrink-0 justify-center"><CalendarAlertChip kind="birthday" :size="16" :label="t('Birthday today', 'Cumpleaños hoy')" /></span>
        {{ t('The patient’s birthday falls on the visit', 'La cita cae en el cumpleaños del paciente') }}
      </li>
      <li class="flex items-center gap-2">
        <span class="flex w-12 shrink-0 justify-center"><CalendarAlertChip kind="redFlag" :size="16" :label="t('Red flags', 'Señales rojas')" /></span>
        {{ t('Red flags on the record', 'Señales rojas en la ficha') }}
      </li>
      <li class="flex items-center gap-2">
        <span class="flex w-12 shrink-0 justify-center"><CalendarAlertChip kind="forms" text="2" :size="16" :label="t('Forms not completed', 'Formularios sin completar')" /></span>
        {{ t('Forms not completed (how many)', 'Formularios sin completar (cuántos)') }}
      </li>
    </ul>
  </div>
</template>
