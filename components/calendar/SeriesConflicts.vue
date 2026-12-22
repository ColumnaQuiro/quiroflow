<script setup lang="ts">
// The dates of a series that do not fit, and what to do about them: skip
// those, book them anyway, or go back. Nothing has been written while this
// question is open (NewAppointmentPanel's pendingSeries).
import type { SeriesProblem } from '~/utils/repeatSeries'
import { formatTime } from '~/utils/billing'

const props = defineProps<{ problems: SeriesProblem[]; total: number }>()
const emit = defineEmits<{ skip: []; all: []; back: [] }>()
const t = useT()
const { formatWeekdayDate } = useDates()

const keep = computed(() => props.total - props.problems.length)
function problemReason(p: SeriesProblem) {
  const reasons: string[] = []
  if (p.clash) reasons.push(t(`With ${p.clash.label} at ${formatTime(new Date(p.clash.start))}`, `Con ${p.clash.label} a las ${formatTime(new Date(p.clash.start))}`))
  if (p.outOfHours) reasons.push(t('Not working then', 'Fuera de horario'))
  return reasons.join(' · ')
}
</script>

<template>
  <div role="alert" class="flex flex-col gap-2 rounded-ctl border border-warning-border bg-warning-bg px-3 py-2.5 text-[13px]" data-cy="create-series-conflicts">
    <strong class="text-warning-text">{{
      t(
        `${problems.length} of ${total} dates don’t fit`,
        `${problems.length} de ${total} fechas no caben`,
      )
    }}</strong>
    <ul class="flex max-h-32 flex-col gap-1 overflow-y-auto">
      <li v-for="p in problems" :key="p.index" class="flex flex-wrap gap-x-2 text-ink-700" data-cy="create-series-conflict">
        <span class="font-normal">{{ formatWeekdayDate(p.start) }} · {{ formatTime(p.start) }}</span>
        <span class="text-ink-500">{{ problemReason(p) }}</span>
      </li>
    </ul>
    <div class="flex flex-wrap gap-2">
      <button
        v-if="keep > 0"
        type="button"
        class="h-9 touch:h-11 rounded-ctl bg-brand px-3 text-[13px] font-normal text-brand-on hover:bg-brand-hover"
        data-cy="create-series-skip"
        @click="emit('skip')"
      >
        {{ t(`Skip them, book the other ${keep}`, `Saltarlas y reservar las otras ${keep}`) }}
      </button>
      <button type="button" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[13px] font-normal text-ink-700 hover:border-line-controlHover" data-cy="create-series-anyway" @click="emit('all')">
        {{ t('Book all anyway', 'Reservar todas igualmente') }}
      </button>
      <button type="button" class="h-9 touch:h-11 rounded-ctl px-3 text-[13px] font-normal text-brand-text hover:bg-surface" data-cy="create-series-back" @click="emit('back')">
        {{ t('Go back', 'Volver') }}
      </button>
    </div>
  </div>
</template>
