<script setup lang="ts">
// A list of one-line facts, each its own input, with "+ Add" under them:
// the "Other things it should know" of a section of the sheet, and the lines
// of a card under "Other questions". An emptied line is dropped when the
// sheet is saved (cleanSheet), so there is no separate delete to confirm.
const props = defineProps<{
  modelValue: string[]
  addLabel: string
  placeholder?: string
  /** data-test prefix for the inputs and the add button. */
  test: string
}>()
const emit = defineEmits<{ 'update:modelValue': [string[]] }>()
const t = useT()
const root = ref<HTMLElement | null>(null)

function set(i: number, value: string) {
  const next = [...props.modelValue]
  next[i] = value
  emit('update:modelValue', next)
}
function remove(i: number) {
  emit('update:modelValue', props.modelValue.filter((_, j) => j !== i))
}
async function add() {
  emit('update:modelValue', [...props.modelValue, ''])
  await nextTick()
  const inputs = root.value?.querySelectorAll('input')
  inputs?.[inputs.length - 1]?.focus()
}
</script>

<template>
  <div ref="root" class="flex flex-col">
    <div v-for="(line, i) in modelValue" :key="i" class="flex items-center gap-2 border-b border-line-divider">
      <input
        :value="line"
        type="text"
        maxlength="300"
        :placeholder="placeholder"
        class="h-10 min-w-0 flex-1 bg-transparent text-[14px] text-ink-900 placeholder:text-ink-faint focus:outline-none"
        :data-test="`${test}-line`"
        @input="set(i, ($event.target as HTMLInputElement).value)"
      >
      <button
        type="button"
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl text-ink-faint hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11"
        :aria-label="t('Remove this line', 'Quitar esta línea')"
        :data-test="`${test}-remove`"
        @click="remove(i)"
      >
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </div>
    <button type="button" class="mt-2.5 self-start text-[14px] text-ink-900 hover:underline" :data-test="`${test}-add`" @click="add">+ {{ addLabel }}</button>
  </div>
</template>
