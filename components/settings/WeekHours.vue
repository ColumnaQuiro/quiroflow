<script setup lang="ts">
import type { BusinessHours } from '~/utils/businessHours'
import { WEEK, afternoonStart, type HoursProblem } from '~/utils/clinicHours'

// The compact week (canvas Ajustes 4, decision 5): one hairline row a day, a
// black switch, its ranges as two times each, and a «+» for another range.
// The same component for a location's opening hours and for a practitioner's
// own, so both read alike. Same shape as clinics.business_hours: a closed day
// is an empty list. No "copy Monday to the week" button any more -- the board
// dropped it, and a week is seven rows.
const props = defineProps<{ modelValue: BusinessHours; problems: Record<string, HoursProblem>; emptyNote?: string; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [BusinessHours] }>()
const t = useT()

// What a day had before it was switched off, so switching it back on returns
// it rather than a default.
const lastOpen: Record<string, [string, string][]> = {}

function set(day: string, ranges: [string, string][]) {
  emit('update:modelValue', { ...props.modelValue, [day]: ranges })
}
function toggle(day: string) {
  const ranges = props.modelValue[day] ?? []
  if (ranges.length > 0) {
    lastOpen[day] = ranges.map(([s, e]) => [s, e])
    set(day, [])
  } else {
    set(day, lastOpen[day] ?? [['09:00', '14:00']])
  }
}
function edit(day: string, i: number, end: 0 | 1, value: string) {
  const ranges = (props.modelValue[day] ?? []).map(([s, e]) => [s, e] as [string, string])
  ranges[i]![end] = value
  set(day, ranges)
}
function addRange(day: string) {
  const ranges = props.modelValue[day] ?? []
  const last = ranges[ranges.length - 1]
  set(day, [...ranges, last ? [last[1], last[1] < '20:00' ? '20:00' : '23:59'] : ['16:00', '20:00']])
}
function removeRange(day: string, i: number) {
  set(day, (props.modelValue[day] ?? []).filter((_, j) => j !== i))
}

// Ranges that start in the small hours and most likely mean the afternoon.
const smallHours = (day: string) => (props.modelValue[day] ?? []).flatMap((r, i) => {
  const later = afternoonStart(r)
  return later ? [{ i, start: r[0], later }] : []
})

function problemText(p: HoursProblem) {
  if (p === 'incomplete') return t('Fill in both times.', 'Completa las dos horas.')
  if (p === 'backwards') return t('A range ends before it starts.', 'Un tramo termina antes de empezar.')
  return t('Two ranges overlap.', 'Dos tramos se solapan.')
}

const timeInput = 'h-9 w-[92px] rounded-ctl border border-line-control bg-surface px-2 tabular-nums text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none disabled:bg-surface-subtle touch:h-11'
</script>

<template>
  <div class="flex flex-col" data-cy="week-hours">
    <!-- Every day empty is "not configured" (hasBusinessHoursConfigured),
    not "closed all week": say what that means where it is used. -->
    <p v-if="emptyNote && WEEK.every((d) => (modelValue[d.key] ?? []).length === 0)" class="pb-3 text-[13.5px] leading-snug text-ink-500" data-cy="hours-not-set">
      {{ emptyNote }}
    </p>
    <div
      v-for="(d, i) in WEEK"
      :key="d.key"
      data-cy="hours-day"
      :data-day="d.key"
      class="flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2"
      :class="i === WEEK.length - 1 ? 'border-b' : ''"
    >
      <span class="w-[96px] shrink-0 text-[14.5px] text-ink-900">{{ t(d.en, d.es) }}</span>
      <button
        type="button"
        role="switch"
        data-cy="hours-day-toggle"
        :disabled="disabled"
        :aria-checked="(modelValue[d.key] ?? []).length > 0"
        :aria-label="t(`Open on ${d.en}`, `Abierto el ${d.es.toLowerCase()}`)"
        class="relative h-[22px] w-[38px] shrink-0 rounded-full disabled:cursor-not-allowed disabled:opacity-50"
        :class="(modelValue[d.key] ?? []).length > 0 ? 'bg-ink-900' : 'bg-toggle-off'"
        @click="toggle(d.key)"
      >
        <span class="absolute left-[3px] top-[3px] h-4 w-4 rounded-full bg-surface shadow-card transition-transform" :class="(modelValue[d.key] ?? []).length > 0 ? 'translate-x-4' : 'translate-x-0'" />
      </button>
      <div v-if="(modelValue[d.key] ?? []).length > 0" class="flex flex-1 flex-wrap items-center gap-x-4 gap-y-2">
        <span v-for="(r, j) in modelValue[d.key]" :key="j" class="group inline-flex items-center gap-1.5" data-cy="hours-range">
          <input
            type="time"
            :value="r[0]"
            :disabled="disabled"
            :aria-label="t(`${d.en} range ${j + 1} opens`, `${d.es}, tramo ${j + 1}, abre`)"
            :class="timeInput"
            @input="edit(d.key, j, 0, ($event.target as HTMLInputElement).value)"
          />
          <span class="text-ink-500" aria-hidden="true">–</span>
          <input
            type="time"
            :value="r[1]"
            :disabled="disabled"
            :aria-label="t(`${d.en} range ${j + 1} closes`, `${d.es}, tramo ${j + 1}, cierra`)"
            :class="timeInput"
            @input="edit(d.key, j, 1, ($event.target as HTMLInputElement).value)"
          />
          <button
            v-if="!disabled && (modelValue[d.key] ?? []).length > 1"
            type="button"
            data-cy="hours-remove-range"
            class="flex h-8 w-8 items-center justify-center rounded-ctl text-ink-faint3 hover:bg-surface-subtle hover:text-ink-700 touch:h-11 touch:w-11"
            :aria-label="t(`Remove ${r[0]}–${r[1]}`, `Quitar ${r[0]}–${r[1]}`)"
            :title="t('Remove range', 'Quitar tramo')"
            @click="removeRange(d.key, j)"
          ><UiCloseIcon class="!h-3.5 !w-3.5" /></button>
        </span>
        <button
          v-if="!disabled"
          type="button"
          data-cy="hours-add-range"
          class="flex h-8 w-8 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11"
          :aria-label="t(`Add a range on ${d.en}`, `Añadir un tramo el ${d.es.toLowerCase()}`)"
          :title="t('Add range', 'Añadir tramo')"
          @click="addRange(d.key)"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>
      </div>
      <span v-else class="flex-1 text-[14px] text-ink-500">{{ t('Closed', 'Cerrado') }}</span>
      <p v-if="problems[d.key]" class="w-full text-[13px] text-danger-text" data-cy="hours-problem">{{ problemText(problems[d.key]!) }}</p>
      <p v-for="s in disabled ? [] : smallHours(d.key)" :key="`small-${s.i}`" class="w-full text-[13px] text-ink-500" data-cy="hours-small-hours">
        {{ t(`It starts at ${s.start}, in the middle of the night.`, `Empieza a las ${s.start}, de madrugada.`) }}
        <button type="button" class="text-ink-900 underline decoration-line-control underline-offset-[3px] touch:min-h-[44px]" data-cy="hours-use-afternoon" @click="edit(d.key, s.i, 0, s.later)">{{ t(`Change it to ${s.later}`, `Cambiar a las ${s.later}`) }}</button>
      </p>
    </div>
  </div>
</template>
