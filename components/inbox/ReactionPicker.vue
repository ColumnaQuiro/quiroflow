<script setup lang="ts">
// Reacting to a WhatsApp message from the Inbox, as WhatsApp offers it: a row
// of six emoji above the bubble. The one already chosen is marked, and
// choosing it again takes the reaction back (emits ''). Sent as a real
// WhatsApp reaction by /api/whatsapp/react.
//
// Lives inside the bubble, which must be `relative` (all spans, so the bubble
// may be a <p>). On the web the bubble's
// row is a `group` and the small face beside the bubble opens it on hover; in
// the app there is no hover, so the bubble opens it on a long press
// (`v-model:open`, `trigger` false) and the row also offers Copy, which the
// long press would otherwise have been for.
import { QUICK_REACTIONS } from '../../utils/whatsappInbound'

const props = withDefaults(defineProps<{ current?: string | null; side: 'left' | 'right'; trigger?: boolean; copyText?: string | null }>(), {
  current: null,
  trigger: true,
  copyText: null,
})
const emit = defineEmits<{ pick: [emoji: string] }>()
const open = defineModel<boolean>('open', { default: false })
const t = useT()
const root = ref<HTMLElement | null>(null)

function choose(emoji: string) {
  open.value = false
  emit('pick', emoji === props.current ? '' : emoji)
}

async function copy() {
  open.value = false
  if (props.copyText) await navigator.clipboard?.writeText(props.copyText).catch(() => {})
}

function onDocument(e: Event) {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') open.value = false
}
watch(open, (now) => {
  if (now) {
    // After the click (or touch) that opened it has finished bubbling.
    setTimeout(() => {
      document.addEventListener('pointerdown', onDocument)
      document.addEventListener('keydown', onKey)
    })
  } else {
    document.removeEventListener('pointerdown', onDocument)
    document.removeEventListener('keydown', onKey)
  }
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocument)
  document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <span ref="root" class="contents">
    <button
      v-if="trigger"
      type="button"
      class="absolute top-1/2 z-[2] flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-ink-faint transition-opacity hover:bg-surface-subtle hover:text-ink-600 focus-visible:opacity-100 focus-visible:shadow-focus"
      :class="[side === 'right' ? 'right-full mr-1' : 'left-full ml-1', open ? 'opacity-100' : 'opacity-0 group-hover:opacity-100']"
      :aria-label="t('React', 'Reaccionar')"
      :title="t('React', 'Reaccionar')"
      :aria-expanded="open"
      data-cy="message-react"
      @click.stop="open = !open"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" />
        <path d="M5.5 9.5c.6.9 1.5 1.4 2.5 1.4s1.9-.5 2.5-1.4" stroke-linecap="round" />
        <circle cx="6" cy="6.5" r=".6" fill="currentColor" stroke="none" />
        <circle cx="10" cy="6.5" r=".6" fill="currentColor" stroke="none" />
      </svg>
    </button>
    <span
      v-if="open"
      class="absolute bottom-full z-20 mb-1.5 flex items-center gap-0.5 rounded-pill border border-line bg-surface p-1 shadow-popover"
      :class="side === 'right' ? 'right-0' : 'left-0'"
      role="menu"
      :aria-label="t('React', 'Reaccionar')"
      data-cy="message-react-menu"
      @click.stop
    >
      <button
        v-for="e in QUICK_REACTIONS"
        :key="e"
        type="button"
        role="menuitemradio"
        :aria-checked="e === current"
        class="flex h-9 w-9 items-center justify-center rounded-full text-[20px] leading-none transition-transform hover:scale-110 focus-visible:shadow-focus"
        :class="e === current && 'bg-chip-bg'"
        :data-cy="`message-react-${e}`"
        @click="choose(e)"
      >{{ e }}</button>
      <button
        v-if="copyText"
        type="button"
        role="menuitem"
        class="ml-0.5 flex h-9 items-center rounded-full border-l border-line px-3 text-[13px] text-ink-600"
        data-cy="message-copy"
        @click="copy"
      >{{ t('Copy', 'Copiar') }}</button>
    </span>
  </span>
</template>
