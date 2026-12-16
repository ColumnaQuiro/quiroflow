<script setup lang="ts">
// The list behind "?": every single-key shortcut (composables/useShortcuts),
// by where it works. Keep it in step with the handlers -- the keys are
// written once there and once here.
const emit = defineEmits<{ close: [] }>()
const t = useT()

const sections = computed(() => [
  {
    title: t('Anywhere', 'En cualquier pantalla'),
    rows: [
      { keys: ['?'], label: t('This list', 'Esta lista') },
      { keys: ['/'], alt: '⌘K', label: t('Search patients or jump to a page', 'Buscar pacientes o ir a una página') },
      { keys: ['g', 'd'], label: t('Go to Dashboard', 'Ir al Panel') },
      { keys: ['g', 'm'], label: t('Go to My Day', 'Ir a Mi día') },
      { keys: ['g', 'c'], label: t('Go to Calendar', 'Ir al Calendario') },
      { keys: ['g', 'p'], label: t('Go to Patients', 'Ir a Pacientes') },
      { keys: ['g', 'i'], label: t('Go to Inbox', 'Ir a la Bandeja de entrada') },
      { keys: ['g', 'b'], label: t('Go to Billing', 'Ir a Facturación') },
      { keys: ['g', 'r'], label: t('Go to Reports', 'Ir a Informes') },
    ],
  },
  {
    title: t('Calendar', 'Calendario'),
    rows: [
      { keys: ['c'], alt: 'n', label: t('New appointment', 'Nueva cita') },
      { keys: ['t'], label: t('Today', 'Hoy') },
      { keys: ['j'], label: t('Next day or week', 'Día o semana siguiente') },
      { keys: ['k'], label: t('Previous day or week', 'Día o semana anterior') },
      { keys: ['d'], label: t('Day view', 'Vista de día') },
      { keys: ['w'], label: t('Work week view', 'Vista de semana laboral') },
    ],
  },
  {
    title: t('An open appointment', 'Una cita abierta'),
    rows: [
      { keys: ['a'], label: t('Next step: check in, into session, charge', 'Siguiente paso: llegada, a consulta, cobrar') },
      { keys: ['p'], label: t('Take payment', 'Cobrar') },
      { keys: ['Esc'], label: t('Close', 'Cerrar') },
    ],
  },
  {
    title: t('Inbox', 'Bandeja de entrada'),
    rows: [
      { keys: ['j'], label: t('Next conversation', 'Conversación siguiente') },
      { keys: ['k'], label: t('Previous conversation', 'Conversación anterior') },
      { keys: ['u'], label: t('Next unread', 'Siguiente sin leer') },
      { keys: ['r'], label: t('Reply', 'Responder') },
    ],
  },
])

const kbd = 'inline-flex h-6 min-w-6 items-center justify-center rounded border border-line-control bg-surface-subtle px-1.5 tabular-nums text-[12px] text-ink-700'
</script>

<template>
  <UiModal :title="t('Keyboard shortcuts', 'Atajos de teclado')" size="lg" align="top" cy="shortcuts-dialog" @close="emit('close')">
    <div class="grid gap-x-8 gap-y-5 sm:grid-cols-2">
      <section v-for="s in sections" :key="s.title">
        <h3 class="mb-1.5 text-[11px] font-semibold uppercase tracking-[.06em] text-ink-muted">{{ s.title }}</h3>
        <dl>
          <div v-for="r in s.rows" :key="r.label" class="flex items-center justify-between gap-3 py-1">
            <dt class="text-[13.5px] text-ink-700">{{ r.label }}</dt>
            <dd class="flex shrink-0 items-center gap-1 text-[12px] text-ink-muted">
              <template v-for="(k, i) in r.keys" :key="k">
                <span v-if="i > 0" aria-hidden="true">{{ t('then', 'y') }}</span>
                <kbd :class="kbd">{{ k }}</kbd>
              </template>
              <template v-if="r.alt">
                <span>{{ t('or', 'o') }}</span>
                <kbd :class="kbd">{{ r.alt }}</kbd>
              </template>
            </dd>
          </div>
        </dl>
      </section>
    </div>
    <p class="mt-5 border-t border-line pt-3 text-[12.5px] text-ink-muted">{{ t('Shortcuts do nothing while you are typing in a field.', 'Los atajos no actúan mientras escribes en un campo.') }}</p>
  </UiModal>
</template>
