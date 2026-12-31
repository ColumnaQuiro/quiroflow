<script setup lang="ts">
// The payment link, as one of the ways to pay in Cobrar (ChargeSheet): where
// it goes, the message as the patient will read it, and the link on its own to
// paste anywhere else. The sheet's footer sends it, through what is exposed
// here. The server writes the messages and works out the amount
// (server/utils/paymentLinkWhatsApp.ts); where WhatsApp cannot carry it, it
// says why.
import type { PaymentLinkBlocker } from '~/utils/paymentLinkMessage'
import { sendBlockerText, sendChannelName, type SendChannel, type SendRoutes } from '~/utils/sendRoutes'

const props = defineProps<{ receiptId: string; patientId: string }>()
const emit = defineEmits<{ sent: [SendChannel] }>()
const t = useT()
const { can } = usePermission()
const { showToast } = useToast()

interface Prepared { link: string; blocker: PaymentLinkBlocker | null; text: string | null; patientId: string | null; sms: string; email: { subject: string; text: string } }
const prepared = ref<Prepared | null>(null)
const error = ref('')
const loadError = ref('')

async function prepare() {
  const id = props.receiptId
  prepared.value = null
  loadError.value = ''
  if (!id) return
  try {
    const res = await useStaffFetch<Prepared>(`/api/invoices/${id}/payment-link`, { method: 'POST' })
    // Another receipt was chosen while this one was on its way.
    if (id === props.receiptId) prepared.value = res
  } catch (err) {
    if (id === props.receiptId) loadError.value = withServerDetail(t('The payment link could not be created.', 'No se pudo crear el enlace de pago.'), err, t('Detail:', 'Detalle:'))
  }
}
watch(() => props.receiptId, prepare, { immediate: true })

// The ones about the clinic's WhatsApp; a missing phone or a minor is already said by the row itself.
const whatsappBlocked = computed(() => {
  switch (prepared.value?.blocker) {
    case 'no_template':
      return t('WhatsApp has not approved the payment link message yet', 'WhatsApp todavía no ha aprobado el mensaje del enlace de pago')
    case 'unreachable':
      return t('WhatsApp is not answering right now', 'WhatsApp no responde ahora mismo')
    case 'bad_phone':
      return t('Their phone number is not valid', 'Su teléfono no es válido')
    case 'not_connected':
      return t('WhatsApp is not connected', 'WhatsApp no está conectado')
    default:
      return ''
  }
})

const { answer, failed, load } = useSendRoutes(() => props.patientId)
const sendable = computed<SendRoutes | null>(() => (answer.value ? sendableRoutes(answer.value, ['sms', 'whatsapp', 'email'], () => can('billing_access')) : null))
const options = computed(() =>
  (sendable.value?.routes ?? [])
    .map((r) => {
      const blocked = r.channel === 'whatsapp' ? whatsappBlocked.value : ''
      return { value: r.channel, label: sendChannelName(r.channel, t), end: r.to ?? undefined, disabled: !!r.blocker || !!blocked, note: r.blocker ? sendBlockerText(r.blocker, t) : blocked || undefined, cy: `send-channel-${r.channel}` }
    })
    .sort((a, b) => Number(a.disabled) - Number(b.disabled)),
)
const nowhere = computed(() => !!sendable.value && options.value.every((o) => o.disabled))
// Theirs, until somebody chooses; and never one that stopped working.
const channel = ref<SendChannel>()
watch(options, (list) => {
  if (channel.value && list.some((o) => o.value === channel.value && !o.disabled)) return
  channel.value = list.find((o) => !o.disabled)?.value as SendChannel | undefined
}, { immediate: true })
const message = computed(() => {
  const p = prepared.value
  if (!p || !channel.value) return null
  return channel.value === 'sms' ? p.sms : channel.value === 'email' ? p.email.text : p.text
})

const busy = ref(false)
const canSend = computed(() => !!channel.value && !!message.value && !busy.value)
watch(channel, () => (error.value = ''))
async function send() {
  const chosen = channel.value
  if (!chosen || !canSend.value) return
  busy.value = true
  error.value = ''
  try {
    await useStaffFetch(`/api/invoices/${props.receiptId}/send-payment-link`, { method: 'POST', body: { channel: chosen } })
    emit('sent', chosen)
  } catch (err: any) {
    error.value = err?.sendMessage ?? withServerDetail(t('The message was not sent.', 'El mensaje no se ha enviado.'), err, t('Detail:', 'Detalle:'))
  } finally {
    busy.value = false
  }
}
const link = computed(() => prepared.value?.link ?? null)
async function copy() {
  if (!link.value) return
  try {
    await navigator.clipboard.writeText(link.value)
    showToast(t('Link copied', 'Enlace copiado'))
  } catch {
    error.value = t('The link could not be copied. Try again.', 'No se pudo copiar el enlace. Inténtalo de nuevo.')
  }
}
defineExpose({ send, copy, canSend, busy, link, nowhere })
</script>

<template>
  <div class="flex flex-col gap-3 pt-3" data-cy="payment-link">
    <p v-if="loadError" role="alert" class="text-[13px] text-danger-text" data-cy="payment-link-error">
      {{ loadError }}
      <UiBtn variant="link" tone="inherit" @click="prepare">{{ t('Try again', 'Reintentar') }}</UiBtn>
    </p>
    <p v-if="failed" class="text-[13px] text-danger-text" data-cy="send-routes-failed">
      {{ t('How to reach them could not be read.', 'No se ha podido leer cómo escribirle.') }}
      <UiBtn variant="link" tone="inherit" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
    </p>
    <UiSkeleton v-else-if="!sendable" class="h-[84px] w-full rounded-ctl" data-cy="send-loading" />
    <template v-else>
      <UiRadioRows :model-value="channel" :options="options" :label="t('How to send it', 'Cómo enviarlo')" :disabled="busy" data-cy="send-channels" @update:model-value="channel = $event as SendChannel" />
      <p v-if="nowhere" class="text-[13px] leading-relaxed text-ink-700" data-cy="send-nowhere">{{ t('It cannot be sent from here. You can copy the link.', 'No se puede enviar desde aquí. Puedes copiar el enlace.') }}</p>
    </template>
    <div v-if="channel && !loadError">
      <p class="pb-1.5 text-[13px] text-ink-muted">{{ t('Message', 'Mensaje') }}</p>
      <p v-if="message" class="whitespace-pre-line rounded-ctl border border-line px-3 py-2.5 text-[13px] leading-relaxed text-ink-900 [overflow-wrap:anywhere]" data-cy="send-message">{{ message }}</p>
      <UiSkeleton v-else class="h-[96px] w-full rounded-ctl" />
    </div>
    <NuxtLink v-if="prepared?.blocker === 'no_template'" to="/settings/messages?open=payment_link" class="text-[13px] text-ink-900 underline">{{ t('Open WhatsApp settings', 'Abrir ajustes de WhatsApp') }}</NuxtLink>
    <p v-if="error" role="alert" class="text-[13px] text-danger-text" data-cy="send-error">{{ error }}</p>
  </div>
</template>
