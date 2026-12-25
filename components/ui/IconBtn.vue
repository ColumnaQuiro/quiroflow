<script setup lang="ts">
// A button whose only content is an icon.
//
// "Delete" and "Edit" appeared as words in 23 files, at whatever size and
// colour each one happened to pick. An icon is faster to find in a dense
// row and stops a destructive action reading with the same weight as the
// text beside it -- but it also removes the button's accessible name, so
// `label` is required and becomes both aria-label and the hover tooltip.
// That is the whole reason this is a component rather than an inline svg:
// it is the one place that cannot be forgotten.
//
// It knew three icons, so about 385 icon buttons were still drawn by hand.
// It now has the ones those buttons use most, and any other goes in the
// default slot (a 24x24 stroked svg, or UiCloseIcon / UiChevron), keeping
// the size, hover and label.
//
// Sizes follow UiBtn, so an icon lines up with the button or field beside it:
// - sm (default): 28px, 40 on a touch screen, for an action inside a row.
// - md: 36px, 44 on a touch screen, beside a field, in a header or a toolbar.
// - lg: 44px everywhere, for the bars only a phone shows.
//
// One that opens a menu or a panel passes `aria-expanded` and stays lit while
// it is open. `loading` turns the icon into the spinner and disables it. `to`
// makes it a link, inside the site or out, so an "open" beside an "edit" is
// the same size as it.
//
// It is `type="button"`, like UiBtn: the one that saves a form says
// `type="submit"`, or pressing it does nothing.
import { NuxtLink } from '#components'
import type { RouteLocationRaw } from 'vue-router'

const props = withDefaults(
  defineProps<{
    icon?: IconBtnIcon
    /** Required: what a screen reader announces, and the tooltip. */
    label: string
    /** 'danger' tints it red -- for actions that destroy something. */
    tone?: 'default' | 'danger'
    size?: 'lg' | 'md' | 'sm'
    /** Lit: a filter that is on, a mode that is active. */
    active?: boolean
    loading?: boolean
    disabled?: boolean
    to?: RouteLocationRaw
  }>(),
  { icon: undefined, tone: 'default', size: 'sm', active: false, loading: false, disabled: false, to: undefined },
)
</script>

<script lang="ts">
// Heroicons outline, 24x24, stroke-based so they inherit currentColor.
const PATHS = {
  trash:
    'M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0',
  pencil:
    'M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125',
  lock:
    'M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z',
  close: 'M6 18L18 6M6 6l12 12',
  plus: 'M12 4.5v15m7.5-7.5h-15',
  minus: 'M19.5 12h-15',
  more: 'M6.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0zM12.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0zM18.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0z',
  copy:
    'M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75',
  download: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
  external: 'M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25',
  'chevron-left': 'M15.75 19.5L8.25 12l7.5-7.5',
  'chevron-right': 'M8.25 4.5l7.5 7.5-7.5 7.5',
  refresh: 'M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99',
  eye: 'M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z M15 12a3 3 0 11-6 0 3 3 0 016 0z',
  'chevron-up': 'M4.5 15.75l7.5-7.5 7.5 7.5',
  'chevron-down': 'M19.5 8.25l-7.5 7.5-7.5-7.5',
  check: 'M4.5 12.75l6 6 9-13.5',
  upload: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5',
  'eye-off': 'M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88',
  message: 'M2.25 12.76c0 1.6 1.123 2.994 2.707 3.227 1.087.16 2.185.283 3.293.369V21l4.076-4.076a1.526 1.526 0 011.037-.443 48.282 48.282 0 005.68-.494c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z',
  filter: 'M12 3c2.755 0 5.455.232 8.083.678.533.09.917.556.917 1.096v1.044a2.25 2.25 0 01-.659 1.591l-5.432 5.432a2.25 2.25 0 00-.659 1.591v2.927a2.25 2.25 0 01-1.244 2.013L9.75 21v-6.568a2.25 2.25 0 00-.659-1.591L3.659 7.409A2.25 2.25 0 013 5.818V4.774c0-.54.384-1.006.917-1.096A48.32 48.32 0 0112 3z',
  archive: 'M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z',
  restore: 'M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3',
} as const
export type IconBtnIcon = keyof typeof PATHS
</script>

<template>
  <component
    :is="props.to ? NuxtLink : 'button'"
    v-bind="props.to ? { to: props.to } : { type: 'button', disabled: props.disabled || props.loading }"
    :aria-label="props.label"
    :title="'data-tip' in $attrs ? undefined : props.label"
    :aria-busy="props.loading || undefined"
    class="inline-flex shrink-0 items-center justify-center transition-colors disabled:cursor-not-allowed disabled:opacity-40 aria-expanded:bg-surface-subtle aria-expanded:text-ink-900"
    :class="[
      props.size === 'sm'
        ? 'qf-hit h-7 w-7 rounded-ctlSm touch:h-10 touch:w-10'
        : ['rounded-ctl', props.size === 'md' ? 'h-9 w-9 touch:h-11 touch:w-11' : 'h-11 w-11'],
      props.active ? 'bg-surface-subtle text-ink-900' : props.size === 'sm' ? 'text-ink-faint' : 'text-ink-500',
      props.tone === 'danger'
        ? 'hover:bg-danger-bg hover:text-danger-text'
        : ['hover:bg-surface-subtle', props.size === 'sm' ? 'hover:text-ink-700' : 'hover:text-ink-900'],
    ]"
  >
    <svg v-if="props.loading" class="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true" data-cy="btn-spinner">
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
    </svg>
    <slot v-else>
      <svg v-if="props.icon" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke-width="1.6" stroke="currentColor" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" :d="PATHS[props.icon]" />
      </svg>
    </slot>
  </component>
</template>
