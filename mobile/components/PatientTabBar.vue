<script setup lang="ts">
// Patients didn't get tabs: the whole app was one scrolling home screen
// with every section stacked on it and a single link out to Messages. Same
// five destinations as the web portal (layouts/portal.vue), so a patient
// who uses both finds the same things in the same order.
// The list itself lives in composables/useAppNav.ts, shared with the iPad
// side menu; this bar is the phone's, hidden from md up by the layout.
const { items, isActive } = usePatientNav()
// Five fit; the rest (Documentos) is in the iPad's side menu only.
const tabs = computed(() => items.value.filter((x) => x.inTabBar !== false))
</script>

<template>
  <!-- Flat and white, as on the staff side (components/AppTabBar.vue). The
       current tab is the brand colour, which is the clinic's on this side. -->
  <nav class="flex shrink-0 border-t border-line-divider bg-surface-page px-1 pt-1.5" style="padding-bottom: max(env(safe-area-inset-bottom), 0.5rem)">
    <NuxtLink
      v-for="tab in tabs"
      :key="tab.to"
      :to="tab.to"
      :data-tour="tab.tour"
      class="flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-[3px] text-[11px]"
      :class="isActive(tab.to) ? 'font-medium text-brand-text' : 'font-normal text-ink-muted'"
      :aria-current="isActive(tab.to) ? 'page' : undefined"
    >
      <svg width="22" height="22" viewBox="0 0 16 16" fill="none" stroke="currentColor" :stroke-width="isActive(tab.to) ? 1.6 : 1.3" stroke-linejoin="round" aria-hidden="true">
        <path :d="tab.icon" />
      </svg>
      <span class="max-w-full truncate px-0.5">{{ tab.label }}</span>
    </NuxtLink>
  </nav>
</template>
