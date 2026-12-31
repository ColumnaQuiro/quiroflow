<script setup lang="ts">
// One approved WhatsApp template to one patient, lead or number. Where the
// clinic's other channels are offered too, it is send/Message.vue.
const props = withDefaults(
  defineProps<{
    /** Either a patient, or (from the Inbox) a number no patient has yet. */
    patientId?: string
    phoneNumber?: string
    /** Or a lead, from their thread in the Growth Inbox. */
    leadId?: string
    patientFirstName?: string
    patientPreferredLanguage?: string
    appointmentId?: string
    defaultTemplateName?: string
    autofill?: Record<string, string>
    allowTemplateOverride?: boolean
    /** Replaces the dialog's title, for a send with one purpose ("Send the app"). */
    title?: string
    /** Said instead of "set a default in Settings" when a fixed template does not exist. */
    missingTemplateMessage?: string
    /** A person writing to this one patient (their record, the Inbox), not a
     *  recall or a list: lets it reach someone marked "do not contact". */
    personal?: boolean
  }>(),
  { allowTemplateOverride: true },
)

const emit = defineEmits<{ close: []; sent: [] }>()
const t = useT()

const form = ref<{ send: () => Promise<void> } | null>(null)
const ready = ref(false)
const dirty = ref(false)
const sending = ref(false)
const error = ref('')
async function send() {
  if (!ready.value || sending.value) return
  error.value = ''
  sending.value = true
  try {
    await form.value?.send()
    emit('sent')
    emit('close')
  } catch (err: any) {
    error.value = err?.sendMessage ?? t("Couldn't send the message.", 'No se ha podido enviar el mensaje.')
  } finally {
    sending.value = false
  }
}
const formProps = computed(() => {
  const { title: _title, ...rest } = props
  return rest
})
</script>

<template>
  <UiModal :title="title ?? t('Send WhatsApp message', 'Enviar mensaje de WhatsApp')" size="md" :busy="sending" :keep-on-backdrop="dirty" cy="send-whatsapp" @close="emit('close')">
    <WhatsAppTemplateForm ref="form" v-model:ready="ready" v-model:dirty="dirty" v-bind="formProps" />
    <p v-if="error" role="alert" class="mt-2 text-[13px] text-danger-text">{{ error }}</p>

    <template #footer>
      <UiBtn :disabled="sending" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :loading="sending" :disabled="!ready" @click="send">{{ sending ? t('Sending…', 'Enviando…') : t('Send', 'Enviar') }}</UiBtn>
    </template>
  </UiModal>
</template>
