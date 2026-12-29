<script setup lang="ts">
// Deliberately started but not awaited. A top-level await makes the whole
// layout an async component, so Vue suspended it -- and every child -- on
// each navigation.
//
// It can't be dropped entirely either: middleware/account.global.ts bails
// early on `if (!user.value) return`, and immediately after login
// useSupabaseUser() hasn't populated yet, so the middleware skips the load
// on exactly the navigation that lands on the dashboard. Removing this left
// the sidebar with no account name (caught by the login e2e spec). Kicking
// it off without blocking keeps that safety net: the shell renders straight
// away and the store's values fill in reactively when it resolves.
const store = useAccountStore()
if (!store.loaded && !store.loading) store.load()

const t = useT()
const { timeZone: accountTimeZone } = useAccountTimeZone()
const route = useRoute()
const router = useRouter()
const showDenied = ref(route.query.denied === '1')

// The router's own route, not useRoute(). In a layout, useRoute() is the route
// of the page on screen, and it only moves once the next page has rendered.
const currentPath = computed(() => router.currentRoute.value.path)
// The screen's name at the left of the top bar, as the sidebar names it.
const topBarTitle = computed(() => screenName(currentPath.value, t) ?? '')
// The page's own name when it is narrower than the section's ("Salas" in
// Ajustes): UiPageHeader publishes it, the top bar shows "Ajustes / Salas".
// It is the only place a wide screen shows the page's name (7 Dec 2026).
const pageHeading = usePageHeading()
const pageHeadingMeta = usePageHeadingMeta()
const topBarPage = computed(() => {
  const page = pageHeading.value?.trim()
  if (!page) return ''
  // "Mi cuenta" inside "Cuenta", "Bandeja de entrada" inside "Bandeja de
  // entrada": one name, not "Cuenta / Mi cuenta".
  const a = page.toLowerCase(), b = topBarTitle.value.toLowerCase()
  return a.includes(b) || b.includes(a) ? '' : page
})
// In Settings the section's name goes back to the Settings home, which lists
// every page now that a page shows only its own group (index C, 9 Dec 2026).

// The search: the magnifier in the top bar, ⌘K or "/".
const paletteOpen = ref(false)
function onKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    paletteOpen.value = true
  }
}
onMounted(() => document.addEventListener('keydown', onKeydown))

// Single-key shortcuts that work on every staff screen (useShortcuts); "?"
// lists them all. "/" opens the same search as ⌘K.
const shortcutsOpen = ref(false)
useShortcuts({
  '?': () => (shortcutsOpen.value = true),
  '/': () => (paletteOpen.value = true),
})
useGoShortcuts(() => ({ d: '/dashboard', m: '/practitioner', c: '/calendar', p: '/patients', i: '/inbox', b: '/billing', r: '/reports' }))

// Tasks and notices behind the bell: counted from here for every screen.
const { open: bellOpen, start: startBell, hide: hideBell } = useBell()
onMounted(startBell)
// The help assistant, in the same place: one of the two at a time.
const { open: helpOpen, guide: helpGuideOn, start: startHelp, hide: hideHelp } = useHelp()
onMounted(startHelp)
watch(helpOpen, (on) => on && hideBell())
watch(bellOpen, (on) => on && hideHelp())
const { privacy } = useAppPrivacy()

// Team messages and alerts: one subscription for the whole staff app, so an
// alert reaches whatever screen a colleague is on (composables/useTeamChat).
const teamChat = useTeamChat()
onMounted(() => {
  watch(
    () => store.accountId,
    (id) => {
      if (id) teamChat.start()
    },
    { immediate: true },
  )
})
onUnmounted(() => document.removeEventListener('keydown', onKeydown))

function dismissDenied() {
  showDenied.value = false
  const query = { ...route.query }
  delete query.denied
  router.replace({ query })
}

