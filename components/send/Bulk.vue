<script setup lang="ts">
// "Enviar a 24 pacientes": one message to everyone ticked in a list, on one
// channel. The rows say how many each one reaches, and who is left out and
// why; the server checks each patient again as it sends. By WhatsApp it is an
// approved template; by text or email, the words written here.
import { deskSms } from '../../utils/smsText'
import { sendBlockerText, sendChannelName, type SendBlocker, type SendChannel, type SendRoutes } from '../../utils/sendRoutes'
import { slotOrder } from '../../utils/whatsappTemplateSlots'

interface Target { patientId: string; firstName: string }
interface Template {
  name: string
  language: string
  category: string
  bodyText: string
  variableCount: number
  mediaHeaderFormat: 'IMAGE' | 'DOCUMENT' | 'VIDEO' | 'LOCATION' | null
  /** The file the template was created with in QuiroFlow, when it was: the same for everyone. */
  headerMedia?: { filename: string }
  /** Which of the message's blanks were left in, when some were taken out. */
  sendValues?: { slots?: number[] } | null
}

const props = defineProps<{
  targets: Target[]
  defaultTemplateName?: string
  /** Advertising (Recalls, unfinished plans): email only to who agreed to it, and never by text. */
  marketing?: boolean
}>()
const emit = defineEmits<{ close: []; sent: [] }>()
const t = useT()

// The people it was opened for, once: the list behind clears its selection
// when the sending ends, and this still has to say how it went for them.
const chosen = [...props.targets]
const accountStore = useAccountStore()
const { sendsSms } = useClinicSms(() => accountStore.accountId)

// --- How each of them can be written to ---------------------------------
const reach = ref<(SendRoutes & { patientId: string })[] | null>(null)
const reachFailed = ref(false)
async function loadReach() {
  reachFailed.value = false
  try {
    const ids = chosen.map((c) => c.patientId)
    const parts: (SendRoutes & { patientId: string })[][] = []
    for (let i = 0; i < ids.length; i += 200) {
      parts.push(await useStaffFetch<(SendRoutes & { patientId: string })[]>('/api/patients/send-routes', { method: 'POST', body: { patientIds: ids.slice(i, i + 200), marketing: props.marketing || undefined } }))
    }
    reach.value = parts.flat()
  } catch {
    reachFailed.value = true
  }
}
onMounted(loadReach)

const reachedBy = (c: SendChannel) => new Set((reach.value ?? []).filter((p) => p.routes.some((r) => r.channel === c && !r.blocker)).map((p) => p.patientId))
const channels = computed(() => (['whatsapp', 'sms', 'email'] as const).filter((c) => (reach.value ?? []).some((p) => p.routes.some((r) => r.channel === c))).map((c) => ({ channel: c as SendChannel, count: reachedBy(c).size })))
const channel = ref<SendChannel | null>(null)
// The one that reaches the most, until somebody chooses.
watch(channels, (list) => {
  channel.value ??= [...list].sort((a, b) => b.count - a.count).find((c) => c.count > 0)?.channel ?? null
})
const channelOptions = computed(() => channels.value.map((c) => ({ value: c.channel, label: sendChannelName(c.channel, t), end: String(c.count), disabled: c.count === 0, cy: `bulk-channel-${c.channel}` })))
const recipients = computed(() => {
  const ids = channel.value ? reachedBy(channel.value) : new Set<string>()
  return chosen.filter((c) => ids.has(c.patientId))
})
/** Who this channel leaves out, by reason. */
const leftOut = computed(() => {
  if (!channel.value || !reach.value) return []
  const names = new Map<string, string[]>()
  for (const target of chosen) {
    const mine = reach.value.find((p) => p.patientId === target.patientId)
    const blocker = mine?.routes.find((r) => r.channel === channel.value)?.blocker as SendBlocker | null | undefined
    if (mine && !blocker) continue
    const why = blocker ? sendBlockerText(blocker, t) : t('Not found', 'No encontrado')
    names.set(why, [...(names.get(why) ?? []), target.firstName])
  }
  return [...names].map(([why, who]) => ({ why, who }))
})
const showLeftOut = ref(false)

