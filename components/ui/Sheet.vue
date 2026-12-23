<script setup lang="ts">
// A panel that slides in from the right over the page, for something that
// is worked on beside it: a settings detail, adding a patient, a waitlist
// entry. Twelve files drew one by hand, at 448, 460, 512, 560 and 720 px.
// The whole screen on a phone.
//
// Same contract as UiModal: mount it with its `v-if`, it emits `close`.
// Teleported, focus trapped, Escape and the backdrop close it (not while
// `busy`), the page behind does not scroll.
//
// Slots: the default one is the body and scrolls; `actions` sits beside the
// title, before the cross; `footer` is pinned to the bottom; `title` draws the
// title itself, for a patient's name that has to carry `.pii`.
const props = withDefaults(
  defineProps<{
    title: string
    /** sm 460, md 560, lg 720, xl 880 px. */
    width?: 'sm' | 'md' | 'lg' | 'xl'
    /** How much the page behind dims. light keeps it readable beside the panel. */
    scrim?: 'light' | 'normal'
    dismissible?: boolean
    busy?: boolean
    /** A click on the backdrop does nothing: a form with something typed in it. Escape and the cross still ask. */
    keepOnBackdrop?: boolean
    /** No padding around the body, for one that lays out its own columns. */
    flush?: boolean
    cy?: string
  }>(),
  { width: 'md', scrim: 'light', dismissible: true, busy: false, keepOnBackdrop: false, flush: false, cy: undefined },
)
// Attributes (data-cy, data-test, class) land on the panel, not on the
// Teleport, which cannot carry them.
defineOptions({ inheritAttrs: false })
const emit = defineEmits<{ close: [] }>()
const t = useT()

const WIDTH = { sm: 'sm:w-[460px]', md: 'sm:w-[560px]', lg: 'sm:w-[720px]', xl: 'sm:w-[min(880px,calc(100vw-48px))]' } as const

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
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-50" :class="props.scrim === 'light' ? 'bg-scrim/10' : 'bg-scrim/40'" v-backdrop-close="onBackdrop">
      <Transition appear enter-from-class="translate-x-4 opacity-0" enter-active-class="transition duration-150 ease-out">
        <aside
          ref="panel"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          :aria-busy="props.busy || undefined"
          :data-cy="props.cy"
          v-bind="$attrs"
          class="fixed inset-y-0 right-0 flex w-full flex-col border-l border-line bg-surface shadow-drawer"
          :class="WIDTH[props.width]"
        >
          <!-- Full screen on a phone: in the staff app the title clears the notch (env() is 0 on the web). -->
          <div class="flex items-center gap-3 px-6 pb-3 sm:px-7" style="padding-top: max(env(safe-area-inset-top), 1.25rem)">
            <h2 :id="titleId" class="min-w-0 flex-1 truncate text-[18px] font-semibold tracking-tightTitle text-ink-900"><slot name="title">{{ props.title }}</slot></h2>
            <slot name="actions" />
            <button
              v-if="props.dismissible"
              type="button"
              data-cy="side-panel-close"
              :disabled="props.busy"
              class="qf-hit -mr-2 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl text-ink-faint hover:bg-surface-subtle hover:text-ink-700 disabled:cursor-not-allowed disabled:opacity-40 touch:h-11 touch:w-11"
              :aria-label="t('Close', 'Cerrar')"
              :title="t('Close', 'Cerrar')"
              @click="close"
            >
              <UiCloseIcon />
            </button>
          </div>
          <div class="min-h-0 flex-1 overflow-y-auto" :class="props.flush ? '' : 'px-6 pb-10 pt-2 sm:px-7'">
            <slot />
          </div>
          <div
            v-if="$slots.footer"
            class="flex flex-wrap items-center justify-end gap-2 border-t border-line px-6 pt-4 sm:px-7"
            style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)"
          >
            <slot name="footer" />
          </div>
        </aside>
      </Transition>
    </div>
  </Teleport>
</template>
