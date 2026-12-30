<script setup lang="ts">
import { BUTTON_PARAM_SOURCES, VARIABLE_SOURCES, say } from '~/utils/automationCatalog'
import { ANSWER_PREFIX, DEFAULT_ANSWER_FALLBACK } from '~/utils/automationFields'
import { HINT, LABEL, NOTE, SECTION, WARN } from '~/utils/automationUi'
import { serverMessage } from '~/utils/serverMessage'
import { WHATSAPP_HEADER_MEDIA_MAX_BYTES, whatsappHeaderMediaProblem } from '~/utils/whatsappHeaderMedia'
import { isFormButton, type EditedTemplateResult } from '~/utils/whatsappTemplateDraft'
import { asEmailDesign, emailDesignHtml, starterEmailDesign } from '~/utils/emailDesign'
import { fallbackEmailConfig } from '~/utils/automationFallback'

// A WhatsApp step: an approved Meta template, what fills each {{n}}, the
// header it declares (a file, or a location), and what each dynamic URL
// button carries -- a document to sign, the phone number, fixed text.
// Everything the Campaigns editor did, in the same config shape, so the
// sender (runAutomationActions) reads a step saved here exactly as before.

const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()

const step = computed(() => b.stepsById.value.get(props.stepId)!)
const config = computed(() => step.value.config)
const set = (patch: Record<string, any>) => b.updateStepConfig(props.stepId, patch)

const key = (name: string, language: string) => `${name}::${language}`
const current = computed(() => b.templates.value.find((x) => x.name === config.value.template_name && x.language === (config.value.template_language || 'es')) ?? null)
const currentKey = computed(() => (current.value ? key(current.value.name, current.value.language) : ''))
// The step's template when Meta has it but not approved -- back in review
// after an edit, say: still this step's, and said so, rather than looking unchosen.
const currentInReview = computed(() =>
  current.value ? null : (b.templatesInReview.value.find((x) => x.name === config.value.template_name && x.language === (config.value.template_language || 'es')) ?? null),
)
const reviewWord = (status: string) =>
  status === 'REJECTED' ? t('rejected', 'rechazada') : status === 'PAUSED' ? t('paused', 'pausada') : status === 'DISABLED' ? t('disabled', 'desactivada') : t('in review', 'en revisión')

// Every language Meta has approved this template in.
const languages = computed(() => (current.value ? b.templates.value.filter((x) => x.name === current.value!.name).map((x) => x.language) : []))

/** Which dynamic link a template's form button is, counting only dynamic ones; the first when the buttons are not listed. */
function formSlot(tpl: { buttons?: { type: string; url?: string | null; dynamic: boolean }[] }): number {
  const slot = (tpl.buttons ?? []).filter((x) => x.dynamic).findIndex((x) => isFormButton(x))
  return slot === -1 ? 0 : slot
}

function selectTemplate(value: string) {
  const tpl = b.templates.value.find((x) => key(x.name, x.language) === value)
  if (!tpl) return
  set({
    template_name: tpl.name,
    template_language: tpl.language,
    variables: Array.from({ length: tpl.variableCount }, () => ({ source: 'first_name' })),
    // One document slot per dynamic URL button, or a single one (sent as the
    // last body variable) for a template with none.
    // A template made with a form button brings the form it opens.
    // Its slot is the form button's place among the dynamic links, which
    // need not be the first now that a template can have another beside it.
    doc_template_ids: Array.from({ length: Math.max(tpl.urlButtonCount, 1) }, (_, i) => (tpl.urlButtonCount > 0 && i === formSlot(tpl) ? (tpl.form?.docTemplateId ?? null) : null)),
    button_params: undefined,
    // A template made in QuiroFlow brings the file it was made with, so the
    // guide or picture goes out without being uploaded a second time. It is
    // still a step setting: uploading another file below replaces it.
    header: tpl.headerMedia ? { ...tpl.headerMedia } : undefined,
  })
}

// ---- variables
const variables = computed<{ source: string; text?: string; fallback?: string }[]>(() => (Array.isArray(config.value.variables) ? config.value.variables : []))
const variableRows = computed(() => {
  const n = current.value ? current.value.variableCount : variables.value.length
  return Array.from({ length: n }, (_, i): { source: string; text?: string; fallback?: string } => variables.value[i] ?? { source: '' })
})
// Slots the template has that nothing fills (or a fixed value left blank).
function unassignedWarning(n: number) {
  const slot = '{' + '{' + n + '}' + '}'
  return t(`${slot} has nothing assigned, so it is sent as the person's first name. Choose what it should say.`, `${slot} no tiene nada asignado, así que se envía el nombre de la persona. Elige qué debe decir.`)
}
const unassignedSlots = computed(() => variableRows.value.map((v, i) => (!v.source || (v.source === 'text' && !(v.text ?? '').trim()) ? i + 1 : 0)).filter((n) => n > 0))
function setVariable(i: number, patch: { source?: string; text?: string; fallback?: string }) {
  const next = [...variableRows.value.map((v) => ({ ...v }))]
  next[i] = { ...next[i]!, ...patch }
  if (next[i]!.source !== 'text') delete next[i]!.text
  if (!next[i]!.source?.startsWith(ANSWER_PREFIX)) delete next[i]!.fallback
  set({ variables: next })
}
/** "{{1}}" -- built here because a literal "}}" ends a template interpolation. */
const slotLabel = (i: number) => `{{${i + 1}}` + '}'
function addVariable() {
  set({ variables: [...variables.value, { source: 'first_name' }] })
}
function removeVariable(i: number) {
  set({ variables: variables.value.filter((_, j) => j !== i) })
}

