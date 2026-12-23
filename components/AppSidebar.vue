<script setup lang="ts">
import type { NavBadge } from '~/composables/useNavBadges'
import type { SidebarNavItem } from '~/composables/useSidebarNavItems'

// From lg up only. Below lg the pages are in the bottom bar
// (AppBottomNav.vue); this stays mounted there, hidden, because it is what
// fetches the counters both of them show.
const route = useRoute()
const { can } = usePermission()
const store = useAccountStore()
const supabase = useSupabaseClient()
const t = useT()

const clinicMenuOpen = ref(false)
const clinicMenuRef = ref<HTMLElement | null>(null)
function selectClinic(id: string) {
  store.setCurrentClinic(id)
  clinicMenuOpen.value = false
}

// Per-device UI preference (not per-user in the DB) -- purely a "give me
// more horizontal room" toggle, same spirit as the calendar's Display
// toggles, so it doesn't need to sync across devices.
const collapsedPref = ref(false)
// Server-rendered links work before hydration; the buttons here (collapse,
// group headings, clinic switcher) do not, so this says when they will.
const hydrated = ref(false)
// The calendar's months stand at the left of its grid (useCalendarMonths), so
// there the sidebar folds to its icons to make room. Its button at the bottom
// opens it again on the calendar alone, and that is remembered apart: on
// every other page it is the person's own choice, and so it is on the calendar
// under xl, where the months do not show. The server cannot tell the width, so
// it draws the sidebar folded, as it is on most screens.
const { months: calendarMonths, navOpen: calendarNavOpen, setNavOpen: setCalendarNavOpen } = useCalendarMonths()
const fitsMonths = useMediaQuery('(min-width: 1280px)')
const besideMonths = computed(() => calendarMonths.value > 0 && (fitsMonths.value || !hydrated.value) && (route.path === '/calendar' || route.path.startsWith('/calendar/')))
const collapsed = computed(() => (besideMonths.value ? !calendarNavOpen.value : collapsedPref.value))
onMounted(() => {
  hydrated.value = true
  collapsedPref.value = localStorage.getItem('quiroflow-sidebar-collapsed') === '1'
  try {
    closedGroups.value = new Set(JSON.parse(localStorage.getItem('quiroflow-sidebar-closed-groups') ?? '[]'))
  } catch {
    closedGroups.value = new Set()
  }
})
function toggleCollapsed() {
  if (besideMonths.value) {
    setCalendarNavOpen(!calendarNavOpen.value)
    return
  }
  collapsedPref.value = !collapsedPref.value
  localStorage.setItem('quiroflow-sidebar-collapsed', collapsedPref.value ? '1' : '0')
}

