<script setup lang="ts">
import { mentionQueryAt, mentionedIn } from '../../utils/inboxNotes'
import { normalizeSearchTerm } from '../../utils/searchText'

// The message box of the open conversation, in WhatsApp's order: + on the
// left (it turns into a keyboard while its panel is open), the box, then
// camera and microphone, which turn into Send once there is text. The same
// box writes an internal note: no + and no microphone then, and "@" suggests
// colleagues. Enter on a hardware keyboard sends; `enterkeyhint` labels the
// phone's own key.
const props = defineProps<{
  note: boolean
  /** Files, camera and voice notes: WhatsApp only. */
  media: boolean
  panelOpen: boolean
  saving: boolean
  team: { id: string; full_name: string }[]
  myId: string | null
  /** The channels to choose between; none with only one. */
  channel: string
  channels: { value: string; label: string; disabled?: boolean }[]
}>()
const text = defineModel<string>({ required: true })
const emit = defineEmits<{ send: []; channel: [channel: string]; note: [body: string, mentions: string[]]; plus: []; camera: []; mic: []; typing: []; focus: [] }>()
const t = useT()
const box = ref<HTMLTextAreaElement>()
const filled = computed(() => text.value.trim().length > 0)
const showSend = computed(() => props.note || filled.value || !props.media)

// One shrinks and turns away while the other grows in.
const swap = 'absolute inset-0 flex items-center justify-center transition-[transform,opacity] duration-[240ms] ease-[cubic-bezier(.2,.9,.25,1.2)] motion-reduce:transition-none'
const swapIn = 'scale-100 rotate-0 opacity-100'
const swapOut = 'pointer-events-none scale-[.3] -rotate-[60deg] opacity-0'
const iconBtn = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle'

// Grows a line at a time with what is written, up to six (its max-h), and
// scrolls inside itself after that -- whatever set the text. Measured again
// when its width changes: the camera makes way for a text a moment after the
// text is there, and a draft measured in the narrower box kept an empty line.
function fit() {
  const el = box.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
}
watch([text, box], fit, { flush: 'post' })
const boxWidth = ref(0)
const widthObserver = new ResizeObserver(([entry]) => (boxWidth.value = Math.round(entry!.contentRect.width)))
watch(box, (el, old) => {
  if (old) widthObserver.unobserve(old)
  if (el) widthObserver.observe(el)
}, { flush: 'post' })
watch(boxWidth, fit)
onBeforeUnmount(() => widthObserver.disconnect())

const others = computed(() => props.team.filter((m) => m.id !== props.myId))
const query = ref<{ start: number; query: string } | null>(null)
const suggestions = computed(() => {
  if (!props.note || !query.value) return []
  const q = normalizeSearchTerm(query.value.query)
  return others.value.filter((m) => normalizeSearchTerm(m.full_name).includes(q)).slice(0, 5)
})
watch(() => props.note, () => (query.value = null))
function readMention() {
  const el = box.value
  query.value = props.note && el ? mentionQueryAt(text.value, el.selectionStart ?? text.value.length) : null
}
function onInput() {
  readMention()
  if (!props.note && filled.value) emit('typing')
}
function pick(m: { full_name: string }) {
  const q = query.value
  const el = box.value
  if (!q || !el) return
  const caret = el.selectionStart ?? text.value.length
  text.value = `${text.value.slice(0, q.start)}@${m.full_name} ${text.value.slice(caret)}`
  query.value = null
  putCaret(q.start + m.full_name.length + 2)
}
function putCaret(at: number) {
  nextTick(() => {
    box.value?.focus({ preventScroll: true })
    box.value?.setSelectionRange(at, at)
  })
}
function submit() {
  if (suggestions.value.length) return pick(suggestions.value[0]!)
  if (!filled.value || (props.note && props.saving)) return
  if (props.note) emit('note', text.value, mentionedIn(text.value, others.value))
  else emit('send')
}
/** Puts words where the caret is: a saved reply, a link. */
function insert(words: string) {
  const el = box.value
  const start = el?.selectionStart ?? text.value.length
  const end = el?.selectionEnd ?? text.value.length
  const before = text.value.slice(0, start)
  const gap = before && !/\s$/.test(before) ? ' ' : ''
  text.value = before + gap + words + text.value.slice(end)
  putCaret(start + gap.length + words.length)
}
defineExpose({
  insert,
  // Within the tap that asked for it: iOS opens the keyboard for nothing else.
  focus: () => box.value?.focus({ preventScroll: true }),
  blur: () => box.value?.blur(),
})
</script>

