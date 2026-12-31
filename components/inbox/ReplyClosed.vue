<script setup lang="ts">
// In the message box's place when no free reply is possible: why, and the way
// to write anyway (an approved template) where the channel has one.
//
// WhatsApp refuses free text more than 24h after their last message. Said
// here rather than discovered on send, because the alternative is someone
// writing a careful reply and losing it to a 400.
defineProps<{
  name: string
  channel: string
  /** What the channel is called ("WhatsApp"). */
  channelLabel: string
  /** They have never written: not a window that shut. */
  isNew?: boolean
  template: boolean
  /** Why this person cannot be written to at all on this channel. */
  blocked?: string | null
  buttonTest?: string
}>()
defineEmits<{ template: [] }>()
const t = useT()
</script>

<template>
  <div class="flex flex-col gap-2.5">
    <p class="flex items-start gap-2 text-[12.5px] leading-snug text-ink-500">
      <svg width="15" height="15" viewBox="0 0 16 16" class="mt-px shrink-0 text-ink-900" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      <span v-if="blocked" data-cy="thread-blocked">{{ blocked }}</span>
      <span v-else-if="isNew">{{ t(`${name} hasn't written to you on WhatsApp yet, so the first message has to be an approved template.`, `${name} aún no te ha escrito por WhatsApp, así que el primer mensaje tiene que ser una plantilla aprobada.`) }}</span>
      <!-- Instagram has no template escape hatch: outside the window there is
      nothing to send, only a wait. Saying "send a template instead" and
      showing the button sends staff looking for one that cannot exist. -->
      <span v-else-if="channel === 'instagram' || channel === 'messenger'">{{ t(`${name} hasn't written on ${channelLabel} in the last 24 hours. ${channelLabel} doesn't allow a reply until they write again.`, `${name} no ha escrito por ${channelLabel} en las últimas 24 horas. ${channelLabel} no permite responder hasta que vuelva a escribir.`) }}</span>
      <span v-else>{{ t(`${name} hasn't written on WhatsApp in the last 24 hours, so WhatsApp only accepts an approved template.`, `${name} no ha escrito por WhatsApp en las últimas 24 horas, así que WhatsApp solo admite una plantilla aprobada.`) }}</span>
    </p>
    <div v-if="template" class="flex items-center gap-2 rounded-[12px] border border-line-control py-2 pl-3.5 pr-2">
      <span class="min-w-0 flex-1 text-[13.5px] text-ink-muted">{{ t('Choose a template to pick the conversation up again', 'Elige una plantilla para retomar la conversación') }}</span>
      <UiBtn variant="primary" size="sm" data-cy="thread-send-template" :data-test="buttonTest" @click="$emit('template')">{{ t('Send template', 'Enviar plantilla') }}</UiBtn>
    </div>
  </div>
</template>