// An owner sees nineteen items, which at 44px a row is taller than an iPad
// held landscape. Any group folds away from its heading, per device like the
// collapse above -- except the one holding the page you are on, which always
// shows, so folding can never hide where you are.
const closedGroups = ref(new Set<string>())
function toggleGroup(id: string) {
  const next = new Set(closedGroups.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  closedGroups.value = next
  localStorage.setItem('quiroflow-sidebar-closed-groups', JSON.stringify([...next]))
}

const { myDay: myDayCount, recalls: recallsCount, inboxUnread: inboxUnreadCount, automationsActive } = useNavBadges()
// Team messages keep their own count, live from useTeamChat's subscription
// (started by the layout), not from get_nav_badges.
const { unreadTotal: teamUnread } = useTeamChat()
// Team chat has no row of its own any more: it is the Inbox's "Equipo" switch,
// so the Inbox's count carries its unread messages too.
const inboxBadgeCount = computed(() => inboxUnreadCount.value + teamUnread.value)

// The recalls badge counts 3+ weeks since the last visit, in the clinic
// picked above -- the same default the Recalls page opens with, so the badge
// is the length of the list it links to. The threshold lives with the count,
// in get_nav_badges. Only what is the person's to do: recalls assigned to
// them or to nobody, not a colleague's.

// One token for the one request; a newer load discards an older answer.
const badgeTokens = { myday: 0 }
let lastFullLoad = 0
// The recalls count on its own, longer clock. Who is due a recall changes
// over days, and the count runs patient_visit_facts over every appointment
// the account has (~340 ms on production's database) -- it was asked on every
// return to the tab, hundreds of times a day. A refresh that names 'recalls'
// (snoozing someone on /recalls) still gets a fresh count at once.
const RECALLS_TTL_MS = 10 * 60_000
let lastRecallsLoad = 0
async function loadBadges(only: NavBadge[] | null = null) {
  // One request for all of them (get_nav_badges), whichever badge asked:
  // five requests fired together used to queue behind each other on the
  // database, and the heaviest of them, the Inbox count, answered in twice
  // the time it takes alone. `only` still matters for the recalls count,
  // which keeps its own clock: it is recomputed only when named, or when its
  // ten minutes are up.
  const wantRecalls = (!only ? Date.now() - lastRecallsLoad >= RECALLS_TTL_MS : only.includes('recalls')) && can('recalls_access')
  if (!only) lastFullLoad = Date.now()
  if (!store.teamMember) {
    await new Promise<void>((resolve) => {
      watch(() => store.teamMember, (v) => { if (v) resolve() }, { once: true })
    })
  }
  const token = ++badgeTokens.myday
  if (wantRecalls) lastRecallsLoad = Date.now()
  const { data } = await supabase.rpc('get_nav_badges' as never, {
    p_team_member_id: store.teamMember!.id,
    p_clinic_id: store.currentClinicId,
    p_recalls_clinic_id: store.currentClinicId && store.clinics.length > 1 ? store.currentClinicId : null,
    p_day_start: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(),
    p_day_end: new Date(new Date().setHours(24, 0, 0, 0)).toISOString(),
    p_with_recalls: wantRecalls,
  } as never)
  if (token !== badgeTokens.myday) return
  const badges = (data ?? {}) as { my_day?: number; automations_active?: boolean; inbox_unread?: number; support_unread?: boolean; recalls?: number | null; recalls_mine?: number | null }
  myDayCount.value = badges.my_day ?? 0
  if (can('communication_config')) automationsActive.value = badges.automations_active ?? false
  if (can('inbox_access')) inboxUnreadCount.value = badges.inbox_unread ?? 0
  supportUnread.value = badges.support_unread ?? false
  if (wantRecalls && typeof badges.recalls === 'number') recallsCount.value = badges.recalls
  if (wantRecalls && typeof badges.recalls === 'number') recallsMine.value = badges.recalls_mine ?? 0
}

const NAV_BADGES_TTL_MS = 60_000
const { request: badgesRequest, supportUnread, recallsMine } = useNavBadges()
function onVisible() {
  if (document.visibilityState === 'visible') loadBadges()
}
onMounted(() => {
  loadBadges()
  document.addEventListener('visibilitychange', onVisible)
})
onUnmounted(() => document.removeEventListener('visibilitychange', onVisible))
watch(() => route.path, () => {
  if (Date.now() - lastFullLoad >= NAV_BADGES_TTL_MS) loadBadges()
})
// Another clinic is another count: asked at once, whatever the clock says.
watch(() => store.currentClinicId, () => {
  lastRecallsLoad = 0
  loadBadges()
})
watch(() => badgesRequest.value.seq, () => loadBadges(badgesRequest.value.only))

const { visibleGroups } = useSidebarNavItems()

function isActive(to: string, exact = false) {
  // Most items are section roots -- /reports should stay lit on
  // /reports/income -- so a prefix match is the default. `exact` opts out for
  // the ones that are a page rather than a section.
  if (exact) return route.path === to
  return route.path === to || route.path.startsWith(`${to}/`)
}

// Plain icon at rest, the grey on hover, and the page you are on in the brand
// tint with brand text (option A of the 5 Dec 2026 canvas). Collapsed, the
// row is the 36px square around the icon, so the same tint marks it there.
function activeRowClass(active: boolean) {
  if (!active) return 'text-ink-500 hover:bg-surface-sidebarHover'
  return 'bg-brand-tint text-brand-text font-medium'
}

// The same 24-unit line drawings as the nav items (useSidebarNavItems.ts).
// «Refer your friends» is no longer one of them: it moved to the account menu
// (AppAccountMenu.vue) with the 7 Dec 2026 redesign -- the column is for the
// clinic's work.
const FOOTER_ICONS = {
  // Shared with the calendar's own settings button (utils/navIcons.ts).
  settings: SETTINGS_ICON_PATH,
  // The chevron is added in the template: it points the way the click goes.
  collapse: 'M6 4h12a2.5 2.5 0 0 1 2.5 2.5v11a2.5 2.5 0 0 1 -2.5 2.5h-12a2.5 2.5 0 0 1 -2.5 -2.5v-11a2.5 2.5 0 0 1 2.5 -2.5zM9.5 4v16',
}

function groupOpen(group: { id: string; items: SidebarNavItem[] }) {
  // Collapsed to icons there is no heading to reopen a group from, so every
  // icon shows. Nor has the first group (the daily loop) a heading since the
  // 7 Dec 2026 redesign, so it never folds -- a device that folded it before
  // would otherwise have no way to bring it back.
  if (collapsed.value || isFirstGroup(group)) return true
  return !closedGroups.value.has(group.id) || group.items.some((i) => isActive(i.to, i.exact))
}
function isFirstGroup(group: { id: string }) {
  return visibleGroups.value[0]?.id === group.id
}

/** The badge as words, for a collapsed item's accessible name and tooltip. */
function badgeText(item: SidebarNavItem): string | null {
  if (item.badge === 'myday' && myDayCount.value > 0) return t(`${myDayCount.value} today`, `${myDayCount.value} hoy`)
  if (item.badge === 'recalls' && recallsCount.value > 0) return t(`${recallsCount.value} to contact`, `${recallsCount.value} por contactar`)
  if (item.badge === 'inbox' && inboxBadgeCount.value > 0) return t(`${inboxBadgeCount.value} unread`, `${inboxBadgeCount.value} sin leer`)
  if (item.badge === 'team' && teamUnread.value > 0) return t(`${teamUnread.value} unread`, `${teamUnread.value} sin leer`)
  if (item.badge === 'automations' && automationsActive.value) return t('running', 'activas')
  return null
}
/**
 * Collapsed, only something unread earns the brand dot (the Inbox, team
 * messages); counts of work to do show in the name and tooltip instead.
 */
function hasUnread(item: SidebarNavItem) {
  return (item.badge === 'inbox' && inboxBadgeCount.value > 0) || (item.badge === 'team' && teamUnread.value > 0)
}
function itemName(item: SidebarNavItem) {
  const b = badgeText(item)
  return b ? `${item.label} · ${b}` : item.label
}

const clinicInitials = computed(() => {
  const name = store.currentClinic?.name ?? ''
  return nameInitials(name) || 'CL'
})

function onDocumentClick(e: MouseEvent) {
  if (clinicMenuOpen.value && clinicMenuRef.value && !clinicMenuRef.value.contains(e.target as Node)) {
    clinicMenuOpen.value = false
  }
}
onMounted(() => {
  document.addEventListener('click', onDocumentClick)
})
onUnmounted(() => {
  document.removeEventListener('click', onDocumentClick)
})

// Collapsed to icons, each one's name shows beside it the moment the pointer
// is on it: the items carry `data-tip` and the app's tooltip
// (plugins/tooltip.client.ts) draws it on the right, which the aside asks for
// with `data-tip-side`.

// Eighteen items do not fit a 900px-tall window, and the list scrolled with
// nothing to say so: the last three were simply not there. While anything
// sits below the fold, the bottom edge fades and a chevron points down.
const navRef = ref<HTMLElement | null>(null)
const moreBelow = ref(false)
function measureNav() {
  const el = navRef.value
  moreBelow.value = !!el && el.scrollHeight - el.scrollTop - el.clientHeight > 4
}
function scrollNavDown() {
  navRef.value?.scrollBy({ top: navRef.value.clientHeight * 0.6, behavior: smoothScroll() })
}
let navObserver: ResizeObserver | undefined
onMounted(() => {
  if (!navRef.value) return
  navObserver = new ResizeObserver(measureNav)
  navObserver.observe(navRef.value)
  measureNav()
})
// A group folded or opened, or a badge appeared: the content changed height.
onUpdated(() => nextTick(measureNav))
onUnmounted(() => navObserver?.disconnect())
</script>


<template>
  <aside
    data-cy="sidebar"
    :data-collapsed="collapsed ? 'true' : 'false'"
    :data-ready="hydrated ? 'true' : undefined"
    class="hidden shrink-0 flex-col bg-surface border-r border-line print:hidden lg:flex"
    :class="collapsed ? 'w-[60px] touch:w-[68px]' : 'w-[240px]'"
    data-tip-side="right"
  >
    <!-- «Lujo y simplicidad», option A of the 7 Dec 2026 canvas
    (3Lmywe9M7WbSHsQfF79rYn): a white column, the logo and the name, and the
    clinic as a grey line under the name instead of a second tile. -->
    <div class="flex items-center gap-[9px] pt-[22px]" :class="collapsed ? 'justify-center pb-3' : ['px-5', store.clinics.length > 0 ? 'pb-0.5' : 'pb-5']">
      <div class="flex h-6 w-6 shrink-0 items-center justify-center rounded-ctlSm bg-brand">
        <img src="/logo/quiroflow-mark-white.svg" alt="" class="h-3.5 w-3.5" />
      </div>
      <NuxtLink v-if="!collapsed" :to="store.isBlindSpotOnly ? '/blind-spot' : '/dashboard'" class="flex flex-1 items-center gap-1.5 text-[15px] font-semibold tracking-tightTitle text-ink-900">
        QuiroFlow
        <span v-if="store.isBlindSpotOnly" class="rounded-pill bg-brand-tint px-1.5 text-[11px] font-normal tracking-normal text-brand-text">Blind Spot</span>
      </NuxtLink>
    </div>

    <!-- Collapsed, the switcher used to disappear altogether, so changing
    clinic meant expanding the sidebar first. It shrinks to its initials
    instead and opens the same menu beside it. Expanded it is the line under
    the name, lined up with it (20px padding + 24px logo + 9px gap). -->
    <div v-if="store.clinics.length > 0" class="flex flex-col" :class="collapsed ? 'items-center px-1.5 pb-2.5' : 'pb-5 pl-[53px] pr-4'">
      <div ref="clinicMenuRef" class="relative">
        <button
          type="button"
          data-cy="clinic-switcher"
          class="flex max-w-full items-center gap-1.5 rounded-ctlSm text-left"
          :class="[
            collapsed ? 'h-9 w-9 justify-center touch:h-11 touch:w-11' : 'h-6 text-[12.5px] text-ink-muted2 touch:h-9',
            store.clinics.length > 1 ? (collapsed ? 'hover:bg-surface-sidebarHover' : 'hover:text-ink-700') : 'cursor-default',
          ]"
          :aria-label="collapsed || store.clinics.length > 1 ? t(`Clinic: ${store.currentClinic?.name ?? ''}`, `Clínica: ${store.currentClinic?.name ?? ''}`) : undefined"
          :data-tip="collapsed && !clinicMenuOpen ? store.currentClinic?.name : undefined"
          :aria-haspopup="store.clinics.length > 1 ? 'menu' : undefined"
          :aria-expanded="store.clinics.length > 1 ? clinicMenuOpen : undefined"
          @click="store.clinics.length > 1 && (clinicMenuOpen = !clinicMenuOpen)"
        >
          <span v-if="collapsed" class="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full border border-line text-[11px] font-medium text-ink-600">{{ clinicInitials }}</span>
          <template v-else>
            <span class="min-w-0 truncate">{{ store.currentClinic?.name ?? t('Clinic', 'Clínica') }}</span>
            <svg v-if="store.clinics.length > 1" width="10" height="10" viewBox="0 0 10 10" class="shrink-0" :class="{ 'rotate-180': clinicMenuOpen }" aria-hidden="true"><path d="M2 4l3 3 3-3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" /></svg>
          </template>
        </button>
        <div
          v-if="clinicMenuOpen"
          role="menu"
          data-cy="clinic-menu"
          class="absolute z-20 min-w-[200px] rounded-ctl border border-line bg-surface p-1.5 shadow-popover"
          :class="collapsed ? 'left-full top-0 ml-2' : 'left-0 top-full mt-1'"
        >
          <button
            v-for="c in store.clinics"
            :key="c.id"
            type="button"
            role="menuitemradio"
            :aria-checked="c.id === store.currentClinicId"
            class="flex min-h-[34px] w-full items-center gap-2 rounded-ctlSm px-2.5 py-1.5 text-left text-[13.5px] hover:bg-surface-sidebarHover touch:min-h-11"
            :class="c.id === store.currentClinicId ? 'text-brand-text' : 'text-ink-500'"
            @click="selectClinic(c.id)"
          >
            <span class="min-w-0 flex-1 truncate">{{ c.name }}</span>
            <svg v-if="c.id === store.currentClinicId" width="12" height="12" viewBox="0 0 12 12" class="shrink-0" aria-hidden="true"><path d="M2.5 6.3l2.3 2.3 4.7-5" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
        </div>
      </div>
    </div>

    <div class="relative flex min-h-0 flex-1 flex-col">
      <nav ref="navRef" :aria-label="t('Main', 'Principal')" class="flex flex-1 flex-col overflow-y-auto pb-3" :class="collapsed ? 'items-center gap-2 px-1.5' : 'gap-[22px] px-3'" @scroll.passive="measureNav">
        <div v-for="(group, gi) in visibleGroups" :key="group.id" class="flex flex-col gap-px" :class="{ 'items-center': collapsed }" :data-cy="`nav-group-${group.id}`">
          <!-- The first group, the daily loop, has no heading: it is what the
          column is for. The others say their name in plain grey, and fold
          from it. -->
          <button
            v-if="!collapsed && gi > 0"
            type="button"
            class="group/heading flex min-h-[26px] items-center gap-[7px] rounded-ctlSm px-2.5 text-left hover:bg-surface-sidebarHover touch:min-h-11"
            :aria-expanded="groupOpen(group)"
            :data-cy="`nav-group-toggle-${group.id}`"
            @click="toggleGroup(group.id)"
          >
            <span class="text-[12px] font-medium text-ink-faint">{{ group.label }}</span>
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              class="ml-auto shrink-0 text-ink-faint transition-transform"
              :class="[groupOpen(group) ? '' : '-rotate-90', 'opacity-0 group-hover/heading:opacity-100 group-focus-visible/heading:opacity-100 touch:opacity-100']"
              aria-hidden="true"
            ><path d="M2 4l3 3 3-3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" /></svg>
          </button>
          <div v-else-if="collapsed && gi > 0" class="mb-1 h-px w-6 bg-line" aria-hidden="true" />
          <template v-if="groupOpen(group)">
            <NuxtLink
              v-for="item in group.items"
              :key="item.to"
              :to="item.to"
              data-cy="nav-item"
              :data-to="item.to"
              class="relative flex items-center gap-2 rounded-ctl text-[14px]"
              :class="[
                collapsed ? 'h-9 w-9 justify-center touch:h-11 touch:w-11' : 'h-[34px] w-full px-2 touch:h-11',
                activeRowClass(isActive(item.to, item.exact)),
              ]"
              :aria-current="isActive(item.to, item.exact) ? 'page' : undefined"
              :aria-label="collapsed ? itemName(item) : undefined"
              :data-tip="collapsed ? itemName(item) : undefined"
            >
              <SidebarIcon :path="item.icon" :active="isActive(item.to, item.exact)" />
              <template v-if="!collapsed">
                <!-- One line always: the row has a fixed height, and «Bandeja de
                entrada» beside a three-digit count used to wrap and fill it
                edge to edge. 240 wide is what fits the two. -->
                <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
                <!-- Counts are plain grey numbers, no pills: something to do
                is work, not an alarm. Only unread messages are in the brand
                colour, the one thing here that is new. -->
                <span v-if="item.badge === 'myday' && myDayCount > 0" class="tabular-nums text-[12px] text-ink-muted2" data-cy="nav-badge-myday">{{ myDayCount }}</span>
                <span v-if="item.badge === 'recalls' && recallsCount > 0" class="tabular-nums text-[12px] text-ink-muted2" data-cy="nav-badge-recalls">{{ recallsCount }}</span>
                <span v-if="item.badge === 'inbox' && inboxBadgeCount > 0" class="tabular-nums text-[12px] font-semibold text-brand-text" data-cy="nav-badge-inbox">{{ inboxBadgeCount }}</span>
                <span v-if="item.badge === 'team' && teamUnread > 0" class="tabular-nums text-[12px] font-semibold text-brand-text" data-cy="nav-badge-team">{{ teamUnread }}</span>
              </template>
              <span v-else-if="hasUnread(item)" class="absolute right-1 top-1 h-[6px] w-[6px] rounded-full bg-brand" aria-hidden="true" />
            </NuxtLink>
          </template>
        </div>
      </nav>
      <!-- For the pointer only: the keyboard reaches every item by tabbing,
      and a screen reader reads the whole list either way. -->
      <div v-if="moreBelow" class="pointer-events-none absolute inset-x-0 bottom-0 flex h-10 items-end justify-center bg-gradient-to-t from-surface to-transparent" data-cy="sidebar-more-below">
        <button type="button" tabindex="-1" aria-hidden="true" class="pointer-events-auto mb-0.5 flex h-6 w-8 items-center justify-center rounded-ctlSm text-ink-muted hover:bg-surface-sidebarHover" @click="scrollNavDown">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5 6 7.5 9 4.5" /></svg>
        </button>
      </div>
    </div>

    <!-- Settings is no longer the last thing in the column. Pinned to the
    bottom-left corner, it sat exactly where Chrome draws a hovered link's
    URL, so pointing at Settings covered Settings with its own address. The
    collapse control takes the corner instead: a button, which has no URL to
    show. It used to be a 24px circle floating on the border, too small to
    hit with a finger. (So the two keep a row each: the 7 Dec canvas drew
    them side by side, which puts the link back in that corner.) -->
    <div class="flex flex-col gap-px px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5" :class="{ 'items-center px-1.5': collapsed }">
      <NuxtLink
        v-if="can('settings_access')"
        :to="store.isBlindSpotOnly ? '/settings/team' : '/settings'"
        data-cy="nav-settings"
        class="flex items-center gap-2 rounded-ctl text-[14px]"
        :class="[
          collapsed ? 'h-9 w-9 justify-center touch:h-11 touch:w-11' : 'h-[34px] w-full px-2 touch:h-11',
          activeRowClass(isActive('/settings')),
        ]"
        :aria-current="isActive('/settings') ? 'page' : undefined"
        :aria-label="collapsed ? t('Settings', 'Ajustes') : undefined"
        :data-tip="collapsed ? t('Settings', 'Ajustes') : undefined"
      >
        <SidebarIcon :path="FOOTER_ICONS.settings" :active="isActive('/settings')" />
        <span v-if="!collapsed" class="flex-1">{{ t('Settings', 'Ajustes') }}</span>
      </NuxtLink>
      <!-- The sidebar only shows from lg up, and so does this. -->
      <button
        type="button"
        data-cy="sidebar-collapse"
        class="hidden items-center gap-2 rounded-ctl text-[13px] text-ink-muted2 hover:bg-surface-sidebarHover hover:text-ink-700 lg:flex"
        :class="collapsed ? 'h-9 w-9 justify-center touch:h-11 touch:w-11' : 'h-[34px] w-full px-2 touch:h-11'"
        :aria-label="collapsed ? t('Expand sidebar', 'Expandir barra lateral') : undefined"
        :aria-expanded="!collapsed"
        :data-tip="collapsed ? t('Expand sidebar', 'Expandir barra lateral') : undefined"
        @click="toggleCollapsed"
      >
        <SidebarIcon :path="FOOTER_ICONS.collapse + (collapsed ? 'M13.5 10l2 2-2 2' : 'M15.5 10l-2 2 2 2')" />
        <span v-if="!collapsed" class="flex-1 text-left">{{ t('Collapse', 'Contraer') }}</span>
      </button>
    </div>
  </aside>
</template>