<template>
  <div class="relative flex items-end gap-1">
    <div v-if="suggestions.length" class="absolute bottom-[calc(100%+8px)] left-2 z-30 w-64 rounded-card border border-line bg-surface p-1 shadow-popover" role="listbox" data-cy="note-mention-list">
      <button v-for="m in suggestions" :key="m.id" type="button" role="option" :aria-selected="false" class="flex min-h-11 w-full items-center rounded-ctlSm px-2.5 text-left text-[15px] text-ink-900 active:bg-surface-subtle" data-cy="note-mention-option" @pointerdown.prevent @click="pick(m)">{{ m.full_name }}</button>
    </div>
    <button
      v-if="!note"
      type="button"
      class="relative h-11 w-11 shrink-0 rounded-full text-ink-700 active:bg-surface-subtle"
      :aria-label="panelOpen ? t('Back to the keyboard', 'Volver al teclado') : t('Attach', 'Adjuntar')"
      :aria-expanded="panelOpen"
      data-cy="inbox-composer-plus"
      @pointerdown.prevent
      @click="emit('plus')"
    >
      <span class="absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none" :class="panelOpen ? 'rotate-45 opacity-0' : 'rotate-0 opacity-100'"><svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></span>
      <span class="absolute inset-0 flex items-center justify-center transition-opacity duration-150 ease-out motion-reduce:transition-none" :class="panelOpen ? 'opacity-100' : 'opacity-0'"><svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="5.5" width="19" height="13" rx="2.5" /><path d="M6.5 9.5h.01M10.2 9.5h.01M13.9 9.5h.01M17.5 9.5h.01M6.5 12.3h.01M10.2 12.3h.01M13.9 12.3h.01M17.5 12.3h.01M8.5 15.3h7" /></svg></span>
    </button>
    <InboxChannelSelect v-if="!note && channels.length" :channel="channel" :channels="channels" @pick="emit('channel', $event)" />
    <!-- The placeholder is drawn here rather than by the textarea. The buttons
         beside it swap the moment the text is cleared, and iOS's WebKit
         repainted the native placeholder at the box's old width as well as its
         new one: two copies, overlapping. -->
    <div class="relative min-w-0 flex-1" :class="note && 'ml-2'">
      <textarea
        ref="box"
        v-model="text"
        rows="1"
        :enterkeyhint="note ? 'done' : 'send'"
        :aria-label="note ? t('Internal note', 'Nota interna') : t('Message', 'Mensaje')"
        class="block max-h-[146px] min-h-11 w-full resize-none overflow-y-auto rounded-[22px] border border-line-control bg-surface px-3.5 py-[11px] text-[15px] leading-5 text-ink-900 focus:border-ink-900 focus:outline-none"
        :data-cy="note ? 'note-text' : 'inbox-composer'"
        @keydown.enter.exact.prevent="submit"
        @input="onInput"
        @click="readMention"
        @focus="emit('focus')"
      />
      <span v-if="!text" aria-hidden="true" class="pointer-events-none absolute inset-x-3.5 top-[11px] truncate text-[15px] leading-5 text-ink-faint" data-cy="inbox-composer-placeholder">{{ note ? t('Write a note to the team', 'Escribe una nota al equipo') : t('Message', 'Mensaje') }}</span>
    </div>
    <div v-if="media && !note" class="shrink-0 overflow-hidden transition-[width,margin,opacity] duration-[220ms] ease-out motion-reduce:transition-none" :class="filled ? '-ml-1 w-0 opacity-0' : 'w-11 opacity-100'">
      <button type="button" :class="iconBtn" :disabled="filled" :tabindex="filled ? -1 : undefined" :aria-label="t('Take a photo', 'Hacer una foto')" data-cy="inbox-camera" @click="emit('camera')">
        <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5A2 2 0 0 1 5 6.5h1.8l1.2-2h8l1.2 2H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8.5Z" /><circle cx="12" cy="13" r="3.6" /></svg>
      </button>
    </div>
    <div class="relative h-11 w-11 shrink-0">
      <button v-if="media && !note" type="button" :class="[swap, showSend ? swapOut : swapIn, 'rounded-full text-ink-700']" :disabled="showSend" :tabindex="showSend ? -1 : undefined" :aria-label="t('Record a voice note', 'Grabar una nota de voz')" data-cy="inbox-mic" @click="emit('mic')">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="8.5" y="2.5" width="7" height="12" rx="3.5" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" /></svg>
      </button>
      <button type="button" :class="[swap, showSend ? swapIn : swapOut]" :disabled="!filled || (note && saving)" :tabindex="showSend ? undefined : -1" :aria-label="note ? t('Save note', 'Guardar nota') : t('Send', 'Enviar')" :data-cy="note ? 'note-save' : 'inbox-send'" @pointerdown.prevent @click="submit">
        <span class="flex h-11 w-11 items-center justify-center rounded-full bg-brand text-brand-on" :class="!filled && 'opacity-40'">
          <svg class="ml-0.5" width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 21.5 12 3.4 3.6l-.01 6.53L16 12 3.39 13.87z" /></svg>
        </span>
      </button>
    </div>
  </div>
</template>
