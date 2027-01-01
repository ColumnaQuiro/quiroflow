<script setup lang="ts">
import { KNOWLEDGE_LIMITS } from '~/utils/receptionistKnowledge'

// A list of short facts, each its own box that grows with it, with "+ Add" under them:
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
const full = computed(() => props.modelValue.length >= KNOWLEDGE_LIMITS.lines)

function set(i: number, value: string) {
  const next = [...props.modelValue]
  next[i] = value
  emit('update:modelValue', next)
}
function remove(i: number) {
  emit('update:modelValue', props.modelValue.filter((_, j) => j !== i))
}
async function add() {
  if (full.value) return
  emit('update:modelValue', [...props.modelValue, ''])
  await nextTick()
  const inputs = root.value?.querySelectorAll('textarea')
  inputs?.[inputs.length - 1]?.focus()
}
</script>

<template>
  <div ref="root" class="flex flex-col">
    <div v-for="(line, i) in modelValue" :key="i" class="flex items-start gap-2 border-b border-line-divider">
      <textarea
        :value="line"
        rows="1"
        :maxlength="KNOWLEDGE_LIMITS.line"
        :placeholder="placeholder"
        class="min-w-0 flex-1 resize-none bg-transparent py-2.5 text-[14px] leading-5 [field-sizing:content] text-ink-900 placeholder:text-ink-faint focus:outline-none"
        :data-test="`${test}-line`"
        @keydown.enter.prevent="add"
        @input="set(i, ($event.target as HTMLTextAreaElement).value.replace(/\s*\n\s*/g, ' '))"
      />
      <UiIconBtn icon="close" size="md" :label="t('Remove this line', 'Quitar esta línea')" :data-test="`${test}-remove`" @click="remove(i)" />
    </div>
    <p v-if="full" role="status" class="mt-2.5 text-[13px] text-warning-text" :data-test="`${test}-full`">{{ t('That is as many lines as fit here. Carry on under “Other questions”.', 'Aquí no caben más líneas. Sigue en «Otras preguntas».') }}</p>
    <UiBtn v-else variant="link" tone="ink" size="lg" class="mt-2.5 self-start" :data-test="`${test}-add`" @click="add">+ {{ addLabel }}</UiBtn>
  </div>
</template>
