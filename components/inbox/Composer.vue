<script setup lang="ts">
// The message bar under a thread: the + menu (attach, saved replies, a
// lead's draft), the box, and the voice note that turns into Send. One component for a patient's thread and a lead's, because they
// were two -- the lead thread grew its own bar from the Growth designs and
// drifted (a different box, different sizes, no attach, no voice note, no
// saved replies) on what is, to the person typing, the same WhatsApp chat.
//
// It turns a chosen file or a recording into what whatsapp/inbox-send takes
// and hands that up; where it goes is the thread's business.

export interface ComposerMedia {
  base64: string
  mimeType: string
  filename: string
  kind: 'image' | 'video' | 'audio' | 'document'
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    sending: boolean
    /** The thread is not ready to send into (still loading, say). */
    disabled?: boolean
    /**
     * Attachments and voice notes are WhatsApp-only: both upload through
     * whatsapp/inbox-send, and instagram/send posts text alone. Offering the
     * buttons on an Instagram thread would take a file, upload it and fail
     * at the very end.
     */
    media?: boolean
    /** The channel the reply goes out on; it decides how long a message may be. */
    channel?: string
    /** Offer "Draft a reply" in the + menu (a lead's thread, receptionist on). */
    draftable?: boolean
    /** A draft is being written: the menu item says so and waits. */
    drafting?: boolean
  }>(),
  { disabled: false, media: true, channel: 'whatsapp', draftable: false, drafting: false },
)

const emit = defineEmits<{
  'update:modelValue': [text: string]
  send: []
  media: [media: ComposerMedia]
  /** Something to tell the person: too big, no microphone, unreadable. */
  error: [message: string]
  /** "Draft a reply" from the + menu. */
  draft: []
}>()

const t = useT()
const textarea = ref<HTMLTextAreaElement>()
const fileInput = ref<HTMLInputElement>()
const text = computed({
  get: () => props.modelValue,
  set: (value: string) => emit('update:modelValue', value),
})
const hasText = computed(() => text.value.trim().length > 0)

// The box grows a line at a time with what is in it -- typed, pasted, a saved
// reply, cleared on send -- up to ten lines (max-h below), and scrolls inside
// itself after that, as WhatsApp's does -- or a fifth of the window, if that
// is less, so with a drafted reply above it the conversation still shows.
// It was one row tall whatever it held, so a pasted paragraph was edited
// through a one-line slot.
watch(
  [text, textarea],
  () => {
    const el = textarea.value
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
  },
  { flush: 'post' },
)

// The + menu: everything that is not typing or a voice note. Attach and saved
// replies used to be squares of their own beside the box, in a different
// order from the app's.
const menuOpen = ref(false)
const menuView = ref<'main' | 'saved'>('main')
const menuRoot = ref<HTMLElement | null>(null)
useDismissOnOutside(menuRoot, menuOpen)
watch(menuOpen, (open) => {
  if (!open) menuView.value = 'main'
})

const ACCEPT_ALL = 'image/*,video/*,audio/*,.pdf,.doc,.docx'
function chooseFile(accept: string) {
  menuOpen.value = false
  const el = fileInput.value
  if (!el) return
  // Narrowed for this pick; the next one sets its own. (Reset straight
  // after click() it can reach the browser before the dialog reads it.)
  el.accept = accept
  el.click()
}

function pickSaved(body: string) {
  menuOpen.value = false
  insertReply(body)
}

function askForDraft() {
  menuOpen.value = false
  emit('draft')
}

// Inserts at the cursor rather than replacing the text outright, so picking
// a saved reply doesn't clobber anything already typed.
function insertReply(reply: string) {
  const el = textarea.value
  if (!el) {
    text.value += reply
    return
  }
  const start = el.selectionStart ?? text.value.length
  const end = el.selectionEnd ?? text.value.length
  text.value = text.value.slice(0, start) + reply + text.value.slice(end)
  nextTick(() => {
    el.focus()
    const cursor = start + reply.length
    el.setSelectionRange(cursor, cursor)
  })
}

