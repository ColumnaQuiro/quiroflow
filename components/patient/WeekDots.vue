<script setup lang="ts">
import { thisWeek, type Day } from '../../utils/careStreak'
import { weekdayInitials } from '../../utils/uiLanguage'

// This week, Monday to Sunday, as seven circles: ink the days it was done,
// outlined today while it is still open, grey the rest.
const props = defineProps<{ done: Set<Day>; today: Day }>()
const t = useT()
const { preference } = useLang()
const days = computed(() => thisWeek(props.today).map((d, i) => ({ day: d, initial: weekdayInitials(preference.value)[i]!, done: props.done.has(d), today: d === props.today })))
</script>

<template>
  <ol class="flex justify-between sm:justify-start sm:gap-3.5" :aria-label="t('This week', 'Esta semana')">
    <li
      v-for="d in days"
      :key="d.day"
      class="flex h-[34px] w-[34px] items-center justify-center rounded-full border text-[12px] font-semibold"
      :class="[d.done ? 'bg-ink-900 text-surface' : d.today ? 'text-ink-900' : 'bg-chip-bg text-ink-muted', d.done || d.today ? 'border-ink-900' : 'border-transparent']"
      :data-done="d.done || undefined"
    >
      <span aria-hidden="true">{{ d.initial }}</span>
      <span class="sr-only">{{ d.day }}{{ d.done ? `, ${t('done', 'hecho')}` : '' }}</span>
    </li>
  </ol>
</template>
