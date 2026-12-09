<script setup lang="ts">
import type { Json } from '~/types/database.types'
import type { DocField } from '~/utils/docFields'
import { fillFromKey } from '~/utils/noteTemplates'

// Settings > Note templates: the shape a visit note takes, per kind of visit.
//
// A template is built from the same blocks as a patient form (DocBlocks), and
// is filled in by the practitioner on My Day in place of the four SOAP boxes
// (components/appointments/TemplatedNote.vue). What it has that a form does
// not: the appointment types that open it on their own, and, per field, where
// its answer starts from -- a question the patient already answered on a
// form, or the patient's last note.
interface Template {
  id: string
  name: string
  fields: DocField[]
  appointment_type_ids: string[]
  external_reference: string | null
  updated_at: string
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const templates = ref<Template[]>([])
const appointmentTypes = ref<{ id: string; name: string }[]>([])
const answerSources = ref<{ key: string; label: string; form: string }[]>([])
const loading = ref(true)

/** Blocks of a patient form that hold an answer worth starting a field from. */
const NOT_A_SOURCE = new Set(['heading', 'text', 'signature', 'drawable_image'])

async function load() {
  loading.value = true
  const [tpls, types, forms] = await Promise.all([
    supabase.from('note_templates').select('id, name, fields, appointment_type_ids, external_reference, updated_at').order('name'),
    supabase.from('appointment_types').select('id, name').is('archived_at', null).order('sort_order').order('name'),
    supabase.from('doc_templates').select('id, title, fields').is('translation_of', null).order('title'),
  ])
  templates.value = ((tpls.data as unknown as Template[]) ?? []).map((tpl) => ({ ...tpl, fields: Array.isArray(tpl.fields) ? tpl.fields : [], appointment_type_ids: tpl.appointment_type_ids ?? [] }))
  appointmentTypes.value = types.data ?? []
  answerSources.value = ((forms.data as unknown as { id: string; title: string; fields: DocField[] | null }[]) ?? []).flatMap((form) =>
    (Array.isArray(form.fields) ? form.fields : [])
      .filter((f) => f?.id && !NOT_A_SOURCE.has(f.type) && (f.label ?? '').trim())
      .map((f) => ({ key: fillFromKey(form.id, f.id), label: f.label.trim().length > 90 ? `${f.label.trim().slice(0, 89)}…` : f.label.trim(), form: form.title })),
  )
  loading.value = false
}
onMounted(load)

function typeNames(tpl: Template) {
  const names = tpl.appointment_type_ids.map((id) => appointmentTypes.value.find((x) => x.id === id)?.name).filter(Boolean)
  return names.length ? names.join(', ') : t('Chosen by hand on the visit', 'Se elige a mano en la visita')
}
function fieldCount(tpl: Template) {
  const n = tpl.fields.filter((f) => f.type !== 'heading' && f.type !== 'text').length
  return n === 1 ? t('1 field', '1 campo') : t(`${n} fields`, `${n} campos`)
}

// ---- the editor
// A new template has an id of '' until Save inserts it.
const active = ref<Template | null>(null)
const name = ref('')
const fields = ref<DocField[]>([])
const typeIds = ref<string[]>([])
const saving = ref(false)
const savedState = ref('')
const editorState = () => JSON.stringify([name.value, fields.value, typeIds.value])
const dirty = computed(() => active.value !== null && editorState() !== savedState.value)

function open(tpl: Template) {
  active.value = tpl
  name.value = tpl.name
  // A copy, so edits stay in the editor until Save.
  fields.value = JSON.parse(JSON.stringify(tpl.fields)) as DocField[]
  typeIds.value = [...tpl.appointment_type_ids]
  savedState.value = editorState()
}
function newTemplate() {
  open({ id: '', name: '', fields: [], appointment_type_ids: [], external_reference: null, updated_at: new Date().toISOString() })
}
function backToList() {
  if (dirty.value && !confirm(t('Leave without saving your changes?', '¿Salir sin guardar los cambios?'))) return
  active.value = null
}
function toggleType(id: string) {
  typeIds.value = typeIds.value.includes(id) ? typeIds.value.filter((x) => x !== id) : [...typeIds.value, id]
}
/** Another template already opens on this appointment type: only one can. */
function takenBy(typeId: string): string | null {
  return templates.value.find((tpl) => tpl.id !== active.value?.id && tpl.appointment_type_ids.includes(typeId))?.name ?? null
}

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!dirty.value) return
  e.preventDefault()
  e.returnValue = ''
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload))

