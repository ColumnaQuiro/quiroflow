<script setup lang="ts">
import { withServerDetail } from '~/utils/serverMessage'
import { TEMPLATE_LANGUAGES } from '~/utils/whatsappTemplateDraft'
import {
  defaultTemplateBody,
  defaultTemplateEditable,
  defaultTemplateFromEditable,
  defaultTemplatePreview,
  defaultTemplateProblems,
  type DefaultTemplate,
  type DefaultTemplateResult,
  type TemplateSlot,
} from '~/utils/whatsappDefaultTemplates'

// One of QuiroFlow's own templates, as it will go to Meta: its text in each
// language, edited here before it is sent. The blanks QuiroFlow fills are
// shown as their names in square brackets ("[Nombre]"): the words around
// them can change, the brackets have to stay.
//
// `mode` 'send' sends it from here; 'save' (opened from the first-time list)
// only keeps the text and goes back, so it leaves with the others.

const props = defineProps<{
  template: DefaultTemplate
  /** The text to start from, per language, {{n}} numbered. QuiroFlow's own when not given. */
  bodies?: Record<string, string> | null
  mode: 'send' | 'save'
}>()
const emit = defineEmits<{
  close: []
  sent: [result: DefaultTemplateResult]
  saved: [bodies: Record<string, string>]
}>()
const t = useT()

const label = (slot: TemplateSlot) => t(slot.label.en, slot.label.es)
const toEditable = (body: string) => defaultTemplateEditable(body, props.template, label)
const fromEditable = (text: string) => defaultTemplateFromEditable(text, props.template, label)

const languages = ref<string[]>(props.bodies ? Object.keys(props.bodies) : ['es', 'en'])
const texts = ref<Record<string, string>>(Object.fromEntries(languages.value.map((l) => [l, toEditable(props.bodies?.[l] ?? defaultTemplateBody(props.template, l))])))
const active = ref(languages.value[0] ?? 'es')

const languageName = (code: string) => {
  const l = TEMPLATE_LANGUAGES.find((x) => x.code === code)
  return l ? t(l.label.en, l.label.es) : code
}
const addable = computed(() => TEMPLATE_LANGUAGES.filter((l) => !languages.value.includes(l.code)))
const adding = ref(false)
function addLanguage(code: string) {
  adding.value = false
  if (!code || languages.value.includes(code)) return
  languages.value = [...languages.value, code]
  // Its own text for es and en; for any other, the English to translate from.
  texts.value = {
    ...texts.value,
    [code]: toEditable(defaultTemplateBody(props.template, code)),
  }
  active.value = code
}
function removeLanguage(code: string) {
  if (languages.value.length < 2) return
  languages.value = languages.value.filter((l) => l !== code)
  const { [code]: _gone, ...rest } = texts.value
  texts.value = rest
  if (active.value === code) active.value = languages.value[0]!
}

const original = (code: string) => toEditable(defaultTemplateBody(props.template, code))
const changed = computed(() => texts.value[active.value] !== original(active.value))
function resetText() {
  texts.value = { ...texts.value, [active.value]: original(active.value) }
}

const bodiesNow = computed(() => Object.fromEntries(languages.value.map((l) => [l, fromEditable(texts.value[l] ?? '')])))
const problemsFor = (code: string) => defaultTemplateProblems(props.template, code, bodiesNow.value[code] ?? '')
const problems = computed(() => problemsFor(active.value))
const languagesWithProblems = computed(() => languages.value.filter((l) => problemsFor(l).length))
const preview = computed(() => defaultTemplatePreview(bodiesNow.value[active.value] ?? '', props.template, active.value))

