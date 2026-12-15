<script setup lang="ts">
// The list itself lives in composables/useAppNav.ts, shared with the iPad
// side menu; this bar is the phone's, hidden from md up by the layout.
const { items, isActive } = useStaffNav()
// Profile stays in the iPad's side menu; on a phone it is the avatar on My Day.
const tabs = computed(() => items.value.filter((x) => x.inTabBar !== false))
const t = useT()
</script>

<template>
  <!-- Flat and white, a hairline above it (assets/css/main.css): the current
       tab is the brand colour in its icon and label, with no pill. In the
       flow rather than fixed over the content, so no screen has to pad its
       own bottom for it. -->
  <nav class="flex shrink-0 border-t border-line-divider bg-surface-page px-1 pt-1.5" style="padding-bottom: max(env(safe-area-inset-bottom), 0.5rem)">
    <NuxtLink
      v-for="tab in tabs"
      :key="tab.to"
      :to="tab.to"
      class="flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-[3px] text-[11px]"
      :class="isActive(tab.to) ? 'font-medium text-brand-text' : 'font-normal text-ink-muted'"
      :aria-current="isActive(tab.to) ? 'page' : undefined"
    >
      <span class="relative flex">
        <svg width="22" height="22" viewBox="0 0 16 16" fill="none" stroke="currentColor" :stroke-width="isActive(tab.to) ? 1.6 : 1.3" aria-hidden="true">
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
  </nav>
</template>