// --- By text or email: the words written here ----------------------------
const words = ref('')
const subject = ref('')
const smsWords = computed(() => deskSms(accountStore.currentClinic?.name ?? '', words.value.trim()))

const templates = ref<Template[]>([])
const templatesError = ref('')
const loadingTemplates = ref(true)
const selectedTemplateKey = ref('')
// Variable 1 is each recipient's own first name, unless the clinic took the
// name out of the message; any remaining variables (e.g. an appointment date)
// are shared text applied to everyone.
const nameFirst = (tpl: Template | null | undefined) => !!tpl?.variableCount && slotOrder(tpl.variableCount, tpl.sendValues?.slots)[0] === 1
const sharedVariables = ref<string[]>([])
// A LOCATION header is the clinic's own location, so unlike a file
// attachment it's naturally the same for every recipient in the batch.
const locationLatitude = ref('')
const locationLongitude = ref('')
const locationName = ref('')
const locationAddress = ref('')

function templateKey(t: Pick<Template, 'name' | 'language'>) {
  return `${t.name}::${t.language}`
}
const selectedTemplate = computed(() => templates.value.find((t) => templateKey(t) === selectedTemplateKey.value) ?? null)
const isLocationTemplate = computed(() => selectedTemplate.value?.mediaHeaderFormat === 'LOCATION')
// A file header is chosen from one patient's own files, so a batch has
// nothing to put in it -- and WhatsApp refuses the template without one.
// Unless the template was made in QuiroFlow with its own file (a guide, a
// flyer), which is the same for everyone and goes to each of them.
const usesTemplateFile = computed(() => !!selectedTemplate.value?.headerMedia && !isLocationTemplate.value)
const needsAttachment = computed(() => !!selectedTemplate.value?.mediaHeaderFormat && !isLocationTemplate.value && !usesTemplateFile.value)
const canSend = computed(() => {
  if (!channel.value || !recipients.value.length) return false
  if (channel.value !== 'whatsapp') return !!words.value.trim() && (channel.value === 'sms' || !!subject.value.trim())
  if (!selectedTemplate.value) return false
  if (needsAttachment.value) return false
  if (sharedVariables.value.some((v) => !v.trim())) return false
  if (isLocationTemplate.value) return locationLatitude.value !== '' && locationLongitude.value !== ''
  return true
})

// Only once WhatsApp is the way chosen: a clinic without it has none to load.
watch(channel, async (c) => {
  if (c !== 'whatsapp' || !loadingTemplates.value) return
  try {
    const { templates: list } = await useStaffFetch<{ templates: Template[] }>('/api/whatsapp/templates')
    templates.value = list
    const candidates = list.filter((t) => t.name === props.defaultTemplateName)
    if (candidates[0]) selectTemplate(templateKey(candidates[0]))
  } catch (err: any) {
    templatesError.value = err?.data?.statusMessage ?? t('Failed to load WhatsApp templates', 'No se han podido cargar las plantillas de WhatsApp')
  } finally {
    loadingTemplates.value = false
  }
})

function slot(n: number) {
  return `{{${n}}}`
}

function selectTemplate(key: string) {
  selectedTemplateKey.value = key
  const t = templates.value.find((tpl) => templateKey(tpl) === key)
  const count = t?.variableCount ?? 0
  sharedVariables.value = Array.from({ length: nameFirst(t) ? count - 1 : count }, () => '')
  locationLatitude.value = ''
  locationLongitude.value = ''
  locationName.value = accountStore.currentClinic?.name ?? ''
  locationAddress.value = accountStore.currentClinic?.address ?? ''
  prefilled.value = typed.value
}

