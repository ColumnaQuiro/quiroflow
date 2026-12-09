<script setup lang="ts">
import type { SidebarNavItem } from '~/composables/useSidebarNavItems'

// The phone and narrow-tablet navigation (below lg), in place of the sidebar
// drawer. Every page used to be two taps away behind a hamburger, and the
// counters on it (unread inbox, team chat) were invisible until the drawer
// was open. Four destinations sit under the thumb; everything else is one
// tap into "More", grouped exactly as the sidebar groups it. The same
// capsule as the phone app's tab bar (mobile/components/AppTabBar.vue), so
// someone who uses both meets one design.
//
// In the flow, not fixed: <main> shrinks above it, so no page has to pad its
// own bottom. A page's own fixed bottom bar lifts by --bottom-nav-h, which
// layouts/default.vue sets below lg.

const t = useT()
const route = useRoute()
const store = useAccountStore()
const { can } = usePermission()
const { visibleGroups } = useSidebarNavItems()
const { myDay, recalls, inboxUnread, automationsActive } = useNavBadges()
const { unreadTotal: teamUnread } = useTeamChat()

// What earns a tab, in order, among the pages this person can open. Someone
// without the calendar gets the next one up rather than a gap.
const TAB_ORDER = ['/practitioner', '/calendar', '/patients', '/inbox', '/blind-spot', '/dashboard', '/team-chat', '/billing', '/growth/leads']
const SHORT: Record<string, [string, string]> = {
  '/inbox': ['Inbox', 'Bandeja'],
  '/dashboard': ['Dashboard', 'Panel'],
  '/team-chat': ['Team', 'Equipo'],
  '/growth/leads': ['Leads', 'Leads'],
}

const allItems = computed(() => {
  const seen = new Set<string>()
  return visibleGroups.value.flatMap((g) => g.items).filter((i) => (seen.has(i.to) ? false : (seen.add(i.to), true)))
})
const tabs = computed(() =>
  TAB_ORDER.map((to) => allItems.value.find((i) => i.to === to))
    .filter((i): i is SidebarNavItem => !!i)
    .slice(0, 4),
)
const moreGroups = computed(() => {
  const inTabs = new Set(tabs.value.map((i) => i.to))
  return visibleGroups.value
    .map((g) => ({ ...g, items: g.items.filter((i) => !inTabs.has(i.to)) }))
    .filter((g) => g.items.length > 0)
})
const settingsTo = computed(() => (store.isBlindSpotOnly ? '/settings/team' : '/settings'))

function isActive(to: string, exact = false) {
  if (exact) return route.path === to
  return route.path === to || route.path.startsWith(`${to}/`)
}
const tabActive = computed(() => tabs.value.some((i) => isActive(i.to, i.exact)))

function shortLabel(item: SidebarNavItem) {
  const pair = SHORT[item.to]
  return pair ? t(pair[0], pair[1]) : item.label
}

/** A count worth a red-free badge on a tab: unread messages only. */
function tabCount(item: SidebarNavItem): number {
  // Team chat is the Inbox's "Equipo" switch, so the Inbox carries its unread.
  if (item.badge === 'inbox') return inboxUnread.value + teamUnread.value
  if (item.badge === 'team') return teamUnread.value
  return 0
}
/** The badge inside More, worded as the sidebar words it. */
function moreBadge(item: SidebarNavItem): { text: string; tone: 'brand' | 'neutral' | 'dot' } | null {
  if (item.badge === 'myday' && myDay.value > 0) return { text: String(myDay.value), tone: 'neutral' }
  if (item.badge === 'recalls' && recalls.value > 0) return { text: String(recalls.value), tone: 'neutral' }
  if (item.badge === 'inbox' && tabCount(item) > 0) return { text: String(tabCount(item)), tone: 'brand' }
  if (item.badge === 'team' && teamUnread.value > 0) return { text: String(teamUnread.value), tone: 'brand' }
  if (item.badge === 'automations' && automationsActive.value) return { text: t('running', 'activas'), tone: 'dot' }
  return null
}
// The dot on More: unread messages behind it. Not recalls or today's count,
// which are rarely zero and would leave a dot there for good.
const moreUnread = computed(() => moreGroups.value.some((g) => g.items.some((i) => (i.badge === 'inbox' || i.badge === 'team') && tabCount(i) > 0)))

