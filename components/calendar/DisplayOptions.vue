<script setup lang="ts">
import type { FlagIconKind } from './FlagIcon.vue'

// How the calendar draws itself, and what its marks mean, inside the "Today"
// drawer on a phone. On a tablet or a computer the same switches are in the
// calendar's settings panel (CalendarSettingsPanel), the privacy eye and the
// filter in the toolbar. It used to be two cards in a permanent 238px column
// beside the grid; nobody reads a legend all day, so it no longer costs the
// grid that width.

export type DisplayKey = 'privacyMode' | 'showCancelled' | 'hideNoShows' | 'hideRescheduled' | 'hideDeleted' | 'openHoursOnly' | 'hideProcessed'

defineProps<{
  settings: Record<DisplayKey, boolean>
  toggles: { key: DisplayKey; label: string }[]
  /** Side by side or one under the other; null where it does not apply (month). */
  stackMode: 'columns' | 'rows' | null
}>()
const emit = defineEmits<{ toggle: [key: DisplayKey]; 'update:stackMode': [mode: 'columns' | 'rows'] }>()
const t = useT()

// The block's line icons (FlagIcon), as it draws them.
const keyRows = computed<{ kind: FlagIconKind; label: string }[]>(() => [
  { kind: 'pending', label: t('Not confirmed yet', 'Sin confirmar') },
  { kind: 'resched', label: t('Wants to move it', 'Quiere cambiar la cita') },
  { kind: 'owes', label: t('Owes money (the whole balance)', 'Debe dinero (todo su saldo)') },
  { kind: 'redFlag', label: t('Red flags on the record', 'Bandera roja en la ficha') },
  { kind: 'forms', label: t('Forms not completed (how many)', 'Formularios sin completar (cuántos)') },
  { kind: 'noNext', label: t('No next visit booked', 'Sin próxima cita reservada') },
  { kind: 'birthday', label: t('The patient’s birthday falls on the visit', 'La cita cae en el cumpleaños del paciente') },
])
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
    <ul class="mt-2 space-y-1.5 text-ink-600" data-cy="calendar-icon-key">
      <li v-for="k in keyRows" :key="k.kind" class="flex items-center gap-2.5">
        <span class="flex w-5 shrink-0 justify-center text-ink-700"><CalendarFlagIcon :kind="k.kind" :size="15" /></span>
        {{ k.label }}
      </li>
    </ul>
  </div>
</template>
