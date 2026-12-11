<script setup lang="ts">
import type { Tables } from '~/types/database.types'
import type { DocField } from '~/utils/docFields'
import type { AiFormDraft } from '~/utils/aiFormDraft'
import type { DocLanguage, DocTranslation, DocTranslations } from '~/utils/docTranslations'

type Template = Omit<Tables<'doc_templates'>, 'fields' | 'translations'> & { fields: DocField[]; translations: unknown }

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const templates = ref<Template[]>([])
const loading = ref(true)
const activeTemplate = ref<Template | null>(null)
const title = ref('')
const fields = ref<DocField[]>([])
const saving = ref(false)

// How many patients each template was sent to, and how many filled it in:
// patient_docs keeps the template it came from. Head counts, since a clinic's
// forms run to the thousands and a select of them would hit the row cap.
const counts = ref<Record<string, { sent: number; done: number }>>({})

async function load() {
  loading.value = true
  // A translation made the old way, as a template of its own, was folded into
  // its form's translations (20261116144215) and is not listed.
  const { data } = await supabase.from('doc_templates').select('*').is('translation_of', null).order('updated_at', { ascending: false })
  templates.value = (data as unknown as Template[]) ?? []
  loading.value = false
  const results = await Promise.all(
    templates.value.map((tpl) =>
      Promise.all([
        supabase.from('patient_docs').select('id', { count: 'exact', head: true }).eq('template_id', tpl.id),
        supabase.from('patient_docs').select('id', { count: 'exact', head: true }).eq('template_id', tpl.id).not('completed_at', 'is', null),
      ]),
    ),
  )
  counts.value = Object.fromEntries(templates.value.map((tpl, i) => [tpl.id, { sent: results[i][0].count ?? 0, done: results[i][1].count ?? 0 }]))
}

function countsLabel(id: string) {
  const c = counts.value[id]
  if (!c) return ''
  if (c.sent === 0) return t('Not sent yet', 'Aún sin enviar')
  return t(`${c.sent} sent · ${c.done} completed`, `${c.sent} enviados · ${c.done} completados`)
}
function donePercent(id: string) {
  const c = counts.value[id]
  return c && c.sent ? Math.round((c.done / c.sent) * 100) : 0
}
function questionCount(tpl: Template) {
  const n = Array.isArray(tpl.fields) ? tpl.fields.length : 0
  return n === 1 ? t('1 block', '1 bloque') : t(`${n} blocks`, `${n} bloques`)
}
onMounted(load)

const category = ref<string>('')
// How long a signed copy stays valid, in months; '' = no expiry. Settings ›
// Privacidad lists the ones about to expire (20261017182107_record_retention).
const validMonths = ref<string | number>('')

// ---- the form in other languages (utils/docTranslations.ts)
// One form, one set of questions; each language holds only the words, by
// block id. So a question added here is in every language at once, in
// Spanish until it is translated -- and the language tab says how many are.
// Patients are sent the language on their record, when the form has it.
const translations = ref<DocTranslations>({})
const activeLanguage = ref<'es' | DocLanguage>('es')
const formLanguages = computed(() => DOC_LANGUAGES.filter((code) => !!translations.value[code]))
const addableLanguages = computed(() => DOC_LANGUAGES.filter((code) => !translations.value[code]))
const languageMenuOpen = ref(false)
// Closes on a click anywhere else or Escape, like every other menu.
const languageMenu = ref<HTMLElement | null>(null)
useDismissOnOutside(languageMenu, languageMenuOpen)
const missingIn = (code: DocLanguage) => untranslatedBlockIds(fields.value, translations.value[code]).length

