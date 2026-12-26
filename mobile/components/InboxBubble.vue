<script setup lang="ts">
import type { InboxQuote } from '../../utils/inboxMessageActions'
import type { InboxThreadMessage } from '~/utils/inboxThread'

// One message of the open conversation, as WhatsApp draws it: ours on a light
// tint at the right, theirs white at the left, the hour and the ticks after
// the last word. The same bubble is drawn in the thread and, held down, over
// the blurred screen (InboxMessageFocus).
const props = defineProps<{
  message: InboxThreadMessage
  /** Its photo, audio or file, signed. */
  mediaUrl?: string | null
  quote?: InboxQuote | null
}>()
const emit = defineEmits<{ 'open-image': [url: string]; 'open-quote': [] }>()
const t = useT()
const ours = computed(() => props.message.direction === 'outbound')
const failed = computed(() => props.message.status === 'failed')
// Distinct from the list's preview: empty for a photo with no caption, which
// has nothing to carry the hour inline.
const text = computed(() => {
  const m = props.message
  if (!m.media_type && m.template_name) return m.body_preview ?? `${t('Template', 'Plantilla')}: ${m.template_name}`
  return m.body_preview ?? ''
})
const time = computed(() => new Date(props.message.created_at).toLocaleTimeString(regionalLocale(t('en-GB', 'es-ES')), { ...clockHourOptions(), minute: '2-digit' }))
// Who wrote it, when it was not simply one of us or them.
const by = computed(() => {
  const m = props.message
  if (m.sent_by_ai) return { cy: 'message-ai', text: t('Receptionist', 'Recepcionista') }
  if (m.origin === 'business_app' || m.origin === 'auto_reply') return { cy: 'message-business-app', text: m.channel === 'instagram' ? t('From Instagram', 'Desde Instagram') : t('From the phone', 'Desde el móvil') }
  if (m.sent_by_name) return { cy: 'message-family', text: t(`Sent by ${m.sent_by_name}`, `Enviado por ${m.sent_by_name}`) }
  return null
})
</script>

<template>
  <div
    class="min-w-0 rounded-[14px] border px-[11px] py-[7px] text-[14.5px] leading-5 text-ink-900 [overflow-wrap:anywhere]"
    :class="ours ? 'border-brand-tintBorder/60 bg-brand-tint' : 'border-line bg-surface'"
  >
    <p v-if="by" class="text-[12px] leading-[17px] text-ink-600" :data-testid="by.cy">{{ by.text }}</p>
    <button v-if="quote" type="button" class="mb-[5px] mt-0.5 block w-full rounded-[9px] bg-ink-900/[.055] px-[9px] py-1.5 text-left text-[13px] leading-[18px] text-ink-700" data-cy="message-quote" @click.stop="emit('open-quote')">
      <span class="block font-medium text-ink-900">{{ quote.author }}</span>
      <span class="line-clamp-2">{{ quote.text }}</span>
    </button>
    <template v-if="message.media_type">
      <img v-if="mediaUrl && message.media_type === 'image'" :src="mediaUrl" alt="" class="-mx-1 max-w-[calc(100%+8px)] rounded-[10px]" @click.stop="emit('open-image', mediaUrl)" />
      <video v-else-if="mediaUrl && message.media_type === 'video'" :src="mediaUrl" controls playsinline class="-mx-1 max-w-[calc(100%+8px)] rounded-[10px]" />
      <audio v-else-if="mediaUrl && message.media_type === 'audio'" :src="mediaUrl" controls class="max-w-full" />
      <a v-else-if="mediaUrl && message.media_type === 'document'" :href="mediaUrl" target="_blank" class="flex items-center gap-2 text-[14px] text-ink-900 underline decoration-line-controlHover underline-offset-[3px]">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M4 1.5h5.5L12.5 4.5V14.5H4zM9.5 1.5V4.5H12.5" /></svg>
        <span class="min-w-0">{{ message.media_filename ?? t('Document', 'Documento') }}</span>
      </a>
      <img v-else-if="mediaUrl && message.media_type === 'sticker'" :src="mediaUrl" alt="" class="h-24 w-24" />
      <p v-else class="text-[13px] text-ink-muted">{{ message.pending ? t('Uploading…', 'Subiendo…') : t('Media unavailable', 'Contenido no disponible') }}</p>
    </template>
    <!-- The hour goes on the last line of text whenever it fits. Without text
         it has a line of its own under the photo or the voice note. -->
    <span v-if="text" class="whitespace-pre-wrap">{{ text }}</span>
    <span class="items-center gap-1 whitespace-nowrap text-[11px] leading-4" :class="[text ? 'ml-2 inline-flex translate-y-[2px]' : 'mt-1 flex justify-end', failed ? 'text-danger-text' : 'text-ink-500']">
      {{ failed ? t('Not sent', 'No enviado') : time }}
      <InboxMessageStatus v-if="ours && !failed" :status="message.status" light />
    </span>
  </div>
</template>
