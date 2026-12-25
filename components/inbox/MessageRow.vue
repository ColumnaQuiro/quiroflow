<script setup lang="ts">
import { MESSAGE_ACTION_ICONS, type InboxMessageAction, type InboxQuote } from '../../utils/inboxMessageActions'

// One message of an open conversation on the web, a patient's or a lead's, or
// a note of the team's: its bubble (what is in it is the slot's), the message
// it quotes, and what can be done with it. The buttons sit beside it while
// the mouse is over the row -- react, reply, and ··· for the rest -- so
// nothing covers what is being read. A double click replies; the right button
// opens the same menu as ···.
const props = withDefaults(defineProps<{
  id: string
  side: 'left' | 'right'
  tone?: 'theirs' | 'ours' | 'note' | 'test'
  /** What Copy takes; none for a photo without words. */
  words?: string
  quote?: InboxQuote | null
  /** Our own reaction on it, marked in the row of six. */
  current?: string | null
  canReact?: boolean
  canReply?: boolean
  failed?: boolean
  /** It never left, and this tab still holds what a second try needs. */
  retryable?: boolean
  /** A note of mine: it can be deleted. */
  deletable?: boolean
  /** Just gone to, from a reply that quotes it. */
  lit?: boolean
  /** Reactions hang from its foot: room for them. */
  reacted?: boolean
  /** The one above is the same side's: closer together. */
  close?: boolean
  cy?: string
}>(), { tone: undefined, words: '', quote: null, current: null, cy: 'thread-message' })
const emit = defineEmits<{ react: [emoji: string]; reply: []; note: []; retry: []; remove: []; jump: [] }>()
defineOptions({ inheritAttrs: false })
const t = useT()
const { showToast } = useToast()

const look = computed(() => props.tone ?? (props.side === 'left' ? 'theirs' : 'ours'))
async function copy() {
  // No clipboard at all on a page that is not https.
  const ok = await (navigator.clipboard?.writeText(props.words) ?? Promise.reject(new Error('no clipboard'))).then(() => true, () => false)
  showToast(ok ? t('Copied', 'Copiado') : t('Could not copy.', 'No se ha podido copiar.'), ok ? 'success' : 'error')
}
const actions = computed<InboxMessageAction[]>(() => {
  const icon = MESSAGE_ACTION_ICONS
  const out: InboxMessageAction[] = []
  if (props.retryable) out.push({ key: 'retry', label: t('Try again', 'Reintentar'), icon: icon.retry, run: () => emit('retry') })
  if (props.canReply) out.push({ key: 'reply', label: t('Reply', 'Responder'), icon: icon.reply, hint: t('Double click', 'Doble clic'), run: () => emit('reply') })
  if (props.words) out.push({ key: 'copy', label: t('Copy', 'Copiar'), icon: icon.copy, run: copy })
  if (look.value === 'note') {
    if (props.deletable) out.push({ key: 'delete-note', label: t('Delete note', 'Borrar nota'), icon: icon.trash, danger: true, run: () => emit('remove') })
  } else if (props.retryable) out.push({ key: 'delete', label: t('Delete', 'Eliminar'), icon: icon.trash, danger: true, run: () => emit('remove') })
  else if (!props.failed) out.push({ key: 'note', label: t('Internal note', 'Nota interna'), icon: icon.note, run: () => emit('note') })
  return out
})

const menu = ref<{ kind: 'all' | 'react'; anchor: { left: number; right: number; top: number; bottom: number }; opener: HTMLElement | null } | null>(null)
function toggle(kind: 'all' | 'react', e: MouseEvent) {
  const opener = e.currentTarget as HTMLElement
  menu.value = menu.value?.kind === kind ? null : { kind, anchor: opener.getBoundingClientRect(), opener }
}
const inside = (e: Event, what: string) => !!(e.target as HTMLElement).closest(what)
function onRightClick(e: MouseEvent) {
  // The browser's own menu where it knows more: a link, a photo, words picked out.
  if (!actions.value.length || inside(e, 'a, img, video, audio') || window.getSelection()?.toString()) return
  e.preventDefault()
  menu.value = { kind: 'all', anchor: { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }, opener: null }
}
function onDoubleClick(e: MouseEvent) {
  if (!props.canReply || inside(e, 'a, img, video, audio, button')) return
  window.getSelection()?.removeAllRanges()
  emit('reply')
}
const tool = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus'
</script>

