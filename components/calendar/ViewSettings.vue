<script setup lang="ts">
import type { CalendarAviso, CalendarOpenOn, CalendarSize, CalendarViewPrefs } from '../../utils/calendarView'

// The gear's "Tu vista": how big a visit is drawn, which flags this person
// wants on it, and what a click opens. Above the display switches that were
// already there (CalendarDisplayOptions). Per person, per browser
// (utils/calendarView): the front desk and a chiropractor want different
// views of the same day.

const props = defineProps<{ modelValue: CalendarViewPrefs }>()
const emit = defineEmits<{ 'update:modelValue': [value: CalendarViewPrefs] }>()
const t = useT()

const sizes = computed<{ key: CalendarSize; label: string; note: string }[]>(() => [
  { key: 'compact', label: t('Compact', 'Compacta'), note: t('One line: the name, with the flags as coloured stripes underneath. Most of the day fits on screen.', 'Una línea: el nombre, con los avisos como rayas de color debajo. Cabe casi todo el día.') },
  { key: 'normal', label: t('Normal', 'Normal'), note: t('Name and the important flags; stage and time underneath.', 'Nombre y avisos importantes; estado y hora debajo.') },
  { key: 'wide', label: t('Large', 'Amplia'), note: t('Taller: type of visit and practitioner fit as well. Less of the day on screen.', 'Más alta: caben también el tipo de visita y el profesional. Se ve menos tiempo.') },
])
const sizeNote = computed(() => sizes.value.find((s) => s.key === props.modelValue.size)?.note ?? '')
const avisos = computed<{ key: CalendarAviso; label: string }[]>(() => [
  { key: 'forms', label: t('Forms not filled in', 'Formularios pendientes') },
  { key: 'noNext', label: t('No next visit booked', 'Sin próxima cita') },
])
const openOptions = computed<{ key: CalendarOpenOn; label: string }[]>(() => [
  { key: 'checkout', label: t('Checkout (charge and book next)', 'Salida (cobrar y reservar)') },
  { key: 'panel', label: t('The full visit', 'La cita completa') },
])

function set(patch: Partial<CalendarViewPrefs>) {
  emit('update:modelValue', { ...props.modelValue, ...patch, avisos: { ...props.modelValue.avisos, ...(patch.avisos ?? {}) } })
}
</script>

<template>
  <div class="text-[12.5px]" data-cy="calendar-view-settings">
    <p class="text-[11px] font-[640] uppercase tracking-[.07em] text-ink-faint">{{ t('Visit size · your view', 'Tamaño de las citas · tu vista') }}</p>
    <div role="group" :aria-label="t('Visit size', 'Tamaño de las citas')" class="mt-2 grid h-8 grid-cols-3 gap-0.5 rounded-ctl border border-line-control bg-surface p-0.5 touch:h-11" data-cy="calendar-size">
      <button
        v-for="s in sizes"
        :key="s.key"
        type="button"
        class="flex h-full min-w-0 items-center justify-center whitespace-nowrap rounded-[5px] px-2 font-medium"
        :class="modelValue.size === s.key ? 'bg-chip-bg text-ink-900' : 'text-ink-muted hover:bg-surface-subtle'"
        :aria-pressed="modelValue.size === s.key"
        :data-cy="`calendar-size-${s.key}`"
        @click="set({ size: s.key })"
      >
        {{ s.label }}
      </button>
    </div>
    <p class="mt-1.5 text-[12px] leading-snug text-ink-muted">{{ sizeNote }}</p>

    <div class="-mx-3.5 my-3 h-px bg-line-divider" />

    <p class="text-[11px] font-[640] uppercase tracking-[.07em] text-ink-faint">{{ t('Flags on a visit', 'Avisos en la cita') }}</p>
    <p class="mt-1 text-[12px] leading-snug text-ink-muted">{{ t('Money owed, the stage, the bono and red flags always show.', 'Lo que debe, el estado, el bono y las banderas rojas salen siempre.') }}</p>
    <div class="mt-1">
      <button
        v-for="a in avisos"
        :key="a.key"
        type="button"
        role="switch"
        :aria-checked="modelValue.avisos[a.key]"
        :data-cy="`calendar-aviso-${a.key}`"
        class="flex h-8 w-full items-center justify-between gap-2 text-left text-ink-600 touch:h-11"
        @click="set({ avisos: { ...modelValue.avisos, [a.key]: !modelValue.avisos[a.key] } })"
      >
        {{ a.label }}
        <span class="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors" :class="modelValue.avisos[a.key] ? 'bg-brand' : 'bg-toggle-off'" aria-hidden="true">
          <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform" :class="modelValue.avisos[a.key] ? 'translate-x-[14px]' : 'translate-x-0.5'" />
        </span>
      </button>
    </div>

    <div class="-mx-3.5 my-3 h-px bg-line-divider" />

    <label class="flex flex-col gap-1.5">
      <span class="text-[11px] font-[640] uppercase tracking-[.07em] text-ink-faint">{{ t('A click on a visit opens', 'Al pulsar una cita se abre') }}</span>
      <select
        :value="modelValue.openOn"
        data-cy="calendar-open-on"
        class="h-8 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none touch:h-11"
        @change="set({ openOn: ($event.target as HTMLSelectElement).value as CalendarOpenOn })"
      >
        <option v-for="o in openOptions" :key="o.key" :value="o.key">{{ o.label }}</option>
      </select>
      <span class="text-[12px] leading-snug text-ink-muted">{{ t('Checkout only opens for a patient in the clinic or a visit left unprocessed; the rest open in full.', 'La salida se abre solo con el paciente en la clínica o una visita sin procesar; el resto se abren completas.') }}</span>
    </label>

    <div class="-mx-3.5 my-3 h-px bg-line-divider" />
  </div>
</template>
