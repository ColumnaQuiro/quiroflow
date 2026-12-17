<script setup lang="ts">
import type { VisitNoteAutosaveState } from '~/composables/useVisitNoteAutosave'

// Where today's note stands, small and grey at the bottom right of Mi Día's
// note: "✓ Guardado · 10:07", "Guardando…", or "Sin guardar · Reintentar".
// The note saves itself (useVisitNoteAutosave); this is only so nobody has
// to wonder.
const props = defineProps<{ state: VisitNoteAutosaveState | null; errorKind: 'offline' | 'refused' | 'failed' | null; savedAt: Date | null }>()
const emit = defineEmits<{ retry: [] }>()
const t = useT()
const savedTime = computed(() => (props.savedAt ? props.savedAt.toLocaleTimeString(regionalLocale(t('en-GB', 'es-ES')), { ...clockHourOptions(), minute: '2-digit' }) : ''))
</script>

<template>
  <p
    v-if="state === 'saving' || state === 'dirty' || state === 'error' || savedAt"
    :role="state === 'error' ? 'alert' : 'status'"
    class="flex items-center gap-1.5 rounded-ctlSm bg-surface/90 px-1.5 py-0.5 text-[12px] text-ink-muted2"
    :data-state="state"
    data-cy="myday-save-status"
  >
    <template v-if="state === 'saving' || state === 'dirty'">{{ t('Saving…', 'Guardando…') }}</template>
    <template v-else-if="state === 'error' && errorKind === 'offline'">{{ t('No connection · it will save when you are back online', 'Sin conexión · se guardará al volver') }}</template>
    <template v-else-if="state === 'error' && errorKind === 'refused'">{{ t('Not saved: your role cannot change this note.', 'No se ha guardado: tu rol no puede modificar esta nota.') }}</template>
    <template v-else-if="state === 'error'">
      <span class="text-ink-900">{{ t('Not saved', 'Sin guardar') }}</span> ·
      <button type="button" class="text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" data-cy="myday-save-retry" @click="emit('retry')">{{ t('Retry', 'Reintentar') }}</button>
    </template>
    <template v-else>
      <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
      <span>{{ t('Saved', 'Guardado') }}<template v-if="savedTime"> · <span class="tabular-nums">{{ savedTime }}</span></template></span>
    </template>
  </p>
</template>