<template>
  <div class="group/msg flex" :class="[side === 'right' ? 'justify-end' : 'justify-start', reacted && 'pb-3.5', close && '!mt-1']" :data-message="id">
    <div
      v-bind="$attrs"
      class="relative min-w-0 max-w-[min(70%,440px)] rounded-[14px] px-3 py-2 text-[13.5px] leading-[1.45] outline outline-2 outline-offset-2 transition-[outline-color] duration-200 [overflow-wrap:anywhere]"
      :class="[
        side === 'right' ? 'rounded-br-[4px]' : 'rounded-bl-[4px]',
        // Ours in ink with white text, theirs in light grey: the «lujo y
        // simplicidad» rule, colour kept for what is not a message.
        look === 'ours' ? 'bg-ink-900 text-surface' : look === 'theirs' ? 'bg-chip-bg text-ink-900' : look === 'note' ? 'border border-warning-border bg-warning-bg text-ink-900' : 'border border-dashed border-line-control bg-surface-subtle text-ink-muted',
        lit || menu ? 'outline-line-controlHover' : 'outline-transparent',
      ]"
      :data-cy="cy"
      @contextmenu="onRightClick"
      @dblclick="onDoubleClick"
    >
      <slot name="by" />
      <button
        v-if="quote"
        type="button"
        class="mb-1.5 mt-0.5 block w-full rounded-lg px-2.5 py-1.5 text-left text-[12.5px] leading-[17px] outline-none focus-visible:shadow-focus"
        :class="look === 'ours' ? 'bg-surface/[.12]' : 'bg-ink-900/[.06]'"
        :aria-label="t(`Go to the message it answers: ${quote.text}`, `Ir al mensaje al que responde: ${quote.text}`)"
        data-cy="message-quote"
        @click="emit('jump')"
      >
        <span class="block font-medium">{{ quote.author }}</span>
        <span class="line-clamp-2 opacity-80">{{ quote.text }}</span>
      </button>
      <slot />
      <div
        class="absolute top-1/2 z-[2] flex -translate-y-1/2 transition-opacity duration-100 focus-within:opacity-100 group-hover/msg:opacity-100 touch:opacity-100"
        :class="[side === 'right' ? 'right-full mr-1 flex-row-reverse' : 'left-full ml-1', menu ? 'opacity-100' : 'opacity-0']"
      >
        <button v-if="canReact" type="button" :class="[tool, 'touch:hidden']" :aria-label="t('React', 'Reaccionar')" :title="t('React', 'Reaccionar')" aria-haspopup="menu" :aria-expanded="menu?.kind === 'react'" data-cy="message-react" @click="toggle('react', $event)">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M8.3 14.2c.9 1.3 2.2 2 3.7 2s2.8-.7 3.7-2M9 9.7h.01M15 9.7h.01" /></svg>
        </button>
        <button v-if="canReply" type="button" :class="[tool, 'touch:hidden']" :aria-label="t('Reply', 'Responder')" :title="t('Reply', 'Responder')" data-cy="message-reply" @click="emit('reply')">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="MESSAGE_ACTION_ICONS.reply" /></svg>
        </button>
        <button v-if="actions.length" type="button" :class="[tool, 'touch:h-11 touch:w-11']" :aria-label="t('More options', 'Más opciones')" :title="t('More options', 'Más opciones')" aria-haspopup="menu" :aria-expanded="menu?.kind === 'all'" data-cy="message-more" @click="toggle('all', $event)">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
        </button>
      </div>
    </div>
    <InboxMessageMenu
      v-if="menu"
      :key="menu.kind"
      :anchor="menu.anchor"
      :side="menu.opener ? side : 'left'"
      :react="!!canReact"
      :current="current"
      :actions="menu.kind === 'all' ? actions : []"
      :opener="menu.opener"
      @close="menu = null"
      @pick="emit('react', $event)"
    />
  </div>
</template>
