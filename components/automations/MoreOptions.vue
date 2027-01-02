<script setup lang="ts">
// «› Más opciones»: what a step can also do and few clinics touch, folded
// away with its contents named under it, so nothing is hidden without saying
// so. `open` starts it unfolded: something in it is set, or is missing.

const props = defineProps<{ summary: string; open?: boolean; testId?: string }>()
const t = useT()
const shown = ref(props.open ?? false)
watch(() => props.open, (v) => v && (shown.value = true))
const id = useId()
</script>

<template>
  <div class="flex flex-col">
    <!-- ui-primitives-ok: the line that folds a section, chevron and all -->
    <button type="button" class="flex items-start gap-2 rounded-ctlSm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-900 touch:min-h-11" :aria-expanded="shown" :aria-controls="id" :data-test="testId ?? 'more-options'" @click="shown = !shown">
      <svg class="mt-[3px] h-4 w-4 shrink-0 text-ink-900 transition-transform" :class="shown ? 'rotate-90' : ''" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
      <span class="flex flex-col gap-0.5">
        <span class="text-[14.5px] leading-snug text-ink-900">{{ t('More options', 'Más opciones') }}</span>
        <span v-if="!shown" class="text-[13px] leading-snug text-ink-muted">{{ summary }}</span>
      </span>
    </button>
    <div v-show="shown" :id="id" class="mt-4 flex flex-col gap-5">
      <slot />
    </div>
  </div>
</template>
