<script setup lang="ts">
// The app's bottom sheet: dims the screen, rises from the bottom on a phone,
// sits centred as a card on a tablet, closes on the backdrop and on a drag
// down (v-sheet-drag), and carries the grab handle. Twenty-one sheets wrote
// this by hand, with the same classes copied into each, and drifted apart a
// little (three scrim strengths, four gaps under the handle). A sheet that is
// built differently on purpose says why with `app-sheet-ok:`; see
// scripts/check-ui-primitives.mjs.
//
// Two shapes:
// - default: the sheet itself pads and scrolls; its content is a column with
//   `gap` between rows, and the bottom clears the home indicator.
// - framed: the sheet only frames; its content brings its own header, scroll
//   and footer. `tall` makes it a fixed 92% of the screen instead of only as
//   tall as its content.
//
// It is not UiSheet, which is the web's side panel: the app keeps its own
// look (decided 21 Dec 2026). Nor does it trap focus like UiSheet does:
// focusing the first field on open would raise the keyboard on iOS.
//
// Attributes (`class`, `@submit.prevent` on a form sheet) land on the panel;
// `cy` goes on the backdrop, where the specs have always looked for it.
// Anything in the `after` slot is drawn over the backdrop beside the panel:
// a sheet that opens another sheet on top of itself.
const props = withDefaults(
  defineProps<{
    label: string
    /** The card's width on a tablet; on a phone it is the whole width. */
    width?: 400 | 420 | 440 | 460 | 480 | 500 | 520 | 640
    framed?: boolean
    tall?: boolean
    gap?: '1' | '3' | '3.5'
    /** Above another sheet (z-60 rather than 50). */
    stacked?: boolean
    /** Keeps the edge swipe from going back while it is open. */
    noSwipeBack?: boolean
    as?: 'div' | 'form'
    cy?: string
  }>(),
  { width: 480, framed: false, tall: false, gap: '3', stacked: false, noSwipeBack: false, as: 'div', cy: undefined },
)
defineOptions({ inheritAttrs: false })
const emit = defineEmits<{ close: [] }>()

const WIDTH = {
  400: 'md:max-w-[400px]',
  420: 'md:max-w-[420px]',
  440: 'md:max-w-[440px]',
  460: 'md:max-w-[460px]',
  480: 'md:max-w-[480px]',
  500: 'md:max-w-[500px]',
  520: 'md:max-w-[520px]',
  640: 'md:max-w-[640px]',
} as const
const GAP = { '1': 'gap-1', '3': 'gap-3', '3.5': 'gap-3.5' } as const

const panelClass = computed(() => [
  'flex w-full flex-col rounded-t-[22px] bg-surface shadow-popover md:rounded-[18px]',
  WIDTH[props.width],
  props.framed
    ? ['overflow-hidden', props.tall ? 'h-[92%] md:h-[88%]' : 'max-h-[calc(100%-24px)] md:max-h-[88%]']
    : ['max-h-[92%] overflow-y-auto px-4 pt-2.5 md:pt-5', GAP[props.gap]],
])
const close = () => emit('close')
</script>

<template>
  <div
    class="fixed inset-0 flex flex-col justify-end bg-black/40 md:items-center md:justify-center"
    :class="props.stacked ? 'z-[60]' : 'z-50'"
    :data-cy="props.cy"
    :data-no-swipe-back="props.noSwipeBack ? '' : undefined"
    v-backdrop-close="close"
  >
    <component
      :is="props.as"
      v-sheet-drag="close"
      v-bind="$attrs"
      :class="panelClass"
      :style="props.framed ? undefined : 'padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)'"
      role="dialog"
      aria-modal="true"
      :aria-label="props.label"
    >
      <div class="mx-auto h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" :class="props.framed ? 'mb-1 mt-2' : 'mb-0.5'" />
      <slot />
    </component>
    <slot name="after" />
  </div>
</template>
