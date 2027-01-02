<script setup lang="ts">
import { CHECK, CHECK_ROW, HINT, LABEL, SECTION, SEGMENT_WRAP, segmentBtn } from '~/utils/automationUi'
import { automationEmailHtml, emptyBodyPlaceholderHtml, DEFAULT_BOOKING_BUTTON_TEXT, DEFAULT_FORM_BUTTON_TEXT } from '~/utils/automationEmail'
import { asEmailDesign, emailDesignHtml, emailStepSendsForm, legacyEmailDesign, withFormButton, type EmailBranding } from '~/utils/emailDesign'
import { emailSenderFor } from '~/utils/automationFallback'

// An email step, in the drawer beside the canvas.
//
// An email built from blocks (config.design) shows its subject, preview text
// and a thumbnail here, and is edited full screen (AutomationsEmailBuilder).
//
// An email written before the block editor existed keeps its plain editor
// and renders exactly as it always has -- subject and body, with the logo
// and booking-button switches -- until someone chooses "Switch to blocks",
// which carries the body over into a text block. Nothing converts on its own:
// some of these are recalls already sending.

const props = defineProps<{ stepId: string }>()
const b = useBuilder()
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const config = computed(() => b.stepsById.value.get(props.stepId)!.config)
const set = (patch: Record<string, any>) => b.updateStepConfig(props.stepId, patch)
const { fields, fillHtml, fillText, sample, clinicName, logoUrl, bookingUrl, viewAs } = useMergeSamples()

const design = computed(() => asEmailDesign(config.value.design))
const editing = ref(false)
onMounted(() => {
  // Straight into the editor for a step just added from the "+" -- once:
  // coming back to it after Done shows the drawer.
  if (design.value && !b.savedStep(props.stepId) && !openedOnce.has(props.stepId)) {
    openedOnce.add(props.stepId)
    editing.value = true
  }
})
function switchToBlocks() {
  set({ design: legacyEmailDesign(config.value) })
  editing.value = true
}

// The form the email carries: each patient gets their own copy of it, filed
// on their record, behind a button or a {{form_link}} in the email. Choosing
// one puts a button to it in the email when nothing links to it yet; taking
// it away leaves the email alone, and the step's checks say what is left.
const formId = computed<string>(() => config.value.doc_template_id ?? '')
const formTitle = computed(() => b.docTemplates.value.find((d) => d.id === formId.value)?.title ?? '')
const formLinked = computed(() => emailStepSendsForm(config.value))
function setForm(id: string) {
  if (!id) return set({ doc_template_id: undefined })
  if (design.value) set({ doc_template_id: id, design: withFormButton(design.value) })
  else set({ doc_template_id: id, ...(formLinked.value ? {} : { form_button: true }) })
}

const clinicBranding = ref<EmailBranding | null>(null)
onMounted(async () => {
  const { data } = await supabase.from('accounts').select('email_branding').eq('id', store.accountId!).maybeSingle()
  clinicBranding.value = (data?.email_branding as EmailBranding | null) ?? null
})

const previewSubject = computed(() => fillText(config.value.subject ?? ''))
// Who it says it is from, and where a reply goes, for the patient on show.
const previewSender = computed(() =>
  emailSenderFor(config.value, {
    clinicName: viewAs.value?.sender.clinicName ?? clinicName.value,
    clinicEmail: viewAs.value?.sender.clinicEmail ?? null,
    usualPractitionerName: viewAs.value ? viewAs.value.sender.usualPractitionerName : sample('usual_practitioner_name'),
  }),
)
const previewReplyTo = computed(() => previewSender.value.replyTo ?? (config.value.reply_to?.kind === 'custom' ? '' : t("The clinic's email", 'El email de la clínica')))
const unsubscribe = computed(() => (b.draft.value.rule.is_marketing || design.value?.unsubscribe ? { page: '#', oneClick: '#' } : null))
const previewHtml = computed(() => {
  if (design.value) {
    return fillHtml(emailDesignHtml(design.value, { clinicName: clinicName.value, logoUrl: logoUrl.value, branding: clinicBranding.value, unsubscribe: unsubscribe.value }))
  }
  const html = automationEmailHtml(fillHtml(config.value.body ?? '') || emptyBodyPlaceholderHtml(t('Your message appears here.', 'Aquí aparece tu mensaje.')), {
    clinicName: clinicName.value,
    // A marketing email carries the unsubscribe footer; shown so it is no surprise.
    unsubscribe: unsubscribe.value,
    logoUrl: config.value.include_logo ? logoUrl.value : null,
    button: config.value.booking_button && bookingUrl.value ? { text: config.value.booking_button_text ?? '', url: bookingUrl.value } : null,
    formButton: config.value.form_button ? { text: config.value.form_button_text ?? '', url: sample('form_link') } : null,
  })
  return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"></head><body style="margin:0">${html}</body></html>`
})

