<script setup lang="ts">
// One of the patient list's filter dropdowns: the kit's small one, with its
// options given as a list.
defineProps<{
  /** Announced to screen readers; the visible text comes from the options. */
  label: string
  options: { value: string; label: string }[]
}>()

const model = defineModel<string>({ required: true })
</script>

<template>
  <UiSelect v-model="model" size="sm" :aria-label="label" class="max-w-full truncate">
    <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
  </UiSelect>
</template>
