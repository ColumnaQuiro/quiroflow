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
// - link: reads as a link inside text; no box, no height.
//
// `loading` shows a spinner before the label, disables the button and marks
// it aria-busy, so a double click cannot send the same thing twice.
//
// `wrap` lets a label with a name or an amount in it ("Process · sell Bono 10,
// use 1 session") take a second line on a phone; every other label is one line.
const props = withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'strong' | 'link'
    size?: 'lg' | 'md' | 'sm'
    loading?: boolean
    disabled?: boolean
    wrap?: boolean
  }>(),
  { variant: 'secondary', size: 'md', loading: false, disabled: false, wrap: false },
)
</script>

<template>
  <button
    type="button"
    class="inline-flex items-center justify-center gap-1.5 font-normal disabled:cursor-not-allowed disabled:opacity-50"
    :class="[
      props.wrap ? 'max-w-full py-1.5' : 'whitespace-nowrap',
      // The site's scale (tailwind.tokens.ts, touchVariant): md is the
      // standard control, 36px under a mouse; sm the compact one, 32px. Both
      // grow on a touch screen. lg is 44px everywhere, for the buttons a thumb
      // aims at in the app. A link has no box, so it takes none of them.
      props.variant === 'link'
        ? 'rounded-ctlSm text-[13px] text-brand-text underline-offset-2 hover:underline'
        : [
            'rounded-ctl',
            props.size === 'lg' ? 'px-4 text-[14px]' : props.size === 'md' ? 'px-3.5 text-[13px]' : 'px-2.5 text-[12.5px]',
            props.wrap
              ? props.size === 'lg' ? 'min-h-11' : props.size === 'md' ? 'min-h-9 touch:min-h-11' : 'min-h-8 touch:min-h-10'
              : props.size === 'lg' ? 'h-11' : props.size === 'md' ? 'h-9 touch:h-11' : 'h-8 touch:h-10',
          ],
      props.variant === 'primary' && 'border border-brand bg-brand text-brand-on hover:bg-brand-hover',
      props.variant === 'secondary' && 'border border-line-control bg-surface text-ink-500 hover:border-line-controlHover',
      props.variant === 'ghost' && 'border border-transparent text-ink-muted2 hover:bg-surface-subtle',
      props.variant === 'danger' && 'border border-danger-text bg-danger-text text-danger-on hover:opacity-90',
      props.variant === 'strong' && 'border border-ink-900 bg-ink-900 text-surface hover:opacity-90',
    ]"
    :disabled="props.disabled || props.loading"
    :aria-busy="props.loading || undefined"
  >
    <svg v-if="props.loading" class="h-3.5 w-3.5 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true" data-cy="btn-spinner">
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
    </svg>
    <slot />
  </button>
</template>
