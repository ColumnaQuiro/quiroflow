<script setup lang="ts">
// The ··· of an Inbox conversation's header, web and staff app alike: what is
// rarely needed (an internal note, labels, assigning, snoozing, archiving).
// Booking and the record are icons of their own beside it, and what goes in a
// message -- files, the booking and payment links -- is in the message box's
// +. The items are the caller's (default slot). One that needs a second step
// calls go('name') and fills the `view` slot, which gets a Back of its own.
const props = withDefaults(defineProps<{
  size?: 'sm' | 'lg'
  /** Named by the app's tooltip rather than the browser's: the web Inbox. */
  tip?: boolean
  /** The trigger's data-cy; the menu's is this plus -menu. */
  cy: string
}>(), { size: 'sm' })

const t = useT()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
useDismissOnOutside(root, open)
const view = ref('menu')
watch(open, (now) => {
  if (!now) view.value = 'menu'
})
const close = () => (open.value = false)
const go = (to: string) => (view.value = to)
const label = computed(() => t('More options', 'Más opciones'))
const dot = computed(() => (props.size === 'lg' ? 18 : 16))
</script>

<template>
  <div ref="root" class="relative shrink-0">
    <button
      type="button"
      class="flex shrink-0 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus active:bg-surface-subtle"
      :class="size === 'lg' ? 'h-11 w-11' : 'h-9 w-9 touch:h-11 touch:w-11'"
      :aria-label="label"
      :data-tip="tip && !open ? label : undefined"
      aria-haspopup="menu"
      :aria-expanded="open"
      :data-cy="cy"
      @click="open = !open"
    >
      <svg :width="dot" :height="dot" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" /></svg>
    </button>
    <div v-if="open" role="menu" :aria-label="label" class="absolute right-0 top-[calc(100%+4px)] z-30 max-h-[min(80vh,560px)] w-72 max-w-[calc(100vw-24px)] overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-popover" :data-cy="`${cy}-menu`">
      <slot v-if="view === 'menu'" :close="close" :go="go" />
      <template v-else>
        <UiBtn variant="link" class="mb-1 h-9 px-1.5" @click="view = 'menu'">‹ {{ t('Back', 'Volver') }}</UiBtn>
        <slot name="view" :view="view" :close="close" />
      </template>
    </div>
  </div>
</template>