// A lead automation can also fill a slot with what the lead answered on the
// form they came in through -- one option per question their forms ask.
const answerSources = computed(() => {
  const list = b.isLead.value ? b.leadQuestions.value.map((q) => ({ value: q.key, label: q.question })) : []
  // A slot saved with a question no recent form has asked still shows what it
  // is, rather than a blank select that looks unassigned.
  for (const v of variableRows.value) {
    if (v.source?.startsWith(ANSWER_PREFIX) && !list.some((q) => q.value === v.source)) list.push({ value: v.source, label: v.source.slice(ANSWER_PREFIX.length).replace(/_/g, ' ') })
  }
  return list
})
function sourceLabel(source: string | undefined, n: string) {
  const known = VARIABLE_SOURCES.find((s) => s.value === source)
  if (known) return say(t, known.label)
  return answerSources.value.find((s) => s.value === source)?.label ?? '{{' + n + '}}'
}

const preview = computed(() => {
  const body = current.value?.bodyText ?? ''
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return esc(body).replace(/\{\{(\d+)\}\}/g, (_, n: string) => {
    const v = variableRows.value[Number(n) - 1]
    const label = v?.source === 'text' ? v.text || '…' : sourceLabel(v?.source, n)
    return `<strong>${esc(label)}</strong>`
  })
})

// ---- header
const headerFormat = computed(() => current.value?.mediaHeaderFormat ?? (config.value.header?.type ? String(config.value.header.type).toUpperCase() : null))
const header = computed(() => config.value.header ?? {})
function setLocation(patch: Record<string, any>) {
  const next = { type: 'location', ...header.value, ...patch }
  for (const k of ['latitude', 'longitude'] as const) if (next[k] !== undefined && next[k] !== '') next[k] = Number(next[k])
  set({ header: next })
}
const uploading = ref(false)
const uploadError = ref('')
const supabase = useSupabaseClient()
// Said here, before anything is sent: a phone video is often too big or a
// .mov, and finding out only after a long upload is the worst time.
function headerMediaProblemText(kind: string, file: File): string | null {
  const problem = whatsappHeaderMediaProblem(kind, file.type, file.size)
  if (problem === 'too_large') {
    const mb = (file.size / (1024 * 1024)).toFixed(1)
    const max = WHATSAPP_HEADER_MEDIA_MAX_BYTES / (1024 * 1024)
    return t(
      `This file is ${mb} MB and WhatsApp takes at most ${max} MB. Compress it (a shorter or lower-quality export) and try again.`,
      `Este archivo pesa ${mb.replace('.', ',')} MB y WhatsApp admite como máximo ${max} MB. Comprímelo (más corto o con menos calidad) y vuelve a probar.`,
    )
  }
  if (problem === 'type') {
    return kind === 'video'
      ? t('WhatsApp only takes MP4 videos. A .mov from an iPhone has to be exported as MP4 first.', 'WhatsApp solo admite vídeos MP4. Un .mov del iPhone hay que exportarlo antes a MP4.')
      : kind === 'image'
        ? t('WhatsApp only takes JPEG or PNG images.', 'WhatsApp solo admite imágenes JPEG o PNG.')
        : t('WhatsApp only takes PDF documents here.', 'WhatsApp solo admite documentos PDF aquí.')
  }
  return null
}
async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file || !headerFormat.value) return
  const kind = headerFormat.value.toLowerCase()
  uploadError.value = headerMediaProblemText(kind, file) ?? ''
  if (uploadError.value) {
    input.value = ''
    return
  }
  uploading.value = true
  try {
    // The server checks and signs; the file goes straight to Storage, never
    // through a function and its ~6 MB request limit (header-media.post.ts).
    const result = await useStaffFetch<{ storage_path: string; filename: string; token: string }>('/api/whatsapp/header-media', {
      method: 'POST',
      body: { kind, filename: file.name, contentType: file.type, bytes: file.size },
    })
    const { error } = await supabase.storage.from('whatsapp-media').uploadToSignedUrl(result.storage_path, result.token, file, { contentType: file.type })
    if (error) throw error
    set({ header: { type: kind, storage_path: result.storage_path, filename: result.filename } })
  } catch (e) {
    uploadError.value = serverMessage(e) ?? t('Could not upload that file.', 'No se ha podido subir el archivo.')
  } finally {
    uploading.value = false
    input.value = ''
  }
}

