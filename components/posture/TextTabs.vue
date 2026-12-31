<script setup lang="ts" generic="V extends string">
// A choice written as words in a row, the chosen one in black: which
// assessment, which photo, which number the chart follows. No boxes.
// Shared with mobile/.
defineProps<{
  label: string
  options: { value: V; label: string; cy?: string; disabled?: boolean }[]
  /** The tabs at the top of Valoraciones are a size up from the rest. */
  large?: boolean
}>()
const model = defineModel<V>({ required: true })
</script>

<template>
  <div class="flex flex-wrap items-center gap-y-1" :class="large ? 'gap-x-[18px] text-[15px] sm:gap-x-[22px]' : 'gap-x-4 text-[13.5px] sm:gap-x-5'" role="group" :aria-label="label">
    <button
      v-for="o in options"
      :key="o.value"
      type="button"
      class="rounded-ctl py-1 outline-none focus-visible:shadow-focus touch:min-h-11"
      :class="model === o.value ? 'font-medium text-ink-900' : o.disabled ? 'cursor-default text-ink-faint' : 'text-ink-muted hover:text-ink-900'"
      :aria-pressed="model === o.value"
      :disabled="o.disabled"
      :data-cy="o.cy"
      @click="model = o.value"
    >{{ o.label }}</button>
  </div>
</template>
