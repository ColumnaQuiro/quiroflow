<script setup lang="ts">
// The button. Before it had these variants, a red "Delete", the near-black
// commit of a confirm, a text link and a "Saving…" button were each copied
// by hand, which is most of the 300 to 450 buttons the structure audit
// (15 Dec 2026) found that are a UiBtn in all but name.
//
// - primary: the one main action (indigo).
// - secondary (default): everything else, outlined paper.
// - ghost: a quiet action in a row or a toolbar.
// - danger: commits something that destroys or cancels.
// - strong: the near-black commit of a confirmation (DESIGN.md, Buttons).
// - link: reads as a link; no box, no height.
//
// `tone` is the colour of a link, or of a ghost. Links came in about forty
// combinations of colour, size and underline (25 Dec 2026); these are the ones
// that meant something:
// - brand (a link's default): an action on the thing beside it.
// - ink: the same in black, underlined, where the brand would shout.
// - muted: the way out, or something rarely needed ("Cancel", "Skip").
// - danger, warning: takes something away; belongs to a warning.
// - inherit: "Try again" at the end of a message, in the message's own colour.
// `inline` is for a link in the middle of a sentence: it takes the sentence's
// size instead of its own. `inherit` always does.
//
// `loading` shows a spinner before the label, disables the button and marks
// it aria-busy, so a double click cannot send the same thing twice.
//
// `wrap` lets a label with a name or an amount in it ("Process · sell Bono 10,
// use 1 session") take a second line on a phone; every other label is one line.
//
// `to` makes it a link that looks like the button it is: a page of the app, a
// `tel:`, or another site. `external` is for an address the app's router does
// not know, such as a download under /api. While `disabled` it has no address,
// so it cannot be followed.
import { NuxtLink } from '#components'
import type { RouteLocationRaw } from 'vue-router'

const props = withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'strong' | 'link'
    size?: 'lg' | 'md' | 'sm'
    tone?: 'brand' | 'ink' | 'muted' | 'danger' | 'warning' | 'inherit'
    inline?: boolean
    loading?: boolean
    disabled?: boolean
    wrap?: boolean
    to?: RouteLocationRaw
    external?: boolean
  }>(),
  { variant: 'secondary', size: 'md', tone: undefined, inline: false, loading: false, disabled: false, wrap: false, to: undefined, external: false },
)

const LINK_TONES = {
  brand: 'text-brand-text underline-offset-2 hover:underline',
  ink: 'text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900',
  muted: 'text-ink-muted hover:text-ink-900',
  danger: 'text-danger-text underline-offset-2 hover:underline',
  warning: 'text-warning-text underline-offset-2 hover:underline',
  inherit: 'underline underline-offset-[3px]',
}
// The brand's fill is a wash, so it also shows on a panel already tinted.
const GHOST_TONES: Partial<Record<NonNullable<typeof props.tone>, string>> = {
  muted: 'text-ink-muted2 hover:bg-surface-subtle',
  brand: 'text-brand-text hover:bg-brand/10',
  danger: 'text-danger-text hover:bg-danger-bg',
}
const LINK_SIZES = { lg: 'text-[14px]', md: 'text-[13px]', sm: 'text-[12.5px]' }

const off = computed(() => props.disabled || props.loading)
const element = computed(() => {
  if (!props.to) return { is: 'button', attrs: { type: 'button', disabled: off.value } }
  if (off.value) return { is: 'a', attrs: { role: 'link', 'aria-disabled': true } }
  return { is: NuxtLink, attrs: { to: props.to, external: props.external } }
})
</script>

<template>
  <component
    :is="element.is"
    v-bind="element.attrs"
    class="inline-flex items-center justify-center gap-1.5 font-normal disabled:cursor-not-allowed disabled:opacity-50"
    :class="[
      props.to && off && 'pointer-events-none opacity-50',
      // A long link takes a second line, as text does.
      props.variant === 'link' ? '' : props.wrap ? 'max-w-full py-1.5' : 'whitespace-nowrap',
      // The site's scale (tailwind.tokens.ts, touchVariant): md is the
      // standard control, 36px under a mouse; sm the compact one, 32px. Both
      // grow on a touch screen. lg is 44px everywhere, for the buttons a thumb
      // aims at in the app. A link has no box, so it takes none of them.
      props.variant === 'link'
        ? ['rounded-ctlSm', LINK_TONES[props.tone ?? 'brand'], !props.inline && props.tone !== 'inherit' && LINK_SIZES[props.size]]
        : [
            'rounded-ctl',
            props.size === 'lg' ? 'px-4 text-[14px]' : props.size === 'md' ? 'px-3.5 text-[13px]' : 'px-2.5 text-[12.5px]',
            props.wrap
              ? props.size === 'lg' ? 'min-h-11' : props.size === 'md' ? 'min-h-9 touch:min-h-11' : 'min-h-8 touch:min-h-10'
              : props.size === 'lg' ? 'h-11' : props.size === 'md' ? 'h-9 touch:h-11' : 'h-8 touch:h-10',
          ],
      props.variant === 'primary' && 'border border-brand bg-brand text-brand-on hover:bg-brand-hover',
      props.variant === 'secondary' && 'border border-line-control bg-surface text-ink-500 hover:border-line-controlHover',
      props.variant === 'ghost' && ['border border-transparent', GHOST_TONES[props.tone ?? 'muted'] ?? GHOST_TONES.muted],
      props.variant === 'danger' && 'border border-danger-text bg-danger-text text-danger-on hover:opacity-90',
      props.variant === 'strong' && 'border border-ink-900 bg-ink-900 text-surface hover:opacity-90',
    ]"
    :aria-busy="props.loading || undefined"
  >
    <svg v-if="props.loading" class="h-3.5 w-3.5 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true" data-cy="btn-spinner">
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
    </svg>
    <slot />
  </component>
</template>
