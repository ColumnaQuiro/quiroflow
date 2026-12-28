<script setup lang="ts">
// One line of the panel that opens or asks something.
defineProps<{ label: string; sub?: string | null; meta?: string; app?: boolean; unread?: boolean }>()
const t = useT()
</script>

<template>
  <!-- ui-primitives-ok: a full-width row of the panel -->
  <button
    type="button"
    class="flex w-full items-center gap-3 border-b border-line-row py-1.5 text-left text-ink-900 last:border-b-0 hover:text-brand-text active:text-brand-text"
    :class="app ? 'min-h-[54px] text-[16px]' : 'min-h-[46px] text-[14px]'"
  >
    <span class="min-w-0 flex-1">
      <span class="line-clamp-2" :class="unread && 'font-medium'">{{ label }}</span>
      <span v-if="sub" class="block truncate text-[13px] text-ink-muted">{{ sub }}</span>
    </span>
    <span v-if="unread" class="h-2 w-2 shrink-0 rounded-full bg-brand" :aria-label="t('Unread', 'Sin leer')" role="img" />
    <span v-if="meta" class="shrink-0 text-[13px] tabular-nums text-ink-muted">{{ meta }}</span>
    <HelpIcon v-else name="right" :size="14" class="text-ink-muted" />
  </button>
</template>
