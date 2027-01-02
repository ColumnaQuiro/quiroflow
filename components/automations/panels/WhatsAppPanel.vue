<script setup lang="ts">
import { BUTTON_PARAM_SOURCES, VARIABLE_SOURCES, say } from '~/utils/automationCatalog'
import { ANSWER_PREFIX, DEFAULT_ANSWER_FALLBACK } from '~/utils/automationFields'
import { CHECK, CHECK_ROW, HINT, LABEL, LINE, ROWS, SECTION, WARN } from '~/utils/automationUi'
import { serverMessage } from '~/utils/serverMessage'
import { WHATSAPP_HEADER_MEDIA_MAX_BYTES, whatsappHeaderMediaProblem } from '~/utils/whatsappHeaderMedia'
import { isFormButton, type EditedTemplateResult } from '~/utils/whatsappTemplateDraft'
import { asEmailDesign, emailDesignHtml, starterEmailDesign } from '~/utils/emailDesign'
import { fallbackEmailConfig } from '~/utils/automationFallback'
import { appointmentReplyIntent } from '~/utils/appointmentReply'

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

const headerFormat = computed(() => current.value?.mediaHeaderFormat ?? (config.value.header?.type ? String(config.value.header.type).toUpperCase() : null))
const supabase = useSupabaseClient()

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
function setSlotText(i: number, text: string) {
  const ps = Array.from({ length: slotCount.value }, (_, j) => params.value[j] ?? null)
  ps[i] = { source: 'text', text }
  set({ button_params: ps })
}

// ---- the buttons they can answer with
// What a tap does is the webhook's (server/api/whatsapp/webhook.post.ts),
// read from the button's words: said here, so nobody has to guess. Anything
// else a button says goes to the Inbox like a typed message.
const quickReplies = computed(() => (current.value?.buttons ?? []).filter((x) => x.type === 'QUICK_REPLY'))
function tapMeans(text: string): string {
  switch (appointmentReplyIntent(text, { button: true })) {
    case 'confirmed':
      return t('Marks the visit as confirmed', 'Marca la cita como confirmada')
    case 'reschedule_requested':
      return t('Sends the link to change it', 'Le manda el enlace para cambiarla')
    case 'cancelled':
      return t('Cancels the visit', 'Cancela la cita')
    default:
      return t('Reaches the Inbox', 'Llega a la Bandeja')
  }
}

// ---- «Más opciones»: open when something in it needs an answer
const needsMore = computed(() => docIds.value.some(Boolean) && bodyDocSlot.value)
const languageName = (code: string) => {
  const name = new Intl.DisplayNames([t('en-GB', 'es-ES')], { type: 'language' }).of(code.replace('_', '-')) ?? code
  return name.replace(/\s*\(.*\)$/, '')
}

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
// A fixed value or an answer's fallback takes a second field: one per line then.
const roomy = computed(() => variableRows.value.some((v) => v.source === 'text' || v.source?.startsWith(ANSWER_PREFIX)))
</script>

