<script setup lang="ts">
// A filter's choices as words, the chosen one on grey: one of them (a
// string) or any number (a string[]).
defineProps<{
  label: string
  options: { value: string; label: string; dot?: string; count?: number | null; cy?: string }[]
  /** data-cy of every option that does not bring its own. */
  cy?: string
}>()
const model = defineModel<string | string[]>({ required: true })
const isOn = (v: string) => (Array.isArray(model.value) ? model.value.includes(v) : model.value === v)
function pick(v: string) {
  if (!Array.isArray(model.value)) model.value = v
  else model.value = model.value.includes(v) ? model.value.filter((x) => x !== v) : [...model.value, v]
}
</script>

<template>
  <div role="group" :aria-label="label" class="flex flex-wrap gap-1">
    <button
      v-for="o in options"
      :key="o.value"
      type="button"
      :aria-pressed="isOn(o.value)"
      :data-cy="o.cy ?? cy"
      class="flex h-[30px] items-center gap-1.5 rounded-ctl px-2.5 text-[13px] outline-none focus-visible:shadow-focus touch:h-11"
      :class="isOn(o.value) ? 'bg-chip-bg2 font-medium text-ink-900' : 'font-normal text-ink-600 hover:text-ink-900'"
      @click="pick(o.value)"
    >
      <span v-if="o.dot" class="h-2 w-2 shrink-0 rounded-full" :style="{ background: o.dot }" aria-hidden="true" />{{ o.label
      }}<slot name="after" :option="o"><span v-if="o.count !== undefined" class="tabular-nums text-[12px] font-normal text-ink-muted">{{ o.count ?? '' }}</span></slot>
    </button>
  </div>
</template>
