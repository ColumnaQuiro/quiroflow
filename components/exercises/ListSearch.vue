<script setup lang="ts">
// The search over one of the exercise lists: 300 px, full width on a phone.
defineProps<{ placeholder: string; label?: string; /** As wide as its panel. */ wide?: boolean }>()
defineOptions({ inheritAttrs: false })
const model = defineModel<string>({ required: true })
</script>

<template>
  <label class="relative block w-full" :class="!wide && 'sm:w-[300px]'">
    <span class="sr-only">{{ label ?? placeholder }}</span>
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"><circle cx="6" cy="6" r="4.2" /><path d="M9.2 9.2L12 12" /></svg>
    <UiInput v-model="model" size="sm" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" :placeholder="placeholder" class="w-full pl-[34px]" v-bind="$attrs" />
  </label>
</template>
