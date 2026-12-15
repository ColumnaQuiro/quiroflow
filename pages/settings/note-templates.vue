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
  return names.length ? t(`Opens on its own in ${names.join(', ')}`, `Se abre sola en ${names.join(', ')}`) : t('Chosen by hand on the visit', 'Se elige a mano en la visita')
}

// ---- the editor (canvas «Ajustes 8»): saves as it changes. A new template
// is written once it has a name («Crear plantilla»), then the same way.
const active = ref<Template | null>(null)
const name = ref('')
const fields = ref<DocField[]>([])
const typeIds = ref<string[]>([])
const creating = ref(false)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

function open(tpl: Template) {
  active.value = tpl
  name.value = tpl.name
  fields.value = JSON.parse(JSON.stringify(tpl.fields)) as DocField[]
  typeIds.value = [...tpl.appointment_type_ids]
  saveState.value = 'idle'
}
function newTemplate() {
  open({ id: '', name: '', fields: [], appointment_type_ids: [], external_reference: null, updated_at: new Date().toISOString() })
}
async function backToList() {
  await flush()
  active.value = null
  await load()
}
function toggleType(id: string) {
  typeIds.value = typeIds.value.includes(id) ? typeIds.value.filter((x) => x !== id) : [...typeIds.value, id]
}
/** Another template already opens on this appointment type: only one can. */
function takenBy(typeId: string): string | null {
  return templates.value.find((tpl) => tpl.id !== active.value?.id && tpl.appointment_type_ids.includes(typeId))?.name ?? null
}

function row() {
  // A template holds questions, never answers: whatever was typed while
  // trying a field out in another screen does not belong in it.
  const blocks = fields.value.map(({ origin: _origin, ...f }) => ({ ...f, value: f.type === 'checkbox' ? false : f.type === 'choice' && f.multiple ? [] : null }))
  return { name: name.value.trim(), fields: blocks as unknown as Json, appointment_type_ids: typeIds.value }
}

async function create() {
  if (!store.accountId || !active.value || active.value.id) return
  if (!name.value.trim()) {
    showToast(t('Give the template a name.', 'Ponle un nombre a la plantilla.'), 'error')
    return
  }
  creating.value = true
  const { data, error } = await supabase.from('note_templates').insert({ ...row(), account_id: store.accountId, created_by: store.teamMember?.id ?? null }).select('id')
  creating.value = false
  if (error || !data?.length) {
    showToast(error?.message ?? t("Not saved: your role can't change note templates.", 'No se ha guardado: tu rol no puede cambiar las plantillas de nota.'), 'error', 6000)
    return
  }
  active.value = { ...active.value, id: data[0]!.id }
  saveState.value = 'saved'
}

let timer: ReturnType<typeof setTimeout> | null = null
let pending = false
async function save() {
  timer = null
  const tpl = active.value
  if (!tpl?.id || !name.value.trim()) return
  pending = false
  saveState.value = 'saving'
  // Read back: a write RLS refuses changes no row and reports no error.
  const { data, error } = await supabase.from('note_templates').update(row()).eq('id', tpl.id).select('id')
  if (error || !data?.length) {
    saveState.value = 'error'
    showToast(error?.message ?? t("Not saved: your role can't change note templates.", 'No se ha guardado: tu rol no puede cambiar las plantillas de nota.'), 'error', 6000)
    return
  }
  saveState.value = 'saved'
}
async function flush() {
  if (timer) clearTimeout(timer)
  if (pending || timer) await save()
}
watch([name, fields, typeIds], () => {
  if (!active.value?.id) return
  pending = true
  if (timer) clearTimeout(timer)
  timer = setTimeout(save, 700)
}, { deep: true })
onBeforeUnmount(() => {
  if (timer) save()
})