// The thread's header puts links in the reply too (InboxChatActions).
// And "r" puts the cursor here (the Inbox's shortcuts).
defineExpose({ insertReply, focus: () => textarea.value?.focus() })

// What each channel accepts in one message. Meta refuses anything longer --
// after the bubble has been drawn as sending -- with an error naming a
// parameter nobody at the desk has heard of. Said here instead, while the
// text can still be cut. Counted in characters (code points), as Meta does,
// not in UTF-16 units, which count an emoji twice.
const LIMITS: Record<string, { max: number; name: string }> = {
  whatsapp: { max: 4096, name: 'WhatsApp' },
  instagram: { max: 1000, name: 'Instagram' },
  messenger: { max: 2000, name: 'Messenger' },
}
const limit = computed(() => LIMITS[props.channel] ?? LIMITS.whatsapp)
const length = computed(() => [...text.value.trim()].length)
const overBy = computed(() => Math.max(0, length.value - limit.value.max))
// Only once it is worth knowing: most replies are a line or two.
const showCount = computed(() => length.value >= limit.value.max * 0.85)

function submit() {
  if (props.sending || props.disabled || !text.value.trim() || overBy.value > 0) return
  emit('send')
}

// Enter while an input method is composing (Japanese, Chinese, Korean) is the
// key that confirms the word, not a send.
function onEnter(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return
  e.preventDefault()
  submit()
}

const MAX_MEDIA_BYTES = 16 * 1024 * 1024
function mediaKindForFile(file: File): ComposerMedia['kind'] {
  if (file.type.startsWith('image/')) return 'image'
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  return 'document'
}

async function onFileChosen(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (fileInput.value) fileInput.value.value = ''
  if (!file) return
  if (file.size > MAX_MEDIA_BYTES) {
    emit('error', t('File is too large (max 16 MB).', 'El archivo es demasiado grande (máx. 16 MB).'))
    return
  }
  const kind = mediaKindForFile(file)
  if (kind === 'image') {
    try {
      const { blob, mimeType } = await normalizeImageForWhatsApp(file)
      emit('media', { base64: await blobToBase64(blob), mimeType, filename: file.name.replace(/\.\w+$/, '.jpg'), kind })
    } catch (err: any) {
      emit('error', err?.message ?? t('Could not process this image.', 'No se pudo procesar esta imagen.'))
    }
  } else {
    // A file the browser cannot read (moved, on a disconnected drive, a
    // cloud placeholder) rejected here with nothing said at all.
    try {
      emit('media', { base64: await blobToBase64(file), mimeType: file.type, filename: file.name, kind })
    } catch {
      emit('error', t("Couldn't read this file. Try choosing it again.", 'No se ha podido leer este archivo. Vuelve a elegirlo.'))
    }
  }
}

const { recording, seconds, start: startRecording, stop: stopRecording, cancel: cancelRecording } = useAudioRecorder()

async function toggleRecording() {
  if (recording.value) {
    const result = await stopRecording()
    if (!result) return
    emit('media', {
      base64: await blobToBase64(result.blob),
      mimeType: result.mimeType,
      filename: `voice-note.${extensionForAudioMimeType(result.mimeType)}`,
      kind: 'audio',
    })
    return
  }
  try {
    await startRecording()
  } catch {
    emit('error', t("Couldn't use the microphone. Allow it in your browser's permissions for this site.", 'No se ha podido usar el micrófono. Permítelo en los permisos del navegador para este sitio.'))
  }
}

const menuItem = 'flex h-10 w-full items-center gap-3 rounded-ctl px-2.5 text-left text-[14px] font-normal text-ink-900 hover:bg-surface-subtle disabled:opacity-50 [&>svg]:shrink-0 [&>svg]:text-ink-500'

