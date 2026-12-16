<script setup lang="ts">
import { computePresetRange, STANDARD_PRESETS, type DateRange, type DateRangePreset } from '~/composables/useDateRangePresets'

const props = withDefaults(defineProps<{ modelValue: DateRange; presets?: DateRangePreset[] }>(), {
  presets: () => STANDARD_PRESETS,
})
const emit = defineEmits<{ 'update:modelValue': [value: DateRange] }>()

const t = useT()
const open = ref(false)
const customFrom = ref(props.modelValue.from)
const customTo = ref(props.modelValue.to)
const rootEl = ref<HTMLElement | null>(null)

watch(
  () => props.modelValue,
  (v) => {
    customFrom.value = v.from
    customTo.value = v.to
  },
)

// What the report opened on counts as its default: no grey fill there, grey
// once someone has changed it (the «lujo y simplicidad» dropdown rule). Each
// report picks its own opening period, so the first value it hands in is it.
const initial = { from: props.modelValue.from, to: props.modelValue.to }
const offDefault = computed(() => props.modelValue.from !== initial.from || props.modelValue.to !== initial.to)

function formatDate(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

const presetLabel = (p: DateRangePreset) => (p.labelEs ? t(p.label ?? '', p.labelEs) : (p.label ?? ''))

const matchedPresetLabel = computed(() => {
  const match = props.presets.find((p) => {
    const r = computePresetRange(p)
    return r.from === props.modelValue.from && r.to === props.modelValue.to
  })
  return match ? presetLabel(match) : null
})

const buttonLabel = computed(() => matchedPresetLabel.value ?? `${formatDate(props.modelValue.from)} – ${formatDate(props.modelValue.to)}`)

function selectPreset(p: DateRangePreset) {
  emit('update:modelValue', computePresetRange(p))
  open.value = false
}

function applyCustom() {
  if (!customFrom.value || !customTo.value || customFrom.value > customTo.value) return
  emit('update:modelValue', { from: customFrom.value, to: customTo.value })
  open.value = false
}

function onClickOutside(e: MouseEvent) {
  if (rootEl.value && !rootEl.value.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('click', onClickOutside))
onUnmounted(() => document.removeEventListener('click', onClickOutside))
</script>

<template>
  <div ref="rootEl" class="relative inline-block">
    <button
      type="button"
      :aria-expanded="open"
      data-cy="report-period"
      class="flex h-8 items-center gap-1.5 rounded-ctl px-2.5 text-[13px] text-ink-700 outline-none transition-colors hover:bg-surface-subtle focus-visible:shadow-focus touch:h-11"
      :class="offDefault ? 'bg-chip-bg2 text-ink-900' : ''"
      @click="open = !open"
    >
      {{ buttonLabel }}
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" class="text-ink-500"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /></svg>
    </button>

    <div v-if="open" class="absolute left-0 z-30 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-ctl border border-line bg-surface p-2 shadow-popover">
      <button
        v-for="p in presets"
        :key="p.label"
        type="button"
        class="block w-full rounded-ctlSm px-2 py-1.5 text-left text-[13px] hover:bg-surface-subtle touch:py-2.5"
        :class="matchedPresetLabel === presetLabel(p) ? 'bg-surface-subtle text-ink-900' : 'text-ink-600'"
        @click="selectPreset(p)"
      >
        {{ presetLabel(p) }}
      </button>
      <div class="mt-1 border-t border-line-divider pt-2">
        <p class="px-2 text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint2">{{ t('Custom range', 'Rango personalizado') }}</p>
        <div class="mt-1 flex items-center gap-1.5 px-2">
          <input v-model="customFrom" type="date" :max="customTo" class="h-8 min-w-0 flex-1 rounded-ctlSm border border-line-control bg-surface px-1.5 tabular-nums text-[12px] text-ink-600 touch:h-11" />
          <span class="shrink-0 text-ink-faint2">–</span>
          <input v-model="customTo" type="date" :min="customFrom" class="h-8 min-w-0 flex-1 rounded-ctlSm border border-line-control bg-surface px-1.5 tabular-nums text-[12px] text-ink-600 touch:h-11" />
        </div>
        <UiBtn variant="primary" size="sm" class="mt-2 w-full" :disabled="!customFrom || !customTo || customFrom > customTo" @click="applyCustom">
          {{ t('Apply', 'Aplicar') }}
        </UiBtn>
      </div>
    </div>
  </div>
</template>
