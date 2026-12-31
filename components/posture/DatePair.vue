<script setup lang="ts">
// "6 oct 2026 → 24 nov 2026": which two assessments (or visits) are compared.
// `to` is the one looked at and can be any of them; `from` is an earlier one,
// or none when `optional`. Moving `to` before `from` moves `from` with it, so
// the pair is always in order. With a single one there is nothing to choose
// and it is just its date. Shared with mobile/.
const props = defineProps<{
  /** Oldest first. */
  items: { id: string; at: string }[]
  /** Offers "no comparison" on the left. */
  optional?: boolean
  /** data-cy of the two selects: `<cy>-from`, `<cy>-to`. */
  cy: string
}>()
const from = defineModel<string>('from', { required: true })
const to = defineModel<string>('to', { required: true })

const t = useT()
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const day = (iso: string) => new Date(iso).toLocaleDateString(locale.value, { day: 'numeric', month: 'short', year: 'numeric' })
// Two on the same day are told apart by their time.
const label = (item: { id: string; at: string }) => {
  const d = day(item.at)
  return props.items.some((x) => x.id !== item.id && day(x.at) === d) ? `${d}, ${new Date(item.at).toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' })}` : d
}
const index = (id: string) => props.items.findIndex((x) => x.id === id)
const earlier = computed(() => props.items.slice(0, Math.max(0, index(to.value))))

function pickTo(id: string) {
  to.value = id
  if (from.value && index(from.value) >= index(id)) from.value = index(id) > 0 ? props.items[0]!.id : ''
  else if (!from.value && !props.optional && index(id) > 0) from.value = props.items[0]!.id
}
</script>

<template>
  <p v-if="items.length === 1" class="text-[13.5px] tabular-nums text-ink-900" :data-cy="`${cy}-date`">{{ label(items[0]!) }}</p>
  <div v-else-if="items.length" class="flex min-w-0 items-center gap-2">
    <UiSelect v-model="from" class="min-w-0 flex-1 sm:w-[150px] sm:flex-none" :disabled="!earlier.length" :aria-label="t('From', 'Desde')" :data-cy="`${cy}-from`">
      <option v-if="optional || !earlier.length" value="">{{ t('No comparison', 'Sin comparar') }}</option>
      <option v-for="x in earlier" :key="x.id" :value="x.id">{{ label(x) }}</option>
    </UiSelect>
    <svg class="h-3.5 w-3.5 shrink-0 text-ink-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
    <UiSelect :model-value="to" class="min-w-0 flex-1 sm:w-[150px] sm:flex-none" :aria-label="t('To', 'Hasta')" :data-cy="`${cy}-to`" @update:model-value="pickTo(String($event))">
      <option v-for="x in items" :key="x.id" :value="x.id">{{ label(x) }}</option>
    </UiSelect>
  </div>
</template>
