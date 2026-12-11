<script setup lang="ts">
// The quiet «Guardado» in the corner of a settings page that saves as it is
// changed (canvas 0: one save model, no Save buttons). Says nothing until the
// first change, «Guardando…» while a write is out, and «No guardado» in red
// when one failed -- the toast beside it says why.
defineProps<{ state: 'idle' | 'saving' | 'saved' | 'error' }>()
const t = useT()
</script>

<template>
  <p
    v-if="state !== 'idle'"
    class="fixed bottom-5 right-6 z-10 flex items-center gap-1.5 rounded-ctl bg-surface/90 px-2 py-1 text-[13px]"
    :class="state === 'error' ? 'text-danger-text' : 'text-ink-500'"
    role="status"
    data-cy="settings-saved"
    :data-state="state"
  >
    <svg v-if="state === 'saved'" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
    {{ state === 'saving' ? t('Saving…', 'Guardando…') : state === 'saved' ? t('Saved', 'Guardado') : t('Not saved', 'No guardado') }}
  </p>
</template>
