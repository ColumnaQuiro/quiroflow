<script setup lang="ts">
// "El día", at the top of Mi Día's right-hand column: how much of the day is
// done, as a number and a thin bar, and where the rest stands. Counts only --
// no money on Mi Día.
const props = defineProps<{
  total: number
  done: number
  noShow: number
  /** Arrived and waiting; 0 where the clinic does not mark arrivals. */
  inRoom: number
  toCome: number
  marksArrival: boolean
}>()
const t = useT()
const pct = computed(() => (props.total ? Math.round((props.done / props.total) * 100) : 0))
const line = computed(() => {
  const parts: string[] = []
  if (props.marksArrival && props.inRoom) parts.push(t(`${props.inRoom} in the room`, `${props.inRoom} en sala`))
  if (props.toCome || !parts.length) parts.push(t(`${props.toCome} to come`, `${props.toCome} por venir`))
  if (props.noShow) parts.push(props.noShow === 1 ? t('1 no-show', '1 no vino') : t(`${props.noShow} no-shows`, `${props.noShow} no vinieron`))
  return parts.join(' · ')
})
</script>

<template>
  <section class="flex flex-col gap-3" data-cy="myday-summary">
    <h3 class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted2">{{ t('The day', 'El día') }}</h3>
    <p class="text-[14px] text-ink-muted2">
      <span class="text-[26px] font-medium tabular-nums text-ink-900" data-cy="myday-summary-done">{{ done }}</span>
      {{ t(`of ${total} done`, `de ${total} hechas`) }}
    </p>
    <div class="h-0.5 rounded-full bg-line" role="progressbar" :aria-valuenow="done" aria-valuemin="0" :aria-valuemax="total" :aria-label="t('Visits done', 'Visitas hechas')">
      <div class="h-full rounded-full bg-ink-900" :style="{ width: `${pct}%` }" />
    </div>
    <p class="text-[12.5px] text-ink-muted2 tabular-nums">{{ line }}</p>
  </section>
</template>
