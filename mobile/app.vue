<script setup lang="ts">
// Upserts last_seen_at for this device on every cold start, once a clinic
// is known -- see composables/useAppOpenPing.ts. Only catches cold starts,
// not background->foreground resumes (Capacitor suspends rather than kills
// a backgrounded WebView, so this doesn't refire on a plain app-switch-back;
// true foreground tracking would need @capacitor/app's appStateChange
// listener, a new native dependency not worth adding for this).
onMounted(() => {
  const slug = localStorage.getItem('clinic_slug')
  if (slug) useAppOpenPing().pingAppOpen(slug)
})

// Tapping outside the keyboard didn't dismiss it anywhere in the app --
// Keyboard.resize is 'none' (see capacitor.config.ts), so the WebView never
// resizes and there's no native "tap outside to dismiss" behavior to rely
// on; the OS keyboard only ever hides when the focused field itself loses
// focus. One app-wide listener blurs whatever's focused whenever a tap
// lands on genuinely dead space, which is what actually closes it.
//
// Buttons are explicitly excluded: blurring on pointerdown (before the
// click fires) starts the keyboard-close animation immediately, which
// shifts the composer layout (see useKeyboardInset) out from under the
// finger before touchend -- the Send tap landed on empty space by the time
// it registered, so the keyboard closed but nothing sent, and a *second*
// tap (keyboard now fully closed, button now settled) was what actually
// worked. Skipping blur for any button/link/control lets its own click
// handler run first, on an unmoved layout.
//
// It has to be a TAP, decided when the finger lifts, not on pointerdown.
// Scrolling an Inbox thread to reread an earlier message while typing a
// reply starts with exactly the same pointerdown on the messages as a tap
// does, so blurring there closed the keyboard on every scroll. The browser
// sends pointercancel when it takes a gesture over for scrolling, and a
// finger that travelled more than a few pixels was a drag either way; only
// a press that ends where it began closes the keyboard.
const TAP_SLOP_PX = 10
let pendingTap: { id: number, x: number, y: number } | null = null

function focusedField(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null
  return active && ['INPUT', 'TEXTAREA'].includes(active.tagName) ? active : null
}
function movedTooFar(e: PointerEvent, tap: { x: number, y: number }) {
  return Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_SLOP_PX
}
function onPointerDown(e: PointerEvent) {
  // A second finger (a pinch) is not a tap either.
  pendingTap = null
  if (!e.isPrimary) return
  const active = focusedField()
  const target = e.target as HTMLElement | null
  if (!active || !target) return
  if (target === active || active.contains(target)) return
  if (target.closest('button, a, [role="button"], input, textarea, select')) return
  pendingTap = { id: e.pointerId, x: e.clientX, y: e.clientY }
}
function onPointerMove(e: PointerEvent) {
  if (pendingTap && e.pointerId === pendingTap.id && movedTooFar(e, pendingTap)) pendingTap = null
}
function onPointerUp(e: PointerEvent) {
  const tap = pendingTap
  pendingTap = null
  if (!tap || e.pointerId !== tap.id || movedTooFar(e, tap)) return
  focusedField()?.blur()
}
function onPointerCancel() {
  pendingTap = null
}
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown, { passive: true })
  document.addEventListener('pointermove', onPointerMove, { passive: true })
  document.addEventListener('pointerup', onPointerUp, { passive: true })
  document.addEventListener('pointercancel', onPointerCancel, { passive: true })
})
onUnmounted(() => {
  document.removeEventListener('pointerdown', onPointerDown)
  document.removeEventListener('pointermove', onPointerMove)
  document.removeEventListener('pointerup', onPointerUp)
  document.removeEventListener('pointercancel', onPointerCancel)
})
</script>

<template>
  <!--
    h-screen (not min-h-screen) + overflow-y-auto is deliberate: min-height
    doesn't cap growth, so padding for the safe-area insets was stacking on
    top of an already-100vh-tall box instead of being absorbed within it,
    silently pushing bottom-pinned content (e.g. the Inbox composer) below
    the visible viewport. This is the one bounded, scrollable box for the
    whole app; pages fill it via h-full rather than each claiming their own
    min-h-screen. overflow-x-hidden is explicit because overflow-y-auto alone
    lets a browser treat the x-axis as scrollable too per spec -- any stray
    horizontal nudge (e.g. from a diagonal touch during a page transition)
    then leaves the whole app permanently scrolled sideways, clipping content.

    Only the top inset lives here. The bottom inset is deliberately NOT
    applied at this level: AppTabBar already pads itself for it (so the tabs
    sit above the home indicator), and applying it again here on the outer
    scroll container left a second, empty safe-area-height gap of the page's
    own background below the tab bar -- the "grey area at the bottom"
    reported live on device. Layouts without a tab bar (login, patient view)
    apply their own bottom inset instead; see layouts/default.vue.
  -->
  <div
    class="qf-root flex h-screen flex-col overflow-x-hidden overflow-y-auto bg-surface-page font-sans text-ink-700"
    style="padding-top: env(safe-area-inset-top)"
  >
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
    <AppConfirmHost />
    <!-- Face ID: the one-time offer after signing in, and the lock over everything -->
    <AppFaceIdOffer />
    <AppLockScreen />
    <!-- A notification tap changing to another login kept on this phone -->
    <AppPushSwitching />
    <!-- And one picked by its photo -->
    <AppAccountSwitching />
    <!-- This copy is older than the server allows: only the store from here -->
    <AppUpdateRequired />
  </div>
</template>

<style>
/* A small control that still answers a whole fingertip: the visible button
   keeps its size and the touchable area grows 8px each way (Apple's 44pt
   minimum), so rows of compact actions do not have to get taller. */
.tap-target {
  position: relative;
}
.tap-target::after {
  content: '';
  position: absolute;
  inset: -8px;
}
/* The page behind the root box, which iOS shows when the view bounces past
   either end: the theme's own grey, not the WebView's white, so a dark
   screen does not flash a white strip. */
html,
body {
  background-color: rgb(var(--color-surface-page));
}
/* An embedded sign-in shell (components/onboarding/Layout.vue) is white edge
   to edge, so the strips behind the status bar and the home indicator --
   which belong to the root box below, grey like every other page -- are
   painted white too while one is on screen. */
html.auth-screen,
html.auth-screen body,
html.auth-screen #__nuxt > div {
  background: rgb(var(--color-surface));
}
/* The strip behind the status bar is the head's colour (--plane, the page's
   own white since 7 Dec 2026; mobile/assets/css/main.css), so a screen's head
   runs up under the clock. */
.qf-root {
  background: linear-gradient(rgb(var(--plane)) 0 calc(env(safe-area-inset-top) + 1px), rgb(var(--color-surface-page)) 0);
}
</style>