// Something typed for this send: a click outside no longer throws it away.
const typed = computed(() => JSON.stringify([words.value, subject.value, sharedVariables.value, locationLatitude.value, locationLongitude.value, locationName.value, locationAddress.value]))
const prefilled = ref(typed.value)
const dirty = computed(() => typed.value !== prefilled.value)

const sending = ref(false)
// The whole batch is done. Not "there is a result": the first one lands with
// the rest still going out.
const finished = ref(false)
// Fixed as Send is pressed: the rows above can be reloaded, a batch cannot change halfway.
const sendingTo = ref<Target[]>([])
const results = ref<{ name: string; ok: boolean; error?: string }[]>([])

async function send() {
  if (!canSend.value || sending.value) return
  sending.value = true
  results.value = []
  sendingTo.value = recipients.value
  if (channel.value === 'whatsapp') await sendTemplate()
  else await sendWords(channel.value!)
  sending.value = false
  finished.value = true
  emit('sent')
}

async function sendWords(by: SendChannel) {
  const text = by === 'sms' ? smsWords.value : words.value.trim()
  const about = subject.value.trim()
  for (const target of sendingTo.value) {
    try {
      await sendToPatient(target.patientId, by, { text, subject: about, purpose: props.marketing ? 'marketing' : 'list' })
      results.value.push({ name: target.firstName, ok: true })
    } catch (err: any) {
      results.value.push({ name: target.firstName, ok: false, error: err?.data?.statusMessage ?? t('Failed', 'Fallido') })
    }
  }
}

async function sendTemplate() {
  if (!selectedTemplate.value) return
  // As it stood when Send was pressed: everyone in the batch gets the same.
  const template = selectedTemplate.value
  const shared = [...sharedVariables.value]
  const templateMedia = usesTemplateFile.value || undefined
  const location = isLocationTemplate.value
    ? {
        latitude: Number(locationLatitude.value),
        longitude: Number(locationLongitude.value),
        name: locationName.value,
        address: locationAddress.value,
      }
    : undefined
  for (const target of sendingTo.value) {
    // A template with no {{n}} takes no body parameters at all: Meta refuses
    // one sent the first name anyway as "(#132000) Number of parameters does
    // not match", for every patient in the batch.
    const variables = nameFirst(template) ? [target.firstName, ...shared] : shared
    try {
      await useStaffFetch('/api/whatsapp/send', {
        method: 'POST',
        body: {
          patientId: target.patientId,
          templateName: template.name,
          templateLanguage: template.language,
          variables,
          headerFormat: template.mediaHeaderFormat ?? undefined,
          templateMedia,
          location,
          bulk: true,
        },
      })
      results.value.push({ name: target.firstName, ok: true })
    } catch (err: any) {
      results.value.push({ name: target.firstName, ok: false, error: err?.data?.statusMessage ?? t('Failed', 'Fallido') })
    }
  }
}