function addLanguage(code: DocLanguage) {
  languageMenuOpen.value = false
  translations.value = { ...translations.value, [code]: translations.value[code] ?? { fields: {} } }
  activeLanguage.value = code
}
const removingLanguage = ref<DocLanguage | null>(null)
function removeLanguage() {
  const code = removingLanguage.value
  if (!code) return
  const rest = { ...translations.value }
  delete rest[code]
  translations.value = rest
  removingLanguage.value = null
  activeLanguage.value = 'es'
}
function setTranslation(code: DocLanguage, value: DocTranslation) {
  translations.value = { ...translations.value, [code]: value }
}

function openTemplate(t: Template) {
  activeTemplate.value = t
  title.value = t.title
  fields.value = Array.isArray(t.fields) ? [...t.fields] : []
  category.value = t.category ?? ''
  validMonths.value = t.valid_months ?? ''
  // A copy, so edits stay in the editor until Save. Not structuredClone:
  // the row is a reactive proxy, which it refuses to clone.
  translations.value = JSON.parse(JSON.stringify(docTranslationsOf(t.translations))) as DocTranslations
  activeLanguage.value = 'es'
  savedState.value = editorState()
  aiDrafted.value = false
}

// ---- "Create with AI"
// The draft opens in this editor unsaved: an id of '' until Save inserts it.
// So a draft nobody wanted leaves no template behind, and what is saved is
// what the person read here, under the same policies as a form built by hand.
const aiDialogOpen = ref(false)
const aiDrafted = ref(false)
const isUnsaved = computed(() => activeTemplate.value?.id === '')

function openAiDraft(draft: AiFormDraft) {
  aiDialogOpen.value = false
  const now = new Date().toISOString()
  activeTemplate.value = {
    id: '',
    account_id: store.accountId!,
    title: draft.title,
    fields: draft.fields,
    category: draft.category,
    valid_months: null,
    language: null,
    translation_of: null,
    translations: {},
    created_by: null,
    updated_by: null,
    created_at: now,
    updated_at: now,
  } as unknown as Template
  title.value = draft.title
  fields.value = draft.fields
  category.value = draft.category ?? ''
  validMonths.value = ''
  translations.value = {}
  activeLanguage.value = 'es'
  // Nothing is saved yet, so leaving asks first, as with any unsaved edit.
  savedState.value = ''
  aiDrafted.value = true
}

// What the editor held when it was opened or last saved. The back button
// used to drop unsaved edits without a word.
const savedState = ref('')
function editorState() {
  return JSON.stringify({
    title: title.value.trim(),
    fields: fields.value,
    category: category.value,
    validMonths: String(validMonths.value),
    translations: pruneDocTranslations(translations.value, fields.value),
  })
}
const dirty = computed(() => !!activeTemplate.value && editorState() !== savedState.value)

function categoryLabel(c: string | null) {
  if (c === 'data_protection') return t('Data protection', 'Protección de datos')
  if (c === 'consent') return t('Consent', 'Consentimiento')
  return null
}

async function newTemplate() {
  const { data, error } = await supabase
    .from('doc_templates')
    .insert({
      account_id: store.accountId!,
      title: t('Untitled template', 'Plantilla sin título'),
      fields: [],
      created_by: store.teamMember?.id ?? null,
      updated_by: store.teamMember?.id ?? null,
    })
    .select('*')
    .single()
  if (error || !data) return
  const created = data as unknown as Template
  templates.value = [created, ...templates.value]
  openTemplate(created)
}

function backToList() {
  if (dirty.value) {
    leaveOpen.value = true
    return
  }
  closeEditor()
}
function closeEditor() {
  leaveOpen.value = false
  activeTemplate.value = null
  load()
}

// Leaving the page, not only the editor.
const leaveOpen = ref(false)
const pendingLeave = ref<string | null>(null)
const router = useRouter()
onBeforeRouteLeave((to) => {
  if (!dirty.value || pendingLeave.value === to.fullPath) return true
  pendingLeave.value = to.fullPath
  leaveOpen.value = true
  return false
})
function leaveAnyway() {
  const to = pendingLeave.value
  if (to) {
    leaveOpen.value = false
    router.push(to)
  } else {
    closeEditor()
  }
}
function stayHere() {
  leaveOpen.value = false
  pendingLeave.value = null
}
function onBeforeUnload(e: BeforeUnloadEvent) {
  if (dirty.value) e.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload))

