<script setup lang="ts" generic="T extends { id: string }">
// The visits still to process on screen, each with its way out (canvas C1):
// pressing a name (or "Procesar") opens its checkout; they are what keeps that
// day's cash from closing. Opened from the filter's "Sin procesar".
defineProps<{
  title: string
  rows: { appt: T; when: string; name: string; what: string }[]
  privacy?: boolean
  /** Offers "Ver en lista": not on a phone, which has no list. */
  listLink?: boolean
}>()
const emit = defineEmits<{ close: []; process: [appt: T]; 'see-list': [] }>()
const t = useT()
</script>

<template>
  <div class="fixed inset-0 z-30" aria-hidden="true" @click="emit('close')" /> <!-- ui-primitives-ok: a menu under its button; this only catches the click outside -->
  <div
    role="dialog"
    :aria-label="t('Unprocessed visits', 'Visitas sin procesar')"
    class="absolute right-0 top-[calc(100%+6px)] z-40 w-[420px] max-w-[calc(100vw-32px)] overflow-hidden rounded-card border border-line bg-surface p-1.5 shadow-popover"
    data-cy="unprocessed-list"
    @keydown.esc="emit('close')"
  >
    <div class="flex items-baseline gap-2 px-3 pb-2 pt-2.5">
      <span class="flex-1 text-[13px] font-normal text-ink-900">{{ title }}</span>
      <span class="text-[12px] text-ink-muted">{{ t('They hold up their day\'s cash close', 'Bloquean el cierre de su día') }}</span>
    </div>
    <ul class="max-h-[50vh] overflow-y-auto">
      <li v-for="u in rows" :key="u.appt.id" class="flex items-center gap-3 border-t border-line-divider px-3 py-2">
        <span class="w-[88px] shrink-0 tabular-nums text-[12px] font-normal text-ink-900">{{ u.when }}</span>
        <button type="button" class="min-w-0 flex-1 text-left" @click="emit('process', u.appt)">
          <span class="block truncate text-[13px] font-normal text-ink-900" :class="privacy ? 'select-none blur-sm' : ''">{{ u.name }}</span>
          <span class="block truncate text-[12px] text-ink-muted">{{ u.what }}</span>
        </button>
        <button type="button" class="h-7 shrink-0 rounded-ctlSm bg-warning-accent px-2.5 text-[12px] font-normal text-warning-on hover:opacity-90 touch:h-11" data-cy="unprocessed-process" @click="emit('process', u.appt)">{{ t('Process', 'Procesar') }}</button>
      </li>
    </ul>
    <div class="flex items-center gap-2 border-t border-line-divider px-3 pb-1.5 pt-2">
      <span class="flex-1 text-[12px] text-ink-muted">{{ t('Press a name to open its checkout.', 'Pulsa un nombre para abrir su salida.') }}</span>
      <button v-if="listLink" type="button" class="text-[12px] font-normal text-brand-text hover:underline" data-cy="unprocessed-see-list" @click="emit('see-list')">{{ t('See in the list', 'Ver en lista') }}</button>
    </div>
  </div>
</template>
