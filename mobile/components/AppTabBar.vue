<script setup lang="ts">
// The list itself lives in composables/useAppNav.ts, shared with the iPad
// side menu; this bar is the phone's, hidden from md up by the layout.
const { items, isActive } = useStaffNav()
// Informes, Personal and Profile stay in the iPad's side menu; on a phone they
// are behind the photo (components/StaffAccountSheet.vue). The «+» sits in the
// middle, two tabs each side, and closes what it opened.
const { step } = useStaffQuick()
const open = computed(() => step.value === 'menu')
const tabs = computed(() => items.value.filter((x) => x.inTabBar !== false))
const { tapped } = useTabToTop()
const t = useT()
</script>

<template>
  <!-- Flat and white, a hairline above it (assets/css/main.css): the current
       tab is the brand colour in its icon and label, with no pill. In the
       flow rather than fixed over the content, so no screen has to pad its
       own bottom for it. -->
  <nav class="flex shrink-0 border-t border-line-divider bg-surface-page px-1 pt-1" style="padding-bottom: max(env(safe-area-inset-bottom), 0.5rem)">
    <template v-for="(tab, i) in tabs" :key="tab.to">
      <span v-if="i === 2" class="flex h-14 min-w-0 flex-1 items-center justify-center">
        <button
          type="button"
          class="flex h-[52px] w-[52px] items-center justify-center rounded-full bg-ink-900 text-surface active:opacity-80"
          :aria-label="open ? t('Close', 'Cerrar') : t('Quick actions', 'Acciones rápidas')"
          :aria-expanded="open"
          data-cy="nav-quick"
          @click="step = open ? null : 'menu'"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path :d="open ? 'M6 6l12 12M18 6L6 18' : 'M12 5v14M5 12h14'" /></svg>
        </button>
      </span>
      <NuxtLink
        :to="tab.to"
        class="flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[12px]"
        :class="isActive(tab.to) ? 'font-medium text-brand-text' : 'font-normal text-ink-muted'"
        @click="open ? (step = null) : tapped(tab.to)"
        :aria-current="isActive(tab.to) ? 'page' : undefined"
      >
        <span class="relative flex">
          <svg width="23" height="23" viewBox="0 0 16 16" fill="none" stroke="currentColor" :stroke-width="isActive(tab.to) ? 1.6 : 1.3" aria-hidden="true">
            <path :d="tab.icon" />
          </svg>
          <!-- The unread count: a brand pill over the icon's corner, not a red
               badge. The ring is the bar's own colour, so the icon's lines stop
               short of it and the number always reads in front (8 Dec 2026:
               beside the icon it was drawn under it). Pinned by its LEFT edge
               7px inside the icon (9 Dec 2026): pinned by the right, every
               digit more grew leftwards and "99+" covered the icon whole. -->
          <span v-if="tab.badge" class="absolute left-[15px] -top-1.5 z-10 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-brand px-1 text-[10.5px] font-semibold leading-none tabular-nums text-brand-on ring-2 ring-surface-page" data-cy="nav-badge">{{ tab.badge > 99 ? '99+' : tab.badge }}</span>
        </span>
        <span class="max-w-full truncate px-0.5">{{ tab.label }}</span><span v-if="tab.badge" class="sr-only">, {{ tab.badge }} {{ t('unread', 'sin leer') }}</span>
      </NuxtLink>
    </template>
  </nav>
</template>