async function save() {
  if (!activeTemplate.value) return
  saving.value = true
  const values = {
    title: title.value.trim() || t('Untitled template', 'Plantilla sin título'),
    fields: fields.value as any,
    category: category.value || null,
    valid_months: validMonths.value === '' ? null : Math.min(120, Math.max(1, Math.round(Number(validMonths.value)))),
    // Only the blocks the form still has: a deleted question's words go too.
    translations: pruneDocTranslations(translations.value, fields.value) as any,
    updated_by: store.teamMember?.id ?? null,
  }
  if (isUnsaved.value) {
    // An AI draft: its first save is what creates the template.
    const { data, error } = await supabase
      .from('doc_templates')
      .insert({ ...values, account_id: store.accountId!, created_by: store.teamMember?.id ?? null })
      .select('*')
      .single()
    saving.value = false
    if (error || !data) {
      showToast(error?.message ?? t('Could not save', 'No se ha podido guardar'), 'error')
      return
    }
    activeTemplate.value = data as unknown as Template
    templates.value = [activeTemplate.value, ...templates.value]
    savedState.value = editorState()
    showToast(t('Saved', 'Guardado'))
    return
  }
  const { error } = await supabase
    .from('doc_templates')
    .update(values)
    .eq('id', activeTemplate.value.id)
  saving.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  savedState.value = editorState()
  showToast(t('Saved', 'Guardado'))
}

