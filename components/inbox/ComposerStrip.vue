<script setup lang="ts">
// The one line above the message box, for the one thing that matters about
// what is about to be written: it is a note, it answers a message, it is the
// receptionist's draft, or it is our turn.
defineProps<{ title: string; text?: string; action?: string; note?: boolean; cy: string; run: () => void }>()
</script>

<template>
  <div class="flex min-h-10 items-center gap-2 border-b py-1 pl-4 pr-2 text-[13px]" :class="note ? 'border-warning-border' : 'border-line-row'" :data-cy="cy">
    <p class="min-w-0 flex-1 truncate text-ink-muted" :title="text">
      <span class="mr-1.5 font-medium text-ink-900">{{ title }}</span>
      <span v-if="text" :data-test="cy === 'your-turn' ? 'ai-banner-reason' : undefined">{{ text }}</span>
    </p>
    <UiBtn v-if="action" variant="ghost" size="sm" class="shrink-0" :data-test="cy === 'your-turn' ? 'mark-handled' : undefined" :data-cy="`${cy}-action`" @click="run()">{{ action }}</UiBtn>
  </div>
</template>