// The voice note turns into Send (and back) in place: one shrinks and turns
// away while the other grows in. Reduced motion just swaps them.
const swap = 'absolute inset-0 flex items-center justify-center transition-[transform,opacity] duration-[240ms] ease-[cubic-bezier(.2,.9,.25,1.2)] motion-reduce:transition-none'
const swapIn = 'scale-100 rotate-0 opacity-100'
const swapOut = 'pointer-events-none scale-[.3] -rotate-[60deg] opacity-0'

function recordingLabel(secs: number) {
  const m = Math.floor(secs / 60)
  const s = secs % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}
</script>

<template>
  <div v-if="recording" class="flex items-center gap-3 rounded-ctl border border-line-control bg-surface-subtle px-3 py-2" data-cy="composer-recording">
    <span class="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-danger-text" />
    <span class="flex-1 text-[13.5px] text-ink-700">{{ t('Recording…', 'Grabando…') }} {{ recordingLabel(seconds) }}</span>
    <button type="button" class="shrink-0 text-[12.5px] text-ink-faint hover:text-ink-muted" @click="cancelRecording">{{ t('Cancel', 'Cancelar') }}</button>
    <UiBtn variant="primary" size="sm" @click="toggleRecording">{{ t('Send', 'Enviar') }}</UiBtn>
  </div>
  <!-- Same bar as the app's (PractitionerInbox): + on the left, the box, and
  the voice note on the right, which turns into Send the moment there is
  something to send -- as in WhatsApp. -->
  <div v-else class="flex flex-col gap-1.5">
    <div class="flex items-end gap-1.5">
      <div ref="menuRoot" class="relative shrink-0">
        <button
          type="button"
          data-cy="composer-attach"
          class="flex h-10 w-10 touch:h-11 touch:w-11 items-center justify-center rounded-full text-ink-500 hover:bg-surface-subtle focus-visible:shadow-focus focus-visible:outline-none disabled:opacity-50"
          :disabled="sending || disabled"
          :aria-label="t('Attach', 'Adjuntar')"
          :title="t('Attach', 'Adjuntar')"
          :aria-expanded="menuOpen"
          aria-haspopup="menu"
          @click="menuOpen = !menuOpen"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <div
          v-if="menuOpen"
          class="absolute bottom-full left-0 z-20 mb-2 rounded-[12px] border border-line bg-surface p-1.5 shadow-popover"
          :class="menuView === 'saved' ? 'w-80' : 'w-64'"
          role="menu"
          data-cy="composer-menu"
          @keydown.esc="menuOpen = false"
        >
          <template v-if="menuView === 'main'">
            <template v-if="media">
              <button type="button" role="menuitem" :class="menuItem" data-cy="composer-menu-media" @click="chooseFile('image/*,video/*')">
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.6" /><path d="m21 16-5-5-9 9" /></svg>
                {{ t('Photos and videos', 'Fotos y vídeos') }}
              </button>
              <button type="button" role="menuitem" :class="menuItem" data-cy="composer-menu-file" @click="chooseFile('audio/*,.pdf,.doc,.docx')">
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" /><path d="M14 3v5h5" /></svg>
                {{ t('Document or audio', 'Documento o audio') }}
              </button>
            </template>
            <button type="button" role="menuitem" :class="menuItem" data-cy="composer-menu-saved" @click="menuView = 'saved'">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M17.6 3.3c1.1.1 1.9 1.1 1.9 2.2V21L12 17.3 4.5 21V5.5c0-1.1.8-2.1 1.9-2.2a48.5 48.5 0 0 1 11.2 0Z" /></svg>
              {{ t('Saved replies', 'Respuestas guardadas') }}
            </button>
            <button v-if="draftable" type="button" role="menuitem" :class="menuItem" :disabled="drafting" data-test="draft-lead-reply" @click="askForDraft">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.6L18.5 9l-4.7 1.5L12 15l-1.8-4.5L5.5 9l4.7-1.4L12 3Z" /></svg>
              {{ drafting ? t('Drafting…', 'Redactando…') : t('Draft a reply', 'Redactar respuesta') }}
            </button>
          </template>
          <template v-else>
            <button type="button" class="mb-1 flex items-center gap-1.5 px-2 py-1 text-[12.5px] text-ink-muted hover:text-ink-700" @click="menuView = 'main'">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
              {{ t('Saved replies', 'Respuestas guardadas') }}
            </button>
            <div class="max-h-72 overflow-y-auto">
              <InboxSavedRepliesList @pick="pickSaved" />
            </div>
          </template>
        </div>
      </div>
      <input v-if="media" ref="fileInput" type="file" class="hidden" :accept="ACCEPT_ALL" data-cy="composer-file" @change="onFileChosen" />
      <textarea
        ref="textarea"
        v-model="text"
        rows="1"
        :placeholder="t('Type a message…', 'Escribe un mensaje…')"
        :aria-label="t('Message', 'Mensaje')"
        :aria-invalid="overBy > 0 || undefined"
        :aria-describedby="showCount ? 'composer-count' : undefined"
        class="block max-h-[min(222px,20dvh)] min-h-10 min-w-0 flex-1 touch:min-h-11 resize-none overflow-y-auto rounded-[20px] border bg-surface px-3.5 py-[9px] text-[15px] leading-5 text-ink-900 focus:outline-none"
        :class="overBy > 0 ? 'border-danger-text focus:border-danger-text' : 'border-line-control focus:border-brand'"
        @keydown.enter.exact="onEnter"
      />
      <!-- The voice note and Send share one place. Send stays in the page
      while there is nothing to send -- disabled, and out of sight -- so
      what it is and why it can't be pressed is always one query away. -->
      <div class="relative h-10 w-10 touch:h-11 touch:w-11 shrink-0">
        <button
          v-if="media"
          type="button"
          data-cy="composer-voice"
          :class="[swap, hasText ? swapOut : swapIn, 'rounded-full text-ink-500 hover:bg-surface-subtle focus-visible:shadow-focus focus-visible:outline-none disabled:opacity-50']"
          :disabled="sending || disabled || hasText"
          :tabindex="hasText ? -1 : undefined"
          :title="t('Record a voice note', 'Grabar una nota de voz')"
          :aria-label="t('Record a voice note', 'Grabar una nota de voz')"
          @click="toggleRecording"
        >
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
            <rect x="8.5" y="2.5" width="7" height="12" rx="3.5" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" />
          </svg>
        </button>
        <button
          type="button"
          data-cy="thread-send"
          :class="[swap, hasText || !media ? swapIn : swapOut, 'group focus-visible:outline-none']"
          :disabled="sending || !hasText || disabled || overBy > 0"
          :tabindex="hasText || !media ? undefined : -1"
          :aria-label="sending ? t('Sending…', 'Enviando…') : t('Send', 'Enviar')"
          :title="t('Send', 'Enviar')"
          @click="submit"
        >
          <span class="flex h-10 w-10 touch:h-11 touch:w-11 items-center justify-center rounded-full bg-brand text-brand-on group-hover:bg-brand-hover group-focus-visible:shadow-focus group-disabled:opacity-40 group-disabled:group-hover:bg-brand">
            <svg v-if="sending" class="animate-spin" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 1 1-9 9" /></svg>
            <svg v-else class="ml-0.5" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 21.5 12 3.4 3.6l-.01 6.53L16 12 3.39 13.87z" /></svg>
          </span>
        </button>
      </div>
    </div>
    <!-- Under the row, full width, so it never squeezes the box. -->
    <p
      v-if="showCount"
      id="composer-count"
      class="pl-12 text-[12px]"
      :class="overBy > 0 ? 'text-danger-text' : 'text-ink-muted'"
      aria-live="polite"
      data-cy="composer-count"
    >
      <template v-if="overBy > 0">{{ t(`Too long for ${limit.name}: remove ${overBy} characters, or send it in two messages.`, `Demasiado largo para ${limit.name}: quita ${overBy} caracteres o envíalo en dos mensajes.`) }}</template>
      <span class="tabular-nums" :class="overBy > 0 ? 'ml-1' : ''">{{ length }} / {{ limit.max }}</span>
    </p>
  </div>
</template>
