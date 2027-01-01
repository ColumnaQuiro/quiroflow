<script setup lang="ts">
import { KNOWLEDGE_LIMITS } from '~/utils/receptionistKnowledge'

// A text field of "Lo que sabe". It grows with what is written, so the whole
// text is on screen and a piece of it can be selected without the box
// scrolling away under the mouse; and it says when it is nearly full, since
// what did not fit used to be cut off on saving with nothing to say so.
const props = withDefaults(defineProps<{ max?: number }>(), { max: KNOWLEDGE_LIMITS.text })
defineOptions({ inheritAttrs: false })
const model = defineModel<string>({ required: true })
const t = useT()
const left = computed(() => props.max - model.value.length)
</script>

<template>
  <div>
    <UiTextarea
      :model-value="model"
      :maxlength="max"
      class="min-h-[88px] w-full resize-y [field-sizing:content]"
      v-bind="$attrs"
      @update:model-value="model = $event ?? ''"
    />
    <p v-if="left <= max / 10" role="status" class="mt-1 text-[13px]" :class="left <= 0 ? 'text-warning-text' : 'text-ink-muted'" data-test="knowledge-text-left">
      {{ left <= 0 ? t('This box is full: what does not fit is not kept. Carry on under “Other questions”.', 'Este cuadro está lleno: lo que no cabe no se guarda. Sigue en «Otras preguntas».') : t(`${left} characters left`, `Quedan ${left} caracteres`) }}
    </p>
  </div>
</template>
