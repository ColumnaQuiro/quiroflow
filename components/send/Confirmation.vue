<script setup lang="ts">
// "Send confirmation" on a visit still to come, from the patient's record.
// WhatsApp keeps its template, filled in with the visit's day and time; by
// text and email it is the clinic's own confirmation, sent by the server.
import type { SendChannel } from '../../utils/sendRoutes'

const props = defineProps<{
  patientId: string
  appointmentId: string
  firstName?: string | null
  language?: string | null
  templateName?: string
  autofill?: Record<string, string>
}>()
const emit = defineEmits<{ close: [] }>()
const t = useT()
const { showToast } = useToast()

const words = ref<{ sms: string; email: string } | null>(null)
onMounted(async () => {
  words.value = await useStaffFetch<{ sms: string; email: string }>(`/api/appointments/${props.appointmentId}/confirmation-words`).catch(() => null)
})
const form = ref<{ send: () => Promise<void> } | null>(null)
const ready = ref(false)
async function send(channel: SendChannel) {
  if (channel === 'whatsapp') return form.value?.send()
  await useStaffFetch('/api/appointments/send-confirmation', { method: 'POST', body: { appointmentId: props.appointmentId, channel, again: true } })
}
function done(channel: SendChannel) {
  showToast(sentByChannel(channel, t))
  emit('close')
}
</script>

<template>
  <SendDialog
    :patient-id="patientId"
    :title="firstName ? t(`Send the confirmation to ${firstName}`, `Enviar la confirmación a ${firstName}`) : t('Send the confirmation', 'Enviar la confirmación')"
    purpose="confirmation"
    :needs="{ whatsapp: 'recalls_access', sms: null, email: null }"
    :messages="words"
    :ready="ready"
    :send="send"
    @sent="done"
    @close="emit('close')"
  >
    <template #whatsapp>
      <WhatsAppTemplateForm
        ref="form"
        v-model:ready="ready"
        :patient-id="patientId"
        :patient-first-name="firstName ?? undefined"
        :patient-preferred-language="language ?? undefined"
        :appointment-id="appointmentId"
        :default-template-name="templateName"
        :autofill="autofill"
        :allow-template-override="false"
      />
    </template>
  </SendDialog>
</template>
