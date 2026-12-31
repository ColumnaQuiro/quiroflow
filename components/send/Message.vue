<script setup lang="ts">
// Something a person sends one patient from their record or a list: a message
// they write, the app, a reminder to come back. By text or email it is the
// words below; by WhatsApp an approved template, since outside its 24 hours
// nothing else is let through.
import type { SendChannel } from '../../utils/sendRoutes'

const props = withDefaults(
  defineProps<{
    patientId: string
    title: string
    firstName?: string | null
    language?: string | null
    /** The words to start from; editable unless `fixed`. */
    text?: string
    subject?: string
    /** The words by text, when they are not the same. */
    sms?: string
    /** Sent as it is, and shown rather than typed. */
    fixed?: boolean
    /** 'marketing' (Recalls): by email only to who agreed to it, and never by text. */
    purpose?: 'person' | 'list' | 'marketing'
    appointmentId?: string
    templateName?: string
    autofill?: Record<string, string>
    /** Only that template will do ("Send the app"). */
    onlyTemplate?: boolean
    missingTemplateMessage?: string
    link?: string | null
  }>(),
  { firstName: null, language: null, text: '', subject: '', sms: undefined, fixed: false, purpose: 'person', appointmentId: undefined, templateName: undefined, autofill: undefined, onlyTemplate: false, missingTemplateMessage: undefined, link: null },
)
const emit = defineEmits<{ close: []; sent: [SendChannel] }>()
const t = useT()
const { showToast } = useToast()

const words = ref(props.text)
/** A text says who it is from and how to stop them, so a fixed one may be worded apart. */
const smsWords = computed(() => props.sms ?? words.value)
const about = ref(props.subject || t('A message from your clinic', 'Un mensaje de tu clínica'))
const form = ref<{ send: () => Promise<void> } | null>(null)
const ready = ref(false)

async function send(channel: SendChannel) {
  if (channel === 'whatsapp') return form.value?.send()
  await sendToPatient(props.patientId, channel, { text: (channel === 'sms' ? smsWords.value : words.value).trim(), subject: about.value.trim(), language: props.language, purpose: props.purpose })
}
function done(channel: SendChannel) {
  showToast(sentByChannel(channel, t))
  emit('sent', channel)
  emit('close')
}
</script>

<template>
  <SendDialog
    v-model:text="words"
    v-model:subject="about"
    :patient-id="patientId"
    :title="title"
    :only="purpose === 'marketing' ? ['email', 'whatsapp'] : undefined"
    :purpose="purpose"
    :needs="{ whatsapp: 'recalls_access' }"
    :messages="fixed ? { sms: smsWords, email: words } : null"
    :editable="!fixed"
    :link="link"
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
        :allow-template-override="!onlyTemplate"
        :missing-template-message="missingTemplateMessage"
        :personal="purpose === 'person'"
      />
    </template>
  </SendDialog>
</template>