const sentCount = computed(() => results.value.filter((r) => r.ok).length)
const failedCount = computed(() => results.value.filter((r) => !r.ok).length)

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <UiModal
    :title="chosen.length === 1 ? t('Send to 1 patient', 'Enviar a 1 paciente') : t(`Send to ${chosen.length} patients`, `Enviar a ${chosen.length} pacientes`)"
    size="md"
    :busy="sending"
    :keep-on-backdrop="dirty && !finished"
    cy="bulk-whatsapp"
    @close="emit('close')"
  >
    <template v-if="!finished">
      <p v-if="reachFailed" role="alert" class="text-[13px] text-danger-text">
        {{ t('How to reach them could not be read.', 'No se ha podido leer cómo escribirles.') }}
        <UiBtn variant="link" tone="inherit" @click="loadReach">{{ t('Try again', 'Reintentar') }}</UiBtn>
      </p>
      <UiSkeleton v-else-if="!reach" class="h-[84px] w-full rounded-ctl" />
      <div v-else class="mb-5 flex flex-col gap-3">
        <UiRadioRows :model-value="channel ?? undefined" :options="channelOptions" :label="t('How to send it', 'Cómo enviarlo')" :disabled="sending" data-cy="bulk-channels" @update:model-value="channel = ($event as SendChannel) ?? null" />
        <p v-if="!channel" class="text-[13px] text-ink-700" data-cy="bulk-nowhere">{{ t('None of them can be written to from here.', 'A ninguno se le puede escribir desde aquí.') }}</p>
        <div v-if="leftOut.length" class="text-[13px] text-ink-muted" data-cy="bulk-left-out">
          {{ t('Left out:', 'Se quedan fuera:') }} {{ leftOut.map((g) => `${g.why} ${g.who.length}`).join(' · ') }}
          <UiBtn variant="link" tone="ink" inline class="ml-1" @click="showLeftOut = !showLeftOut">{{ showLeftOut ? t('Hide', 'Ocultar') : t('See', 'Ver') }}</UiBtn>
          <ul v-if="showLeftOut" class="mt-1.5 space-y-0.5">
            <li v-for="g in leftOut" :key="g.why">{{ g.why }}: <span class="pii text-ink-700">{{ g.who.join(', ') }}</span></li>
          </ul>
        </div>
        <p v-if="marketing && sendsSms" class="text-[13px] text-ink-muted">{{ t('Not by text: clinics\' numbers are approved for notices about visits, not for advertising.', 'Por SMS no: el número está aprobado para avisos, no para publicidad.') }}</p>
      </div>

      <div v-if="channel && channel !== 'whatsapp'" class="flex flex-col gap-3">
        <div v-if="channel === 'email'">
          <label :for="`${fieldId}-subject`" class="block pb-1.5 text-[13px] text-ink-muted">{{ t('Subject', 'Asunto') }}</label>
          <UiInput :id="`${fieldId}-subject`" v-model="subject" type="text" class="w-full" data-cy="bulk-subject" />
        </div>
        <div>
          <label :for="`${fieldId}-words`" class="block pb-1.5 text-[13px] text-ink-muted">{{ t('Message', 'Mensaje') }}</label>
          <UiTextarea :id="`${fieldId}-words`" v-model="words" rows="5" :maxlength="channel === 'sms' ? 600 : undefined" class="w-full" data-cy="bulk-words" />
          <p v-if="channel === 'email'" class="mt-1.5 text-[12.5px] text-ink-muted">{{ t('It starts with each patient\'s own name.', 'Empieza con el nombre de cada paciente.') }}</p>
          <p v-else-if="words.trim()" class="mt-1.5 text-[12.5px] text-ink-muted [overflow-wrap:anywhere]" data-cy="bulk-sms-preview">{{ smsWords }}</p>
        </div>
      </div>
      <template v-if="channel !== 'whatsapp'" />
      <div v-else-if="loadingTemplates" class="text-[13px] text-ink-faint">{{ t('Loading templates…', 'Cargando plantillas…') }}</div>
      <p v-else-if="templatesError" role="alert" class="text-[13px] text-danger-text">{{ templatesError }}</p>
      <template v-else>
        <WhatsAppTemplatePicker
          :model-value="selectedTemplateKey"
          :templates="templates"
          :slot-labels="{ 1: t('first name', 'nombre') }"
          @update:model-value="selectTemplate"
        />

        <template v-if="selectedTemplate">
          <p class="mt-3 whitespace-pre-wrap rounded-ctl bg-surface-subtle p-2.5 text-xs text-ink-muted">{{ selectedTemplate.bodyText }}</p>
          <p v-if="nameFirst(selectedTemplate)" class="mt-2 text-xs text-ink-faint">{{ slot(1) }} {{ t("is filled with each patient's own first name.", 'se rellena con el nombre de cada paciente.') }}</p>

          <div v-if="sharedVariables.length > 0" class="mt-3 space-y-2">
            <div v-for="(v, i) in sharedVariables" :key="i">
              <label :for="`${fieldId}-variable-${i}`" class="block text-xs font-normal text-ink-muted">{{ slot(i + (nameFirst(selectedTemplate) ? 2 : 1)) }} {{ t('(same for everyone)', '(igual para todos)') }}</label>
              <UiInput :id="`${fieldId}-variable-${i}`"
                v-model="sharedVariables[i]"
                type="text"
                class="mt-1 w-full"
              />
            </div>
          </div>

          <p v-if="needsAttachment" class="mt-3 text-[13px] text-danger-text" data-cy="bulk-whatsapp-needs-attachment">
            {{ t('This template needs an attachment, which can only be sent to one patient at a time.', 'Esta plantilla necesita un adjunto, que solo se puede enviar a un paciente cada vez.') }}
          </p>
          <p v-else-if="usesTemplateFile && selectedTemplate?.headerMedia" class="mt-3 text-[13px] text-ink-muted" data-cy="bulk-whatsapp-template-file">
            {{ t(`Everyone gets the template's file: ${selectedTemplate.headerMedia.filename}`, `Todos reciben el archivo de la plantilla: ${selectedTemplate.headerMedia.filename}`) }}
          </p>

          <div v-if="isLocationTemplate" class="mt-3 space-y-2">
            <label class="block text-xs font-normal text-ink-muted">{{ t('Location', 'Ubicación') }} {{ t('(required by template)', '(requerido por la plantilla)') }}</label>
            <div class="grid gap-2 sm:grid-cols-2">
              <UiInput
                v-model="locationLatitude"
                type="number"
                step="any"
                :placeholder="t('Latitude, e.g. 19.4326', 'Latitud, ej. 19.4326')"
              />
              <UiInput
                v-model="locationLongitude"
                type="number"
                step="any"
                :placeholder="t('Longitude, e.g. -99.1332', 'Longitud, ej. -99.1332')"
              />
            </div>
            <UiInput
              v-model="locationName"
              type="text"
              :placeholder="t('Location name, e.g. Main Clinic', 'Nombre del lugar, ej. Clínica Principal')"
              class="w-full"
            />
            <UiInput
              v-model="locationAddress"
              type="text"
              :placeholder="t('Address, e.g. 123 Main St', 'Dirección, ej. Calle Principal 123')"
              class="w-full"
            />
          </div>
        </template>
      </template>

      <div v-if="sending" class="mt-4" data-cy="bulk-whatsapp-progress">
        <div class="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
          <div class="h-full rounded-full bg-brand transition-[width] duration-150" :style="{ width: `${(results.length / sendingTo.length) * 100}%` }" />
        </div>
        <p class="mt-1.5 text-xs text-ink-faint">{{ t('Sending…', 'Enviando…') }} {{ results.length }}/{{ sendingTo.length }}</p>
      </div>
    </template>

    <template v-else>
      <p class="text-[13px] text-ink-600" data-cy="bulk-whatsapp-result">
        {{ t('Sent to', 'Enviado a') }} {{ sentCount }} {{ sentCount === 1 ? t('patient', 'paciente') : t('patients', 'pacientes') }}<span v-if="failedCount > 0">, {{ failedCount }} {{ t('failed', 'fallidos') }}</span>.
      </p>
      <ul v-if="failedCount > 0" class="mt-2 space-y-1 text-xs text-danger-text">
        <li v-for="(r, i) in results.filter((r) => !r.ok)" :key="i"><span class="pii">{{ r.name }}</span>: {{ r.error }}</li>
      </ul>
    </template>

    <template #footer>
      <UiBtn v-if="finished" variant="primary" @click="emit('close')">{{ t('Done', 'Hecho') }}</UiBtn>
      <template v-else>
        <UiBtn :disabled="sending" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn variant="primary" :loading="sending" :disabled="!canSend" @click="send">
          {{ sending ? t('Sending…', 'Enviando…') : `${t('Send to', 'Enviar a')} ${recipients.length}` }}
        </UiBtn>
      </template>
    </template>
  </UiModal>
</template>
