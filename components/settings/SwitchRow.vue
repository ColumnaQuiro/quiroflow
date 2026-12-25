<script setup lang="ts">
// A setting that is on or off, said in words: a title, what it does, and a
// large switch, the one the settings pages use. The whole row's text is the
// switch's label, so a screen reader hears what it turns on.

// data-cy and the like belong on the switch, not the row around it.
defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    title: string
    description?: string
    disabled?: boolean
    divided?: boolean
    /** 'ink' is black when on: the redesigned settings pages. */
    tone?: 'brand' | 'ink'
    /** What it does, in an «i» beside the title instead of grey text under it. */
    info?: string
  }>(),
  { description: '', disabled: false, divided: true, tone: 'brand', info: '' },
)
const emit = defineEmits<{ 'update:modelValue': [boolean] }>()
const id = `switch-${Math.random().toString(36).slice(2, 9)}`

function flip() {
  if (!props.disabled) emit('update:modelValue', !props.modelValue)
}
</script>

<template>
  <div class="flex items-start gap-3.5 py-3" :class="divided ? 'border-t border-line-row' : ''">
    <div class="flex flex-1 flex-col gap-0.5">
      <span class="flex items-center gap-1">
        <strong :id="`${id}-title`" class="text-[14.5px] text-ink-900" :class="info ? 'font-normal' : ''">{{ title }}</strong>
        <UiInfoTip v-if="info" :text="info" />
      </span>
      <span v-if="description || $slots.default" :id="`${id}-desc`" class="text-[13px] leading-snug text-ink-500">
        <slot>{{ description }}</slot>
      </span>
    </div>
    <UiSwitch
      v-bind="$attrs"
      :aria-labelledby="`${id}-title`"
      :aria-describedby="description || $slots.default ? `${id}-desc` : undefined"
      :aria-description="info || undefined"
      :disabled="disabled"
      :model-value="modelValue"
      size="lg"
      :tone="tone"
      class="my-[9px]"
      @update:model-value="flip"
    />
  </div>
</template>