// A release published since this tab loaded (plugins/stale-build-reload.client.ts).
// The next navigation reloads anyway; this is for someone who stays put.
const { available: newVersion } = useNewVersion()
// fullPath: reloadNuxtApp() on its own reloads location.pathname, dropping
// the query -- the calendar's date and view, a patient's open tab.
function reloadForNewVersion() {
  reloadNuxtApp({ path: route.fullPath, force: true })
}

// A Supabase read that failed (plugins/supabase-failures.client.ts) would
// otherwise show as an empty list and nothing else. One toast per page, not
// one per query: a page whose data is gone fails several reads at once, and
// one notice says all of it. Only the staff app says so -- the booking page,
// the portal and the shared documents use other layouts.
const { failure: supabaseFailure, refusedWrites } = useSupabaseFailureNotice()
const { showToast, lastErrorToastAt } = useToast()
let dataNoticeShown = false
// Waits a moment and speaks only if the screen has not: the ones that check
// their writes say why in a toast of their own.
function sayNotSaved() {
  const failedAt = Date.now()
  setTimeout(() => {
    if (lastErrorToastAt() >= failedAt) return
    showToast(t('That change could not be saved. Check it and try again.', 'Ese cambio no se ha podido guardar. Revísalo y vuelve a intentarlo.'), 'error', 8000)
  }, 600)
}
// The same for a write the database refused on purpose (a permission, a
// guard): not a failure, but silence leaves the screen looking as if it took.
// Only when it follows something the person just did on this page: a
// best-effort write a screen makes for itself (marking a thread read, say)
// can be refused for a restricted role, and that is nobody's lost work.
let lastActedAt = 0
function noteAction(e: Event) {
  if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Enter') return
  lastActedAt = Date.now()
}
onMounted(() => {
  window.addEventListener('pointerup', noteAction, { capture: true, passive: true })
  window.addEventListener('keydown', noteAction, { capture: true, passive: true })
})
onUnmounted(() => {
  window.removeEventListener('pointerup', noteAction, { capture: true })
  window.removeEventListener('keydown', noteAction, { capture: true })
})
onUnmounted(router.afterEach(() => (lastActedAt = 0)))
watch(refusedWrites, () => {
  // A read-only account's refusals are answered by the dialog below.
  if (store.isReadOnly) return
  if (Date.now() - lastActedAt < 2000) sayNotSaved()
})

// The end of the trial, where it gets in the way. An account that is
// read-only (an ended trial past its grace week, or a cancelled plan) still
// opens every screen; what it cannot do is change anything, and the moment it
// tries is the moment to ask for a card (plugins/read-only.client.ts). Only
// after something the person did, like the toast above: a write a screen
// makes for itself on load is nobody's lost work.
const { refusedAt } = useReadOnlyPrompt()
const addCardDialog = ref<'grace' | 'read_only' | 'refused' | null>(null)
watch(refusedAt, (at) => {
  if (at && at - lastActedAt < 3000) addCardDialog.value = 'refused'
})

// And once a day to the owner, from the day the trial ends: the bar above
// every screen is easy to stop seeing. Remembered per account in this browser;
// never on Subscription, which is where the dialog would send them.
const DAILY_PROMPT_KEY = 'quiroflow-trial-ended-prompt'
function maybeDailyPrompt() {
  if (!store.loaded || !store.isOwner || !store.accountId) return
  if (!store.trialEnded && !store.isReadOnly) return
  if (currentPath.value === '/subscription' || addCardDialog.value) return
  const today = clinicToday(accountTimeZone.value)
  const key = `${DAILY_PROMPT_KEY}:${store.accountId}`
  try {
    if (localStorage.getItem(key) === today) return
    localStorage.setItem(key, today)
  } catch {
    // Storage refused (a private window): ask anyway, once per load.
  }
  addCardDialog.value = store.trialEnded ? 'grace' : 'read_only'
}
onMounted(() => {
  watch(() => [store.loaded, store.trialEnded, store.isReadOnly, currentPath.value], maybeDailyPrompt, { immediate: true })
})
onUnmounted(router.afterEach(() => (dataNoticeShown = false)))
watch(supabaseFailure, (f) => {
  if (!f) return
  if (!f.read) {
    // A WRITE that failed. Some ninety call sites await an insert, update or
    // delete and never look at the result, so a payment or a note that was
    // not saved left the screen exactly as it was, with nothing said. The
    // screens that do check say why themselves, usually in a toast.
    sayNotSaved()
    return
  }
  if (dataNoticeShown) return
  dataNoticeShown = true
  showToast(t('Some data could not be loaded. Reload the page to try again.', 'Algunos datos no se han podido cargar. Recarga la página para volver a intentarlo.'), 'error', 8000)
})
</script>