// ---- instead of the template, when they are already talking to the clinic
// (utils/whatsappSessionMessage.ts): free text and/or a voice note, sent only
// inside WhatsApp's 24-hour window. The template above stays the message for
// everyone else, for a refused send and for "Send test to me".
const session = computed<{ text?: string; audio?: { storage_path: string; filename?: string; mime_type?: string } }>(() => config.value.session ?? {})
const sessionOn = computed(() => !!config.value.session)
function setSessionOn(on: boolean) {
  set({ session: on ? { text: '', ...(config.value.session ?? {}) } : undefined })
}
function patchSession(patch: Record<string, unknown>) {
  const next: Record<string, unknown> = { ...session.value, ...patch }
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
  set({ session: next })
}
const audioUploading = ref(false)
const audioError = ref('')
async function uploadAudio(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  // Chrome and Safari call an .m4a "audio/x-m4a"; WhatsApp knows it as audio/mp4.
  const contentType = file.type === 'audio/x-m4a' ? 'audio/mp4' : file.type
  const problem = whatsappHeaderMediaProblem('audio', contentType, file.size)
  audioError.value =
    problem === 'too_large'
      ? t(`WhatsApp takes audio up to ${WHATSAPP_HEADER_MEDIA_MAX_BYTES / (1024 * 1024)} MB.`, `WhatsApp admite audios de hasta ${WHATSAPP_HEADER_MEDIA_MAX_BYTES / (1024 * 1024)} MB.`)
      : problem
        ? t('WhatsApp takes a voice note (.ogg), an MP3, an M4A, AAC or AMR.', 'WhatsApp admite una nota de voz (.ogg), MP3, M4A, AAC o AMR.')
        : ''
  if (audioError.value) {
    input.value = ''
    return
  }
  audioUploading.value = true
  try {
    const result = await useStaffFetch<{ storage_path: string; filename: string; token: string }>('/api/whatsapp/header-media', {
      method: 'POST',
      body: { kind: 'audio', filename: file.name, contentType, bytes: file.size },
    })
    const { error } = await supabase.storage.from('whatsapp-media').uploadToSignedUrl(result.storage_path, result.token, file, { contentType })
    if (error) throw error
    patchSession({ audio: { storage_path: result.storage_path, filename: result.filename, mime_type: contentType } })
  } catch (e) {
    audioError.value = serverMessage(e) ?? t('Could not upload that file.', 'No se ha podido subir el archivo.')
  } finally {
    audioUploading.value = false
    input.value = ''
  }
}

// ---- buttons and documents
const dynamicButtons = computed(() => (current.value?.buttons ?? []).filter((x) => x.dynamic))
const slotCount = computed(() => (current.value ? Math.max(current.value.urlButtonCount, 1) : Math.max((config.value.doc_template_ids ?? []).length, 1)))
const bodyDocSlot = computed(() => (current.value?.urlButtonCount ?? 0) === 0)
const docIds = computed<(string | null)[]>(() => (Array.isArray(config.value.doc_template_ids) ? config.value.doc_template_ids : []))
const params = computed<({ source: string; text?: string } | null)[]>(() => (Array.isArray(config.value.button_params) ? config.value.button_params : []))

function slotSource(i: number) {
  if (docIds.value[i]) return 'doc'
  return params.value[i]?.source ?? ''
}
function setSlot(i: number, source: string) {
  const docs = Array.from({ length: slotCount.value }, (_, j) => docIds.value[j] ?? null)
  const ps = Array.from({ length: slotCount.value }, (_, j) => params.value[j] ?? null)
  if (source === 'doc') {
    docs[i] = docs[i] ?? b.docTemplates.value[0]?.id ?? null
    ps[i] = null
  } else {
    docs[i] = null
    ps[i] = source ? { source, ...(source === 'text' ? { text: ps[i]?.text ?? '' } : {}) } : null
  }
  set({ doc_template_ids: docs, button_params: ps.some(Boolean) ? ps : undefined })
}
function setSlotDoc(i: number, id: string) {
  const docs = Array.from({ length: slotCount.value }, (_, j) => docIds.value[j] ?? null)
  docs[i] = id || null
  set({ doc_template_ids: docs })
}
// What a link made in the creator ends in when the step sets nothing: the
// template's own choice, sent by fillTemplateComponents.
function keptSuffix(i: number): string | null {
  const all = current.value?.buttons ?? []
  const index = all.map((x, n) => (x.dynamic ? n : -1)).filter((n) => n >= 0)[i]
  const suffix = index === undefined ? null : current.value?.sendValues?.buttons?.[index]?.suffix
  if (!suffix) return null
  if (suffix.source === 'phone') return t('their phone number', 'su teléfono')
  if (suffix.source === 'first_name') return t('their first name', 'su nombre')
  return t(`“${suffix.text}”`, `«${suffix.text}»`)
}
const keptLocation = computed(() => current.value?.sendValues?.location ?? null)
function setSlotText(i: number, text: string) {
  const ps = Array.from({ length: slotCount.value }, (_, j) => params.value[j] ?? null)
  ps[i] = { source: 'text', text }
  set({ button_params: ps })
}

