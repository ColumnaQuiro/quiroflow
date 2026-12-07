<script setup lang="ts">
import type { PanelDay } from '../../composables/usePanelFigures'

// Visits per day of the period: grey bars, today in ink, no legend and no
// axis. Up to two weeks the count sits small above each bar; past that the
// bars are too narrow for it, and it shows on hover instead.
const props = defineProps<{ days: PanelDay[]; loading: boolean; locale: string }>()

const t = useT()
// The bars' area is 150px; the row is 22px taller (h-[172px]) for the figure
// above them. A class, not an inline height: the report-figures specs read
// an inline height with no text as a bar.
const CHART_HEIGHT_PX = 150
const max = computed(() => Math.max(1, ...props.days.map((d) => d.visits)))
const showValues = computed(() => props.days.length <= 14)
const week = computed(() => props.days.length <= 7)

function heightPx(visits: number) {
  return visits === 0 ? 2 : Math.max(4, Math.round((visits / max.value) * CHART_HEIGHT_PX))
}
function dayOf(iso: string) {
  return new Date(`${iso}T00:00:00`)
}
function label(iso: string) {
  const d = dayOf(iso)
  if (week.value) {
    const name = d.toLocaleDateString(props.locale, { weekday: 'short' }).replace('.', '')
    return name.charAt(0).toUpperCase() + name.slice(1)
  }
  return String(d.getDate())
}
// Past a fortnight only every few days carry a label, or they run together.
function labelled(i: number) {
  if (props.days.length <= 14) return true
  return i % 5 === 0 || props.days[i].isToday
}
function tip(day: PanelDay) {
  const date = dayOf(day.date).toLocaleDateString(props.locale, { weekday: 'long', day: 'numeric', month: 'long' })
  return day.visits === 1 ? t(`${date}: 1 visit`, `${date}: 1 visita`) : t(`${date}: ${day.visits} visits`, `${date}: ${day.visits} visitas`)
}
</script>

<template>
  <div data-cy="panel-visits-chart" :aria-busy="loading ? 'true' : undefined">
    <div v-if="loading" class="flex h-[172px] items-end gap-3 border-b border-line">
      <UiSkeleton v-for="(h, i) in [60, 100, 70, 120, 80, 30, 40]" :key="i" class="flex-1 rounded-t-[3px]" :style="{ height: `${h}px` }" />
    </div>
    <template v-else>
      <div class="flex h-[172px] items-end border-b border-line" :class="days.length > 14 ? 'gap-1' : 'gap-3 sm:gap-[18px]'">
        <div v-for="day in days" :key="day.date" class="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" :data-tip="showValues ? undefined : tip(day)">
          <span v-if="showValues" class="text-[12px] tabular-nums" :class="day.isToday ? 'text-ink-900' : 'text-ink-faint'">{{ day.visits || '' }}</span>
          <span class="block w-full rounded-t-[3px]" :class="day.isToday ? 'bg-ink-900' : day.visits ? 'bg-line-control' : 'bg-line'" :style="{ height: `${heightPx(day.visits)}px` }" />
        </div>
      </div>
      <div class="mt-2 flex" :class="days.length > 14 ? 'gap-1' : 'gap-3 sm:gap-[18px]'">
        <span v-for="(day, i) in days" :key="day.date" class="min-w-0 flex-1 text-center text-[12px]" :class="day.isToday ? 'font-semibold text-ink-900' : 'text-ink-muted2'">{{ labelled(i) ? label(day.date) : '' }}</span>
      </div>
    </template>
  </div>
</template>
