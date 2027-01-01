<script setup lang="ts">
// What a list is being filtered by, and how to undo any one of it. A
// filtered list and an empty one otherwise look the same.
defineProps<{ filters: { key: string; label: string; clear: () => void }[]; cy?: string }>()
const emit = defineEmits<{ clear: [] }>()
const t = useT()
</script>

<template>
  <div v-if="filters.length" class="flex flex-wrap items-center gap-1.5">
    <span v-for="f in filters" :key="f.key" :data-cy="cy" class="inline-flex items-center gap-1 rounded-pill border border-line bg-surface py-0.5 pl-2.5 pr-1 text-[12.5px] text-ink-700">
      {{ f.label }}
      <button
        type="button"
        :aria-label="`${t('Remove filter', 'Quitar filtro')}: ${f.label}`"
        class="flex h-4 w-4 items-center justify-center rounded-full text-ink-faint outline-none hover:bg-surface-subtle hover:text-ink-700 focus-visible:shadow-focus touch:h-8 touch:w-8"
        @click="f.clear()"
      >
        <svg viewBox="0 0 10 10" aria-hidden="true" class="h-2.5 w-2.5"><path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
      </button>
    </span>
    <UiBtn variant="link" tone="muted" size="sm" class="px-1.5 py-0.5 touch:min-h-11" @click="emit('clear')">{{ t('Clear all', 'Quitar todo') }}</UiBtn>
  </div>
</template>
