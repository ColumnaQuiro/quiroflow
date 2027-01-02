<script setup lang="ts">
// «Exportar» on a report whose list is the point of it: one button, and the
// formats under it. The page does the exporting; this only offers it.
defineProps<{ items: { label: string; cy: string; action: () => void }[]; disabled?: boolean; loading?: boolean }>()
const t = useT()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
useDismissOnOutside(root, open)
</script>

<template>
  <div ref="root" class="relative" data-pdf-skip>
    <UiBtn size="sm" :disabled="disabled" :loading="loading" aria-haspopup="menu" :aria-expanded="open" data-cy="report-export" @click="open = !open">{{ t('Export', 'Exportar') }}</UiBtn>
    <div v-if="open" role="menu" class="absolute right-0 top-full z-30 mt-1 flex w-40 flex-col rounded-card border border-line bg-surface p-1 shadow-popover">
      <button
        v-for="item in items"
        :key="item.cy"
        type="button"
        role="menuitem"
        class="block w-full rounded-ctl px-3 py-2 text-left text-[13.5px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle touch:py-3"
        :data-cy="item.cy"
        @click="open = false; item.action()"
      >
        {{ item.label }}
      </button>
    </div>
  </div>
</template>
