<script setup lang="ts">
import type { InboxOutgoingFile } from '../../utils/inboxMessageActions'

// The open conversation, as a place to leave a file: one dropped anywhere on
// it, pasted into it or chosen from the + is seen first, with room for a
// comment, and goes when Send says so. It used to be sent the moment it was
// picked, so the wrong photo was already on the patient's phone. A sound has
// nothing to look at, and goes straight.
const props = defineProps<{
  /** Whose conversation: a file waiting for one person never goes to the next. */
  conversation: string
  name: string
  /** Files can go here at all: the channel takes them and the window is open. */
  enabled: boolean
}>()
const emit = defineEmits<{ send: [file: InboxOutgoingFile]; error: [message: string] }>()
const t = useT()
const MAX_BYTES = 16 * 1024 * 1024

const kindOf = (f: File): InboxOutgoingFile['kind'] => (f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'document')
const waiting = ref<{ file: File; kind: InboxOutgoingFile['kind']; url: string } | null>(null)
const caption = ref('')
const captionEl = ref<HTMLInputElement>()
function discard() {
  if (waiting.value) URL.revokeObjectURL(waiting.value.url)
  waiting.value = null
  caption.value = ''
}
watch(() => props.conversation, discard)
onBeforeUnmount(discard)

function take(file: File) {
  if (!props.enabled) return
  if (file.size > MAX_BYTES) return emit('error', t('File is too large (max 16 MB).', 'El archivo es demasiado grande (máx. 16 MB).'))
  const kind = kindOf(file)
  if (kind === 'audio') return void deliver(file, kind)
  discard()
  waiting.value = { file, kind, url: URL.createObjectURL(file) }
  nextTick(() => captionEl.value?.focus())
}
function sendWaiting() {
  const w = waiting.value
  if (!w) return
  const words = caption.value.trim()
  discard()
  void deliver(w.file, w.kind, words)
}
async function deliver(file: File, kind: InboxOutgoingFile['kind'], words = '') {
  const to = props.conversation
  try {
    let blob: Blob = file
    let mimeType = file.type
    let filename = file.name
    if (kind === 'image') {
      ;({ blob, mimeType } = await normalizeImageForWhatsApp(file))
      filename = file.name.replace(/\.\w+$/, '.jpg')
    }
    const base64 = await blobToBase64(blob)
    if (to !== props.conversation) return emit('error', t('The file was not sent: you had moved to another conversation.', 'El archivo no se ha enviado: habías pasado a otra conversación.'))
    emit('send', { base64, mimeType, filename, kind, caption: words || undefined, url: URL.createObjectURL(blob) })
  } catch (e) {
    // A file the browser cannot read (moved, on a disconnected drive, a cloud placeholder).
    emit('error', kind === 'image' ? (e as Error)?.message || t('Could not process this image.', 'No se pudo procesar esta imagen.') : t("Couldn't read this file. Try choosing it again.", 'No se ha podido leer este archivo. Vuelve a elegirlo.'))
  }
}
defineExpose({ take })

// Dragged from the desktop. Every element under the mouse says it has been
// entered and left, so they are counted.
const over = ref(0)
const carriesFiles = (e: DragEvent) => props.enabled && !!e.dataTransfer?.types.includes('Files')
function onEnter(e: DragEvent) {
  if (carriesFiles(e)) over.value++
}
function onLeave(e: DragEvent) {
  if (carriesFiles(e)) over.value = Math.max(0, over.value - 1)
}
function onOver(e: DragEvent) {
  if (carriesFiles(e)) e.preventDefault()
}
function takeFrom(files: FileList) {
  if (files.length > 1) emit('error', t('Files go one at a time: this is the first one.', 'Los archivos van de uno en uno: este es el primero.'))
  take(files[0]!)
}
function onDrop(e: DragEvent) {
  over.value = 0
  if (!carriesFiles(e) || !e.dataTransfer?.files.length) return
  e.preventDefault()
  takeFrom(e.dataTransfer.files)
}
function onPaste(e: ClipboardEvent) {
  const data = e.clipboardData
  // Words copied from a document carry a picture of themselves too: the words win.
  if (!props.enabled || waiting.value || !data?.files.length || data.getData('text/plain')) return
  e.preventDefault()
  takeFrom(data.files)
}
const size = computed(() => {
  const bytes = waiting.value?.file.size ?? 0
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
})
</script>

<template>
  <div class="relative flex min-h-0 flex-1 flex-col" @dragenter="onEnter" @dragleave="onLeave" @dragover="onOver" @drop="onDrop" @paste="onPaste">
    <slot />
    <div v-if="over" class="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center gap-1 rounded-[16px] border-2 border-dashed border-line-controlHover bg-surface/95 text-center" data-cy="thread-drop">
      <p class="text-[15px] font-medium text-ink-900">{{ t(`Drop it to send it to ${name}`, `Suelta para enviárselo a ${name}`) }}</p>
      <p class="text-[13px] text-ink-muted">{{ t('You will see it before it goes', 'Lo verás antes de que salga') }}</p>
    </div>
    <div v-if="waiting" role="dialog" :aria-label="t('Send a file', 'Enviar un archivo')" class="absolute inset-0 z-20 flex flex-col bg-surface" data-cy="file-preview" @keydown.esc.stop="discard">
      <div class="flex shrink-0 items-center gap-1 px-3 py-2">
        <UiIconBtn icon="close" size="md" :label="t('Discard', 'Descartar')" data-cy="file-preview-discard" @click="discard" />
        <p class="min-w-0 flex-1 truncate text-[14px] text-ink-900">{{ t(`To ${name}`, `Para ${name}`) }}</p>
      </div>
      <div class="flex min-h-0 flex-1 items-center justify-center bg-surface-subtle p-6">
        <img v-if="waiting.kind === 'image'" :src="waiting.url" alt="" class="max-h-full max-w-full rounded-[12px] object-contain" />
        <video v-else-if="waiting.kind === 'video'" :src="waiting.url" controls class="max-h-full max-w-full rounded-[12px]" />
        <div v-else class="flex flex-col items-center gap-2 text-center">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linejoin="round" class="text-ink-500" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" /></svg>
          <p class="text-[14px] text-ink-900 [overflow-wrap:anywhere]">{{ waiting.file.name }}</p>
          <p class="text-[12.5px] text-ink-muted">{{ size }}</p>
        </div>
      </div>
      <form class="flex shrink-0 items-center gap-2 px-5 py-4" @submit.prevent="sendWaiting">
        <!-- ui-primitives-ok: the message box's own shape, round like it -->
        <input ref="captionEl" v-model="caption" type="text" maxlength="1000" class="h-11 min-w-0 flex-1 rounded-full border border-line-control bg-surface px-4 text-[14px] text-ink-900 placeholder:text-ink-muted focus:border-ink-500 focus:outline-none" :aria-label="t('Comment', 'Comentario')" :placeholder="t('Add a comment', 'Añade un comentario')" data-cy="file-preview-caption" />
        <button type="submit" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-brand-on outline-none hover:bg-brand-hover focus-visible:shadow-focus" :aria-label="t('Send', 'Enviar')" :title="t('Send', 'Enviar')" data-cy="file-preview-send">
          <svg class="ml-0.5" width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 21.5 12 3.4 3.6l-.01 6.53L16 12 3.39 13.87z" /></svg>
        </button>
      </form>
    </div>
  </div>
</template>
