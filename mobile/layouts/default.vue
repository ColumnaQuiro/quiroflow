<script setup lang="ts">
// The screens without a tab bar: sign in, sign up, the clinic code, the
// forgotten password. On iOS the WebView does not shrink for the keyboard
// (capacitor.config.ts, Keyboard.resize 'none'), so the keyboard simply
// covered the bottom half of the screen -- and the sign-in form fits the
// screen, so there was nothing to scroll: with the email focused the password
// field sat under the keys and could not be reached (reported 18 Dec 2026).
// While the keyboard is up, a spacer of its height goes under the page so it
// can scroll, and the field being typed in is brought into the part still visible.
// Android already resizes the WebView (see useKeyboardInset); there keyboardHeight
// stays 0 and nothing here changes.
const { keyboardHeight } = useKeyboardInset()
const box = ref<HTMLElement | null>(null)

// Not scrollIntoView: it centres in the whole screen, keyboard included, which
// left the field on the keyboard's edge and the password under it. The field
// goes a third of the way down what the keyboard leaves visible, so the field
// after it (the password, below the email) shows too.
function revealFocused() {
  const el = document.activeElement as HTMLElement | null
  if (!el || !box.value?.contains(el) || !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return
  // app.vue's root box is the one thing that scrolls; its top padding is the
  // status bar, which content scrolls under.
  const scroller = box.value.closest('.qf-root') as HTMLElement | null
  if (!scroller) return
  const top = scroller.getBoundingClientRect().top + (parseFloat(getComputedStyle(scroller).paddingTop) || 0)
  const visible = window.innerHeight - keyboardHeight.value - top
  const field = el.getBoundingClientRect()
  const want = top + Math.max(0, (visible - field.height) / 3)
  scroller.scrollBy({ top: field.top - want, behavior: 'smooth' })
}
// The keyboard opening, and a move to another field while it is already open
// (no new keyboard event when its height does not change).
watch(keyboardHeight, (h) => {
  if (h) void nextTick(revealFocused)
})
function onFocusIn() {
  if (keyboardHeight.value) void nextTick(revealFocused)
}
</script>

<template>
  <div ref="box" class="flex min-h-0 flex-1 flex-col" :style="keyboardHeight ? undefined : 'padding-bottom: env(safe-area-inset-bottom)'" @focusin="onFocusIn">
    <slot />
    <!-- A spacer, not padding: the sign-in shell is min-h-full of this box, so
         padding only shrank the room it centres in and still gave nothing to
         scroll. Content plus the keyboard's height overflows, and scrolls. -->
    <div v-if="keyboardHeight" class="shrink-0" :style="{ height: `${keyboardHeight}px` }" aria-hidden="true" />
  </div>
</template>
