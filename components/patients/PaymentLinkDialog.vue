<script setup lang="ts">
// "Send payment link", beside Cobrar: which receipt, the WhatsApp already
// written as the patient will read it, and the link on its own to paste
// anywhere else. The server writes the message and works out the amount
// (server/utils/paymentLinkWhatsApp.ts); where it cannot go by WhatsApp it
// says why, and the link can still be copied.
import { formatMoney } from '~/utils/money'
import type { OwedReceiptLine } from '~/utils/owing'
import type { PaymentLinkBlocker } from '~/utils/paymentLinkMessage'

const props = defineProps<{ receipts: OwedReceiptLine[]; formatDate: (at: string) => string }>()
const emit = defineEmits<{ close: []; sent: []; copied: [] }>()
const t = useT()

const receiptId = ref(props.receipts[0]?.id)
const options = computed(() => props.receipts.map((r) => ({ value: r.id, label: `${r.number} · ${props.formatDate(r.at)}`, end: formatMoney(r.leftCents), cy: 'payment-link-receipt' })))

const prepared = ref<{ link: string; blocker: PaymentLinkBlocker | null; text: string | null } | null>(null)
const loadError = ref('')
const actionError = ref('')
const sending = ref(false)

async function prepare() {
  const id = receiptId.value
  if (!id) return
  prepared.value = null
  loadError.value = ''
  actionError.value = ''
  try {
    const res = await useStaffFetch<{ link: string; blocker: PaymentLinkBlocker | null; text: string | null }>(`/api/invoices/${id}/payment-link`, { method: 'POST' })
    // Another receipt was chosen while this one was on its way.
    if (id === receiptId.value) prepared.value = res
  } catch (err) {
    if (id === receiptId.value) loadError.value = withServerDetail(t('The payment link could not be created.', 'No se pudo crear el enlace de pago.'), err, t('Detail:', 'Detalle:'))
  }
}
watch(receiptId, prepare, { immediate: true })

const BLOCKERS = computed<Record<PaymentLinkBlocker, string>>(() => ({
  not_connected: t('WhatsApp is not connected. You can copy the link.', 'WhatsApp no está conectado. Puedes copiar el enlace.'),
  no_template: t('WhatsApp has not approved the payment link message yet. You can copy the link.', 'WhatsApp todavía no ha aprobado el mensaje del enlace de pago. Puedes copiar el enlace.'),
  unreachable: t('WhatsApp is not answering right now. You can copy the link.', 'WhatsApp no responde ahora mismo. Puedes copiar el enlace.'),
  minor: t('This patient is under age, so nothing is sent to them. You can copy the link.', 'Este paciente es menor, así que no se le envía nada. Puedes copiar el enlace.'),
  no_phone: t('This patient has no phone number. You can copy the link.', 'Este paciente no tiene teléfono. Puedes copiar el enlace.'),
  bad_phone: t('This patient’s phone number is not valid. You can copy the link.', 'El teléfono de este paciente no es válido. Puedes copiar el enlace.'),
}))
const toSettings = computed(() => (prepared.value?.blocker === 'no_template' ? '/settings/messages?open=payment_link' : prepared.value?.blocker === 'not_connected' ? '/settings/integrations' : null))

async function copy() {
  if (!prepared.value) return
  actionError.value = ''
  try {
    await navigator.clipboard.writeText(prepared.value.link)
    emit('copied')
  } catch {
    actionError.value = t('The link could not be copied. Try again.', 'No se pudo copiar el enlace. Inténtalo de nuevo.')
  }
}
async function send() {
  if (!prepared.value?.text || sending.value) return
  sending.value = true
  actionError.value = ''
  try {
    await useStaffFetch(`/api/invoices/${receiptId.value}/send-payment-link`, { method: 'POST' })
    emit('sent')
  } catch (err) {
    actionError.value = withServerDetail(t('The message was not sent.', 'El mensaje no se ha enviado.'), err, t('Detail:', 'Detalle:'))
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <UiModal :title="t('Send payment link', 'Enviar enlace de pago')" cy="payment-link-dialog" :busy="sending" @close="emit('close')">
    <div class="flex flex-col gap-5">
      <div>
        <p class="pb-1.5 text-[13px] text-ink-muted">{{ t('Receipt', 'Recibo') }}</p>
        <UiRadioRows v-model="receiptId" :options="options" :label="t('Receipt', 'Recibo')" :disabled="sending" />
      </div>

      <div aria-live="polite">
        <p v-if="loadError" class="text-[13px] text-danger-text" data-cy="payment-link-error">
          {{ loadError }}
          <UiBtn variant="link" tone="inherit" @click="prepare">{{ t('Try again', 'Reintentar') }}</UiBtn>
        </p>
        <template v-else-if="!prepared">
          <UiSkeleton class="h-[96px] w-full rounded-ctl" data-cy="payment-link-loading" />
        </template>
        <template v-else-if="prepared.text">
          <p class="pb-1.5 text-[13px] text-ink-muted">{{ t('WhatsApp message', 'Mensaje de WhatsApp') }}</p>
          <p class="whitespace-pre-line rounded-ctl border border-line px-3 py-2.5 text-[13px] leading-relaxed text-ink-900 [overflow-wrap:anywhere]" data-cy="payment-link-message">{{ prepared.text }}</p>
        </template>
        <p v-else-if="prepared.blocker" class="text-[13px] leading-relaxed text-ink-700" data-cy="payment-link-blocked">
          {{ BLOCKERS[prepared.blocker] }}
          <NuxtLink v-if="toSettings" :to="toSettings" class="text-ink-900 underline">{{ t('Open settings', 'Abrir ajustes') }}</NuxtLink>
        </p>
      </div>
      <p v-if="actionError" class="text-[13px] text-danger-text" role="alert" data-cy="payment-link-action-error">{{ actionError }}</p>
    </div>

    <template #footer>
      <UiBtn :variant="prepared && !prepared.text ? 'primary' : 'ghost'" :class="prepared && !prepared.text ? 'order-last' : 'mr-auto'" :disabled="!prepared || sending" data-cy="payment-link-copy" @click="copy">{{ t('Copy link', 'Copiar enlace') }}</UiBtn>
      <UiBtn :disabled="sending" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn v-if="!prepared || prepared.text" variant="primary" :loading="sending" :disabled="!prepared" data-cy="payment-link-send" @click="send">{{ t('Send', 'Enviar') }}</UiBtn>
    </template>
  </UiModal>
</template>