const isMarketingTemplate = computed(() => current.value?.category === 'MARKETING')

// ---- if it cannot go by WhatsApp
// No number, no WhatsApp consent on a marketing rule, WhatsApp not connected,
// or Meta refusing the message: the step sends this email instead
// (runAutomationActions), through the email's own consent and unsubscribe.
const { fields: mergeFields, fillHtml, clinicName, logoUrl } = useMergeSamples()
const fallbackOn = computed(() => config.value.fallback === 'email')
const fallback = computed(() => fallbackEmailConfig(config.value))
const fallbackDesign = computed(() => asEmailDesign(fallback.value.design))
const editingFallback = ref(false)
function setFallback(value: string) {
  if (value !== 'email') return set({ fallback: undefined })
  // What was written before stays, so switching it off and on loses nothing.
  set({ fallback: 'email', fallback_email: asEmailDesign(config.value.fallback_email?.design) ? config.value.fallback_email : { subject: '', ...(config.value.fallback_email ?? {}), design: starterEmailDesign('es') } })
}
function patchFallback(patch: Record<string, any>) {
  set({ fallback_email: { ...fallback.value, ...patch } })
}
const fallbackThumb = computed(() =>
  fallbackDesign.value ? fillHtml(emailDesignHtml(fallbackDesign.value, { clinicName: clinicName.value, logoUrl: logoUrl.value, unsubscribe: b.draft.value.rule.is_marketing ? { page: '#', oneClick: '#' } : null })) : '',
)

// ---- a new template, written here rather than in WhatsApp Manager
const creating = ref(false)
const submitted = ref('')
function templateCreated(created: { name: string }) {
  creating.value = false
  edited.value = ''
  submitted.value = created.name
  b.loadTemplates()
}

