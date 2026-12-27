<script setup lang="ts">
// What must not be missed on a visit, always in view: the red flag and the
// yellow one.
defineProps<{ red: string | null; yellow: string | null }>()
const t = useT()
</script>

<template>
  <div v-if="red" class="mb-1.5 flex items-start gap-2.5 rounded-[10px] border border-danger-border bg-danger-bg px-3.5 py-2.5 text-[14px] font-medium leading-[1.45] text-danger-text" role="note" :aria-label="t('Red flag', 'Alerta roja')" data-cy="visit-red-flags">
    <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14V2.5M4 3h7.5l-1.5 2.75L11.5 8.5H4" /></svg>
    <span class="min-w-0 whitespace-pre-wrap break-words">{{ red }}</span>
  </div>
  <div v-if="yellow" class="mb-1.5 flex items-start gap-2.5 rounded-[10px] border border-warning-border bg-warning-bg px-3.5 py-2.5 text-[14px] leading-[1.45] text-warning-text" role="note" :aria-label="t('Yellow flag', 'Alerta amarilla')" data-cy="visit-yellow-flag">
    <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14V2.5M4 3h7.5l-1.5 2.75L11.5 8.5H4" /></svg>
    <span class="min-w-0 whitespace-pre-wrap break-words">{{ yellow }}</span>
  </div>
</template>
