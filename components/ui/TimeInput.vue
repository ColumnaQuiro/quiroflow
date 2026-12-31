<script setup lang="ts">
// A time of day, "HH:MM" in and out. Not <UiTimeInput>: a browser draws
// that one in its own language, so the app in Spanish showed AM and PM to
// anyone whose Chrome is in English (utils/timeField.ts).
//
// The model changes when what is typed is a whole time, and again on leaving
// the field or pressing Enter, which also completes "9" to "09:00". Text that
// is not a time goes back to the last one. Arrows move it by `step` seconds,
// the native attribute's unit. `bare` drops the kit's look, for a field drawn
// inside another box.
import { UI_FIELD_KEY } from './Field.vue'
import { isWholeTypedTime, parseTypedTime, shiftTime } from '../../utils/timeField'
import { clockLabel, uses12HourClock } from '../../utils/uiLanguage'

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{ invalid?: boolean; size?: 'sm' | 'md'; step?: number | string; bare?: boolean }>(), { invalid: false, size: 'md', step: 900, bare: false })
const model = defineModel<string | null | undefined>()

const field = inject(UI_FIELD_KEY, null)
const isInvalid = computed(() => props.invalid || !!field?.invalid.value)

// What is being typed, until the field is left.
const draft = ref<string | null>(null)
const shown = computed(() => draft.value ?? clockLabel((model.value ?? '').slice(0, 5)))

function set(value: string) {
  if (value !== (model.value ?? '').slice(0, 5)) model.value = value
}
function onInput(event: Event) {
  const text = (event.target as HTMLInputElement).value
  draft.value = text
  if (text.trim() && !isWholeTypedTime(text)) return
  const time = parseTypedTime(text)
  if (time !== null) set(time)
}
function commit() {
  if (draft.value === null) return
  const time = parseTypedTime(draft.value)
  if (time !== null) set(time)
  draft.value = null
}
function shift(direction: 1 | -1) {
  commit()
  set(shiftTime(model.value ?? '', (direction * Number(props.step)) / 60))
}
</script>

<template>
  <input
    :id="field?.id.value"
    type="text"
    data-time-field
    autocomplete="off"
    placeholder="--:--"
    :inputmode="uses12HourClock() ? 'text' : 'numeric'"
    :value="shown"
    :aria-invalid="isInvalid || undefined"
    :aria-describedby="field?.describedBy.value"
    :class="!bare && [size === 'sm' ? UI_CONTROL_SM_CLASS : UI_CONTROL_CLASS, isInvalid && UI_CONTROL_INVALID_CLASS]"
    v-bind="$attrs"
    @focus="($event.target as HTMLInputElement).select()"
    @input="onInput"
    @blur="commit"
    @keydown.enter="commit"
    @keydown.up.prevent="shift(1)"
    @keydown.down.prevent="shift(-1)"
  />
</template>