const busy = ref(false)
const error = ref('')
const attempted = ref(false)
async function submit() {
  attempted.value = true
  error.value = ''
  if (languagesWithProblems.value.length) {
    active.value = languagesWithProblems.value[0]!
    return
  }
  if (props.mode === 'save') {
    emit('saved', bodiesNow.value)
    return
  }
  busy.value = true
  try {
    const { results } = await useStaffFetch<{
      results: DefaultTemplateResult[]
    }>('/api/whatsapp/default-templates', {
      method: 'POST',
      body: { templates: [{ key: props.template.key, bodies: bodiesNow.value }] },
    })
    const result = results[0]!
    if (result.failed.length && !result.created.length && !result.existing.length) {
      const f = result.failed[0]!
      error.value = `${languageName(f.language)}: ${t(f.problem.en, f.problem.es)}`
      return
    }
    emit('sent', result)
  } catch (e) {
    error.value = withServerDetail(t('Meta did not accept the template.', 'Meta no ha aceptado la plantilla.'), e, t('Detail:', 'Detalle:'))
  } finally {
    busy.value = false
  }
}

const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))
const titleId = `default-draft-${props.template.key}`
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-scrim/40 p-4 sm:items-center" v-backdrop-close="() => emit('close')">
    <div
      ref="panel"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      data-cy="default-template-draft"
      :data-template-key="template.key"
      class="flex max-h-full w-full max-w-[980px] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-popover"
    >
      <div class="flex flex-wrap items-start gap-4 border-b border-line-row px-6 pb-4 pt-5">
        <div class="flex min-w-[240px] flex-1 flex-col gap-1">
          <button type="button" class="self-start text-[13px] text-ink-muted hover:text-ink-900" data-cy="default-template-back" @click="emit('close')">
            ←
            {{ mode === 'save' ? t('Back to the list', 'Volver a la lista') : t('Templates', 'Plantillas') }}
          </button>
          <h2 :id="titleId" class="text-[20px] font-semibold text-ink-900">
            {{ t(template.title.en, template.title.es) }}
          </h2>
          <p class="text-[13.5px] text-ink-muted">
            {{ t(template.when.en, template.when.es) }}
          </p>
        </div>
        <div class="flex items-center gap-4">
          <button v-if="changed" type="button" class="text-[13.5px] text-ink-500 hover:text-ink-900" data-cy="default-template-reset" @click="resetText">
            {{ t('Reset text', 'Reiniciar texto') }}
          </button>
          <UiBtn variant="primary" :disabled="busy" data-cy="default-template-submit" @click="submit">
            {{ mode === 'save' ? t('Save and go back', 'Guardar y volver') : busy ? t('Sending…', 'Enviando…') : t('Send to Meta', 'Enviar a Meta') }}
          </UiBtn>
        </div>
      </div>

      <div class="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[1fr_300px]">
        <div class="flex min-w-0 flex-col gap-5 px-6 py-5">
          <div class="grid grid-cols-2 gap-6">
            <div class="flex flex-col gap-1">
              <span class="text-[13px] text-ink-muted">{{ t('Name', 'Nombre') }}</span>
              <span class="text-[14.5px] tabular-nums text-ink-900" data-cy="default-template-name">{{ template.name }}</span>
            </div>
            <div class="flex flex-col gap-1">
              <span class="text-[13px] text-ink-muted">{{ t('Category', 'Categoría') }}</span>
              <span class="text-[14.5px] text-ink-900">{{ t('Service', 'Servicio') }}</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-x-6 border-b border-line" v-glide role="tablist" :aria-label="t('Languages', 'Idiomas')">
            <span v-for="code in languages" :key="code" class="flex items-center gap-1.5">
              <button
                type="button"
                role="tab"
                :aria-selected="active === code"
                :data-language="code"
                data-cy="default-template-language"
                class="-mb-px border-b-2 py-2 text-[14px]"
                :class="active === code ? 'border-ink-900 font-semibold text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
                @click="active = code"
              >
                {{ languageName(code) }}<span v-if="attempted && problemsFor(code).length" class="text-danger-text"> ·</span>
              </button>
              <button
                v-if="languages.length > 1 && active === code"
                type="button"
                class="flex h-6 w-6 items-center justify-center rounded-ctlSm text-ink-muted hover:bg-surface-subtle"
                :aria-label="t(`Do not send in ${languageName(code)}`, `No enviar en ${languageName(code)}`)"
                data-cy="default-template-language-remove"
                @click="removeLanguage(code)"
              >
                <UiCloseIcon />
              </button>
            </span>
            <span class="ml-auto py-2">
              <select
                v-if="adding"
                class="h-8 rounded-ctl border border-line-control bg-surface px-2 text-[13.5px]"
                :aria-label="t('Language to add', 'Idioma que añadir')"
                data-cy="default-template-language-add-select"
                @change="addLanguage(($event.target as HTMLSelectElement).value)"
              >
                <option value="">
                  {{ t('Choose a language', 'Elige un idioma') }}
                </option>
                <option v-for="l in addable" :key="l.code" :value="l.code">
                  {{ t(l.label.en, l.label.es) }}
                </option>
              </select>
              <button v-else-if="addable.length" type="button" class="text-[14px] text-ink-500 hover:text-ink-900" data-cy="default-template-language-add" @click="adding = true">
                + {{ t('Add language', 'Añadir idioma') }}
              </button>
            </span>
          </div>

          <div class="flex flex-col gap-2">
            <label :for="`${titleId}-body`" class="text-[13px] text-ink-muted">{{ t('Message', 'Mensaje') }}</label>
            <textarea
              :id="`${titleId}-body`"
              v-model="texts[active]"
              rows="6"
              data-cy="default-template-body"
              class="w-full resize-y rounded-[10px] border border-line-control bg-surface px-4 py-3 text-[15px] leading-relaxed text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
            />
            <p class="text-[12.5px] leading-snug text-ink-muted">
              {{
                t(
                  'What is in square brackets QuiroFlow fills on each send. You can move the words around it, but not remove it.',
                  'Lo que va entre corchetes lo rellena QuiroFlow en cada envío. Puedes mover el texto de alrededor, pero no quitarlo.',
                )
              }}
            </p>
            <p v-if="active !== 'es' && active !== 'en' && texts[active] === original(active)" class="text-[12.5px] leading-snug text-ink-700" data-cy="default-template-translate">
              {{ t('This is the English text: translate it before sending.', 'Este es el texto en inglés: tradúcelo antes de enviarlo.') }}
            </p>
            <ul v-if="(attempted || changed) && problems.length" class="flex flex-col gap-1" data-cy="default-template-problems">
              <li v-for="p in problems" :key="p.en" class="text-[13px] text-danger-text">
                {{ t(p.en, p.es) }}
              </li>
            </ul>
            <p v-if="error" class="text-[13px] text-danger-text" data-cy="default-template-error">
              {{ error }}
            </p>
          </div>
        </div>

        <!-- What a patient sees, with example values in the blanks. -->
        <div class="flex flex-col items-center gap-2.5 border-line-row bg-surface-subtle px-5 py-5 max-md:border-t md:border-l">
          <span class="self-start text-[13px] text-ink-muted">{{ t('Preview, with example data', 'Vista previa, con datos de ejemplo') }}</span>
          <div class="w-full max-w-[260px] rounded-[18px] bg-[#E9E3DA] p-3" data-theme="light">
            <div class="flex flex-col gap-2 rounded-[10px] rounded-tl-none bg-white px-3 py-2.5 shadow-sm">
              <div v-if="template.header === 'document'" class="flex items-center gap-2 rounded-ctlSm bg-surface-subtle px-2.5 py-2 text-[12.5px] text-ink-700">
                <span class="text-[11px] font-semibold text-ink-muted">PDF</span>
                {{ t('Receipt.pdf', 'Recibo.pdf') }}
              </div>
              <SettingsWhatsAppFormattedText :text="preview" class="text-[13.5px] leading-snug text-ink-900" data-cy="default-template-preview" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
