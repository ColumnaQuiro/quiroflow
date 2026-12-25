<script setup lang="ts">
// Recording a voice note, in the message box's place: throw it away on the
// left, send it on the right, and the voice itself between them.
const props = defineProps<{ seconds: number; levels: number[] }>()
defineEmits<{ cancel: []; send: [] }>()
const t = useT()
const clock = computed(() => `${Math.floor(props.seconds / 60)}:${String(props.seconds % 60).padStart(2, '0')}`)
const round = 'flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full outline-none focus-visible:shadow-focus touch:h-11 touch:w-11'
</script>

<template>
  <div class="flex items-center gap-2 p-[5px]" data-cy="composer-recording">
    <button type="button" :class="[round, 'text-ink-600 hover:bg-surface-subtle']" :aria-label="t('Discard the voice note', 'Descartar la nota de voz')" :title="t('Discard the voice note', 'Descartar la nota de voz')" data-cy="composer-recording-cancel" @click="$emit('cancel')">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 13h9.4l.8-13M10 11v5.5M14 11v5.5" /></svg>
    </button>
    <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-danger-text motion-reduce:animate-none" aria-hidden="true" />
    <span class="shrink-0 text-[14px] tabular-nums text-ink-900" role="timer" :aria-label="t('Recording', 'Grabando')">{{ clock }}</span>
    <!-- The newest sound at the right; what no longer fits leaves by the left. -->
    <div class="flex h-[38px] min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden" aria-hidden="true">
      <span v-for="(level, i) in levels" :key="i" class="w-[3px] shrink-0 rounded-[2px] bg-ink-600" :style="{ height: `${Math.round(4 + level * 24)}px` }" />
    </div>
    <button type="button" :class="[round, 'bg-brand text-brand-on hover:bg-brand-hover']" :aria-label="t('Send the voice note', 'Enviar la nota de voz')" :title="t('Send the voice note', 'Enviar la nota de voz')" data-cy="composer-recording-send" @click="$emit('send')">
      <svg class="ml-0.5" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 21.5 12 3.4 3.6l-.01 6.53L16 12 3.39 13.87z" /></svg>
    </button>
  </div>
</template>
