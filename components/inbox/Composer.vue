<script setup lang="ts">
import { mentionedIn } from '../../utils/inboxNotes'
import type { InboxOutgoingFile, QuotableMessage } from '../../utils/inboxMessageActions'

// The message box under a conversation, a patient's or a lead's: one rounded
// box with the +, the text and the voice note that turns into Send. Whatever
// matters about what is about to be written -- it is a note for the team, it
// answers one message, it is the receptionist's draft, it is our turn -- is
// one line at the top of the same box (InboxComposerStrip), not a card above.
//
// An internal note is written in this same box, turned amber: there was a
// second one for it. When nothing can be sent (WhatsApp's window is shut),
// the `closed` slot says why in the box's place, and a note is still possible.
const props = withDefaults(
  defineProps<{
    modelValue: string
    /** Whose conversation: a voice note being recorded for one never goes to another. */
    conversation: string
    sending: boolean
    /** The thread is not ready to send into (still loading, say). */
    disabled?: boolean
    /** A free reply can be sent at all; if not, the `closed` slot is shown. */
    canWrite?: boolean
    /** Files and voice notes: WhatsApp (and the app) only. */
    media?: boolean
    /** The channel the reply goes out on; it decides how long a message may be. */
    channel?: string
    /** The channels to choose between; none with only one. */
    channels?: { value: string; label: string; disabled?: boolean }[]
    accountId: string
    patientId: string | null
    canPay: boolean
    /** Offer "Draft with the AI" in the + menu. */
    canDraft?: boolean
    drafting?: boolean
    quote?: QuotableMessage | null
    /** The receptionist's draft: in the box already, or waiting because something else is. */
    draftState?: 'placed' | 'offered' | null
    draftText?: string | null
    /** Handed over to a person, and why. Null when it is not our turn. */
    handover?: string | null
    noteMode?: boolean
    team: { id: string; full_name: string }[]
    myId: string | null
    noteSaving?: boolean
    noteError?: string
  }>(),
  { disabled: false, canWrite: true, media: true, channel: 'whatsapp', channels: () => [], canDraft: false, drafting: false, quote: null, draftState: null, draftText: null, handover: null, noteMode: false, noteSaving: false, noteError: '' },
)
const emit = defineEmits<{
  'update:modelValue': [text: string]
  send: []
  channel: [channel: string]
  /** A file chosen from the + menu: seen before it goes (InboxFileStage). */
  file: [file: File]
  voice: [file: InboxOutgoingFile]
  /** Something to tell the person: no microphone, say. */
  error: [message: string]
  draft: []
  useDraft: []
  discardDraft: []
  unquote: []
  handled: []
  saveNote: [body: string, mentions: string[]]
  cancelNote: []
}>()

const t = useT()
const textarea = ref<HTMLTextAreaElement>()
const fileInput = ref<HTMLInputElement>()
const noteText = ref('')
const text = computed({
  get: () => (props.noteMode ? noteText.value : props.modelValue),
  set: (value: string) => {
    if (props.noteMode) noteText.value = value
    else emit('update:modelValue', value)
  },
})
const hasText = computed(() => text.value.trim().length > 0)
const others = computed(() => props.team.filter((m) => m.id !== props.myId))
const { kind, open: picking, items, active, onInput, onKey, pick, insert, close: closePicker, openSaved } = useComposerPicker({ text, box: textarea, noteMode: () => props.noteMode, team: () => others.value })
const listId = useId()

watch(() => props.noteMode, (on) => {
  closePicker()
  if (!on) noteText.value = ''
  else nextTick(() => textarea.value?.focus())
})
watch(() => props.quote, (q) => q && nextTick(() => textarea.value?.focus()))

// The box grows a line at a time with what is in it -- typed, pasted, a saved
// reply, cleared on send -- up to ten lines (max-h below), and scrolls inside
// itself after that, as WhatsApp's does -- or a fifth of the window, if that
// is less, so the conversation still shows.
watch(
  [text, textarea],
  () => {
    const el = textarea.value
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  },
  { flush: 'post' },
)

