<script setup lang="ts">
// A question with a few answers, one of them ticked: full-width rows a thumb
// can hit, the chosen one marked in ink.
defineProps<{ label: string; options: { value: string; label: string; note?: string; cy?: string }[]; hideLabel?: boolean }>()
const model = defineModel<string>()
</script>

<template>
  <div role="radiogroup" :aria-label="label">
    <p v-if="!hideLabel" class="pb-1 text-[13px] text-ink-muted">{{ label }}</p>
    <button
      v-for="o in options"
      :key="o.value"
      type="button"
      role="radio"
      :aria-checked="model === o.value"
      class="flex min-h-11 w-full items-center gap-3 border-t border-line-divider py-2 text-left active:bg-surface-subtle"
      :data-cy="o.cy"
      @click="model = o.value"
    >
      <span class="h-[18px] w-[18px] shrink-0 rounded-full border" :class="model === o.value ? 'border-[5px] border-ink-900' : 'border-line-controlHover'" aria-hidden="true" />
      <span class="min-w-0 flex-1">
        <span class="block text-[15px] leading-snug text-ink-900">{{ o.label }}</span>
        <span v-if="o.note" class="block text-[13px] leading-snug text-ink-muted">{{ o.note }}</span>
      </span>
    </button>
  </div>
</template>
