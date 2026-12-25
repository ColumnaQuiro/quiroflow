<script setup lang="ts">
// A text field in the kit's one look (utils/uiControl.ts). Inside a UiField
// it takes its id, hint and error from the field; on its own, pass an
// aria-label. Everything else -- type, placeholder, inputmode, autocomplete,
// data-cy, a width class -- goes straight to the <input>.
//
// v-model keeps the input's string, or a number with `v-model.number`, and
// `.trim` trims it, as on a native input.
import { UI_FIELD_KEY } from './Field.vue'

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{ invalid?: boolean; size?: 'sm' | 'md' }>(), { invalid: false, size: 'md' })
const [model, modifiers] = defineModel<string | number | null | undefined>({
  set(value) {
    if (typeof value !== 'string') return value
    if (modifiers.trim) value = value.trim()
    if (modifiers.number && value !== '') {
      const n = Number(value)
      return Number.isNaN(n) ? value : n
    }
    return value
  },
})

const field = inject(UI_FIELD_KEY, null)
const isInvalid = computed(() => props.invalid || !!field?.invalid.value)

const el = ref<HTMLInputElement | null>(null)
defineExpose({ focus: () => el.value?.focus(), el })
</script>

<template>
  <input
    :id="field?.id.value"
    ref="el"
    v-model="model"
    :aria-invalid="isInvalid || undefined"
    :aria-describedby="field?.describedBy.value"
    :class="[props.size === 'sm' ? UI_CONTROL_SM_CLASS : UI_CONTROL_CLASS, isInvalid && UI_CONTROL_INVALID_CLASS]"
    v-bind="$attrs"
  />
</template>
