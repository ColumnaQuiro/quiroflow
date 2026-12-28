<script setup lang="ts">
// One line of an account: what it is on the left, how much on the right.
defineProps<{ label: string; value?: string; hint?: string; info?: string; strong?: boolean; cy?: string }>()
</script>

<template>
  <div class="flex items-center justify-between gap-6 border-b border-line-divider py-3 last:border-b-0">
    <div class="min-w-0 text-[14px]" :class="strong ? 'font-semibold text-ink-900' : 'text-ink-700'">
      <span class="inline-flex items-center gap-1">{{ label }}<UiInfoTip v-if="info" :text="info" /></span>
      <span v-if="hint" class="mt-0.5 block text-[12.5px] font-normal leading-snug text-ink-muted">{{ hint }}</span>
    </div>
    <div class="shrink-0 whitespace-nowrap text-[14px] tabular-nums text-ink-900" :class="strong ? 'font-semibold' : ''" :data-cy="cy"><slot>{{ value }}</slot></div>
  </div>
</template>
