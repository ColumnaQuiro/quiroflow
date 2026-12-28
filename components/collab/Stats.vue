<script setup lang="ts">
// The row of large figures at the top of each of these reports.
defineProps<{ items: { label: string; value: string; hint?: string; cy?: string }[] }>()
</script>

<template>
  <dl class="flex flex-wrap gap-x-6 gap-y-5 border-b border-line-divider pb-6" data-pdf-block>
    <div v-for="i in items" :key="i.label" class="min-w-[150px] flex-1">
      <dt class="text-[13px] text-ink-muted">{{ i.label }}</dt>
      <dd class="mt-1.5 whitespace-nowrap text-[23px] font-semibold tabular-nums text-ink-900" :data-cy="i.cy">{{ i.value }}</dd>
      <dd v-if="i.hint" class="mt-1 text-[12.5px] text-ink-muted">{{ i.hint }}</dd>
    </div>
  </dl>
</template>
