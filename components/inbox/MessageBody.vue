<script setup lang="ts">
// What is inside a message's bubble (InboxMessageRow), a patient's or a
// lead's: the file it carries, its words, and the hour with its ticks after
// the last of them, as WhatsApp does.
const props = defineProps<{
  side: 'left' | 'right'
  /** image | video | audio | document | sticker, when it carries a file. */
  mediaType?: string | null
  /** Signed, or this browser's own copy while it is on its way. */
  mediaUrl?: string | null
  filename?: string | null
  uploading?: boolean
  words: string
  time: string
  /** Our delivery status; none on their messages. */
  status?: string | null
  /** A dry-run automation's: recorded, sent to nobody. */
  testRun?: boolean
  /** The words are a template's name: its text is not stored. */
  template?: boolean
  mediaTest?: string
}>()
defineEmits<{ openImage: [url: string] }>()
const t = useT()
const LABELS: Record<string, [string, string]> = {
  image: ['Photo', 'Foto'],
  sticker: ['Sticker', 'Sticker'],
  video: ['Video', 'Vídeo'],
  audio: ['Voice note', 'Nota de voz'],
  document: ['Document', 'Documento'],
}
// No file to show (missing from storage, or not signed yet): what it was.
const missing = computed(() => {
  const [en, es] = LABELS[props.mediaType ?? ''] ?? ['Attachment', 'Adjunto']
  return `${t(en, es)} · ${props.uploading ? t('Uploading…', 'Subiendo…') : t('Media unavailable', 'Contenido no disponible')}`
})
const statusWords = computed(() => {
  switch (props.status) {
    case 'pending': return t('sending', 'enviando')
    case 'sent': return t('sent', 'enviado')
    case 'delivered': return t('delivered', 'entregado')
    case 'read': return t('read', 'leído')
    case 'failed': return t('failed', 'fallido')
    default: return undefined
  }
})
</script>

<template>
  <template v-if="mediaType">
    <button v-if="mediaUrl && mediaType === 'image'" type="button" class="block rounded-ctl outline-none focus-visible:shadow-focus" :aria-label="t('Open the photo', 'Abrir la foto')" :data-test="mediaTest" @click="$emit('openImage', mediaUrl)">
      <img :src="mediaUrl" :alt="side === 'right' ? t('Image sent', 'Imagen enviada') : t('Image received', 'Imagen recibida')" class="max-h-72 max-w-full rounded-ctl object-contain" />
    </button>
    <img v-else-if="mediaUrl && mediaType === 'sticker'" :src="mediaUrl" :alt="t('Sticker', 'Sticker')" class="h-24 w-24 object-contain" :data-test="mediaTest" />
    <video v-else-if="mediaUrl && mediaType === 'video'" :src="mediaUrl" controls class="max-h-72 max-w-full rounded-ctl" :data-test="mediaTest" />
    <audio v-else-if="mediaUrl && mediaType === 'audio'" :src="mediaUrl" controls class="max-w-full" :data-test="mediaTest" />
    <a v-else-if="mediaUrl" :href="mediaUrl" target="_blank" rel="noopener" class="flex items-center gap-2 text-[13px] underline" :class="side === 'right' ? 'decoration-surface/60' : 'decoration-ink-faint3'" :data-test="mediaTest">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M4 1.5h5.5L12.5 4.5V14.5H4z" /><path d="M9.5 1.5V4.5H12.5" /></svg>
      <span class="min-w-0">{{ filename || t('Open the file', 'Abrir el archivo') }}</span>
    </a>
    <p v-else class="text-[12.5px] italic opacity-70">{{ missing }}</p>
  </template>
  <!-- With words, the hour sits after the last one whenever there is room. A
  file without any has nothing to attach it to, and it goes under it. -->
  <component :is="words ? 'p' : 'div'" class="whitespace-pre-wrap" :class="[mediaType && 'mt-1', !words && 'text-right']"><span :class="template && 'italic opacity-80'" :data-test="template ? 'lead-template-message' : undefined">{{ words }}</span><span class="ml-2 inline-flex translate-y-[2px] items-center gap-1 whitespace-nowrap text-[11px]" :class="testRun ? 'text-warning-text' : side === 'right' ? 'text-surface/70' : 'text-ink-muted'"><span v-if="testRun">{{ t('Test run · not sent', 'Prueba · no enviado') }} · {{ time }}</span><span v-else-if="status === 'failed'" data-cy="message-failed">{{ t('Not sent', 'No enviado') }}</span><span v-else>{{ time }}</span><InboxMessageStatus v-if="status && !testRun" :status="status" ink :title="statusWords" :aria-label="statusWords" data-test="lead-message-status" /></span></component>
</template>