<template>
  <!-- No lock screen. An account that has not paid (an ended trial past its
  grace week, or a cancelled plan) is READ-ONLY: every screen still opens, and
  what is refused is changing anything (20261120184541_trial_grace_then_read_only).
  BillingBanner says so above every screen, and SubscriptionAddCardDialog asks
  for a card when a change is refused. A trial that still has days left is
  only a line in the top bar (BillingTrialLine). -->
  <!-- 100dvh where the browser has it: 100vh on iPhone Safari is the height
  with its toolbars hidden, so the bottom of every page -- the Inbox composer,
  a list's last row -- sat behind the toolbar. Behind @supports rather than
  `h-screen h-dvh`, because the production CSS emits .h-dvh BEFORE .h-screen
  and 100vh would win. relative + overflow-hidden contain any
  absolutely positioned element with no positioned ancestor (an sr-only label
  in a wide table cell, say): left alone those resolve against the page
  itself and let an iPhone pan the whole app sideways. -->
  <!-- --bottom-nav-h: the height of AppBottomNav below lg, for anything a
  page pins to the bottom of the screen (a floating menu button, an unsaved
  bar) to sit above it rather than under it. Zero from lg up, where there is
  no bottom bar. -->
  <div class="relative flex h-screen supports-[height:100dvh]:h-dvh flex-col overflow-hidden bg-surface-page max-lg:[--bottom-nav-h:calc(3.75rem_+_max(env(safe-area-inset-bottom),0.5rem))]">
    <!-- First thing a keyboard reaches: otherwise eighteen sidebar links and
    the top bar come before the page, on every page. Hidden until focused. -->
    <a
      href="#main-content"
      data-cy="skip-to-content"
      class="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-ctl focus:bg-surface focus:px-3 focus:py-2 focus:text-[13.5px] focus:font-normal focus:border focus:border-brand focus:text-ink-900 focus:shadow-focus"
    >
      {{ t('Skip to content', 'Saltar al contenido') }}
    </a>
    <BillingBanner />
    <div class="flex flex-1 overflow-hidden">
      <AppSidebar />
      <div class="flex flex-1 flex-col overflow-hidden">
        <!-- Persistent across every page (unlike each page's own UiPageHeader,
        which not every page even has) so the account menu has one home
        instead of living in the sidebar, where it permanently cost a row of
        vertical space on every screen. -->
        <!-- As PracticeHub's (5 Dec 2026, canvas WpY2444XemkX7Rz3JaokXj): the
        screen's name on the left, and on the right plain icons -- "+" to
        create, the magnifier for the search (⌘K), help, the bell -- then the
        account. The search used to be a 256px field here, and "+ Nuevo" a
        filled button; Novedades moved into the account menu. -->
        <div class="relative flex h-12 shrink-0 items-center gap-1 border-b border-line bg-surface pl-4 pr-3 lg:pl-5">
          <!-- Below lg the pages are in the bottom bar (AppBottomNav), and
          the clinic takes the name's place: the switcher used to be
          reachable only inside the drawer. -->
          <AppClinicMenu class="lg:hidden" />
          <span class="hidden min-w-0 flex-1 truncate text-[13.5px] text-ink-900 lg:block" data-cy="top-bar-title">
            <template v-if="topBarPage && topBarTitle"><NuxtLink v-if="currentPath.startsWith('/settings/')" to="/settings" class="text-ink-muted hover:text-ink-900" data-cy="top-bar-settings-home">{{ topBarTitle }}</NuxtLink><span v-else class="text-ink-muted">{{ topBarTitle }}</span><span class="mx-1.5 text-ink-faint3" aria-hidden="true">/</span>{{ topBarPage }}</template>
            <template v-else>{{ topBarPage || topBarTitle }}</template>
            <span v-if="pageHeadingMeta" class="ml-2.5 text-[12.5px] text-ink-muted2">{{ pageHeadingMeta }}</span>
          </span>
          <div class="ml-auto flex shrink-0 items-center gap-1">
            <!-- A trial with days left: a grey line here, not a bar above
            every screen (12 Dec 2026). Its end is BillingBanner's. -->
            <BillingTrialLine />
            <AppNewMenu />
            <!-- ui-primitives-ok: one of the top bar's four, tinted while open -->
            <button
              type="button"
              data-cy="top-bar-search"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl touch:h-11 touch:w-11"
              :class="paletteOpen ? 'bg-brand-tint text-brand' : 'text-ink-700 hover:bg-surface-sidebarHover'"
              :title="t('Search or jump to (⌘K)', 'Buscar o ir a (⌘K)')"
              :aria-label="t('Search or jump to', 'Buscar o ir a')"
              @click="paletteOpen = true"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4.5 10.5a6 6 0 1 0 12 0a6 6 0 1 0 -12 0M15 15l4.5 4.5" /></svg>
            </button>
            <!-- The help assistant and, beside it, tasks and notices (28 Dec
            2026): each opens a panel beside the page. -->
            <HelpButton />
            <BellButton />
            <!-- Privacy and appearance are in the account menu. The crossed-out
            eye is back here only while names are hidden, so it can be seen
            that they are, and undone at once. -->
            <AppPrivacyToggle v-if="privacy" />
            <!-- The red "Ayuda" alarm (TeamAlertButton) was taken out of the
            top bar on 28 Nov 2026: it read as a help button. An alert is
            raised from the phone app (mobile/components/StaffHelpButton.vue)
            and still shows here on every screen (TeamAlertBanner). -->
            <AppAccountMenu />
          </div>
        </div>
        <TeamAlertBanner />
        <div
          v-if="newVersion"
          data-cy="new-version-banner"
          class="flex items-center justify-between gap-3 border-b border-info-border bg-info-bg px-6 py-2 text-sm text-info-text"
        >
          <span>{{ t('A new version of QuiroFlow is available. It loads when you change screen.', 'Hay una versión nueva de QuiroFlow. Se cargará al cambiar de pantalla.') }}</span>
          <UiBtn variant="link" tone="inherit" class="shrink-0" @click="reloadForNewVersion">{{ t('Reload now', 'Recargar ahora') }}</UiBtn>
        </div>
        <div v-if="showDenied" class="flex items-center justify-between bg-warning-bg px-6 py-2 text-sm text-warning-text">
          <span>{{ t("You don't have access to that section.", 'No tienes acceso a esa sección.') }}</span>
          <UiBtn variant="link" tone="inherit" @click="dismissDenied">{{ t('Dismiss', 'Cerrar') }}</UiBtn>
        </div>
        <div class="relative flex min-h-0 flex-1">
          <main id="main-content" tabindex="-1" class="flex min-w-0 flex-1 flex-col overflow-hidden outline-none">
            <slot />
          </main>
          <LazyBellSidePanel v-if="bellOpen" />
          <LazyHelpSidePanel v-if="helpOpen" />
          <LazyHelpGuideOverlay v-if="helpGuideOn && !helpGuideOn.done" />
        </div>
        <AppBottomNav />
      </div>
    </div>
    <AppCommandPalette v-if="paletteOpen" @close="paletteOpen = false" @shortcuts="(paletteOpen = false), (shortcutsOpen = true)" />
    <ShortcutsDialog v-if="shortcutsOpen" @close="shortcutsOpen = false" />
    <SubscriptionAddCardDialog v-if="addCardDialog" :mode="addCardDialog" @close="addCardDialog = null" />
  </div>
</template>
