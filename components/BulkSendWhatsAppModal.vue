<script setup lang="ts">
import { slotOrder } from '~/utils/whatsappTemplateSlots'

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

const props = defineProps<{ targets: Target[]; defaultTemplateName?: string }>()
const emit = defineEmits<{ close: []; sent: [] }>()
const t = useT()

// The people it was opened for, once: the list behind clears its selection
// when the sending ends, and this still has to say how it went for them.
const recipients = [...props.targets]
const accountStore = useAccountStore()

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
  if (!selectedTemplate.value) return false
  if (needsAttachment.value) return false
  if (sharedVariables.value.some((v) => !v.trim())) return false
  if (isLocationTemplate.value) return locationLatitude.value !== '' && locationLongitude.value !== ''
  return true
})

onMounted(async () => {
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
const typed = computed(() => JSON.stringify([sharedVariables.value, locationLatitude.value, locationLongitude.value, locationName.value, locationAddress.value]))
const prefilled = ref(typed.value)
const dirty = computed(() => typed.value !== prefilled.value)

const sending = ref(false)
// The whole batch is done. Not "there is a result": the first one lands with
// the rest still going out.
const finished = ref(false)
const results = ref<{ name: string; ok: boolean; error?: string }[]>([])

async function send() {
  if (!selectedTemplate.value || !canSend.value) return
  sending.value = true
  results.value = []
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
  for (const target of recipients) {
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
  sending.value = false
  finished.value = true
  emit('sent')
}

const sentCount = computed(() => results.value.filter((r) => r.ok).length)
const failedCount = computed(() => results.value.filter((r) => !r.ok).length)

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <UiModal
    :title="`${t('Send WhatsApp to', 'Enviar WhatsApp a')} ${recipients.length} ${recipients.length === 1 ? t('patient', 'paciente') : t('patients', 'pacientes')}`"
    size="md"
    :busy="sending"
    :keep-on-backdrop="dirty && !finished"
    cy="bulk-whatsapp"
    @close="emit('close')"
  >
    <template v-if="!finished">
      <div v-if="loadingTemplates" class="text-[13px] text-ink-faint">{{ t('Loading templates…', 'Cargando plantillas…') }}</div>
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
          <div class="h-full rounded-full bg-brand transition-[width] duration-150" :style="{ width: `${(results.length / recipients.length) * 100}%` }" />
        </div>
        <p class="mt-1.5 text-xs text-ink-faint">{{ t('Sending…', 'Enviando…') }} {{ results.length }}/{{ recipients.length }}</p>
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
