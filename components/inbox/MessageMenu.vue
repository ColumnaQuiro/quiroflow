<script setup lang="ts">
import { QUICK_REACTIONS } from '../../utils/whatsappInbound'
import type { InboxMessageAction } from '../../utils/inboxMessageActions'

// What opens beside a message (InboxMessageRow): the six reactions, what can
// be done with it, or both. Drawn over the page rather than inside the thread,
// whose edges would cut it on the first and last messages.
const props = defineProps<{
  /** What it opens from: a button of the message, or where the mouse was. */
  anchor: { left: number; right: number; top: number; bottom: number }
  side: 'left' | 'right'
  react: boolean
  current?: string | null
  actions: InboxMessageAction[]
  /** A press in here is the opener's own business (it closes what it opened). */
  opener?: HTMLElement | null
}>()
const emit = defineEmits<{ close: []; pick: [emoji: string] }>()
const t = useT()
const el = ref<HTMLElement>()
const place = ref<Record<string, string>>({ visibility: 'hidden' })

function position() {
  const box = el.value
  if (!box) return
  const { offsetWidth: w, offsetHeight: h } = box
  const above = props.anchor.top - h - 6
  const top = above >= 8 ? above : Math.min(props.anchor.bottom + 6, window.innerHeight - h - 8)
  const left = props.side === 'right' ? props.anchor.right - w : props.anchor.left
  place.value = { top: `${Math.max(8, top)}px`, left: `${Math.min(Math.max(8, left), window.innerWidth - w - 8)}px` }
}
function items() {
  return [...(el.value?.querySelectorAll<HTMLElement>('button') ?? [])]
}
function move(by: number) {
  const all = items()
  const at = all.indexOf(document.activeElement as HTMLElement)
  all[(at + by + all.length) % all.length]?.focus()
}
function onPress(e: Event) {
  const target = e.target as Node
  if (!el.value?.contains(target) && !props.opener?.contains(target)) emit('close')
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    emit('close')
    props.opener?.focus()
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
    e.preventDefault()
    move(1)
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
    e.preventDefault()
    move(-1)
  } else if (e.key === 'Tab') emit('close')
}
const close = () => emit('close')
onMounted(() => {
  position()
  nextTick(() => items()[0]?.focus({ preventScroll: true }))
  document.addEventListener('pointerdown', onPress, true)
  document.addEventListener('keydown', onKey, true)
  // The message it belongs to has moved from under it.
  document.addEventListener('scroll', close, true)
  window.addEventListener('resize', close)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPress, true)
  document.removeEventListener('keydown', onKey, true)
  document.removeEventListener('scroll', close, true)
  window.removeEventListener('resize', close)
})

function pick(emoji: string) {
  emit('close')
  // The one already chosen, chosen again, takes it back.
  emit('pick', emoji === props.current ? '' : emoji)
}
function run(action: InboxMessageAction) {
  emit('close')
  action.run()
}
</script>

<template>
  <Teleport to="body">
    <div
      ref="el"
      role="menu"
      class="fixed z-50 border border-line bg-surface shadow-popover"
      :class="actions.length ? 'w-[236px] rounded-[12px] p-1.5' : 'flex rounded-full p-1'"
      :style="place"
      :aria-label="actions.length ? t('Message options', 'Opciones del mensaje') : t('React', 'Reaccionar')"
      data-cy="message-menu"
      @contextmenu.prevent
    >
      <div v-if="react" role="group" :aria-label="t('React', 'Reaccionar')" class="flex justify-between" :class="actions.length ? 'mb-1.5 border-b border-line-row pb-1.5' : ''" data-cy="message-react-menu">
        <button
          v-for="e in QUICK_REACTIONS"
          :key="e"
          type="button"
          role="menuitemradio"
          :aria-checked="e === current"
          :aria-label="e"
          class="flex h-9 w-9 items-center justify-center rounded-full text-[20px] leading-none outline-none hover:bg-surface-subtle focus-visible:shadow-focus"
          :class="e === current && 'bg-chip-bg'"
          :data-cy="`message-react-${e}`"
          @click="pick(e)"
        >{{ e }}</button>
      </div>
      <button
        v-for="a in actions"
        :key="a.key"
        type="button"
        role="menuitem"
        class="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] outline-none hover:bg-surface-subtle focus-visible:bg-surface-subtle touch:h-11"
        :class="a.danger ? 'text-danger-text' : 'text-ink-900'"
        :data-cy="`message-action-${a.key}`"
        @click="run(a)"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path :d="a.icon" /></svg>
        <span class="flex-1">{{ a.label }}</span>
        <span v-if="a.hint" class="text-[12px] text-ink-muted touch:hidden">{{ a.hint }}</span>
      </button>
    </div>
  </Teleport>
</template>