<template>
  <div class="flex flex-col gap-6">
    <div class="flex flex-col gap-2.5">
      <p v-if="b.templatesError.value" :class="WARN" data-test="templates-error">{{ b.templatesError.value }}</p>
      <label v-else :class="LABEL">
        {{ t('Template approved by Meta', 'Plantilla aprobada por Meta') }}
        <UiSelect class="w-full min-w-0" :model-value="currentKey" data-test="template-select" @update:model-value="selectTemplate(String($event))">
          <option value="" disabled>{{ b.templates.value.length === 0 ? t('No approved templates found', 'No hay plantillas aprobadas') : t('Choose a template…', 'Elige una plantilla…') }}</option>
          <option v-for="tpl in b.templates.value" :key="key(tpl.name, tpl.language)" :value="key(tpl.name, tpl.language)">{{ tpl.name }} · {{ languageName(tpl.language) }}</option>
        </UiSelect>
      </label>
      <div v-if="!b.templatesError.value" class="flex flex-wrap gap-x-4 gap-y-1">
        <UiBtn v-if="editable && !editBlocker" variant="link" tone="ink" inline class="touch:min-h-11" data-test="template-edit" @click="editing = true">{{ t('Edit template', 'Editar plantilla') }}</UiBtn>
        <UiBtn variant="link" tone="ink" inline class="touch:min-h-11" data-test="template-create" @click="creating = true">{{ t('Create a new one', 'Crear una nueva') }}</UiBtn>
      </div>
      <p v-if="currentInReview" :class="WARN" data-test="template-in-review">
        {{ t(`"${currentInReview.name}" is not approved at Meta right now (${reviewWord(currentInReview.status)}). Until it is, this step may not send.`, `«${currentInReview.name}» no está aprobada en Meta ahora mismo (${reviewWord(currentInReview.status)}). Hasta que lo esté, puede que este paso no se envíe.`) }}
      </p>
      <p v-if="submitted" :class="HINT" data-test="template-submitted">
        {{ t(`"${submitted}" was sent to Meta for review. It appears in the list above once approved, usually within minutes.`, `«${submitted}» se ha enviado a Meta para revisión. Aparecerá en la lista de arriba cuando la aprueben, normalmente en unos minutos.`) }}
      </p>
      <p v-if="edited" :class="HINT" data-test="template-edited">
        {{ t(`The change to "${edited}" was sent to Meta. It reviews it again, usually within minutes.`, `El cambio en «${edited}» se ha enviado a Meta. La vuelve a revisar, normalmente en unos minutos.`) }}
      </p>
      <p v-if="config.template_name && !current && !currentInReview && !b.templatesError.value" :class="WARN">
        {{ t(`Set to "${config.template_name}" (${config.template_language || 'es'}), which is not in the approved list any more.`, `Configurada con «${config.template_name}» (${config.template_language || 'es'}), que ya no está entre las aprobadas.`) }}
      </p>
    </div>
    <SettingsWhatsAppTemplateDialog v-if="creating" @close="creating = false" @created="templateCreated" />
    <SettingsWhatsAppTemplateDialog v-if="editing && editable" :template="{ ...editable, buttons: editable.buttons ?? [] }" @close="editing = false" @edited="templateEdited" />

    <div v-if="current?.bodyText" class="flex flex-col gap-2">
      <span :class="SECTION">{{ t('Preview', 'Vista previa') }}</span>
      <!-- eslint-disable-next-line vue/no-v-html -- escaped above; only <strong> is added -->
      <div class="whitespace-pre-line rounded-card rounded-bl-[3px] bg-surface-subtle px-3.5 py-3 text-[14.5px] leading-relaxed text-ink-900 [&_strong]:font-semibold" data-test="template-preview" v-html="preview" />
      <div v-if="quickReplies.length" class="-mt-0.5 flex flex-wrap gap-1.5">
        <span v-for="(q, i) in quickReplies" :key="i" class="flex-1 whitespace-nowrap rounded-ctl bg-surface-subtle px-3 py-2 text-center text-[14px] text-ink-900">{{ q.text }}</span>
      </div>
    </div>

    <AutomationsPanelsTemplateHeader v-if="headerFormat" :format="headerFormat" :header="config.header ?? {}" :kept-location="current?.sendValues?.location ?? null" @update="set({ header: $event })" />

    <div v-if="variableRows.length > 0 || !current" class="flex flex-col gap-2">
      <span :class="SECTION">{{ t('Variables', 'Variables') }}</span>
      <div class="grid gap-x-4 gap-y-2" :class="variableRows.length > 2 && !roomy ? 'sm:grid-cols-2' : ''">
      <div v-for="(v, i) in variableRows" :key="i" class="flex items-center gap-2" :data-test="`variable-${i + 1}`">
        <span class="w-9 shrink-0 text-[14px] tabular-nums text-ink-muted" v-text="slotLabel(i)" />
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
      </div>
      <!-- An empty slot is not left empty: the sender fills it with the first
      name so Meta does not refuse the message (runAutomationActions.ts). Say
      so, or "por lo de" + slot 2 quietly goes out as "por lo de Martín". -->
      <p v-for="n in unassignedSlots" :key="`unassigned-${n}`" class="text-[13px] leading-snug text-warning-text" :data-test="`variable-${n}-unassigned`">
        {{ unassignedWarning(n) }}
      </p>
      <UiBtn v-if="!current" variant="link" tone="ink" inline class="self-start touch:min-h-11" @click="addVariable">+ {{ t('Add variable', 'Añadir variable') }}</UiBtn>
      <p v-if="b.isLead.value" :class="HINT" data-test="variables-lead-hint">
        {{
          b.leadQuestions.value.length
            ? t("Filled in from each lead's details, or from what they answered on the form they came in through.", 'Se rellenan con los datos de cada lead o con lo que respondió en el formulario por el que llegó.')
            : t("Filled in from each lead's details. Form answers appear here once a lead has come in through a form with questions.", 'Se rellenan con los datos de cada lead. Las respuestas del formulario aparecen aquí cuando llegue un lead desde un formulario con preguntas.')
        }}
      </p>
    </div>

    <div v-if="quickReplies.length" class="flex flex-col gap-1.5" data-test="quick-replies">
      <span :class="SECTION">{{ t('When they tap a button', 'Cuando pulsa un botón') }}</span>
      <div :class="[ROWS, 'border-t-0']">
        <div v-for="(q, i) in quickReplies" :key="i" class="flex items-baseline justify-between gap-4 py-3"><span :class="LINE">«{{ q.text }}»</span><span class="text-right" :class="HINT">{{ tapMeans(q.text) }}</span></div>
      </div>
      <p :class="HINT">{{ t('If they write instead, the conversation goes to the Inbox as always.', 'Si escribe en vez de pulsar, la conversación va a la Bandeja como siempre.') }}</p>
    </div>

    <template v-if="!bodyDocSlot">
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
        <label v-if="docIds.some(Boolean) && !b.isLead.value" :class="CHECK_ROW">
          <input type="checkbox" :class="CHECK" :checked="config.skip_if_form_done === true" data-test="skip-if-form-done" @change="set({ skip_if_form_done: ($event.target as HTMLInputElement).checked || undefined })" />
          <span class="flex flex-col gap-0.5">
            {{ t('Do not send this message if the form is already filled in', 'No enviar este mensaje si ya ha rellenado el formulario') }}
            <span :class="HINT">{{ t('For a form asked once, like the first visit one.', 'Para un formulario que se pide una sola vez, como el de primera visita.') }}</span>
          </span>
        </label>
      </div>
    </template>

    <div v-if="!b.isLead.value" class="flex flex-col gap-3">
      <div class="flex items-center gap-1">
        <label :class="CHECK_ROW">
          <input type="checkbox" :class="CHECK" :checked="config.purpose === 'recall'" data-test="purpose-recall" @change="set({ purpose: ($event.target as HTMLInputElement).checked ? 'recall' : undefined })" />
          {{ t('It is to win patients back', 'Es para recuperar pacientes') }}
        </label>
        <UiInfoTip :text="t('It shows in Recalls as the last contact. If they answer &quot;Later&quot;, they are parked for two months.', 'Sale en Recuperaciones como último contacto. Si responde «Más adelante», queda aparcado dos meses.')" />
      </div>
      <label v-if="current" :class="CHECK_ROW">
        <input type="checkbox" :class="CHECK" :checked="!!config.match_patient_language" data-test="match-language" @change="set({ match_patient_language: ($event.target as HTMLInputElement).checked })" />
        <span class="flex flex-col gap-0.5">
          {{ t("Send it in the patient's language", 'Enviarla en el idioma del paciente') }}
          <span :class="HINT">
            {{ languages.length > 1
              ? t(`Approved in ${languages.map(languageName).join(', ')}. Anyone else gets ${languageName(current.language)}.`, `Aprobada en ${languages.map(languageName).join(', ')}. El resto la recibe en ${languageName(current.language)}.`)
              : t(`Only approved in ${languageName(current.language)} for now: everyone gets it that way.`, `Ahora solo está aprobada en ${languageName(current.language)}: todos la reciben así.`) }}
          </span>
        </span>
      </label>
    </div>

    <AutomationsMoreOptions :open="needsMore" test-id="whatsapp-more" :summary="bodyDocSlot ? t('Attached document · if they wrote in the last 24 h · if it cannot go by WhatsApp', 'Documento adjunto · si escribió en las últimas 24 h · si no se puede por WhatsApp') : t('If they wrote in the last 24 h · if it cannot go by WhatsApp', 'Si escribió en las últimas 24 h · si no se puede por WhatsApp')">
      <template v-if="bodyDocSlot">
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
          <label v-if="docIds.some(Boolean) && !b.isLead.value" :class="CHECK_ROW">
            <input type="checkbox" :class="CHECK" :checked="config.skip_if_form_done === true" data-test="skip-if-form-done" @change="set({ skip_if_form_done: ($event.target as HTMLInputElement).checked || undefined })" />
            <span class="flex flex-col gap-0.5">
              {{ t('Do not send this message if the form is already filled in', 'No enviar este mensaje si ya ha rellenado el formulario') }}
              <span :class="HINT">{{ t('For a form asked once, like the first visit one.', 'Para un formulario que se pide una sola vez, como el de primera visita.') }}</span>
            </span>
          </label>
        </div>
      </template>
      <div class="flex flex-col gap-2.5" data-test="whatsapp-session">
        <label :class="CHECK_ROW">
          <input type="checkbox" :class="CHECK" :checked="sessionOn" data-test="whatsapp-session-on" @change="setSessionOn(($event.target as HTMLInputElement).checked)" />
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
          <div class="flex flex-col gap-1.5" data-test="whatsapp-session-audio">
            <span class="text-[13px] text-ink-muted">{{ t('Voice note (optional), sent after the message', 'Nota de voz (opcional), se envía después del mensaje') }}</span>
            <div v-if="session.audio" class="flex items-center gap-2 text-[14.5px] text-ink-900">
              <span data-test="whatsapp-session-audio-name">{{ session.audio.filename || t('Audio', 'Audio') }}</span>
              <UiIconBtn icon="close" size="md" tone="danger" :label="t('Remove voice note', 'Quitar nota de voz')" data-test="whatsapp-session-audio-remove" @click="patchSession({ audio: undefined })" />
            </div>
            <input type="file" accept="audio/*" class="block w-full text-[13px] text-ink-muted file:mr-2 file:rounded-ctl file:border-0 file:bg-chip-bg file:px-2.5 file:py-1.5 file:text-[13px] file:text-ink-700" :disabled="audioUploading" data-test="whatsapp-session-audio-input" @change="uploadAudio" />
            <span v-if="audioUploading" :class="HINT">{{ t('Uploading…', 'Subiendo…') }}</span>
            <span v-if="audioError" class="text-[13px] text-danger-text">{{ audioError }}</span>
          </div>
        </template>
      </div>

      <div class="flex flex-col gap-2.5" data-test="whatsapp-fallback">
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
          <div class="flex flex-col gap-2">
            <div class="flex items-baseline justify-between gap-4">
              <span :class="SECTION">{{ t('Message', 'Mensaje') }}</span>
              <UiBtn variant="link" tone="ink" inline data-test="whatsapp-fallback-edit" @click="editingFallback = true">{{ t('Edit the design', 'Editar el diseño') }}</UiBtn>
            </div>
            <!-- ui-primitives-ok: the email itself, in small, opens its editor -->
            <button type="button" class="relative h-[220px] w-full overflow-hidden rounded-ctl border border-line bg-surface-subtle text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-900" :aria-label="t('Edit the design', 'Editar el diseño')" data-test="whatsapp-fallback-thumbnail" @click="editingFallback = true">
              <iframe v-if="fallbackThumb" :srcdoc="fallbackThumb" sandbox="" tabindex="-1" aria-hidden="true" class="pointer-events-none absolute left-1/2 top-0 h-[320px] w-[600px] origin-top -translate-x-1/2 scale-[.7] border-0" />
            </button>
          </div>
          <AutomationsEmailBuilder v-if="editingFallback" :step-id="stepId" field="fallback_email" @close="editingFallback = false" />
        </template>
      </div>
    </AutomationsMoreOptions>
  </div>
</template>
