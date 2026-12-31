<script setup lang="ts">
// Every message this patient has been sent or has sent, WhatsApp and email
// together (usePatientMessages, the web's Communications tab): the last one
// on the record, the rest in a sheet, and a new one written from here on any
// channel the clinic has. The chat itself, to answer, is the Inbox.
//
// An email needs recalls_access, an address, and never goes to a minor: the
// server refuses all three, and the app does not offer what it would refuse.
import { deliveryStatusLabel, isInboundMessage, type PatientThreadMessage } from '../../utils/patientThread'

const props = defineProps<{ patientId: string; firstName: string; email: string | null; isMinor: boolean; language?: string | null }>()
const t = useT()
const { can } = usePermission()
const { showToast } = useToast()
const { formatLongDate, formatShortDateYear } = useDates()
const { context } = usePractitionerContext()
const { messages, loading, failed, load, sendEmail } = usePatientMessages(() => props.patientId)
onMounted(load)

const canEmail = computed(() => can('recalls_access') && !!props.email && !props.isMinor)
const canSend = computed(() => !props.isMinor && (can('recalls_access') || can('inbox_access')))
const last = computed(() => messages.value[messages.value.length - 1] ?? null)
const open = ref(false)

const channel = (m: PatientThreadMessage) => (m.channel === 'email' ? t('Email', 'Correo') : m.channel === 'sms' ? 'SMS' : 'WhatsApp')
const stateOf = (m: PatientThreadMessage) => (isInboundMessage(m) ? t('Received', 'Recibido') : deliveryStatusLabel(m.status, t))
const textOf = (m: PatientThreadMessage) => m.body_preview || m.template_name || m.purpose || t('No text', 'Sin texto')
const zone = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)
const timeOf = (m: PatientThreadMessage) => clockLabel(clinicTimeLabel(new Date(m.created_at), zone.value))
const days = computed(() => {
  const out: { key: string; label: string; items: PatientThreadMessage[] }[] = []
  for (const m of messages.value) {
    const key = clinicDateOf(new Date(m.created_at), zone.value)
    const current = out[out.length - 1]
    if (current?.key === key) current.items.push(m)
    else out.push({ key, label: formatLongDate(m.created_at), items: [m] })
  }
  return out
})
// Opens at the newest, as a conversation does.
const end = ref<HTMLElement | null>(null)
watch([open, loading], async () => {
  if (!open.value || loading.value) return
  await nextTick()
  end.value?.scrollIntoView({ block: 'end' })
})