// Asked in an in-app dialog rather than confirm(), and saying what happens
// to the forms already sent (patient_docs keeps its own copy of the fields).
const deleting = ref<Template | null>(null)
async function confirmDelete() {
  const tmpl = deleting.value
  if (!tmpl) return
  const { error } = await supabase.from('doc_templates').delete().eq('id', tmpl.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  deleting.value = null
  templates.value = templates.value.filter((x) => x.id !== tmpl.id)
  if (activeTemplate.value?.id === tmpl.id) activeTemplate.value = null
}
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Docs', 'Documentos')">
      <template v-if="!activeTemplate">
        <UiBtn data-cy="doc-ai-new" @click="aiDialogOpen = true">{{ t('Create with AI', 'Crear con IA') }}</UiBtn>
        <UiBtn variant="primary" data-cy="doc-new" @click="newTemplate">{{ t('New Template', 'Nueva plantilla') }}</UiBtn>
      </template>
    </PageHeader>
    <div class="flex-1 overflow-y-auto">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[860px] flex-1 flex-col gap-4" data-cy="docs-settings" :data-ready="loading ? undefined : 'true'">
          <!-- The list -->
          <template v-if="!activeTemplate">
            <p class="text-[13.5px] text-ink-muted">
              {{ t('Forms you build once (consent, data protection, intake) and send to each patient to fill in and sign.', 'Formularios que creas una vez (consentimiento, protección de datos, anamnesis) y envías a cada paciente para rellenar y firmar.') }}
            </p>
            <section aria-labelledby="h-templates" class="overflow-hidden rounded-card border border-line bg-surface">
              <div class="flex items-baseline gap-3 px-[18px] pb-3 pt-4">
                <h2 id="h-templates" class="flex-1 text-[16px] font-semibold text-ink-900">{{ t(`Templates · ${templates.length}`, `Plantillas · ${templates.length}`) }}</h2>
                <span v-if="templates.length" class="text-[13px] text-ink-muted max-sm:hidden">{{ t('Sent · completed', 'Enviados · completados') }}</span>
              </div>
              <template v-if="loading">
                <div v-for="i in 3" :key="i" class="flex items-center gap-3.5 border-t border-line-row px-[18px] py-4">
                  <UiSkeleton class="h-9 w-9 rounded-ctl" />
                  <UiSkeleton class="h-4 w-48 rounded-ctlSm" />
                </div>
              </template>
              <p v-else-if="templates.length === 0" class="border-t border-line-row px-[18px] py-6 text-center text-[14px] text-ink-muted">{{ t('No templates yet.', 'Todavía no hay plantillas.') }}</p>
              <div v-for="tpl in templates" :key="tpl.id" data-cy="doc-row" class="flex min-h-[72px] items-center gap-3 border-t border-line-row py-2 pl-[18px] pr-3">
                <button type="button" class="flex min-w-0 flex-1 items-center gap-3.5 text-left" @click="openTemplate(tpl)">
                  <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl bg-brand-tint text-brand-text" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" /></svg>
                  </span>
                  <span class="flex min-w-0 flex-1 flex-col gap-1">
                    <span class="flex flex-wrap items-center gap-2">
                      <strong class="truncate text-[15px] text-ink-900" data-cy="doc-title">{{ tpl.title }}</strong>
                      <UiPill v-if="categoryLabel(tpl.category)" tone="brand">{{ categoryLabel(tpl.category) }}</UiPill>
                      <UiPill v-for="code in docLanguagesOf(tpl.translations)" :key="code" data-cy="doc-language">{{ docLanguageName(code, t) }}</UiPill>
                    </span>
                    <span class="text-[12.5px] text-ink-muted">{{ questionCount(tpl) }} · {{ t('edited', 'editada el') }} {{ new Date(tpl.updated_at).toLocaleDateString(t('en-GB', 'es-ES')) }}</span>
                  </span>
                  <span class="flex w-[170px] shrink-0 flex-col items-end gap-1.5 max-sm:hidden">
                    <span class="text-[13px] text-ink-500" data-cy="doc-counts">{{ countsLabel(tpl.id) }}</span>
                    <span class="h-1.5 w-[120px] overflow-hidden rounded-pill bg-chip-bg" aria-hidden="true"><span class="block h-full rounded-pill bg-success-accent" :style="{ width: `${donePercent(tpl.id)}%` }" /></span>
                  </span>
                </button>
                <button
                  type="button"
                  class="flex h-9 w-9 touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-ink-700"
                  :aria-label="t(`Delete ${tpl.title}`, `Eliminar ${tpl.title}`)"
                  data-cy="doc-delete"
                  @click="deleting = tpl"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                </button>
              </div>
            </section>
            <p class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] leading-snug text-ink-700">
              {{ t('A category lets Reports list the patients still missing that form. Editing a template changes what is sent from now on; forms already sent keep their questions.', 'Una categoría permite que Informes liste a los pacientes a los que les falta ese formulario. Editar una plantilla cambia lo que se envía a partir de ahora; los formularios ya enviados conservan sus preguntas.') }}
            </p>
          </template>

          <!-- The builder -->
          <section v-else class="overflow-hidden rounded-card border border-line bg-surface" data-cy="doc-editor">
            <div class="flex flex-wrap items-center gap-3 border-b border-line-row px-[18px] py-3">
              <button type="button" class="inline-flex h-9 touch:h-11 items-center gap-1.5 rounded-ctl px-2 text-[13.5px] font-normal text-ink-500 hover:bg-surface-subtle" @click="backToList">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
                {{ t('Templates', 'Plantillas') }}
              </button>
              <span class="flex-1" />
              <UiBtn variant="primary" :disabled="saving" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
            </div>
            <div class="flex flex-col gap-4 p-[18px]">
              <p v-if="aiDrafted" class="rounded-ctl border border-warning-border bg-warning-bg px-3.5 py-3 text-[13.5px] leading-snug text-warning-text" role="note" data-cy="doc-ai-banner">
                <template v-if="isUnsaved">{{ t('Drafted by AI and not saved yet. Read every question, and any legal wording, before you save it or send it to a patient. Fill in anything in [square brackets].', 'Creado con IA y aún sin guardar. Lee cada pregunta, y cualquier texto legal, antes de guardarlo o enviarlo a un paciente. Completa lo que esté [entre corchetes].') }}</template>
                <template v-else>{{ t('Drafted by AI. Read every question, and any legal wording, before you send it to a patient. Fill in anything in [square brackets].', 'Creado con IA. Lee cada pregunta, y cualquier texto legal, antes de enviarlo a un paciente. Completa lo que esté [entre corchetes].') }}</template>
              </p>
              <!-- The original and each language it is translated into. -->
              <div class="flex flex-wrap items-center gap-1 border-b border-line-row" role="tablist" :aria-label="t('Languages of this form', 'Idiomas de este formulario')" data-cy="doc-language-tabs">
                <button
                  v-for="code in ['es', ...formLanguages] as ('es' | DocLanguage)[]"
                  :key="code"
                  type="button"
                  role="tab"
                  :aria-selected="activeLanguage === code"
                  :data-cy="`doc-language-tab-${code}`"
                  class="-mb-px inline-flex h-10 touch:h-11 items-center gap-1.5 border-b-2 px-3 text-[13.5px]"
                  :class="activeLanguage === code ? 'border-brand font-semibold text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-700'"
                  @click="activeLanguage = code"
                >
                  {{ docLanguageName(code, t) }}
                  <span v-if="code === 'es'" class="text-[12px] font-normal text-ink-muted">{{ t('original', 'original') }}</span>
                  <span
                    v-else-if="missingIn(code) > 0"
                    class="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-pill bg-warning-bg px-1 text-[11px] font-normal text-warning-text"
                    :title="t(`${missingIn(code)} still to translate`, `${missingIn(code)} por traducir`)"
                  >{{ missingIn(code) }}</span>
                </button>
                <div v-if="addableLanguages.length" ref="languageMenu" class="relative">
                  <button
                    type="button"
                    class="inline-flex h-10 touch:h-11 items-center px-3 text-[13.5px] font-normal text-brand-text hover:underline"
                    :aria-expanded="languageMenuOpen"
                    data-cy="doc-add-language"
                    @click="languageMenuOpen = !languageMenuOpen"
                  >
                    + {{ t('Add a language', 'Añadir idioma') }}
                  </button>
                  <div v-if="languageMenuOpen" class="absolute left-0 z-10 mt-1 max-h-72 w-48 overflow-y-auto rounded-ctl border border-line bg-surface py-1 shadow-popover">
                    <button
                      v-for="code in addableLanguages"
                      :key="code"
                      type="button"
                      :data-cy="`doc-add-language-${code}`"
                      class="block w-full px-3 py-1.5 touch:py-3 text-left text-[13.5px] text-ink-700 hover:bg-surface-subtle"
                      @click="addLanguage(code)"
                    >
                      {{ docLanguageName(code, t) }}
                    </button>
                  </div>
                </div>
              </div>

              <SettingsDocTranslationEditor
                v-if="activeLanguage !== 'es' && translations[activeLanguage]"
                :key="activeLanguage"
                :fields="fields"
                :title="title"
                :language="activeLanguage"
                :model-value="translations[activeLanguage]!"
                @update:model-value="setTranslation(activeLanguage as DocLanguage, $event)"
                @remove="removingLanguage = activeLanguage as DocLanguage"
              />
              <template v-else>
              <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
                {{ t('Name', 'Nombre') }}
                <input v-model="title" type="text" :placeholder="t('Untitled template', 'Plantilla sin título')" class="h-10 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[16px] font-semibold text-ink-900 placeholder:text-ink-faint2 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" />
              </label>
              <div class="flex flex-wrap items-center gap-3">
                <label for="doc-category" class="text-[13px] font-normal text-ink-700">{{ t('Category', 'Categoría') }}</label>
                <select id="doc-category" v-model="category" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand">
                  <option value="">{{ t('None', 'Ninguna') }}</option>
                  <option value="data_protection">{{ t('Data protection', 'Protección de datos') }}</option>
                  <option value="consent">{{ t('Consent', 'Consentimiento') }}</option>
                </select>
                <span class="text-[12.5px] text-ink-muted">{{ t("Lets Reports track who's missing this form.", 'Permite que Informes registre a quién le falta este formulario.') }}</span>
              </div>
              <div class="flex flex-wrap items-center gap-3">
                <label for="doc-valid-months" class="text-[13px] font-normal text-ink-700">{{ t('Valid for (months)', 'Válido durante (meses)') }}</label>
                <input id="doc-valid-months" v-model="validMonths" type="number" min="1" max="120" :placeholder="t('No expiry', 'Sin caducidad')" class="h-9 touch:h-11 w-[130px] rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" data-cy="doc-valid-months" />
                <span class="text-[12.5px] text-ink-muted">{{ t('Signed copies about to expire are listed in Settings › Privacy.', 'Las copias firmadas a punto de caducar salen en Ajustes › Privacidad.') }}</span>
              </div>
              <p v-if="formLanguages.length" class="text-[12.5px] leading-snug text-ink-muted" data-cy="doc-languages-note">
                {{ t('Each patient is sent the form in the language on their record when it is translated into it, and in Spanish otherwise. Questions added here reach every language; translate them on its tab.', 'Cada paciente recibe el formulario en el idioma de su ficha si está traducido a ese idioma, y en español si no. Las preguntas que añadas aquí llegan a todos los idiomas; tradúcelas en su pestaña.') }}
              </p>
              <DocBlocks :fields="fields" mode="build" @update:fields="fields = $event" />
              </template>
            </div>
          </section>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete “${deleting.title}”?`, `¿Eliminar «${deleting.title}»?`)"
      :confirm-label="t('Delete template', 'Eliminar plantilla')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('It can no longer be sent. Forms already sent with it stay on each patient’s record.', 'Ya no se podrá enviar. Los formularios ya enviados con ella se quedan en la ficha de cada paciente.') }}</p>
      <p v-if="deleting.category" class="text-[14px] leading-snug text-warning-text">{{ t('Reports stops counting them as this category, though: every patient shows as missing it until another template in the category is sent.', 'Pero Informes deja de contarlos en esta categoría: todos los pacientes aparecerán sin ella hasta que se envíe otra plantilla de la categoría.') }}</p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="removingLanguage"
      tone="danger"
      :title="t(`Remove ${docLanguageName(removingLanguage, t)}?`, `¿Quitar el ${docLanguageName(removingLanguage, t).toLowerCase()}?`)"
      :confirm-label="t('Remove language', 'Quitar idioma')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="removeLanguage"
      @cancel="removingLanguage = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('Its translation is deleted when you save, and these patients are sent the form in Spanish. Forms already sent keep their language.', 'Su traducción se borra al guardar, y estos pacientes recibirán el formulario en español. Los formularios ya enviados conservan su idioma.') }}</p>
    </UiConfirmDialog>

    <SettingsDocAiDraftDialog v-if="aiDialogOpen" @drafted="openAiDraft" @cancel="aiDialogOpen = false" />

    <UiConfirmDialog
      v-if="leaveOpen"
      :title="t('Leave without saving?', '¿Salir sin guardar?')"
      :confirm-label="t('Leave without saving', 'Salir sin guardar')"
      :cancel-label="t('Keep editing', 'Seguir editando')"
      @confirm="leaveAnyway"
      @cancel="stayHere"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('The changes to this template have not been saved.', 'Los cambios de esta plantilla no se han guardado.') }}</p>
    </UiConfirmDialog>
  </div>
</template>