// The preview at a phone's width as well, since most patients read it there.
const device = ref<'desktop' | 'mobile'>('desktop')
const previewing = ref(false)
// Folded away unless something in it needs looking at.
const needsForm = computed(() => !!formId.value && !formLinked.value)
</script>

<script lang="ts">
// Which new steps have already been opened in the editor, for every instance
// of this panel: the drawer remounts it each time the step is selected.
const openedOnce = new Set<string>()
</script>

<template>
  <div class="flex flex-col gap-6">
    <div class="flex flex-col gap-2">
      <span :class="SECTION">{{ t('Subject', 'Asunto') }}</span>
      <AutomationsMergeFieldInput
        :model-value="config.subject ?? ''"
        :variables="fields"
        :label="t('Subject', 'Asunto')"
        :placeholder="t('What the patient sees in their inbox', 'Lo que el paciente ve en su bandeja')"
        test-id="email-subject"
        @update:model-value="set({ subject: $event })"
      />
    </div>

    <!-- Built from blocks -->
    <template v-if="design">
      <div class="flex flex-col gap-2">
        <span :class="SECTION">{{ t('Preview text', 'Texto de vista previa') }}</span>
        <AutomationsMergeFieldInput
          :model-value="design.preheader ?? ''"
          :variables="fields"
          :label="t('Preview text', 'Texto de vista previa')"
          :placeholder="t('Shown after the subject in the inbox', 'Se ve tras el asunto en la bandeja')"
          test-id="email-preheader"
          @update:model-value="set({ design: { ...design, preheader: $event } })"
        />
      </div>
      <div class="flex flex-col gap-2">
        <div class="flex items-baseline justify-between gap-4">
          <span :class="SECTION">{{ t('Message', 'Mensaje') }}</span>
          <UiBtn variant="link" tone="ink" inline data-test="email-edit" @click="editing = true">{{ t('Edit the design', 'Editar el diseño') }}</UiBtn>
        </div>
        <!-- ui-primitives-ok: the email itself, in small, opens its editor -->
        <button type="button" class="relative h-[300px] w-full overflow-hidden rounded-ctl border border-line bg-surface-subtle text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-900" :aria-label="t('Edit the design', 'Editar el diseño')" data-test="email-thumbnail" @click="editing = true">
          <!-- 600px of email, shown at the width of the panel. -->
          <iframe :srcdoc="previewHtml" sandbox="" tabindex="-1" aria-hidden="true" class="pointer-events-none absolute left-1/2 top-0 h-[440px] w-[600px] origin-top -translate-x-1/2 scale-[.7] border-0" />
        </button>
      </div>
      <AutomationsEmailBuilder v-if="editing" :step-id="stepId" @close="editing = false" />
    </template>

    <!-- Written in the plain editor -->
    <template v-else>
      <div class="flex flex-col gap-2">
        <div class="flex items-baseline justify-between gap-4" data-test="email-switch">
          <span :class="SECTION">{{ t('Message', 'Mensaje') }}</span>
          <UiBtn variant="link" tone="ink" inline :title="t('Images, columns and buttons. What is written comes along as it is.', 'Imágenes, columnas y botones. Lo escrito pasa tal cual.')" data-test="email-switch-blocks" @click="switchToBlocks">{{ t('Design with blocks', 'Diseñar con bloques') }}</UiBtn>
        </div>
        <AutomationsRichTextEditor :key="stepId" :model-value="config.body ?? ''" :variables="fields" @update:model-value="set({ body: $event })" />
      </div>

      <div class="flex flex-col gap-3" data-test="email-blocks">
        <label :class="CHECK_ROW">
          <input type="checkbox" :class="CHECK" :checked="!!config.include_logo" :disabled="!logoUrl" data-test="email-include-logo" @change="set({ include_logo: ($event.target as HTMLInputElement).checked })" />
          <span class="flex flex-col gap-0.5">{{ t('Clinic logo on top', 'Logo de la clínica arriba') }}<span v-if="!logoUrl" :class="HINT">{{ t('Upload one in Settings › Clinics.', 'Súbelo en Ajustes › Clínicas.') }}</span></span>
        </label>
        <label v-if="formId || config.form_button" :class="CHECK_ROW">
          <input type="checkbox" :class="CHECK" :checked="!!config.form_button" data-test="email-form-button" @change="set({ form_button: ($event.target as HTMLInputElement).checked })" />
          {{ t('Button to fill in the form', 'Botón para rellenar el formulario') }}
        </label>
        <div v-if="config.form_button" class="pl-7">
          <UiInput class="w-full min-w-0" :model-value="config.form_button_text ?? ''" :placeholder="DEFAULT_FORM_BUTTON_TEXT" :aria-label="t('Button text', 'Texto del botón')" data-test="email-form-button-text" @update:model-value="set({ form_button_text: String($event) })" />
        </div>
        <label :class="CHECK_ROW">
          <input type="checkbox" :class="CHECK" :checked="!!config.booking_button" data-test="email-booking-button" @change="set({ booking_button: ($event.target as HTMLInputElement).checked })" />
          {{ t('Button to book online', 'Botón para reservar online') }}
        </label>
        <div v-if="config.booking_button" class="pl-7">
          <UiInput class="w-full min-w-0" :model-value="config.booking_button_text ?? ''" :placeholder="DEFAULT_BOOKING_BUTTON_TEXT" :aria-label="t('Button text', 'Texto del botón')" data-test="email-booking-button-text" @update:model-value="set({ booking_button_text: String($event) })" />
        </div>
      </div>
    </template>

    <UiBtn variant="link" tone="ink" inline class="self-start" data-test="email-preview-open" @click="previewing = true">{{ t('Preview', 'Vista previa') }}</UiBtn>

    <AutomationsMoreOptions :open="needsForm" test-id="email-more" :summary="t('Sender · who gets the replies · a form to fill in', 'Remitente · a quién llegan las respuestas · formulario para rellenar')">
      <AutomationsEmailSenderFields :config="config" @update="set" />
      <div class="flex flex-col gap-2.5" data-test="email-form">
        <label :class="LABEL">
          <span class="flex items-center gap-1">
            {{ t('Form to fill in or sign', 'Formulario para rellenar o firmar') }}
            <UiInfoTip :text="t('A health questionnaire or a consent, for instance: each patient gets a link to their own copy, which is filed on their record.', 'Un cuestionario de salud o un consentimiento, por ejemplo: cada paciente recibe un enlace a su propia copia, que se guarda en su ficha.')" />
          </span>
          <UiSelect class="w-full min-w-0" :model-value="formId" data-test="email-form-select" @update:model-value="setForm(String($event))">
            <option value="">{{ t('None', 'Ninguno') }}</option>
            <option v-for="d in b.docTemplates.value" :key="d.id" :value="d.id">{{ d.title }}</option>
          </UiSelect>
        </label>
        <p v-if="formId && formLinked" :class="HINT" data-test="email-form-linked">{{ t(`Each patient gets a link to their own copy of "${formTitle}", filed on their record. It is made when the email really goes out: a test shows an example link.`, `Cada paciente recibe un enlace a su propia copia de «${formTitle}», que se guarda en su ficha. Se crea cuando el email se envía de verdad: una prueba muestra un enlace de ejemplo.`) }}</p>
        <p v-else-if="formId" class="text-[13px] leading-snug text-warning-text" data-test="email-form-unlinked">{{ design ? t('Nothing in the email links to the form yet: add a button that opens "Fill in or sign a form".', 'Nada en el email enlaza al formulario todavía: añade un botón que abra «Rellenar o firmar un formulario».') : t('Nothing in the email links to the form yet: switch on its button above, or insert the form link field in the message.', 'Nada en el email enlaza al formulario todavía: activa su botón arriba o inserta el campo del enlace al formulario en el mensaje.') }}</p>
        <label v-if="formId && !b.isLead.value" :class="CHECK_ROW">
          <input type="checkbox" :class="CHECK" :checked="config.skip_if_form_done === true" data-test="skip-if-form-done" @change="set({ skip_if_form_done: ($event.target as HTMLInputElement).checked || undefined })" />
          <span class="flex flex-col gap-0.5">
            {{ t('Do not send this message if the form is already filled in', 'No enviar este mensaje si ya ha rellenado el formulario') }}
            <span :class="HINT">{{ t('For a form asked once, like the first visit one.', 'Para un formulario que se pide una sola vez, como el de primera visita.') }}</span>
          </span>
        </label>
        <p v-if="(formId || formLinked) && b.isLead.value" class="text-[13px] leading-snug text-warning-text" data-test="email-form-lead">{{ t('Leads have no patient record to attach a form to, so this email is not sent to them while it carries one.', 'Un lead no tiene ficha a la que adjuntar un formulario, así que este email no se le envía mientras lleve uno.') }}</p>
      </div>
    </AutomationsMoreOptions>

    <UiModal v-if="previewing" size="xxl" :title="t('Preview', 'Vista previa')" @close="previewing = false">
      <div class="flex flex-col gap-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <AutomationsEmailViewAs />
          <span :class="SEGMENT_WRAP" role="group" :aria-label="t('Preview size', 'Tamaño de la vista previa')">
            <button type="button" :class="segmentBtn(device === 'desktop')" :aria-pressed="device === 'desktop'" data-test="email-preview-desktop" @click="device = 'desktop'">{{ t('Desktop', 'Escritorio') }}</button>
            <button type="button" :class="segmentBtn(device === 'mobile')" :aria-pressed="device === 'mobile'" data-test="email-preview-mobile" @click="device = 'mobile'">{{ t('Mobile', 'Móvil') }}</button>
          </span>
        </div>
        <div class="overflow-hidden rounded-ctl border border-line bg-surface-subtle" data-test="email-preview">
          <div class="space-y-0.5 border-b border-line bg-surface px-4 py-3 text-[13px] text-ink-900">
            <p><span class="text-ink-muted">{{ t('From', 'De') }}:</span> <span data-test="email-preview-from">{{ previewSender.fromName || 'QuiroFlow' }}</span></p>
            <p v-if="previewReplyTo" class="truncate"><span class="text-ink-muted">{{ t('Reply to', 'Responder a') }}:</span> <span data-test="email-preview-reply-to">{{ previewReplyTo }}</span></p>
            <p class="truncate"><span class="text-ink-muted">{{ t('Subject', 'Asunto') }}:</span> <span data-test="email-preview-subject">{{ previewSubject || '—' }}</span></p>
          </div>
          <div class="flex justify-center" :class="device === 'mobile' ? 'py-4' : ''">
            <iframe
              :srcdoc="previewHtml"
              sandbox="allow-popups"
              class="block bg-surface-subtle"
              :class="device === 'mobile' ? 'h-[560px] w-[375px] max-w-full rounded-[18px] border border-line-control' : 'h-[520px] w-full'"
              :title="t('Email preview', 'Vista previa del email')"
            />
          </div>
        </div>
      </div>
    </UiModal>
  </div>
</template>
