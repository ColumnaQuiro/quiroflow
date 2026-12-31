<script lang="ts">
export interface UiRadioRow {
  value: string
  label: string
  /** What choosing it does, under the label. */
  note?: string
  /** At the right end of the line: an amount. */
  end?: string
  /** Shown, and cannot be chosen: the note says why. */
  disabled?: boolean
  cy?: string
}
</script>

<script setup lang="ts">
// One question with two or three answers, a line each with a hairline
// between them and what each one does written under it. The default slot is
// drawn under the chosen answer, for what only that answer needs (how the
// money went back).
const props = defineProps<{
  options: UiRadioRow[]
  /** The question, for screen readers: it is usually the paragraph above. */
  label: string
  disabled?: boolean
}>()
const model = defineModel<string>()
const name = useId()
</script>

<template>
  <fieldset class="flex flex-col">
    <legend class="sr-only">{{ props.label }}</legend>
    <div v-for="o in props.options" :key="o.value" class="border-t border-line-divider py-3">
      <label class="flex items-start gap-2.5" :class="o.disabled ? 'cursor-default' : 'cursor-pointer'">
        <input v-model="model" type="radio" :name="name" :value="o.value" :disabled="props.disabled || o.disabled" :data-cy="o.cy" class="mt-[3px] h-[15px] w-[15px] shrink-0 cursor-pointer accent-ink-900 disabled:cursor-default" />
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="text-[13px] leading-normal" :class="o.disabled ? 'text-ink-muted' : 'text-ink-900'">{{ o.label }}</span>
          <span v-if="o.note" class="text-[12.5px] leading-normal text-ink-muted">{{ o.note }}</span>
        </span>
        <span v-if="o.end" class="min-w-0 truncate text-[13px] leading-normal tabular-nums" :class="o.disabled ? 'text-ink-muted' : 'text-ink-900'">{{ o.end }}</span>
      </label>
      <div v-if="model === o.value && $slots[o.value]" class="pl-[25px]">
        <slot :name="o.value" />
      </div>
    </div>
  </fieldset>
</template>
