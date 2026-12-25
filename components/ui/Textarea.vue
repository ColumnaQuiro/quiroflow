<script setup lang="ts">
// A field of several lines in the kit's one look (utils/uiControl.ts), the
// textarea of UiInput: inside a UiField it takes its id, hint and error from
// the field; on its own, pass an aria-label. rows, placeholder, maxlength,
// data-cy, a width or resize class go straight to the <textarea>.
import { UI_FIELD_KEY } from './Field.vue'

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{ invalid?: boolean }>(), { invalid: false })
const [model, modifiers] = defineModel<string | null | undefined>({
  set: (value) => (modifiers.trim && value ? value.trim() : value),
})

const field = inject(UI_FIELD_KEY, null)
const isInvalid = computed(() => props.invalid || !!field?.invalid.value)

const el = ref<HTMLTextAreaElement | null>(null)
defineExpose({ focus: () => el.value?.focus(), el })
</script>

<template>
  <textarea
    :id="field?.id.value"
    ref="el"
    v-model="model"
    :aria-invalid="isInvalid || undefined"
    :aria-describedby="field?.describedBy.value"
    :class="[UI_TEXTAREA_CLASS, isInvalid && UI_CONTROL_INVALID_CLASS]"
    v-bind="$attrs"
  />
</template>
