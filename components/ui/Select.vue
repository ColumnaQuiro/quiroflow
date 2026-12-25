<script setup lang="ts">
// A form select in the kit's one look (utils/uiControl.ts), with the shared
// chevron every native select draws (assets/css/theme.css). The options are
// the default slot, as on a native <select>. Inside a UiField it takes the
// field's id, hint and error.
//
// For a filter in a toolbar, use UiPlainSelect: that one is borderless.
import { UI_FIELD_KEY } from './Field.vue'

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{ invalid?: boolean; size?: 'sm' | 'md' }>(), { invalid: false, size: 'md' })
const [model, modifiers] = defineModel<unknown>({
  // As v-model.number on a native select: a number when the option reads as one.
  set(value) {
    const n = modifiers.number && typeof value === 'string' ? parseFloat(value) : NaN
    return Number.isNaN(n) ? value : n
  },
})

const field = inject(UI_FIELD_KEY, null)
const isInvalid = computed(() => props.invalid || !!field?.invalid.value)
</script>

<template>
  <select
    :id="field?.id.value"
    v-model="model"
    :aria-invalid="isInvalid || undefined"
    :aria-describedby="field?.describedBy.value"
    :class="[props.size === 'sm' ? UI_CONTROL_SM_CLASS : UI_CONTROL_CLASS, isInvalid && UI_CONTROL_INVALID_CLASS]"
    v-bind="$attrs"
  >
    <slot />
  </select>
</template>