async function save() {
  const tpl = active.value
  if (!tpl || !store.accountId) return
  if (!name.value.trim()) {
    showToast(t('Give the template a name.', 'Ponle un nombre a la plantilla.'), 'error')
    return
  }
  saving.value = true
  // A template holds questions, never answers: whatever was typed while
  // trying a field out in another screen does not belong in it.
  const blocks = fields.value.map(({ origin: _origin, ...f }) => ({ ...f, value: f.type === 'checkbox' ? false : f.type === 'choice' && f.multiple ? [] : null }))
  const row = { name: name.value.trim(), fields: blocks as unknown as Json, appointment_type_ids: typeIds.value }
  // Read back: a write RLS refuses changes no row and reports no error.
  const { data, error } = tpl.id
    ? await supabase.from('note_templates').update(row).eq('id', tpl.id).select('id')
    : await supabase.from('note_templates').insert({ ...row, account_id: store.accountId, created_by: store.teamMember?.id ?? null }).select('id')
  saving.value = false
  if (error || !data?.length) {
    showToast(error?.message ?? t("Not saved: your role can't change note templates.", 'No se ha guardado: tu rol no puede cambiar las plantillas de nota.'), 'error', 6000)
    return
  }
  showToast(t('Template saved.', 'Plantilla guardada.'), 'success')
  active.value = null
  await load()
}

