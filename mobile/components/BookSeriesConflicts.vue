<script setup lang="ts">
// Dates of a booking that do not fit, put to the desk before anything is
// booked: skip them, book them anyway, or go back -- the web panel's three
// choices (components/calendar/SeriesConflicts.vue).
const props = defineProps<{ total: number; problems: { key: string; label: string; reason: string }[] }>()
const emit = defineEmits<{ resolve: [choice: 'skip' | 'all']; back: [] }>()
const t = useT()
const rest = computed(() => props.total - props.problems.length)
</script>

<template>
  <div role="alert" class="flex flex-col gap-2 border-t border-line pt-3 text-[13px]" data-cy="book-series-conflicts">
    <p class="text-warning-text">{{ t(`${problems.length} of ${total} dates don’t fit`, `${problems.length} de ${total} fechas no caben`) }}</p>
    <ul class="space-y-0.5">
      <li v-for="p in problems" :key="p.key" class="text-ink-700" data-cy="book-series-conflict">{{ p.label }} · {{ p.reason }}</li>
    </ul>
    <div class="flex flex-wrap gap-2">
      <AppButton v-if="rest > 0" variant="primary" data-cy="book-series-skip" @click="emit('resolve', 'skip')">{{ t(`Book the other ${rest}`, `Reservar las otras ${rest}`) }}</AppButton>
      <AppButton data-cy="book-series-anyway" @click="emit('resolve', 'all')">{{ t('Book all anyway', 'Reservar todas igualmente') }}</AppButton>
      <AppButton variant="quiet" @click="emit('back')">{{ t('Back', 'Volver') }}</AppButton>
    </div>
  </div>
</template>
