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
const props = withDefaults(
  defineProps<{
    icon?: IconBtnIcon
    /** Required: what a screen reader announces, and the tooltip. */
    label: string
    /** 'danger' tints it red -- for actions that destroy something. */
    tone?: 'default' | 'danger'
    disabled?: boolean
  }>(),
  { icon: undefined, tone: 'default', disabled: false },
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
  more: 'M6.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0zM12.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0zM18.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0z',
  copy:
    'M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75',
  download: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
  external: 'M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25',
  'chevron-left': 'M15.75 19.5L8.25 12l7.5-7.5',
  'chevron-right': 'M8.25 4.5l7.5 7.5-7.5 7.5',
  refresh: 'M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99',
  eye: 'M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z M15 12a3 3 0 11-6 0 3 3 0 016 0z',
} as const
export type IconBtnIcon = keyof typeof PATHS
</script>

<template>
  <button
    type="button"
    :aria-label="props.label"
    :title="props.label"
    :disabled="props.disabled"
    class="qf-hit inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-ctlSm transition-colors touch:h-10 touch:w-10 disabled:cursor-not-allowed disabled:opacity-40"
    :class="
      props.tone === 'danger'
        ? 'text-ink-faint hover:bg-danger-bg hover:text-danger-text'
        : 'text-ink-faint hover:bg-surface-subtle hover:text-ink-700'
    "
  >
    <slot>
      <svg v-if="props.icon" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke-width="1.6" stroke="currentColor" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" :d="PATHS[props.icon]" />
      </svg>
    </slot>
  </button>
</template>
