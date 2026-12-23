<script setup lang="ts">
import { velocityTilt } from '../../utils/motion'

// A slider. While it is dragged, its value rides above the thumb and leans
// against the movement, more the faster it goes. Attributes (id, aria-label,
// data-cy) land on the input; a class sizes the whole of it.
const props = withDefaults(defineProps<{ modelValue: number; min: number; max: number; step?: number; format?: (value: number) => string }>(), { step: 1, format: String })
const emit = defineEmits<{ 'update:modelValue': [number] }>()
defineOptions({ inheritAttrs: false })
const attrs = useAttrs()
const inputAttrs = computed(() => ({ ...attrs, class: undefined }))

const THUMB = 16
const input = ref<HTMLInputElement | null>(null)
const dragging = ref(false)
const tilt = ref(0)
// The thumb's centre: it travels the track less its own width.
const left = computed(() => {
  const share = (props.modelValue - props.min) / (props.max - props.min)
  return `calc(${THUMB / 2}px + ${share} * (100% - ${THUMB}px))`
})

let last: { value: number; at: number } | null = null
let settle: ReturnType<typeof setTimeout> | undefined
function onInput(e: Event) {
  const value = Number((e.target as HTMLInputElement).value)
  const now = performance.now()
  if (dragging.value && last && input.value) {
    const px = ((value - last.value) / (props.max - props.min)) * (input.value.clientWidth - THUMB)
    tilt.value = velocityTilt(px / Math.max(8, now - last.at))
    clearTimeout(settle)
    settle = setTimeout(() => (tilt.value = 0), 70)
  }
  last = { value, at: now }
  emit('update:modelValue', value)
}
function start() {
  dragging.value = true
  last = null
}
function stop() {
  dragging.value = false
  tilt.value = 0
}
onBeforeUnmount(() => clearTimeout(settle))
</script>

<template>
  <span class="relative flex items-center" :class="attrs.class">
    <input
      ref="input"
      type="range"
      :min="min"
      :max="max"
      :step="step"
      :value="modelValue"
      v-bind="inputAttrs"
      class="w-full accent-brand"
      @input="onInput"
      @pointerdown="start"
      @pointerup="stop"
      @pointercancel="stop"
      @blur="stop"
    />
    <span
      class="pointer-events-none absolute bottom-full mb-1 origin-bottom whitespace-nowrap rounded-ctlSm bg-ink-900 px-1.5 py-0.5 text-[12px] tabular-nums text-surface transition-[opacity,transform] duration-150 ease-out"
      :class="dragging ? 'opacity-100' : 'opacity-0'"
      :style="{ left, transform: `translateX(-50%) rotate(${tilt}deg)` }"
      aria-hidden="true"
    >{{ format(modelValue) }}</span>
  </span>
</template>
