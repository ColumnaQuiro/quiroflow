<script setup lang="ts">
// "Send payment link", beside Cobrar: which receipt, how it goes, the message
// already written as the patient will read it, and the link on its own to
// paste anywhere else. The server writes the messages and works out the amount
// (server/utils/paymentLinkWhatsApp.ts); where WhatsApp cannot carry it, it
// says why.
import { formatMoney } from '~/utils/money'
import type { OwedReceiptLine } from '~/utils/owing'
import type { PaymentLinkBlocker } from '~/utils/paymentLinkMessage'
import type { SendChannel } from '~/utils/sendRoutes'

const props = defineProps<{ receipts: OwedReceiptLine[]; formatDate: (at: string) => string }>()
const emit = defineEmits<{ close: []; sent: [SendChannel]; copied: [] }>()
const t = useT()

const receiptId = ref(props.receipts[0]?.id)
const options = computed(() => props.receipts.map((r) => ({ value: r.id, label: `${r.number} · ${props.formatDate(r.at)}`, end: formatMoney(r.leftCents), cy: 'payment-link-receipt' })))

interface Prepared { link: string; blocker: PaymentLinkBlocker | null; text: string | null; patientId: string | null; sms: string; email: { subject: string; text: string } }
const prepared = ref<Prepared | null>(null)
const patientId = ref<string | null>(null)
const loadError = ref('')

async function prepare() {
  const id = receiptId.value
  if (!id) return
  prepared.value = null
  loadError.value = ''
  try {
    const res = await useStaffFetch<Prepared>(`/api/invoices/${id}/payment-link`, { method: 'POST' })
    // Another receipt was chosen while this one was on its way.
    if (id !== receiptId.value) return
    prepared.value = res
    patientId.value = res.patientId
  } catch (err) {
    if (id === receiptId.value) loadError.value = withServerDetail(t('The payment link could not be created.', 'No se pudo crear el enlace de pago.'), err, t('Detail:', 'Detalle:'))
  }
}
watch(receiptId, prepare, { immediate: true })

const messages = computed(() => (prepared.value ? { sms: prepared.value.sms, email: prepared.value.email.text, whatsapp: prepared.value.text ?? undefined } : null))
// The ones about the clinic's WhatsApp; a missing phone or a minor is already said by the row itself.
const blocked = computed(() => {
  switch (prepared.value?.blocker) {
    case 'no_template':
      return { whatsapp: t('WhatsApp has not approved the payment link message yet', 'WhatsApp todavía no ha aprobado el mensaje del enlace de pago') }
    case 'unreachable':
      return { whatsapp: t('WhatsApp is not answering right now', 'WhatsApp no responde ahora mismo') }
    case 'bad_phone':
      return { whatsapp: t('Their phone number is not valid', 'Su teléfono no es válido') }
    case 'not_connected':
      return { whatsapp: t('WhatsApp is not connected', 'WhatsApp no está conectado') }
    default:
      return undefined
  }
})
const send = (channel: SendChannel) => useStaffFetch(`/api/invoices/${receiptId.value}/send-payment-link`, { method: 'POST', body: { channel } })
</script>

<template>
  <SendDialog
    :patient-id="patientId"
    :title="t('Send payment link', 'Enviar enlace de pago')"
    :needs="{ sms: 'billing_access', whatsapp: 'billing_access', email: 'billing_access' }"
    :messages="messages"
    :link="prepared?.link"
    :blocked="blocked"
    :send="send"
    cy="payment-link-dialog"
    @sent="(channel) => emit('sent', channel)"
    @copied="emit('copied')"
    @close="emit('close')"
  >
    <template #before>
      <div>
        <p class="pb-1.5 text-[13px] text-ink-muted">{{ t('Receipt', 'Recibo') }}</p>
        <UiRadioRows v-model="receiptId" :options="options" :label="t('Receipt', 'Recibo')" />
      </div>
      <p v-if="loadError" role="alert" class="text-[13px] text-danger-text" data-cy="payment-link-error">
        {{ loadError }}
        <UiBtn variant="link" tone="inherit" @click="prepare">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </p>
    </template>
    <template v-if="prepared?.blocker === 'no_template'" #after>
      <NuxtLink to="/settings/messages?open=payment_link" class="text-[13px] text-ink-900 underline">{{ t('Open WhatsApp settings', 'Abrir ajustes de WhatsApp') }}</NuxtLink>
    </template>
  </SendDialog>
</template>
