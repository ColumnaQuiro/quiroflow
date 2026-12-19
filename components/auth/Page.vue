<script setup lang="ts">
// The frame of the sign-in screens: the brand at the top, one centred column
// for the form, and an optional quiet line at the foot.
//
// They used to share OnboardingLayout with signup -- a form on the left and a
// product preview on the right. Someone signing in already knows the product,
// so the preview was decoration; the screen is now the form alone, on white
// ("lujo y simplicidad", canvas WxjEuC5aeQ4wKu9CLGfVbP, option A). Signup and
// onboarding keep OnboardingLayout.
const props = withDefaults(
  defineProps<{
    /**
     * Inside the mobile app, which owns the screen and its safe areas: fill
     * the parent instead of the viewport (see OnboardingLayout's `embedded`).
     */
    embedded?: boolean
  }>(),
  { embedded: false },
)

// mobile/app.vue paints the strips behind the status bar and home indicator
// white while this class is on, so they don't show as grey bands.
useHead(() => (props.embedded ? { htmlAttrs: { class: 'auth-screen' } } : {}))
</script>

<template>
  <div
    class="flex flex-col bg-surface px-5 lg:px-12"
    :class="embedded ? 'min-h-full flex-1' : 'min-h-screen'"
    :style="embedded ? undefined : 'padding-bottom: env(safe-area-inset-bottom)'"
  >
    <!-- Wraps on a narrow phone, where a clinic's name and the four
         languages (44px targets each) do not fit on one line: the languages
         drop under it, still on the right. -->
    <header class="flex min-h-[44px] flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-5 lg:pt-8">
      <slot name="brand">
        <div class="flex items-center gap-[9px]">
          <img src="/logo/quiroflow-mark.svg" alt="" class="h-[24px] w-[24px]" />
          <span class="text-[16px] font-semibold tracking-tightTitle text-ink-900">QuiroFlow</span>
        </div>
      </slot>
      <div v-if="$slots.aside" class="ml-auto">
        <slot name="aside" />
      </div>
    </header>

    <main class="flex flex-1 flex-col justify-center py-10 lg:py-12">
      <div class="mx-auto w-full max-w-[380px]">
        <slot />
      </div>
    </main>

    <footer v-if="$slots.footer" class="pb-6 text-center text-[13.5px] text-ink-muted lg:pb-9">
      <slot name="footer" />
    </footer>
  </div>
</template>
