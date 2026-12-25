<script setup lang="ts">
import { QUICK_REACTIONS } from '../../utils/whatsappInbound'
import type { InboxMessageAction } from '../../utils/inboxMessageActions'

// A message held down, WhatsApp's way: the screen blurs behind it, the
// message stays where it was (moved only as much as it takes for everything
// to fit), the reactions go above it and what can be done with it below. The
// message itself is drawn by whoever opens this, in the slot.
const props = defineProps<{
  /** Where the message was on screen. */
  rect: { top: number; left: number; right: number; width: number }
  side: 'left' | 'right'
  react: boolean
  current?: string | null
  actions: InboxMessageAction[]
}>()
const emit = defineEmits<{ close: []; react: [emoji: string] }>()
const t = useT()
const NAMES: Record<string, () => string> = {
  '👍': () => t('Thumbs up', 'Me gusta'),
  '❤️': () => t('Heart', 'Corazón'),
  '😂': () => t('Laugh', 'Risa'),
  '😮': () => t('Surprise', 'Sorpresa'),
  '😢': () => t('Sad', 'Pena'),
  '🙏': () => t('Thank you', 'Gracias'),
}

const frame = ref<HTMLElement>()
const column = ref<HTMLElement>()
const bubble = ref<HTMLElement>()
const y = ref(0)
const placed = ref(false)
onMounted(() => {
  const box = column.value!.getBoundingClientRect()
  const message = bubble.value!.getBoundingClientRect()
  const inset = getComputedStyle(frame.value!)
  const highest = parseFloat(inset.paddingTop)
  const lowest = window.innerHeight - parseFloat(inset.paddingBottom) - box.height
  const from = props.rect.top - (message.top - box.top)
  y.value = from
  requestAnimationFrame(() => requestAnimationFrame(() => {
    placed.value = true
    y.value = Math.max(highest, Math.min(from, lowest))
  }))
  document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
// Only a press that began here closes it: the finger that opened it is still
// down, and lifting it must not take the menu away again.
const pressed = ref(false)
function onBackdrop() {
  if (pressed.value) emit('close')
}
function choose(emoji: string) {
  emit('react', emoji === props.current ? '' : emoji)
  emit('close')
}
function run(action: InboxMessageAction) {
  emit('close')
  action.run()
}
</script>

<template>
  <Teleport to="body">
    <!-- app-sheet-ok: a menu around the message held down, not a sheet -->
    <div
      ref="frame"
      class="qf-focus fixed inset-0 z-[60] bg-surface-sidebarHover/60 backdrop-blur-[16px]"
      style="padding-top: calc(env(safe-area-inset-top) + 12px); padding-bottom: calc(env(safe-area-inset-bottom) + 12px)"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Message options', 'Opciones del mensaje')"
      data-cy="message-focus"
      @pointerdown="pressed = true"
      @click.self="onBackdrop"
      @contextmenu.prevent
    >
      <div
        ref="column"
        class="pointer-events-none absolute top-0 flex flex-col gap-[9px]"
        :class="[side === 'right' ? 'items-end' : 'items-start', placed && 'transition-transform duration-[280ms] ease-[cubic-bezier(.32,.72,0,1)] motion-reduce:transition-none']"
        :style="{ transform: `translateY(${y}px)`, ...(side === 'right' ? { right: `calc(100vw - ${rect.right}px)` } : { left: `${rect.left}px` }) }"
      >
        <div v-if="react" class="qf-focus-pop pointer-events-auto flex rounded-[28px] bg-surface p-1 shadow-popover" role="menu" :aria-label="t('React', 'Reaccionar')" data-cy="message-react-menu">
          <button
            v-for="e in QUICK_REACTIONS"
            :key="e"
            type="button"
            role="menuitemradio"
            :aria-checked="e === current"
            :aria-label="NAMES[e]?.()"
            class="flex h-[46px] w-[46px] items-center justify-center rounded-full text-[26px] leading-none active:bg-surface-subtle"
            :class="e === current && 'bg-chip-bg'"
            :data-cy="`message-react-${e}`"
            @click="choose(e)"
          >{{ e }}</button>
        </div>
        <div ref="bubble" class="max-h-[42dvh] overflow-hidden rounded-[14px] shadow-popover" :style="{ width: `${rect.width}px` }"><slot /></div>
        <div class="qf-focus-pop pointer-events-auto w-[250px] overflow-hidden rounded-[14px] bg-surface shadow-popover" role="menu">
          <button
            v-for="(a, i) in actions"
            :key="a.key"
            type="button"
            role="menuitem"
            class="flex h-12 w-full items-center justify-between px-4 text-left text-[15.5px] active:bg-surface-subtle"
            :class="[i > 0 && 'border-t border-line-row', a.danger ? 'text-danger-text' : 'text-ink-900']"
            :data-cy="`message-${a.key}`"
            @click="run(a)"
          >
            {{ a.label }}
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="a.icon" /></svg>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
@keyframes qf-focus-in {
  from { opacity: 0; }
}
@keyframes qf-focus-pop {
  from { opacity: 0; transform: scale(.94); }
}
.qf-focus { animation: qf-focus-in .18s ease-out; }
.qf-focus-pop { animation: qf-focus-pop .22s cubic-bezier(.32, .72, 0, 1); }
@media (prefers-reduced-motion: reduce) {
  .qf-focus, .qf-focus-pop { animation: none; }
}
</style>