// ---- writing an email, or sending again what WhatsApp did not deliver
const sendOpen = ref(false)
const writing = ref(false)
const subject = ref('')
const body = ref('')
const sending = ref(false)
const error = ref('')
function write(m: PatientThreadMessage) {
  subject.value = t('A message from your clinic', 'Un mensaje de tu clínica')
  body.value = m.body_preview ?? ''
  error.value = ''
  open.value = false
  writing.value = true
}
async function send() {
  if (sending.value || !subject.value.trim() || !body.value.trim()) return
  sending.value = true
  error.value = ''
  try {
    const to = await sendEmail(subject.value.trim(), body.value.trim())
    writing.value = false
    showToast(t(`Email sent to ${to}`, `Correo enviado a ${to}`))
    void load()
  } catch (e: any) {
    error.value = e?.data?.statusMessage ?? t('The email could not be sent.', 'No se ha podido enviar el correo.')
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <RecordSection :title="t('Messages', 'Mensajes')" :action="canSend ? t('Send a message', 'Enviar un mensaje') : undefined" action-cy="patient-send" data-cy="patient-messages" @action="sendOpen = true">
    <UiSkeleton v-if="loading && !messages.length" class="mt-2 h-4 w-52 rounded-ctlSm" />
    <p v-else-if="failed" class="mt-1.5 text-[13px] text-danger-text">
      {{ t('Could not load the messages.', 'No se han podido cargar los mensajes.') }}
      <button type="button" class="min-h-11 underline underline-offset-[3px]" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <p v-else-if="!last" class="mt-1.5 text-[13px] text-ink-faint">{{ t('No messages yet.', 'Aún no hay mensajes.') }}</p>
    <button v-else type="button" class="mt-1 flex min-h-11 w-full items-center gap-2 text-left active:opacity-60" data-cy="patient-messages-open" @click="open = true">
      <span class="min-w-0 flex-1">
        <span class="line-clamp-2 text-[14px] leading-snug text-ink-900">{{ textOf(last) }}</span>
        <span class="block truncate text-[13px]" :class="last.status === 'failed' ? 'text-danger-text' : 'text-ink-muted'">{{ [formatShortDateYear(last.created_at), channel(last), stateOf(last)].join(' · ') }}</span>
      </span>
      <AppChevron :size="12" />
    </button>

    <RecordSheet v-if="open" tall :width="640" :title="t('Messages', 'Mensajes')" :sub="firstName" cy="patient-messages-sheet" @close="open = false">
      <div v-for="d in days" :key="d.key">
        <p class="pb-1 text-[13px] text-ink-muted">{{ d.label }}</p>
        <ul>
          <li v-for="m in d.items" :key="m.id" class="border-t border-line-divider py-2.5" data-cy="patient-message" :data-status="m.status">
            <p class="text-[13px] text-ink-muted">
              {{ [isInboundMessage(m) ? t('From the patient', 'Del paciente') : t('From the clinic', 'De la clínica'), channel(m), timeOf(m)].join(' · ') }}<template v-if="!isInboundMessage(m)"> · <span :class="m.status === 'failed' ? 'text-danger-text' : ''">{{ stateOf(m) }}</span></template>
            </p>
            <p class="whitespace-pre-wrap break-words text-[15px] leading-snug text-ink-900">{{ textOf(m) }}</p>
            <template v-if="m.status === 'failed'">
              <p v-if="m.error_message" class="pt-0.5 text-[13px] leading-snug text-ink-muted">{{ m.error_message }}</p>
              <button v-if="m.channel === 'whatsapp' && m.body_preview && canEmail" type="button" class="flex min-h-11 items-center text-[14px] text-ink-900 underline decoration-line-control underline-offset-4" data-cy="patient-message-email-instead" @click="write(m)">{{ t('Send by email instead', 'Enviar por correo') }}</button>
            </template>
          </li>
        </ul>
      </div>
      <span ref="end" aria-hidden="true" />
    </RecordSheet>

    <SendMessage v-if="sendOpen" :patient-id="patientId" :title="t(`Send to ${firstName}`, `Enviar a ${firstName}`)" :first-name="firstName" :language="language" @sent="load" @close="sendOpen = false" />

    <RecordSheet v-if="writing" as="form" :title="t('Send an email', 'Enviar un correo')" :sub="email ?? undefined" cy="patient-email-sheet" @submit.prevent="send" @close="writing = false">
      <label class="block text-[13px] text-ink-muted">
        {{ t('Subject', 'Asunto') }}
        <UiInput v-model="subject" maxlength="200" class="mt-1 w-full" data-cy="patient-email-subject" />
      </label>
      <label class="block text-[13px] text-ink-muted">
        {{ t('Message', 'Mensaje') }}
        <UiTextarea v-model="body" rows="7" class="mt-1 w-full" data-cy="patient-email-body" />
      </label>
      <!-- The server writes the greeting (send-email.post.ts), in Spanish. -->
      <p class="text-[13px] leading-snug text-ink-muted">{{ t(`It opens with “Hola ${firstName},”: no need to write a greeting.`, `Empieza con «Hola ${firstName},»: no hace falta escribir el saludo.`) }}</p>
      <template #footer>
        <p v-if="error" role="alert" class="text-[13px] text-danger-text" data-cy="patient-email-error">{{ error }}</p>
        <AppButton type="submit" variant="primary" :disabled="sending || !subject.trim() || !body.trim()" data-cy="patient-email-send">{{ sending ? t('Sending…', 'Enviando…') : t('Send', 'Enviar') }}</AppButton>
      </template>
    </RecordSheet>
  </RecordSection>
</template>
