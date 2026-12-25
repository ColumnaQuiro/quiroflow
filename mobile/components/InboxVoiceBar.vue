<script setup lang="ts">
// Recording a voice note, in the message box's place: throw it away on the
// left, send it on the right, and the voice itself between them.
const props = defineProps<{ seconds: number; levels: number[] }>()
const emit = defineEmits<{ cancel: []; send: [] }>()
const t = useT()
const clock = computed(() => `${Math.floor(props.seconds / 60)}:${String(props.seconds % 60).padStart(2, '0')}`)
</script>

<template>
  <div class="flex items-center gap-2" data-cy="inbox-voice-bar">
    <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle" :aria-label="t('Discard the voice note', 'Descartar la nota de voz')" data-cy="inbox-voice-cancel" @click="emit('cancel')">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 13h9.4l.8-13M10 11v5.5M14 11v5.5" /></svg>
    </button>
    <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-danger-text motion-reduce:animate-none" aria-hidden="true" />
    <span class="shrink-0 text-[15px] tabular-nums text-ink-900" role="timer" :aria-label="t('Recording', 'Grabando')">{{ clock }}</span>
    <!-- The newest sound at the right; what no longer fits leaves by the left. -->
    <div class="flex h-11 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden" aria-hidden="true">
      <span v-for="(level, i) in levels" :key="i" class="w-[3px] shrink-0 rounded-[2px] bg-ink-600" :style="{ height: `${Math.round(4 + level * 26)}px` }" />
    </div>
    <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-brand-on" :aria-label="t('Send the voice note', 'Enviar la nota de voz')" data-cy="inbox-voice-send" @click="emit('send')">
      <svg class="ml-0.5" width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 21.5 12 3.4 3.6l-.01 6.53L16 12 3.39 13.87z" /></svg>
    </button>
  </div>
</template>