function chooseFile(accept: string) {
  const el = fileInput.value
  if (!el) return
  // Narrowed for this pick; the next one sets its own. (Reset straight
  // after click() it can reach the browser before the dialog reads it.)
  el.accept = accept
  el.click()
}
function onFileChosen() {
  const file = fileInput.value?.files?.[0]
  if (fileInput.value) fileInput.value.value = ''
  if (file) emit('file', file)
}

// "r" puts the cursor here (the Inbox's shortcuts).
defineExpose({ focus: () => textarea.value?.focus() })

// What each channel accepts in one message. Meta refuses anything longer --
// after the bubble has been drawn as sending -- with an error naming a
// parameter nobody at the desk has heard of. Said here instead, while the
// text can still be cut. Counted in characters (code points), as Meta does,
// not in UTF-16 units, which count an emoji twice.
const LIMITS: Record<string, { max: number; name: string }> = {
  whatsapp: { max: 4096, name: 'WhatsApp' },
  instagram: { max: 1000, name: 'Instagram' },
  messenger: { max: 2000, name: 'Messenger' },
  // Six or seven texts' worth, each of them charged (server/api/sms/send.post.ts).
  sms: { max: 1000, name: 'SMS' },
  support: { max: 5000, name: 'QuiroFlow' },
}
const limit = computed(() => LIMITS[props.channel] ?? LIMITS.whatsapp!)
const length = computed(() => [...text.value.trim()].length)
const overBy = computed(() => (props.noteMode ? 0 : Math.max(0, length.value - limit.value.max)))
// Only once it is worth knowing: most replies are a line or two.
const showCount = computed(() => !props.noteMode && length.value >= limit.value.max * 0.85)

function submit() {
  if (!hasText.value) return
  if (props.noteMode) {
    if (!props.noteSaving) emit('saveNote', noteText.value, mentionedIn(noteText.value, others.value))
  } else if (!props.sending && !props.disabled && overBy.value === 0) emit('send')
}
function onKeydown(e: KeyboardEvent) {
  // Enter while an input method is composing (Japanese, Chinese, Korean) is
  // the key that confirms the word, not a send.
  if (e.isComposing || e.keyCode === 229 || onKey(e)) return
  if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault()
    submit()
  } else if (e.key === 'Escape') {
    if (props.noteMode) emit('cancelNote')
    else if (props.quote) emit('unquote')
  }
}

const strip = computed<{ cy: string; title: string; text: string; action: string; run: () => void } | null>(() => {
  if (props.noteMode) return { cy: 'note-mode', title: t('Internal note', 'Nota interna'), text: t('Only the team sees it. Type @ to mention someone.', 'Solo la ve el equipo. Escribe @ para mencionar a alguien.'), action: t('Cancel', 'Cancelar'), run: () => emit('cancelNote') }
  if (props.canWrite && props.quote) return { cy: 'quoting', title: props.quote.theirs ? t(`Replying to ${props.quote.author}`, `Respondes a ${props.quote.author}`) : t('Replying to this message', 'Respondes a este mensaje'), text: props.quote.text, action: t('Remove', 'Quitar'), run: () => emit('unquote') }
  if (props.canWrite && props.draftState === 'placed') return { cy: 'draft-placed', title: t("The receptionist's draft", 'Borrador de la recepcionista'), text: t('Change it if you like, or send it as it is', 'Cámbialo si quieres, o envíalo tal cual'), action: t('Discard', 'Descartar'), run: () => emit('discardDraft') }
  if (props.canWrite && props.draftState === 'offered') return { cy: 'draft-offered', title: t("The receptionist's draft", 'Borrador de la recepcionista'), text: props.draftText ?? '', action: t('Use it', 'Usar'), run: () => emit('useDraft') }
  if (props.handover) return { cy: 'your-turn', title: t('Your turn', 'Te toca a ti'), text: props.handover, action: t('Done', 'Ya está'), run: () => emit('handled') }
  return null
})

