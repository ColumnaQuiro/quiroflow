<script lang="ts">
import type { ComputedRef, InjectionKey } from 'vue'

export interface UiFieldContext {
  id: ComputedRef<string>
  describedBy: ComputedRef<string | undefined>
  invalid: ComputedRef<boolean>
}
export const UI_FIELD_KEY: InjectionKey<UiFieldContext> = Symbol('ui-field')
</script>

<script setup lang="ts">
// A labelled form field: the label, the control, an optional hint under it,
// and an error in its place when there is one.
//
// 645 inputs were laid out by hand with 207 class strings, and most of them
// wired the label to the control with an id typed twice, or not at all. Put
// a UiInput or UiSelect inside and it picks the id, the hint and the error
// up from here (provide/inject), so the label is always the control's
// accessible name and a screen reader reads the hint and the error with it.
// Any other control can take them from the slot props.
const props = withDefaults(
  defineProps<{
    label: string
    /** Under the control, in grey: what goes in it, or what it is for. */
    hint?: string
    /** Replaces the hint, in red, and marks the control invalid. */
    error?: string | null
    /** An id for the control; one is made up when not given. */
    id?: string
  }>(),
  { hint: undefined, error: null, id: undefined },
)

const auto = useId()
const controlId = computed(() => props.id ?? auto)
const messageId = computed(() => `${controlId.value}-message`)
const invalid = computed(() => !!props.error)
const describedBy = computed(() => (props.error || props.hint ? messageId.value : undefined))

provide(UI_FIELD_KEY, { id: controlId, describedBy, invalid })
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <div class="flex items-baseline justify-between gap-3">
      <label :for="controlId" class="text-[14px] font-normal text-ink-900">{{ props.label }}</label>
      <slot name="aside" />
    </div>
    <slot :id="controlId" :described-by="describedBy" :invalid="invalid" />
    <p v-if="props.error" :id="messageId" role="alert" class="text-[12.5px] leading-snug text-danger-text">{{ props.error }}</p>
    <p v-else-if="props.hint" :id="messageId" class="text-[12.5px] leading-snug text-ink-muted">{{ props.hint }}</p>
  </div>
</template>
