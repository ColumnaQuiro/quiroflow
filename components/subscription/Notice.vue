<script setup lang="ts">
// The one box the Subscription page uses to say something is about to change
// («lujo y simplicidad», proposal C, canvas 7LRj5WvayXZsdmqiTkTAr7): white,
// a hairline, and a dot as the only colour. Amber while a trial counts down,
// red once a date has passed or a payment failed, grey when the account only
// reads. The page never turns red around it.
withDefaults(defineProps<{ tone: 'warning' | 'danger' | 'muted'; title: string; progress?: number | null }>(), { progress: null })

const DOT = { warning: 'bg-warning-accent', danger: 'bg-danger-text', muted: 'bg-ink-faint3' }
</script>

<template>
  <div class="flex items-start gap-3 rounded-[12px] border border-line px-[18px] py-4">
    <span aria-hidden="true" class="mt-[7px] h-2 w-2 shrink-0 rounded-full" :class="DOT[tone]" />
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <h2 class="text-[15px] font-semibold text-ink-900">{{ title }}</h2>
      <p class="text-[14px] leading-[1.45] text-ink-muted"><slot /></p>
      <div v-if="progress !== null" class="mt-2.5 h-[3px] max-w-[420px] overflow-hidden rounded-[2px] bg-line-row" role="presentation">
        <div class="h-[3px] rounded-[2px] bg-ink-900" :style="{ width: `${progress}%` }" />
      </div>
      <div v-if="$slots.actions" class="mt-2 flex flex-wrap gap-4"><slot name="actions" /></div>
    </div>
  </div>
</template>
