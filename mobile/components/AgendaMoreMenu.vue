<script setup lang="ts">
// What the agenda uses now and then, in one menu (lujo y simplicidad, 7 Dec
// 2026): filter, privacy, every clinic at once, sharing the day, the cash,
// blocking time on a phone, help, and the calendar's settings.
defineProps<{
  privacy: boolean
  /** Every clinic's day side by side; null when there is only one to see. */
  allClinics: boolean | null
  /** The day on screen as a PDF; false outside the day view. */
  canShare: boolean
  /** Where the cash opens; null for a role that does not handle it. */
  cashTo: string | { path: string; query: Record<string, string> } | null
  canBlock: boolean
}>()
const emit = defineEmits<{ filter: []; privacy: []; allClinics: []; share: []; block: []; settings: [] }>()
const t = useT()
const open = ref(false)
function pick(run: () => void) {
  open.value = false
  run()
}
const item = 'flex h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-normal text-ink-900 active:bg-surface-subtle'
const stroke = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'shrink-0 text-ink-700', 'aria-hidden': true } as const
const check = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'shrink-0', 'aria-hidden': true } as const
</script>

<template>
  <div class="relative shrink-0">
    <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle" :class="open ? 'bg-surface-subtle' : ''" aria-haspopup="menu" :aria-expanded="open" :aria-label="t('More options', 'Más opciones')" data-cy="agenda-more" @click="open = !open">
      <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" /></svg>
    </button>
    <template v-if="open">
      <div class="fixed inset-0 z-[60]" aria-hidden="true" @click="open = false" />
      <div role="menu" class="absolute right-0 top-12 z-[61] w-64 overflow-hidden rounded-card border border-line bg-surface py-1 shadow-popover" data-cy="agenda-more-menu">
        <button type="button" role="menuitem" :class="item" data-cy="agenda-filter" @click="pick(() => emit('filter'))">
          <svg v-bind="stroke"><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></svg>
          {{ t('Filter visits', 'Filtrar citas') }}
        </button>
        <button type="button" role="menuitemcheckbox" :aria-checked="privacy" :class="item" data-cy="agenda-privacy" @click="pick(() => emit('privacy'))">
          <svg v-bind="stroke"><path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z" /></svg>
          <span class="flex-1">{{ t('Privacy mode', 'Modo privacidad') }}</span>
          <svg v-if="privacy" v-bind="check"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
        </button>
        <button v-if="allClinics !== null" type="button" role="menuitemcheckbox" :aria-checked="allClinics" :class="item" data-cy="agenda-all-clinics" @click="pick(() => emit('allClinics'))">
          <svg v-bind="stroke"><path d="M4 20V6l7-2.5V20M11 9l9 2v9M3 20h18" /></svg>
          <span class="flex-1">{{ t('All clinics', 'Todas las clínicas') }}</span>
          <svg v-if="allClinics" v-bind="check"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
        </button>
        <button v-if="canShare" type="button" role="menuitem" :class="item" data-cy="agenda-share-day" @click="pick(() => emit('share'))">
          <svg v-bind="stroke"><path d="M12 15V4M8 7.5 12 3.5l4 4M5 12v7h14v-7" /></svg>
          {{ t('Print or share the day', 'Imprimir o compartir el día') }}
        </button>
        <NuxtLink v-if="cashTo" :to="cashTo" role="menuitem" :class="item" data-cy="agenda-cash" @click="open = false">
          <svg v-bind="stroke"><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></svg>
          {{ t('Cash', 'Caja') }}
        </NuxtLink>
        <button v-if="canBlock" type="button" role="menuitem" class="md:hidden" :class="item" data-cy="agenda-block-menu" @click="pick(() => emit('block'))">
          <svg v-bind="stroke"><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></svg>
          {{ t('Block time', 'Bloquear tiempo') }}
        </button>
        <NuxtLink to="/help?from=/calendar" role="menuitem" :class="item" data-cy="agenda-help" @click="open = false">
          <HelpIcon name="chat" :size="20" class="text-ink-700" />
          {{ t('Help', 'Ayuda') }}
        </NuxtLink>
        <button type="button" role="menuitem" class="border-t border-line-divider" :class="item" data-cy="agenda-settings" @click="pick(() => emit('settings'))">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-700" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
          {{ t('Calendar settings', 'Ajustes del calendario') }}
        </button>
      </div>
    </template>
  </div>
</template>
