<script setup lang="ts">
const route = useRoute()

const { groups } = useSettingsNavItems()

// «Lujo y simplicidad», index C (canvas 9hPF9UaL…, chosen 9 Dec 2026): the
// Settings home lists every page, so a page no longer carries a 220px menu
// of all of them down its left side. It shows its own group across the top
// instead -- Tipos de cita · Cambios y cancelaciones · Salas -- and
// "Ajustes" in the top bar goes back to the home for everything else.
//
// Embedded at the top of every settings page (the first child of its
// `flex-col` wrapper). A section stays lit on its own detail pages -- Clinics
// on /settings/clinics/<id>, Roles on /settings/roles/<id>.
function isActive(to: string) {
  return route.path === to || route.path.startsWith(`${to}/`)
}

const group = computed(() => groups.value.find((g) => g.items.some((item) => isActive(item.to))) ?? null)
</script>

<template>
  <!-- A group of one page (Conexiones) has nothing to switch between. -->
  <nav
    v-if="group && group.items.length > 1"
    id="settings-sections"
    :aria-label="group.label"
    class="-mx-4 overflow-x-auto px-4 print:hidden sm:-mx-6 sm:px-6"
    data-cy="settings-tabs"
  >
    <div class="flex min-w-max gap-7 border-b border-line-divider">
      <NuxtLink
        v-for="item in group.items"
        :key="item.to"
        :to="item.to"
        class="relative -mb-px whitespace-nowrap border-b-2 pb-3 pt-1 text-[14px] transition-colors touch:pb-4"
        :class="isActive(item.to) ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
        :aria-current="isActive(item.to) ? 'page' : undefined"
      >
        {{ item.label }}
      </NuxtLink>
    </div>
  </nav>
</template>
