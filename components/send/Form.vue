<script setup lang="ts">
// A form to fill in, as a link: from the record's Docs tab and from the
// visit's window (what is still pending with this patient).
import { formToFillMessage, formToFillSms } from '../../utils/formToFillMessage'
import type { SendChannel } from '../../utils/sendRoutes'

const props = defineProps<{
  patientId: string
  firstName?: string | null
  clinicName: string
  doc: { id: string; title: string; language: string | null; public_token: string }
  /** For WhatsApp on this computer, when the clinic's own cannot send it. */
  phoneDigits?: string | null
}>()
const emit = defineEmits<{ close: []; sent: [SendChannel] }>()
const slots = defineSlots<{ after?: () => unknown }>()
const t = useT()
const { showToast } = useToast()

// In the app the origin is the WebView's own, which opens nowhere else.
const site = (useRuntimeConfig().public as { apiBase?: string }).apiBase || window.location.origin
const link = computed(() => `${site}/doc/${props.doc.public_token}`)
const message = computed(() => formToFillMessage(props.doc, props.firstName ?? null, link.value))
const messages = computed(() => ({ sms: formToFillSms(props.clinicName, link.value), whatsapp: message.value.text, email: message.value.text }))

const recordSend = useDocSends()
async function send(channel: SendChannel, to: string | null) {
  try {
    // By WhatsApp, as a message in their chat when they wrote in the last 24
    // hours and in QuiroFlow's form template when not: free text is refused
    // past that window, and most first visits are past it.
    if (channel === 'whatsapp') await useStaffFetch(`/api/docs/${props.doc.id}/send-whatsapp`, { method: 'POST', body: { text: message.value.text } })
    // send-email writes the greeting itself, above the body.
    else await sendToPatient(props.patientId, channel, { text: channel === 'sms' ? messages.value.sms : message.value.body, subject: message.value.subject, language: props.doc.language ?? 'es' })
  } catch (err: any) {
    const why = whyNot(err)
    if (why) err.sendMessage = why
    throw err
  }
  await recordSend(props.doc.id, channel, to)
}
// The first form sent past the 24-hour window submits QuiroFlow's form
// template to WhatsApp, which reviews it before it can be used: those two
// refusals are said here, in the interface's language.
function whyNot(err: any): string | null {
  const reason = err?.data?.data?.reason
  if (reason === 'template_pending') {
    return t(
      'WhatsApp is reviewing the message forms are sent in, because this patient has not written in the last 24 hours. It usually takes a few minutes: try again shortly, or send it another way.',
      'WhatsApp está revisando el mensaje con el que se envían los formularios, porque este paciente no os ha escrito en las últimas 24 horas. Suele tardar unos minutos: vuelve a probar en un rato, o envíalo de otra forma.',
    )
  }
  if (reason === 'template_rejected') {
    return t(
      'WhatsApp did not approve the message forms are sent in to patients who have not written lately. Send it another way, or open it in WhatsApp on this computer.',
      'WhatsApp no ha aprobado el mensaje con el que se envían los formularios a quien no os ha escrito últimamente. Envíalo de otra forma, o ábrelo en WhatsApp en este ordenador.',
    )
  }
  return null
}
const waMe = computed(() => (props.phoneDigits ? `https://wa.me/${props.phoneDigits.replace(/\D/g, '')}?text=${encodeURIComponent(message.value.text)}` : null))
function done(channel: SendChannel) {
  showToast(sentByChannel(channel, t))
  emit('sent', channel)
}
</script>

<template>
  <SendDialog
    :patient-id="patientId"
    :title="firstName ? t(`Send ${doc.title} to ${firstName}`, `Enviar ${doc.title} a ${firstName}`) : t(`Send ${doc.title}`, `Enviar ${doc.title}`)"
    :messages="messages"
    :link="link"
    :send="send"
    cy="doc-send-dialog"
    @sent="done"
    @copied="recordSend(doc.id, 'link')"
    @close="emit('close')"
  >
    <template v-if="slots.after" #after><slot name="after" /></template>
    <template #error="{ channel }">
      <a v-if="channel === 'whatsapp' && waMe" :href="waMe" target="_blank" rel="noopener" class="mt-1 block underline">{{ t('Open it in WhatsApp on this computer instead', 'Abrirlo en WhatsApp en este ordenador') }}</a>
    </template>
  </SendDialog>
</template>
