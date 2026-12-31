<script setup lang="ts">
// A receipt, a factura or their list of visits, as a PDF: by email or
// WhatsApp. A text message carries no files, so it is not offered.
import type { SendChannel } from '../../utils/sendRoutes'

const props = defineProps<{ patientId: string; kind: 'invoice' | 'factura' | 'history'; id?: string; title: string; /** Addressed to a child's guardian: it is emailed to them, and a child is not sent a WhatsApp. */ emailOnly?: boolean }>()
const emit = defineEmits<{ close: []; sent: [SendChannel] }>()
const t = useT()
const { showToast } = useToast()

// WhatsApp needs a template of the clinic's to carry the PDF; the history has
// one of its own, which its route answers for.
const whatsapp = props.kind === 'history' ? null : useInvoiceWhatsApp(() => props.patientId)
const blocked = computed(() => {
  if (!whatsapp || whatsapp.canSend.value) return undefined
  return { whatsapp: whatsapp.reason.value }
})
const needs = computed(() => (props.kind === 'history' ? { email: null, whatsapp: null } : { email: 'billing_access' as const, whatsapp: 'billing_access' as const }))

async function send(channel: SendChannel) {
  const base = props.kind === 'history' ? `/api/patients/${props.patientId}/appointment-history` : `/api/${props.kind === 'factura' ? 'facturas' : 'invoices'}/${props.id}`
  await useStaffFetch(`${base}/${channel === 'whatsapp' ? 'send-whatsapp' : 'send'}`, { method: 'POST' })
}
function done(channel: SendChannel) {
  showToast(sentByChannel(channel, t))
  emit('sent', channel)
  emit('close')
}
</script>

<template>
  <SendDialog :patient-id="patientId" :title="title" :only="emailOnly ? ['email'] : ['email', 'whatsapp']" purpose="document" :needs="needs" :blocked="blocked" :send="send" @sent="done" @close="emit('close')">
    <template #after>
      <p class="text-[13px] text-ink-muted">{{ t('It goes with the PDF attached.', 'Va con el PDF adjunto.') }}</p>
      <p v-if="whatsapp?.needsSetup.value" class="text-[13px] text-ink-muted" data-cy="send-whatsapp-setup">
        <NuxtLink to="/settings/messages?open=invoice" class="text-ink-900 underline">{{ t('Open WhatsApp settings', 'Abrir ajustes de WhatsApp') }}</NuxtLink>
      </p>
    </template>
  </SendDialog>
</template>