const deleting = ref<Template | null>(null)
async function confirmDelete() {
  const tpl = deleting.value
  if (!tpl) return
  deleting.value = null
  const { data, error } = await supabase.from('note_templates').delete().eq('id', tpl.id).select('id')
  if (error || !data?.length) {
    showToast(error?.message ?? t("Not deleted: your role can't change note templates.", 'No se ha eliminado: tu rol no puede cambiar las plantillas de nota.'), 'error', 6000)
    return
  }
  templates.value = templates.value.filter((x) => x.id !== tpl.id)
}
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Note templates', 'Plantillas de nota')">
      <UiBtn v-if="!active" variant="primary" data-cy="note-template-new" @click="newTemplate">{{ t('New template', 'Nueva plantilla') }}</UiBtn>
    </PageHeader>
    <div class="flex-1 overflow-y-auto">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[860px] flex-1 flex-col gap-4" data-cy="note-templates-settings" :data-ready="loading ? undefined : 'true'">
          <!-- The list -->
          <template v-if="!active">
            <p class="text-[13.5px] text-ink-muted">
              {{
                t(
                  'The shape of the visit note for each kind of visit: a first visit, a re-exam, an adjustment. A visit whose appointment type has a template opens on it in My Day; every other visit keeps the SOAP note.',
                  'La forma de la nota de la visita según el tipo de visita: una primera visita, un re-examen, un ajuste. La visita cuyo tipo de cita tiene plantilla se abre con ella en Mi Día; el resto sigue con la nota SOAP.',
                )
              }}
            </p>
            <section aria-labelledby="h-note-templates" class="overflow-hidden rounded-card border border-line bg-surface">
              <div class="px-[18px] pb-3 pt-4">
                <h2 id="h-note-templates" class="text-[16px] font-semibold text-ink-900">{{ t(`Templates · ${templates.length}`, `Plantillas · ${templates.length}`) }}</h2>
              </div>
              <template v-if="loading">
                <div v-for="i in 3" :key="i" class="flex items-center gap-3.5 border-t border-line-row px-[18px] py-4">
                  <UiSkeleton class="h-4 w-48 rounded-ctlSm" />
                </div>
              </template>
              <p v-else-if="templates.length === 0" class="border-t border-line-row px-[18px] py-6 text-center text-[14px] text-ink-muted">
                {{ t('No templates yet. Every visit uses the SOAP note.', 'Todavía no hay plantillas. Todas las visitas usan la nota SOAP.') }}
              </p>
              <div v-for="tpl in templates" :key="tpl.id" data-cy="note-template-row" class="flex min-h-[64px] items-center gap-3 border-t border-line-row py-2 pl-[18px] pr-3">
                <button type="button" class="flex min-w-0 flex-1 flex-col gap-1 text-left" @click="open(tpl)">
                  <span class="flex flex-wrap items-center gap-2">
                    <strong class="truncate text-[15px] text-ink-900" data-cy="note-template-name">{{ tpl.name }}</strong>
                    <UiPill v-if="tpl.external_reference">{{ t('From PracticeHub', 'De PracticeHub') }}</UiPill>
                  </span>
                  <span class="text-[12.5px] text-ink-muted">{{ fieldCount(tpl) }} · {{ typeNames(tpl) }}</span>
                </button>
                <UiIconBtn icon="trash" tone="danger" :label="t(`Delete ${tpl.name}`, `Eliminar ${tpl.name}`)" data-cy="note-template-delete" @click="deleting = tpl" />
              </div>
            </section>
            <p class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] leading-snug text-ink-700">
              {{
                t(
                  'Editing or deleting a template changes the notes written from now on. A note already written keeps the questions it was written with.',
                  'Editar o eliminar una plantilla cambia las notas que se escriban a partir de ahora. Una nota ya escrita conserva las preguntas con las que se escribió.',
                )
              }}
            </p>
          </template>

          <!-- The builder -->
          <section v-else class="overflow-hidden rounded-card border border-line bg-surface" data-cy="note-template-editor">
            <div class="flex flex-wrap items-center gap-3 border-b border-line-row px-[18px] py-3">
              <button type="button" class="inline-flex h-9 items-center gap-1.5 rounded-ctl px-2 text-[13.5px] font-normal text-ink-500 hover:bg-surface-subtle touch:h-11" @click="backToList">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
                {{ t('Templates', 'Plantillas') }}
              </button>
              <span class="flex-1" />
              <UiBtn variant="primary" :disabled="saving" data-cy="note-template-save" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
            </div>
            <div class="flex flex-col gap-5 p-[18px]">
              <div>
                <label for="note-template-name" class="block text-[13px] font-normal text-ink-700">{{ t('Name', 'Nombre') }}</label>
                <input
                  id="note-template-name"
                  v-model="name"
                  type="text"
                  maxlength="80"
                  :placeholder="t('First visit', 'Primera visita')"
                  class="mt-1 h-9 w-full max-w-[420px] rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-brand focus:outline-none touch:h-11"
                  data-cy="note-template-name-input"
                />
              </div>

              <fieldset>
                <legend class="text-[13px] font-semibold text-ink-700">{{ t('Opens on its own for these appointment types', 'Se abre sola en estos tipos de cita') }}</legend>
                <p class="mt-0.5 text-[12.5px] text-ink-muted">{{ t('On any other visit it can still be picked by hand in My Day.', 'En cualquier otra visita se puede elegir a mano en Mi Día.') }}</p>
                <div class="mt-2 flex flex-wrap gap-1.5">
                  <button
                    v-for="type in appointmentTypes"
                    :key="type.id"
                    type="button"
                    :aria-pressed="typeIds.includes(type.id)"
                    :disabled="!!takenBy(type.id)"
                    :title="takenBy(type.id) ? t(`Already opens “${takenBy(type.id)}”`, `Ya abre «${takenBy(type.id)}»`) : undefined"
                    class="min-h-8 rounded-ctl border px-3 text-[13px] disabled:cursor-not-allowed disabled:opacity-50 touch:min-h-10"
                    :class="typeIds.includes(type.id) ? 'border-brand-tintBorder bg-brand-tint font-semibold text-brand-text' : 'border-line-control bg-surface text-ink-600 hover:border-line-controlHover'"
                    data-cy="note-template-type"
                    @click="toggleType(type.id)"
                  >
                    {{ type.name }}
                  </button>
                </div>
              </fieldset>

              <div>
                <h3 class="text-[13px] font-semibold text-ink-700">{{ t('Fields', 'Campos') }}</h3>
                <p class="mt-0.5 text-[12.5px] text-ink-muted">
                  {{
                    t(
                      'A heading starts a section. A field can start from what the patient answered on one of your forms, so nobody types it twice; it stays marked as the patient’s until the practitioner changes it.',
                      'Un título empieza una sección. Un campo puede llegar relleno con lo que el paciente contestó en uno de tus formularios, para no teclearlo dos veces; queda marcado como del paciente hasta que el profesional lo cambia.',
                    )
                  }}
                </p>
                <div class="mt-3">
                  <DocBlocks :fields="fields" mode="build" kind="note" :answer-sources="answerSources" @update:fields="fields = $event" />
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete “${deleting.name}”?`, `¿Eliminar «${deleting.name}»?`)"
      :confirm-label="t('Delete template', 'Eliminar plantilla')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{ t('Its appointment types go back to the SOAP note. Notes already written with it stay as they are.', 'Sus tipos de cita vuelven a la nota SOAP. Las notas ya escritas con ella se quedan como están.') }}
      </p>
    </UiConfirmDialog>
  </div>
</template>
