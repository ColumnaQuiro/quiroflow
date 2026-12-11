<script setup lang="ts">
const props = defineProps<{ method: string; path: string; scope?: string }>()

// The method as coloured monospace text, not a filled badge: the colour tells
// GET from DELETE at a glance and the row stays quiet.
const TONE: Record<string, string> = {
  GET: 'text-success-text',
  POST: 'text-info-text',
  PATCH: 'text-warning-text',
  PUT: 'text-warning-text',
  DELETE: 'text-danger-text',
}
const tone = computed(() => TONE[props.method] ?? 'text-ink-muted2')
</script>

<template>
  <div class="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
    <span class="w-[46px] shrink-0 font-mono text-[11.5px] font-semibold" :class="tone">{{ method }}</span>
    <code class="font-mono text-[13px] text-ink-900">{{ path }}</code>
    <span v-if="scope" class="font-mono text-[11.5px] text-ink-faint">{{ scope }}</span>
  </div>
</template>