const { recording, seconds, levels, start, stop, cancel } = useAudioRecorder({ levels: true })
async function record() {
  try {
    await start()
  } catch {
    emit('error', t("Couldn't use the microphone. Allow it in your browser's permissions for this site.", 'No se ha podido usar el micrófono. Permítelo en los permisos del navegador para este sitio.'))
  }
}
async function sendRecording() {
  const to = props.conversation
  const result = await stop()
  if (!result) return
  const base64 = await blobToBase64(result.blob)
  if (to !== props.conversation) return
  emit('voice', { base64, mimeType: result.mimeType, filename: `voice-note.${extensionForAudioMimeType(result.mimeType)}`, kind: 'audio', url: URL.createObjectURL(result.blob) })
}
watch(() => [props.conversation, props.noteMode], () => {
  closePicker()
  if (recording.value) cancel()
})
onBeforeUnmount(cancel)

// The voice note turns into Send (and back) in place: one shrinks and turns
// away while the other grows in. Reduced motion just swaps them.
const swap = 'absolute inset-0 flex items-center justify-center rounded-full outline-none transition-[transform,opacity] duration-200 ease-out focus-visible:shadow-focus motion-reduce:transition-none'
const swapOut = 'pointer-events-none scale-50 opacity-0'
</script>

<template>
  <div v-if="!noteMode && !canWrite" class="flex flex-col gap-2.5">
    <InboxChannelSelect v-if="channels.length" :channel="channel" :channels="channels" class="self-start" @pick="emit('channel', $event)" />
    <div v-if="strip" class="overflow-hidden rounded-[12px] border border-line-control [&>div]:border-b-0">
      <InboxComposerStrip v-bind="strip" />
    </div>
    <slot name="closed" />
  </div>
  <div v-else class="relative">
    <InboxPickList
      v-if="picking"
      :id="listId"
      :items="items"
      :active="active"
      :label="kind === 'people' ? t('Mention someone', 'Mencionar a alguien') : t('Saved replies', 'Respuestas guardadas')"
      :empty="t('No saved replies yet. Add them in Settings → Saved Replies.', 'Aún no hay respuestas guardadas. Añádelas en Ajustes → Respuestas guardadas.')"
      :data-cy="kind === 'people' ? 'note-mention-list' : 'saved-replies-list'"
      :option-cy="kind === 'people' ? 'note-mention-option' : 'saved-reply'"
      @hover="active = $event"
      @pick="pick"
    />
    <div
      class="rounded-[22px] border transition-colors duration-150"
      :class="noteMode ? 'border-warning-border bg-warning-bg' : overBy > 0 ? 'border-danger-text bg-surface' : 'border-line-control bg-surface focus-within:border-ink-500'"
      :data-cy="noteMode ? 'note-composer' : 'composer'"
    >
      <InboxComposerStrip v-if="strip" v-bind="strip" :note="noteMode" />
      <InboxVoiceNote v-if="recording" :seconds="seconds" :levels="levels" @cancel="cancel" @send="sendRecording" />
      <div v-else class="flex items-end gap-1 p-[5px]">
        <InboxComposerMenu
          v-if="!noteMode"
          :disabled="disabled"
          :account-id="accountId"
          :patient-id="patientId"
          :media="media"
          :can-pay="canPay"
          :can-draft="canDraft"
          :drafting="drafting"
          @pick="chooseFile"
          @insert="insert"
          @saved="openSaved"
          @draft="emit('draft')"
        />
        <InboxChannelSelect v-if="!noteMode && channels.length" :channel="channel" :channels="channels" @pick="emit('channel', $event)" />
        <input v-if="media" ref="fileInput" type="file" class="hidden" accept="image/*,video/*,audio/*,.pdf,.doc,.docx" data-cy="composer-file" @change="onFileChosen" />
        <!-- ui-primitives-ok: the box is the frame around it -->
        <textarea
          ref="textarea"
          v-model="text"
          rows="1"
          class="block max-h-[min(222px,20dvh)] min-h-[38px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-[9px] text-[14.5px] leading-5 text-ink-900 placeholder:text-ink-muted focus:outline-none touch:min-h-11 touch:py-3 touch:text-[16px]"
          :class="noteMode ? 'pl-3' : 'pl-1'"
          :placeholder="noteMode ? t('Write the note', 'Escribe la nota') : t('Message, or / for saved replies', 'Mensaje, o / para respuestas guardadas')"
          :aria-label="noteMode ? t('Internal note', 'Nota interna') : t('Message', 'Mensaje')"
          :aria-invalid="overBy > 0 || undefined"
          :aria-describedby="showCount ? 'composer-count' : undefined"
          aria-autocomplete="list"
          :aria-controls="picking && items.length ? listId : undefined"
          :aria-activedescendant="picking && items.length ? `${listId}-${active}` : undefined"
          :data-cy="noteMode ? 'note-text' : 'composer-text'"
          @input="onInput"
          @click="onInput"
          @blur="closePicker"
          @keydown="onKeydown"
        />
        <!-- ui-primitives-ok: Save in the note's own colour, inside its box -->
        <button v-if="noteMode" type="button" class="h-[38px] shrink-0 rounded-full bg-ink-900 px-4 text-[13.5px] font-medium text-surface outline-none focus-visible:shadow-focus disabled:opacity-40 touch:h-11" :disabled="noteSaving || !hasText" data-cy="note-save" @click="submit">
          {{ noteSaving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}
        </button>
        <!-- The voice note and Send share one place. Send stays in the page
        while there is nothing to send -- disabled, and out of sight -- so
        what it is and why it can't be pressed is always one query away. -->
        <div v-else class="relative h-[38px] w-[38px] shrink-0 touch:h-11 touch:w-11">
          <button
            v-if="media"
            type="button"
            data-cy="composer-voice"
            :class="[swap, hasText && swapOut, 'text-ink-700 hover:bg-surface-subtle disabled:opacity-50']"
            :disabled="sending || disabled || hasText"
            :tabindex="hasText ? -1 : undefined"
            :title="t('Record a voice note', 'Grabar una nota de voz')"
            :aria-label="t('Record a voice note', 'Grabar una nota de voz')"
            @click="record"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="8.5" y="2.5" width="7" height="12" rx="3.5" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" /></svg>
          </button>
          <button
            type="button"
            data-cy="thread-send"
            :class="[swap, !hasText && media ? swapOut : 'disabled:opacity-40', 'bg-brand text-brand-on hover:bg-brand-hover']"
            :disabled="sending || !hasText || disabled || overBy > 0"
            :tabindex="hasText || !media ? undefined : -1"
            :aria-label="sending ? t('Sending…', 'Enviando…') : t('Send', 'Enviar')"
            :title="t('Send', 'Enviar')"
            @click="submit"
          >
            <svg v-if="sending" class="animate-spin" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 1 1-9 9" /></svg>
            <svg v-else class="ml-0.5" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 21.5 12 3.4 3.6l-.01 6.53L16 12 3.39 13.87z" /></svg>
          </button>
        </div>
      </div>
    </div>
    <p v-if="noteMode && noteError" class="mt-1.5 px-4 text-[12px] text-danger-text" role="alert">{{ noteError }}</p>
    <!-- Under the box, full width, so it never squeezes it. -->
    <p v-if="showCount" id="composer-count" class="mt-1.5 px-4 text-[12px]" :class="overBy > 0 ? 'text-danger-text' : 'text-ink-muted'" aria-live="polite" data-cy="composer-count">
      <template v-if="overBy > 0">{{ t(`Too long for ${limit.name}: remove ${overBy} characters, or send it in two messages.`, `Demasiado largo para ${limit.name}: quita ${overBy} caracteres o envíalo en dos mensajes.`) }}</template>
      <span class="tabular-nums" :class="overBy > 0 ? 'ml-1' : ''">{{ length }} / {{ limit.max }}</span>
    </p>
  </div>
</template>
