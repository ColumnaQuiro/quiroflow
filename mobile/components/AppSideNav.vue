<script setup lang="ts">
// The iPad's navigation: a side menu where the phone has its bottom tab bar
// (layouts/practitioner.vue and layouts/patient.vue show one or the other by
// width, in CSS). Same sections, from composables/useAppNav.ts.
import type { AppNavItem } from '../composables/useAppNav'

// `logo` is the clinic's own, on the patient side when it has one
// (useClinicBrand); the staff side and every other clinic get QuiroFlow's mark.
defineProps<{ items: AppNavItem[]; isActive: (to: string) => boolean; title: string; subtitle?: string; logo?: string | null }>()
const t = useT()
const { tapped } = useTabToTop()
</script>

<template>
  <!-- On an iPad the side menu sits beside the page, white with a hairline
       between them, its current row in the brand tint as on the web. On a
       phone on its side (short:, only the agenda turns) it is a rail of
       icons, so the day keeps the width it was turned for; the names stay
       for screen readers. -->
  <nav
    class="flex w-[220px] border-r border-line-divider bg-surface-page shrink-0 flex-col gap-0.5 px-3 pt-4 lg:w-[236px] short:w-auto short:items-center short:overflow-y-auto short:pr-2 short:pt-2"
    style="padding-bottom: max(env(safe-area-inset-bottom), 1rem); padding-left: max(env(safe-area-inset-left), 0.75rem)"
    data-test="app-side-nav"
  >
    <div class="mb-3 flex items-center gap-2.5 px-2 pb-1 short:hidden">
      <img :src="logo || '/logo/quiroflow-mark.svg'" alt="" class="h-7 w-7 shrink-0 rounded-ctlSm object-contain" />
      <div class="min-w-0">
        <p class="truncate text-[14px] font-normal text-ink-900">{{ title }}</p>
        <p v-if="subtitle" class="truncate text-[11.5px] text-ink-muted">{{ subtitle }}</p>
      </div>
    </div>
    <NuxtLink
      v-for="item in items"
      :key="item.to"
      :to="item.to"
      :data-tour="item.tour"
      class="relative flex h-11 items-center gap-2.5 rounded-ctl px-3 text-[14px] short:h-10 short:w-11 short:shrink-0 short:justify-center short:px-0"
      :class="isActive(item.to) ? 'bg-brand-tint font-medium text-brand-text' : 'text-ink-700 active:bg-surface-subtle'"
      :aria-current="isActive(item.to) ? 'page' : undefined"
      @click="tapped(item.to)"
    >
      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" :stroke-width="isActive(item.to) ? 1.6 : 1.3" stroke-linejoin="round" aria-hidden="true">
        <path :d="item.icon" />
      </svg>
      <span class="min-w-0 flex-1 truncate short:sr-only">{{ item.label }}</span>
      <span v-if="item.badge" class="text-[12px] font-semibold tabular-nums text-brand-text short:absolute short:-right-1 short:-top-0.5 short:text-[10px]" data-cy="nav-badge">{{ item.badge > 99 ? '99+' : item.badge }}<span class="sr-only">&nbsp;{{ t('unread', 'sin leer') }}</span></span>
    </NuxtLink>
    <div class="flex-1" />
    <slot name="footer" />
  </nav>
</template>
