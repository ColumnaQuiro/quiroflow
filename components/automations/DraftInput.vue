<script setup lang="ts">
// A field whose value is tidied up as it is typed: a number held to a minimum,
// a coordinate, a time that cannot be empty. It shows what is being typed until
// it is left, and then the value that was kept.
//
// Without that, an emptied box turned into "1" (the minimum) under the cursor,
// so clearing it and typing 7 read "17", and "40." became "40" before the
// decimals could be typed.
//
// The parent gets the text on every keystroke, as from a plain field, and says
// what to keep.
const props = defineProps<{ modelValue: string | number | null | undefined }>()
const emit = defineEmits<{ 'update:modelValue': [raw: string] }>()

const draft = ref<string | null>(null)
function onInput(raw: string) {
  draft.value = raw
  emit('update:modelValue', raw)
}
</script>

<template>
  <UiInput :model-value="draft ?? props.modelValue" @update:model-value="onInput(String($event ?? ''))" @blur="draft = null" />
</template>
