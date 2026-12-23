<script setup lang="ts">
// The dialog every screen used to draw by hand: 43 files had their own
// `fixed inset-0` backdrop, in eight z-indexes, six scrim strengths and about
// twenty widths, with a title anywhere from 14.5 to 30px and a close cross
// drawn 25 different ways. This is the one place those decisions live.
//
// Mount it with the `v-if` that opens it; it emits `close` and the caller
// unmounts it. What it brings:
// - Teleported to <body>, so a parent with `overflow-hidden` or its own
//   stacking context (the sidebar, a table card) cannot clip it or put it
//   under the layout.
// - One layer (z-50) and one scrim (bg-scrim/40).
// - Docked to the bottom of the screen on a phone, centred from `sm`.
// - Focus trapped inside and handed back on close, Escape and a click on the
//   backdrop close it (useFocusTrap, v-backdrop-close) -- unless `busy`,
//   while something is saving, or `dismissible` is false.
// - The page behind does not scroll (useOverlayScrollLock).
// - On a phone a short fade and rise; from `sm` it grows out of what was
//   pressed to open it. Reduced motion lands both at once.
//
// Slots: the default one is the body, and scrolls; `footer` is the button
// row, pinned under it and aligned right; `header-actions` sits beside the
// title, before the cross.
import { growFromPress } from '../../utils/motion'

const props = withDefaults(
  defineProps<{
    title: string
    /** sm 420, md 520, lg 680, xl 920, xxl 1140 px (a table with many columns). */
    size?: 'sm' | 'md' | 'lg' | 'xl' | 'xxl'
    /** false: no cross, and neither Escape nor the backdrop closes it. */
    dismissible?: boolean
    /** Something is saving: nothing closes it until it is done. */
    busy?: boolean
    /** A click on the backdrop does nothing: a form with something typed in it. Escape and the cross still ask. */
    keepOnBackdrop?: boolean
    /** top: opens near the top on a desktop, for a tall form that grows. */
    align?: 'center' | 'top'
    /** No side padding around the body, for a list that runs edge to edge. */
    flush?: boolean
    cy?: string
  }>(),
  { size: 'md', dismissible: true, busy: false, keepOnBackdrop: false, align: 'center', flush: false, cy: undefined },
)
// Attributes (data-cy, data-test, class) land on the panel, not on the
// Teleport, which cannot carry them.
defineOptions({ inheritAttrs: false })
const emit = defineEmits<{ close: [] }>()
const t = useT()

const WIDTH = { sm: 'sm:max-w-[420px]', md: 'sm:max-w-[520px]', lg: 'sm:max-w-[680px]', xl: 'sm:max-w-[920px]', xxl: 'sm:max-w-[1140px]' } as const

const panel = ref<HTMLElement | null>(null)
const titleId = useId()
const canClose = computed(() => props.dismissible && !props.busy)
function close() {
  if (canClose.value) emit('close')
}
function onBackdrop() {
  if (!props.keepOnBackdrop) close()
}
useFocusTrap(panel, close)
useOverlayScrollLock()
onMounted(() => growFromPress(panel.value))
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex justify-center bg-scrim/40 sm:p-6"
      :class="props.align === 'top' ? 'items-end sm:items-start sm:pt-[8vh]' : 'items-end sm:items-center'"
      v-backdrop-close="onBackdrop"
    >
      <Transition appear enter-from-class="translate-y-2 opacity-0 sm:translate-y-0 sm:scale-[.96]" enter-active-class="transition duration-150 ease-out">
        <div
          ref="panel"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          :aria-busy="props.busy || undefined"
          :data-cy="props.cy"
          v-bind="$attrs"
          class="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-card border border-line bg-surface shadow-popover sm:max-h-full sm:rounded-card"
          :class="WIDTH[props.size]"
        >
          <div class="flex items-start gap-3 px-6 pb-1 pt-5">
            <h2 :id="titleId" class="min-w-0 flex-1 break-words pt-0.5 text-[18px] font-semibold tracking-tightTitle text-ink-900">{{ props.title }}</h2>
            <slot name="header-actions" />
            <button
              v-if="props.dismissible"
              type="button"
              data-cy="modal-close"
              :disabled="props.busy"
              class="qf-hit -mr-2 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl text-ink-faint hover:bg-surface-subtle hover:text-ink-700 disabled:cursor-not-allowed disabled:opacity-40 touch:h-11 touch:w-11"
              :aria-label="t('Close', 'Cerrar')"
              :title="t('Close', 'Cerrar')"
              @click="close"
            >
              <UiCloseIcon />
            </button>
          </div>
          <div class="min-h-0 flex-1 overflow-y-auto pt-3" :class="props.flush ? '' : 'px-6 pb-2'">
            <slot />
          </div>
          <div
            v-if="$slots.footer"
            class="flex flex-wrap items-center justify-end gap-2 px-6 pt-4"
            style="padding-bottom: max(env(safe-area-inset-bottom), 1.5rem)"
          >
            <slot name="footer" />
          </div>
          <div v-else style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)" />
        </div>
      </Transition>
    </div>
  </Teleport>
</template>