const open = ref(false)
const sheet = ref<HTMLElement | null>(null)
const referFriendsOpen = ref(false)
watch(() => route.fullPath, () => (open.value = false))
watch(open, async (isOpen) => {
  if (!isOpen) return
  await nextTick()
  sheet.value?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
})
function onKeydown(e: KeyboardEvent) {
  if (open.value && e.key === 'Escape') open.value = false
}
onMounted(() => document.addEventListener('keydown', onKeydown))
onUnmounted(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="shrink-0 bg-surface-page px-3 pt-1 pb-[max(env(safe-area-inset-bottom),0.5rem)] print:hidden lg:hidden" data-cy="bottom-nav">
    <nav :aria-label="t('Main', 'Principal')" class="flex h-14 rounded-card border border-line bg-surface p-1 shadow-popover">
      <NuxtLink
        v-for="item in tabs"
        :key="item.to"
        :to="item.to"
        :data-cy="`bottom-nav-tab`"
        :data-to="item.to"
        class="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-ctlSm text-[11px] font-normal"
        :class="isActive(item.to, item.exact) && !open ? 'bg-brand-tint text-brand-text' : 'text-ink-muted active:bg-surface-subtle'"
        :aria-current="isActive(item.to, item.exact) ? 'page' : undefined"
      >
        <span class="relative flex">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="isActive(item.to, item.exact) ? 1.9 : 1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="item.icon" /></svg>
          <!-- Pinned by its left edge inside the icon's corner, so "99+"
               grows away from the icon instead of over it (9 Dec 2026). -->
          <span
            v-if="tabCount(item) > 0"
            class="absolute left-[14px] -top-1.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-brand px-1 tabular-nums text-[11px] font-normal leading-none text-brand-on"
            data-cy="bottom-nav-badge"
          >{{ tabCount(item) > 99 ? '99+' : tabCount(item) }}</span>
        </span>
        <span class="max-w-full truncate px-0.5">{{ shortLabel(item) }}</span>
        <span v-if="tabCount(item) > 0" class="sr-only">, {{ t(`${tabCount(item)} unread`, `${tabCount(item)} sin leer`) }}</span>
      </NuxtLink>
      <button
        type="button"
        data-cy="bottom-nav-more"
        class="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-ctlSm text-[11px] font-normal"
        :class="open || !tabActive ? 'bg-brand-tint text-brand-text' : 'text-ink-muted active:bg-surface-subtle'"
        :aria-expanded="open"
        aria-controls="app-more-sheet"
        :aria-current="!tabActive ? 'page' : undefined"
        @click="open = !open"
      >
        <span class="relative flex">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="open || !tabActive ? 1.9 : 1.5" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM15 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM5 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM15 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z" /></svg>
          <span v-if="moreUnread" class="absolute -right-1 -top-0.5 h-[9px] w-[9px] rounded-full border-2 border-surface bg-brand" data-cy="bottom-nav-more-dot" />
        </span>
        <span>{{ t('More', 'Más') }}</span>
        <span v-if="moreUnread" class="sr-only">, {{ t('unread messages', 'mensajes sin leer') }}</span>
      </button>
    </nav>

    <template v-if="open">
      <div class="fixed inset-x-0 top-0 z-40 bg-scrim/40" :style="{ bottom: 'var(--bottom-nav-h, 0px)' }" @click="open = false" />
      <section
        id="app-more-sheet"
        ref="sheet"
        role="dialog"
        :aria-label="t('All sections', 'Todas las secciones')"
        data-cy="more-sheet"
        class="fixed inset-x-0 top-11 z-40 flex flex-col overflow-hidden rounded-t-[20px] bg-surface-page shadow-drawer"
        :style="{ bottom: 'var(--bottom-nav-h, 0px)' }"
      >
        <div class="flex justify-center pt-2" aria-hidden="true"><span class="h-1 w-9 rounded-full bg-line-controlHover" /></div>
        <div class="flex items-center justify-between pl-4 pr-2">
          <h2 class="text-[16px] font-semibold tracking-tightTitle text-ink-900">{{ t('More', 'Más') }}</h2>
          <button
            type="button"
            data-autofocus
            class="flex h-11 w-11 items-center justify-center rounded-ctl text-ink-muted outline-none hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-brand"
            :aria-label="t('Close', 'Cerrar')"
            @click="open = false"
          >
            <svg width="13" height="13" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" /></svg>
          </button>
        </div>
        <nav :aria-label="t('All sections', 'Todas las secciones')" class="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-4 pb-4">
          <template v-for="group in moreGroups" :key="group.id">
            <h3 class="mt-1 flex h-[26px] items-center gap-[7px] px-0.5 text-[11px] font-semibold uppercase tracking-[.07em]" :class="group.tier ? 'text-brand-text' : 'text-ink-faint'">
              {{ group.label }}
              <span v-if="group.tier" class="rounded-pill bg-brand px-1.5 py-px text-[11px] font-semibold uppercase leading-none tracking-[.06em] text-surface">{{ group.tier }}</span>
            </h3>
            <div class="grid grid-cols-2 gap-1.5">
              <NuxtLink
                v-for="item in group.items"
                :key="item.to"
                :to="item.to"
                data-cy="more-item"
                :data-to="item.to"
                class="flex h-11 min-w-0 items-center gap-2 rounded-ctl border px-2.5 text-[13px] font-normal"
                :class="isActive(item.to, item.exact) ? 'border-brand-tintBorder bg-brand-tint text-brand-text font-semibold' : 'border-line bg-surface text-ink-700'"
                :aria-current="isActive(item.to, item.exact) ? 'page' : undefined"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" :class="isActive(item.to, item.exact) ? '' : 'text-ink-muted'" aria-hidden="true"><path :d="item.icon" /></svg>
                <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
                <template v-if="moreBadge(item)">
                  <span v-if="moreBadge(item)!.tone === 'dot'" class="h-[5px] w-[5px] shrink-0 rounded-full bg-success-accent" :aria-label="moreBadge(item)!.text" />
                  <span
                    v-else
                    class="shrink-0 rounded-pill px-1.5 py-px tabular-nums text-[11px] font-normal"
                    :class="moreBadge(item)!.tone === 'brand' ? 'bg-brand text-brand-on' : 'bg-chip-bg text-ink-700'"
                  >{{ moreBadge(item)!.text }}</span>
                </template>
              </NuxtLink>
            </div>
          </template>

          <h3 class="mt-1 flex h-[26px] items-center px-0.5 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-faint">{{ t('Clinic', 'Clínica') }}</h3>
          <div class="grid grid-cols-2 gap-1.5">
            <NuxtLink
              v-if="can('settings_access')"
              :to="settingsTo"
              data-cy="more-settings"
              class="flex h-11 min-w-0 items-center gap-2 rounded-ctl border px-2.5 text-[13px] font-normal"
              :class="isActive('/settings') ? 'border-brand-tintBorder bg-brand-tint text-brand-text font-semibold' : 'border-line bg-surface text-ink-700'"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" class="shrink-0 text-ink-muted" aria-hidden="true"><path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9M13 7.5a2 2 0 1 0 4 0a2 2 0 1 0 -4 0zM7 16.5a2 2 0 1 0 4 0a2 2 0 1 0 -4 0z" /></svg>
              <span class="min-w-0 flex-1 truncate">{{ t('Settings', 'Ajustes') }}</span>
            </NuxtLink>
            <button
              type="button"
              class="flex h-11 min-w-0 items-center gap-2 rounded-ctl border border-line bg-surface px-2.5 text-left text-[13px] font-normal text-ink-700"
              @click="(open = false), (referFriendsOpen = true)"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-ink-muted" aria-hidden="true"><path d="M4.5 9h15v3.5h-15zM5.5 12.5V20h13v-7.5M12 9v11M12 9c-1.6-3.6-5.3-3.9-4.9-1.5.3 1.3 2.6 1.5 4.9 1.5zM12 9c1.6-3.6 5.3-3.9 4.9-1.5-.3 1.3-2.6 1.5-4.9 1.5z" /></svg>
              <span class="min-w-0 flex-1 truncate">{{ t('Refer a friend', 'Recomienda') }}</span>
            </button>
          </div>
        </nav>
      </section>
    </template>
    <ReferFriendsModal v-if="referFriendsOpen" @close="referFriendsOpen = false" />
  </div>
</template>