async function duplicate(tpl: Template) {
  if (!store.accountId) return
  const { error } = await supabase
    .from('note_templates')
    .insert({ name: t(`${tpl.name} (copy)`, `${tpl.name} (copia)`), fields: tpl.fields as unknown as Json, appointment_type_ids: [], account_id: store.accountId, created_by: store.teamMember?.id ?? null })
  if (error) {
    showToast(error.message, 'error', 6000)
    return
  }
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

const input = 'h-9 touch:h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const fieldRow = 'flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line-row py-2 text-[14.5px]'
const fieldLabel = 'flex min-w-0 flex-1 items-center gap-1 text-ink-900'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Note templates', 'Plantillas de nota')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[920px] flex-1 flex-col" data-cy="note-templates-settings" :data-ready="loading ? undefined : 'true'">
          <!-- The list -->
          <template v-if="!active">
            <header class="flex items-center gap-3">
              <div class="flex flex-1 items-center gap-1">
                <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Note templates', 'Plantillas de nota') }}</h2>
                <SettingsHelpIcon
                  :text="
                    t(
                      'The shape of the visit note for each kind of visit. A visit whose appointment type has a template opens on it in My Day; every other visit keeps the SOAP note. Editing or deleting a template changes the notes written from now on: a note already written keeps its questions.',
                      'La forma de la nota de la visita según el tipo de visita. La visita cuyo tipo de cita tiene plantilla se abre con ella en Mi Día; el resto sigue con la nota SOAP. Editar o eliminar una plantilla cambia las notas que se escriban a partir de ahora: una nota ya escrita conserva sus preguntas.',
                    )
                  "
                />
              </div>
              <UiBtn variant="primary" data-cy="note-template-new" @click="newTemplate">{{ t('New template', 'Nueva plantilla') }}</UiBtn>
            </header>
            <section aria-labelledby="h-note-templates" class="mt-6">
              <h3 id="h-note-templates" class="sr-only">{{ t('Templates', 'Plantillas') }}</h3>
              <template v-if="loading">
                <div v-for="i in 3" :key="i" class="flex min-h-[60px] items-center border-t border-line-row" aria-hidden="true"><UiSkeleton class="h-4 w-48 rounded-ctlSm" /></div>
              </template>
              <p v-else-if="templates.length === 0" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted">
                {{ t('No templates yet. Every visit uses the SOAP note.', 'Todavía no hay plantillas. Todas las visitas usan la nota SOAP.') }}
              </p>
              <div v-for="tpl in templates" :key="tpl.id" data-cy="note-template-row" class="flex min-h-[60px] items-center gap-3 border-t border-line-row py-2">
                <button type="button" class="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left" data-cy="note-template-open" @click="open(tpl)">
                  <span class="truncate text-[14.5px] text-ink-900" data-cy="note-template-name">{{ tpl.name }}</span>
                  <span class="text-[12.5px] text-ink-muted">{{ typeNames(tpl) }}<template v-if="tpl.external_reference"> · {{ t('From PracticeHub', 'De PracticeHub') }}</template></span>
                </button>
                <span class="flex shrink-0">
                  <button type="button" :class="iconBtn" :aria-label="t(`Edit ${tpl.name}`, `Editar ${tpl.name}`)" :title="t('Edit', 'Editar')" data-cy="note-template-edit" @click="open(tpl)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                  </button>
                  <button type="button" :class="iconBtn" :aria-label="t(`Duplicate ${tpl.name}`, `Duplicar ${tpl.name}`)" :title="t('Duplicate', 'Duplicar')" data-cy="note-template-duplicate" @click="duplicate(tpl)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 9h10v10H9zM5 15V5h10" /></svg>
                  </button>
                  <button type="button" :class="iconBtn" :aria-label="t(`Delete ${tpl.name}`, `Eliminar ${tpl.name}`)" :title="t('Delete', 'Eliminar')" data-cy="note-template-delete" @click="deleting = tpl">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                  </button>
                </span>
              </div>
              <div class="border-t border-line-row" />
            </section>
          </template>

          <!-- The builder -->
          <section v-else data-cy="note-template-editor">
            <div class="flex items-center gap-3">
              <button type="button" class="inline-flex h-9 items-center gap-1.5 rounded-ctl px-2 text-[13.5px] text-ink-500 hover:bg-surface-subtle touch:h-11" data-cy="note-template-back" @click="backToList">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
                {{ t('Note templates', 'Plantillas de nota') }}
              </button>
              <span class="flex-1" />
              <UiBtn v-if="!active.id" variant="primary" :disabled="creating" data-cy="note-template-save" @click="create">{{ creating ? t('Creating…', 'Creando…') : t('Create template', 'Crear plantilla') }}</UiBtn>
            </div>
            <div :class="fieldRow" class="mt-4">
              <label for="note-template-name" :class="fieldLabel">{{ t('Name', 'Nombre') }}</label>
              <input id="note-template-name" v-model="name" type="text" maxlength="80" :placeholder="t('First visit', 'Primera visita')" :class="[input, 'w-[320px]']" data-cy="note-template-name-input" />
            </div>
            <div :class="fieldRow">
              <span :class="fieldLabel">
                {{ t('Opens on its own in', 'Se abre sola en') }}
                <SettingsHelpIcon :text="t('Appointment types whose visit opens with this template. On any other visit it can still be picked by hand in My Day. Each type opens one template at most.', 'Tipos de cita cuya visita se abre con esta plantilla. En cualquier otra visita se puede elegir a mano en Mi Día. Cada tipo abre una plantilla como mucho.')" />
              </span>
              <span class="flex max-w-[460px] flex-wrap justify-end gap-1.5">
                <button
                  v-for="type in appointmentTypes"
                  :key="type.id"
                  type="button"
                  :aria-pressed="typeIds.includes(type.id)"
                  :disabled="!!takenBy(type.id)"
                  :title="takenBy(type.id) ? t(`Already opens “${takenBy(type.id)}”`, `Ya abre «${takenBy(type.id)}»`) : undefined"
                  class="inline-flex h-7 items-center rounded-full border px-3 text-[13px] disabled:cursor-not-allowed disabled:opacity-40 touch:h-10"
                  :class="typeIds.includes(type.id) ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line bg-surface text-ink-700 hover:border-line-controlHover'"
                  data-cy="note-template-type"
                  @click="toggleType(type.id)"
                >
                  {{ type.name }}
                </button>
                <span v-if="!appointmentTypes.length" class="text-[13px] text-ink-muted">{{ t('No appointment types yet.', 'Aún no hay tipos de cita.') }}</span>
              </span>
            </div>

            <div class="mt-8 flex items-center gap-1 pb-2.5">
              <h3 class="text-[15px] font-medium text-ink-900">{{ t('Fields', 'Campos') }}</h3>
              <SettingsHelpIcon
                :text="
                  t(
                    'A title starts a section. Drag a row to move it; click it for its settings. A field linked with a form answer stays marked as the patient’s until the practitioner changes it.',
                    'Un título empieza una sección. Arrastra una fila para moverla; púlsala para ver sus ajustes. Un campo vinculado con una respuesta queda marcado como del paciente hasta que el profesional lo cambia.',
                  )
                "
              />
            </div>
            <DocBlocks :fields="fields" mode="build" kind="note" :answer-sources="answerSources" @update:fields="fields = $event" />
          </section>
        </div>
      </div>
    </div>

    <SettingsSaveState v-if="active?.id" :state="saveState" />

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