// ---- or the chosen one changed, without leaving the automation
const editing = ref(false)
const edited = ref('')
// Approved or not: a rejected one is fixed from here too.
const editable = computed(() => current.value ?? currentInReview.value)
const editBlocker = computed(() => (editable.value ? templateEditBlocker({ ...editable.value, buttons: editable.value.buttons ?? [] }) : null))
function templateEdited(result: EditedTemplateResult) {
  editing.value = false
  submitted.value = ''
  edited.value = result.name
  // The server moved every SAVED step off the old file; this one may have
  // unsaved changes, and saving them would put the old file back.
  const header = config.value.header
  if (header && result.header === 'none') set({ header: undefined })
  else if (header && result.headerMedia && result.previousStoragePath && header.storage_path === result.previousStoragePath) set({ header: { ...result.headerMedia } })
  b.loadTemplates()
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <p v-if="b.templatesError.value" :class="WARN" data-test="templates-error">{{ b.templatesError.value }}</p>
    <label v-else :class="LABEL">
      {{ t('Template approved by Meta', 'Plantilla aprobada por Meta') }}
      <UiSelect class="w-full min-w-0" :model-value="currentKey" data-test="template-select" @update:model-value="selectTemplate(String($event))">
        <option value="" disabled>{{ b.templates.value.length === 0 ? t('No approved templates found', 'No hay plantillas aprobadas') : t('Choose a template…', 'Elige una plantilla…') }}</option>
        <option v-for="tpl in b.templates.value" :key="key(tpl.name, tpl.language)" :value="key(tpl.name, tpl.language)">{{ tpl.name }} · {{ tpl.language }} · {{ tpl.category === 'MARKETING' ? t('Marketing', 'Marketing') : tpl.category === 'UTILITY' ? t('Utility', 'Servicio') : tpl.category }}</option>
      </UiSelect>
    </label>
    <p v-if="currentInReview" :class="WARN" data-test="template-in-review">
      {{ t(`"${currentInReview.name}" is not approved at Meta right now (${reviewWord(currentInReview.status)}). Until it is, this step may not send.`, `«${currentInReview.name}» no está aprobada en Meta ahora mismo (${reviewWord(currentInReview.status)}). Hasta que lo esté, puede que este paso no se envíe.`) }}
    </p>
    <UiBtn v-if="!b.templatesError.value" variant="link" size="sm" class="-mt-2 self-start touch:min-h-11" data-test="template-create" @click="creating = true">+ {{ t('Create a new template', 'Crear una plantilla nueva') }}</UiBtn>
    <p v-if="submitted" :class="NOTE" data-test="template-submitted">
      {{ t(`"${submitted}" was sent to Meta for review. It appears in the list above once approved, usually within minutes.`, `«${submitted}» se ha enviado a Meta para revisión. Aparecerá en la lista de arriba cuando la aprueben, normalmente en unos minutos.`) }}
    </p>
    <UiBtn v-if="editable && !editBlocker" variant="link" size="sm" class="-mt-3 self-start touch:min-h-11" data-test="template-edit" @click="editing = true">{{ t('Edit this template', 'Editar esta plantilla') }}</UiBtn>
    <p v-if="edited" :class="NOTE" data-test="template-edited">
      {{ t(`The change to "${edited}" was sent to Meta. It reviews it again, usually within minutes.`, `El cambio en «${edited}» se ha enviado a Meta. La vuelve a revisar, normalmente en unos minutos.`) }}
    </p>
    <SettingsWhatsAppTemplateDialog v-if="creating" @close="creating = false" @created="templateCreated" />
    <SettingsWhatsAppTemplateDialog v-if="editing && editable" :template="{ ...editable, buttons: editable.buttons ?? [] }" @close="editing = false" @edited="templateEdited" />
    <label v-if="!b.isLead.value" class="flex items-start gap-2 text-[13px] leading-snug text-ink-700">
      <input type="checkbox" class="mt-0.5" :checked="config.purpose === 'recall'" data-test="purpose-recall" @change="set({ purpose: ($event.target as HTMLInputElement).checked ? 'recall' : undefined })" />
      <span class="flex flex-col gap-0.5">
        {{ t('Counts as a recall', 'Cuenta como revisión') }}
        <span :class="HINT">{{ t('Shown as the patient\'s last contact on the Recalls page and grouped with recalls in Reports. A "Más adelante" reply then parks them for two months.', 'Aparece como último contacto en Revisiones y se agrupa con ellas en Informes. Si responde «Más adelante», queda aparcado dos meses.') }}</span>
      </span>
    </label>
    <label v-if="current && !b.isLead.value" class="flex items-start gap-2 text-[13px] leading-snug text-ink-700">
      <input type="checkbox" class="mt-0.5" :checked="!!config.match_patient_language" data-test="match-language" @change="set({ match_patient_language: ($event.target as HTMLInputElement).checked })" />
      <span class="flex flex-col gap-0.5">
        {{ t("Send it in the patient's language", 'Enviarla en el idioma del paciente') }}
        <span :class="HINT">
          {{ languages.length > 1
            ? t(`Approved in ${languages.join(', ')}. Anyone else gets ${current.language}. A form attached below goes in their language too, when it has that version.`, `Aprobada en ${languages.join(', ')}. El resto la recibe en ${current.language}. Un formulario adjunto también va en su idioma, si tiene esa versión.`)
            : t(`Only approved in ${current.language} so far: everyone gets that until Meta approves another language under the same name.`, `Por ahora solo está aprobada en ${current.language}: todos la reciben así hasta que Meta apruebe otro idioma con el mismo nombre.`) }}
        </span>
      </span>
    </label>
    <p v-if="config.template_name && !current && !b.templatesError.value" :class="WARN">
      {{ t(`Set to "${config.template_name}" (${config.template_language || 'es'}), which is not in the approved list any more.`, `Configurada con «${config.template_name}» (${config.template_language || 'es'}), que ya no está entre las aprobadas.`) }}
    </p>

    <div v-if="current?.bodyText" class="flex flex-col gap-1.5">
      <span :class="SECTION">{{ t('Preview', 'Vista previa') }}</span>
      <!-- eslint-disable-next-line vue/no-v-html -- escaped above; only <strong> is added -->
      <div class="whitespace-pre-line rounded-card rounded-tl-[3px] border border-success-border bg-success-bg px-3 py-2.5 text-[13px] leading-relaxed text-ink-900" data-test="template-preview" v-html="preview" />
    </div>

    <!-- Only when the template declares a header that needs filling: Meta
    rejects the whole send if a required header is missing. -->
    <div v-if="headerFormat === 'LOCATION'" class="flex flex-col gap-2 rounded-ctl border border-line bg-surface-subtle p-3" data-test="header-location">
      <span class="text-[12px] font-normal text-ink-700">{{ t('Location shown at the top of the message', 'Ubicación al principio del mensaje') }}</span>
      <div class="grid grid-cols-2 gap-2">
        <AutomationsDraftInput class="w-full min-w-0" inputmode="decimal" :model-value="header.latitude ?? ''" :placeholder="t('Latitude', 'Latitud')" @update:model-value="setLocation({ latitude: $event })" />
        <AutomationsDraftInput class="w-full min-w-0" inputmode="decimal" :model-value="header.longitude ?? ''" :placeholder="t('Longitude', 'Longitud')" @update:model-value="setLocation({ longitude: $event })" />
      </div>
      <UiInput class="w-full min-w-0" :model-value="header.name ?? ''" :placeholder="t('Place name', 'Nombre del sitio')" @update:model-value="setLocation({ name: String($event) })" />
      <UiInput class="w-full min-w-0" :model-value="header.address ?? ''" :placeholder="t('Street address', 'Dirección')" @update:model-value="setLocation({ address: String($event) })" />
      <span v-if="keptLocation" :class="HINT" data-test="header-location-kept">{{ t(`Left empty, it sends the template's own place: ${keptLocation.name || keptLocation.address}.`, `Si lo dejas vacío, envía el sitio de la plantilla: ${keptLocation.name || keptLocation.address}.`) }}</span>
    </div>
    <div v-else-if="headerFormat" class="flex flex-col gap-1.5 rounded-ctl border border-line bg-surface-subtle p-3" data-test="header-media">
      <span class="text-[12px] font-normal text-ink-700">{{ t('File shown at the top of the message', 'Archivo al principio del mensaje') }} ({{ headerFormat.toLowerCase() }})</span>
      <span v-if="header.filename" class="text-[12px] text-ink-700" data-test="header-media-name">{{ header.filename }}</span>
      <input type="file" class="block w-full text-[12px] text-ink-muted file:mr-2 file:rounded-ctl file:border-0 file:bg-chip-bg file:px-2.5 file:py-1.5 file:text-[12px] file:text-ink-700" :disabled="uploading" data-test="header-media-input" @change="upload" />
      <span v-if="uploading" :class="HINT">{{ t('Uploading…', 'Subiendo…') }}</span>
      <span v-if="uploadError" class="text-[12px] text-danger-text">{{ uploadError }}</span>
      <span :class="HINT">{{ t('Stored privately and attached at send time.', 'Se guarda de forma privada y se adjunta al enviar.') }}</span>
    </div>

    <div v-if="variableRows.length > 0 || !current" class="flex flex-col gap-2">
      <span :class="SECTION">{{ t('Variables', 'Variables') }}</span>
      <div v-for="(v, i) in variableRows" :key="i" class="flex items-center gap-2" :data-test="`variable-${i + 1}`">
        <span class="w-10 shrink-0 tabular-nums text-[12px] text-ink-muted" v-text="slotLabel(i)" />
        <UiSelect class="w-full min-w-0" :model-value="v.source" :aria-label="t(`Variable ${i + 1}`, `Variable ${i + 1}`)" @update:model-value="setVariable(i, { source: String($event) })">
          <option value="" disabled>{{ t('Choose…', 'Elige…') }}</option>
          <option v-for="s in VARIABLE_SOURCES" :key="s.value" :value="s.value">{{ say(t, s.label) }}</option>
          <optgroup v-if="answerSources.length" :label="t('Form answers', 'Respuestas del formulario')">
            <option v-for="s in answerSources" :key="s.value" :value="s.value">{{ s.label }}</option>
          </optgroup>
        </UiSelect>
        <UiInput v-if="v.source === 'text'" class="w-full min-w-0" :model-value="v.text ?? ''" :placeholder="t('Fixed value', 'Valor fijo')" @update:model-value="setVariable(i, { text: String($event) })" />
        <!-- A lead who skipped the question still gets the message: an empty
        variable makes Meta refuse the whole thing. -->
        <UiInput
          v-if="v.source?.startsWith(ANSWER_PREFIX)"
          class="w-full min-w-0"
          :model-value="v.fallback ?? ''"
          :placeholder="t(`If unanswered: ${DEFAULT_ANSWER_FALLBACK}`, `Si no respondió: ${DEFAULT_ANSWER_FALLBACK}`)"
          :aria-label="t(`Variable ${i + 1} if they did not answer`, `Variable ${i + 1} si no respondió`)"
          :title="t('Sent when the lead left this question blank', 'Se envía si el lead dejó esta pregunta en blanco')"
          data-test="answer-fallback"
          @update:model-value="setVariable(i, { fallback: String($event) })"
        />
        <UiIconBtn v-if="!current" icon="close" size="md" tone="danger" :label="t('Remove variable', 'Quitar variable')" @click="removeVariable(i)" />
      </div>
      <!-- An empty slot is not left empty: the sender fills it with the first
      name so Meta does not refuse the message (runAutomationActions.ts). Say
      so, or "por lo de" + slot 2 quietly goes out as "por lo de Martín". -->
      <p v-for="n in unassignedSlots" :key="`unassigned-${n}`" class="rounded-ctl border border-warning-border bg-warning-bg px-3 py-2 text-[12.5px] leading-snug text-warning-text" :data-test="`variable-${n}-unassigned`">
        {{ unassignedWarning(n) }}
      </p>
      <UiBtn v-if="!current" variant="link" size="sm" @click="addVariable" class="self-start touch:min-h-11">+ {{ t('Add variable', 'Añadir variable') }}</UiBtn>
      <p v-if="b.isLead.value" :class="HINT" data-test="variables-lead-hint">
        {{
          b.leadQuestions.value.length
            ? t("Filled in from each lead's details, or from what they answered on the form they came in through.", 'Se rellenan con los datos de cada lead o con lo que respondió en el formulario por el que llegó.')
            : t("Filled in from each lead's details. Form answers appear here once a lead has come in through a form with questions.", 'Se rellenan con los datos de cada lead. Las respuestas del formulario aparecen aquí cuando llegue un lead desde un formulario con preguntas.')
        }}
      </p>
      <p v-else :class="HINT">{{ t("Filled in from each patient's details or their appointment.", 'Se rellenan con los datos de cada paciente o de su cita.') }}</p>
    </div>

    <div class="flex flex-col gap-2">
      <span :class="SECTION">{{ bodyDocSlot ? t('Document', 'Documento') : t('Buttons', 'Botones') }}</span>
      <div v-for="i in slotCount" :key="i" class="flex flex-col gap-1.5" :data-test="`button-slot-${i - 1}`">
        <label v-if="!bodyDocSlot" :class="LABEL">
          {{ t(`Button "${dynamicButtons[i - 1]?.text || i}"`, `Botón «${dynamicButtons[i - 1]?.text || i}»`) }}
          <UiSelect class="w-full min-w-0" :model-value="slotSource(i - 1)" @update:model-value="setSlot(i - 1, String($event))">
            <option v-for="s in BUTTON_PARAM_SOURCES" :key="s.value" :value="s.value">{{ say(t, s.label) }}</option>
          </UiSelect>
        </label>
        <UiSelect
          v-if="bodyDocSlot || slotSource(i - 1) === 'doc'"
          class="w-full min-w-0"
          :model-value="docIds[i - 1] ?? ''"
          :aria-label="t('Document', 'Documento')"
          data-test="doc-select"
          @update:model-value="setSlotDoc(i - 1, String($event))"
        >
          <option value="">{{ t('No document', 'Sin documento') }}</option>
          <option v-for="d in b.docTemplates.value" :key="d.id" :value="d.id">{{ d.title }}</option>
        </UiSelect>
        <UiInput v-if="!bodyDocSlot && slotSource(i - 1) === 'text'" class="w-full min-w-0" :model-value="params[i - 1]?.text ?? ''" :placeholder="t('What goes at the end of the link', 'Lo que va al final del enlace')" @update:model-value="setSlotText(i - 1, String($event))" />
        <span v-if="!bodyDocSlot && slotSource(i - 1) === '' && keptSuffix(i - 1)" :class="HINT" :data-test="`button-slot-${i - 1}-kept`">{{ t(`By default it ends in ${keptSuffix(i - 1)}, as the template was made.`, `Por defecto termina en ${keptSuffix(i - 1)}, como se hizo la plantilla.`) }}</span>
      </div>
      <p v-if="bodyDocSlot" :class="HINT">{{ t('Sent as the last variable, after the ones above.', 'Se envía como la última variable, después de las de arriba.') }}</p>
      <label v-if="docIds.some(Boolean) && !b.isLead.value" class="flex items-start gap-2 text-[13px] leading-snug text-ink-700">
        <input type="checkbox" class="mt-0.5" :checked="config.skip_if_form_done === true" data-test="skip-if-form-done" @change="set({ skip_if_form_done: ($event.target as HTMLInputElement).checked || undefined })" />
        <span class="flex flex-col gap-0.5">
          {{ t('Do not send this message if the form is already filled in', 'No enviar este mensaje si ya ha rellenado el formulario') }}
          <span :class="HINT">{{ t('For a form asked once, like the first visit one.', 'Para un formulario que se pide una sola vez, como el de primera visita.') }}</span>
        </span>
      </label>
    </div>

    <div class="flex flex-col gap-2.5 border-t border-line-divider pt-4" data-test="whatsapp-session">
      <label class="flex items-start gap-2 text-[13px] leading-snug text-ink-700">
        <input type="checkbox" class="mt-0.5" :checked="sessionOn" data-test="whatsapp-session-on" @change="setSessionOn(($event.target as HTMLInputElement).checked)" />
        <span class="flex flex-col gap-0.5">
          {{ t('If they wrote in the last 24 hours, send this instead', 'Si escribió en las últimas 24 horas, enviar esto en su lugar') }}
          <span :class="HINT">{{ t('WhatsApp lets you write freely, a voice note included, for 24 hours after their last message. Everyone else gets the template above, and so does a test send.', 'WhatsApp deja escribir libremente, nota de voz incluida, durante 24 horas desde su último mensaje. Los demás reciben la plantilla de arriba, y la prueba también.') }}</span>
        </span>
      </label>
      <template v-if="sessionOn">
        <label :class="LABEL">
          {{ t('Message', 'Mensaje') }}
          <UiTextarea
            class="w-full min-w-0 min-h-[96px]"
            :model-value="session.text ?? ''"
            :placeholder="t('Hi {{first_name}}! …', '¡Hola {{first_name}}! …')"
            maxlength="4096"
            data-test="whatsapp-session-text"
            @update:model-value="patchSession({ text: $event ?? '' })"
          />
        </label>
        <div class="flex flex-col gap-1.5 rounded-ctl border border-line bg-surface-subtle p-3" data-test="whatsapp-session-audio">
          <span class="text-[12px] font-normal text-ink-700">{{ t('Voice note (optional), sent after the message', 'Nota de voz (opcional), se envía después del mensaje') }}</span>
          <div v-if="session.audio" class="flex items-center gap-2 text-[12px] text-ink-700">
            <span data-test="whatsapp-session-audio-name">{{ session.audio.filename || t('Audio', 'Audio') }}</span>
            <UiIconBtn icon="close" size="md" tone="danger" :label="t('Remove voice note', 'Quitar nota de voz')" data-test="whatsapp-session-audio-remove" @click="patchSession({ audio: undefined })" />
          </div>
          <input type="file" accept="audio/*" class="block w-full text-[12px] text-ink-muted file:mr-2 file:rounded-ctl file:border-0 file:bg-chip-bg file:px-2.5 file:py-1.5 file:text-[12px] file:text-ink-700" :disabled="audioUploading" data-test="whatsapp-session-audio-input" @change="uploadAudio" />
          <span v-if="audioUploading" :class="HINT">{{ t('Uploading…', 'Subiendo…') }}</span>
          <span v-if="audioError" class="text-[12px] text-danger-text">{{ audioError }}</span>
        </div>
      </template>
    </div>

    <div class="flex flex-col gap-2.5 border-t border-line-divider pt-4" data-test="whatsapp-fallback">
      <label :class="LABEL">
        {{ t('If it cannot go by WhatsApp', 'Si no se puede por WhatsApp') }}
        <UiSelect class="w-full min-w-0" :model-value="fallbackOn ? 'email' : ''" data-test="whatsapp-fallback-select" @update:model-value="setFallback(String($event))">
          <option value="email">{{ t('Send it by email', 'Enviarlo por email') }}</option>
          <option value="">{{ t('Send nothing', 'No enviar nada') }}</option>
        </UiSelect>
      </label>
      <p :class="HINT">
        {{ b.draft.value.rule.is_marketing
          ? t('For whoever has no phone, did not accept marketing WhatsApp, or when Meta refuses the message. The email still only reaches those who accepted marketing email.', 'Para quien no tiene teléfono, no aceptó WhatsApp comercial, o si Meta rechaza el mensaje. El email solo llega a quien aceptó email comercial.')
          : t('For whoever has no phone or WhatsApp, or when Meta refuses the message.', 'Para quien no tiene teléfono ni WhatsApp, o si Meta rechaza el mensaje.') }}
      </p>
      <template v-if="fallbackOn">
        <label :class="LABEL">
          {{ t('Email subject', 'Asunto del email') }}
          <AutomationsMergeFieldInput
            :model-value="fallback.subject ?? ''"
            :variables="mergeFields"
            :placeholder="t('What the patient sees in their inbox', 'Lo que el paciente ve en su bandeja')"
            test-id="whatsapp-fallback-subject"
            @update:model-value="patchFallback({ subject: $event })"
          />
        </label>
        <AutomationsEmailSenderFields :config="fallback" @update="patchFallback" />
        <div class="grid items-start gap-3 sm:grid-cols-[150px_minmax(0,1fr)]">
          <button type="button" class="relative h-[180px] overflow-hidden rounded-ctl border border-line bg-surface-subtle text-left" :aria-label="t('Edit email', 'Editar email')" data-test="whatsapp-fallback-thumbnail" @click="editingFallback = true">
            <iframe v-if="fallbackThumb" :srcdoc="fallbackThumb" sandbox="" tabindex="-1" aria-hidden="true" class="pointer-events-none absolute left-0 top-0 h-[720px] w-[600px] origin-top-left scale-[.25] border-0" />
          </button>
          <div class="flex flex-col gap-2">
            <UiBtn variant="primary" class="self-start" data-test="whatsapp-fallback-edit" @click="editingFallback = true">{{ t('Edit email', 'Editar email') }}</UiBtn>
            <p :class="HINT">{{ t('Its own email, with blocks and the clinic\'s branding. The People tab shows who got it this way.', 'Un email propio, con bloques y la marca de la clínica. En Personas se ve a quién le llegó así.') }}</p>
          </div>
        </div>
        <AutomationsEmailBuilder v-if="editingFallback" :step-id="stepId" field="fallback_email" @close="editingFallback = false" />
      </template>
    </div>

    <p v-if="b.draft.value.rule.is_marketing" :class="NOTE">
      {{ fallbackOn
        ? t('This automation is marked as marketing: only patients who accepted marketing WhatsApp receive it. The rest get the email above if they accepted marketing email, and nothing otherwise.', 'Esta automatización es comercial: solo la reciben por WhatsApp los pacientes que lo aceptaron. Los demás reciben el email de arriba si aceptaron email comercial, y nada si no.')
        : t('This automation is marked as marketing: only patients who accepted marketing WhatsApp receive it. The rest carry on without being sent anything.', 'Esta automatización es comercial: solo la reciben los pacientes que aceptaron WhatsApp comercial. Los demás siguen sin que se les envíe nada.') }}
    </p>
    <p v-else-if="isMarketingTemplate" :class="WARN">
      {{ t('Meta classes this template as marketing. If the message is promotional, mark the automation as marketing in Settings so only patients who accepted it receive it.', 'Meta clasifica esta plantilla como marketing. Si el mensaje es promocional, marca la automatización como comercial en Ajustes para que solo la reciban quienes lo aceptaron.') }}
    </p>
  </div>
</template>
