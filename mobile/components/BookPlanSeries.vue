<script setup lang="ts">
// "Reservar el resto del plan" in the booking sheet: every visit the care
// plan still has unbooked, at its cadence, in one go.
defineProps<{
  /** The plan has no end: its next few, rather than what is left. */
  openEnded: boolean
  remaining: number
  max: number
  cadence: string
  /** The dates it would book, once a time is chosen. */
  dates: string
}>()
const on = defineModel<boolean>({ required: true })
const t = useT()
</script>

<template>
  <div class="border-t border-line-row pt-2.5" data-cy="book-plan-series">
    <label class="flex min-h-11 items-center justify-between gap-3 text-[15px] text-ink-900">
      <span>
        <template v-if="openEnded">{{ t(`Book the next ${remaining} visits`, `Reservar las próximas ${remaining} visitas`) }}</template>
        <template v-else>{{ t(`Book the rest of the plan (${Math.min(remaining, max)} visits)`, `Reservar el resto del plan (${Math.min(remaining, max)} visitas)`) }}</template>
        <span class="block text-[13px] text-ink-muted">{{ cadence }}</span>
      </span>
      <input v-model="on" type="checkbox" class="h-5 w-5 shrink-0 accent-brand" data-cy="book-plan-series-toggle" />
    </label>
    <p v-if="dates" class="mt-1 text-[13px] leading-snug text-ink-muted" data-cy="book-plan-series-dates">{{ dates }}</p>
    <p v-if="on && remaining > max" class="mt-1 text-[13px] text-ink-muted">{{ t(`The first ${max}; book the rest later.`, `Las primeras ${max}; el resto, más adelante.`) }}</p>
  </div>
</template>
