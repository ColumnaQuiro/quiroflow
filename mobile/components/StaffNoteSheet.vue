<script setup lang="ts">
// One visit note from the patient's history: read section by section, and
// corrected in the shape it was written in -- the four boxes, a template's
// own fields, or free text (useVisitNoteCorrection, the web's own pencil).
// Changing one needs visit_notes_edit and deleting it visit_notes_delete;
// whose notes those reach is the database's rule, and a refusal is said.
import type { DocField } from '../../utils/docFields'
import { NOTE_SECTIONS } from '../../utils/visitNote'

const props = defineProps<{ noteId: string; editOnOpen?: boolean }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const supabase = useSupabaseClient()
const t = useT()
const { can } = usePermission()
const { showToast } = useToast()
const { formatLongDate } = useDates()
const confirm = useAppConfirm()
const { context } = usePractitionerContext()

interface NoteRow {
  id: string
  appointment_id: string
  body: string
  fields: DocField[] | null
  template_name: string | null
  created_at: string
  appointments: { starts_at: string; appointment_type_id: string | null; appointment_types: { name: string } | null; team_members: { full_name: string } | null; practitioner_name: string | null } | null
}
const note = ref<NoteRow | null>(null)
const loading = ref(true)
const failed = ref(false)

const {
  editingId, editDraft, editSections, editStructured, beginEdit, finishEdit, cancelEdit, onEditInput, onSectionInput, editState, editErrorKind,
  templateEditId, templateEditFields, templateEditBody, templateEditSaving, templateEditFailed, onTemplateEditFields, saveTemplateEdit,
} = useVisitNoteCorrection((_id, saved) => {
  if (note.value) Object.assign(note.value, saved)
  emit('changed')
})
const editing = computed(() => !!(editingId.value || templateEditId.value))

async function load() {
  loading.value = true
  failed.value = false
  const { data, error } = await supabase
    .from('visit_notes')
    .select('id, appointment_id, body, fields, template_name, created_at, appointments(starts_at, appointment_type_id, appointment_types(name), team_members(full_name), practitioner_name)')
    .eq('id', props.noteId)
    .maybeSingle()
  failed.value = !!error || !data
  note.value = (data as unknown as NoteRow) ?? null
  loading.value = false
}
onMounted(async () => {
  await load()
  if (props.editOnOpen && note.value && can('visit_notes_edit')) await beginEdit(note.value)
})

const day = computed(() => (note.value ? formatLongDate(note.value.appointments?.starts_at ?? note.value.created_at) : ''))
const sub = computed(() => {
  const a = note.value?.appointments
  return [a?.appointment_types?.name ?? note.value?.template_name, a?.team_members?.full_name ?? a?.practitioner_name].filter(Boolean).join(' · ')
})
const sectionLabel = (key: (typeof NOTE_SECTIONS)[number]) =>
  ({ Subjective: t('Subjective', 'Subjetivo'), Objective: t('Objective', 'Objetivo'), Action: t('Action', 'Acción'), Plan: t('Plan', 'Plan') })[key]
const rowsFor = (text: string) => Math.min(14, Math.max(3, text.split('\n').length + Math.floor(text.length / 38)))
const boxClass = 'block w-full resize-none rounded-ctl border border-line-control bg-surface px-3 py-2.5 leading-[1.5] text-ink-900 focus:border-ink-500 focus:outline-none'

async function done() {
  if (templateEditId.value) await saveTemplateEdit()
  else await finishEdit()
}
function cancel() {
  if (templateEditId.value) templateEditId.value = null
  else void cancelEdit()
}
// Closing keeps what was typed, as leaving the visit does. A template's
// fields are saved whole, so those are asked about.
async function close() {
  if (templateEditId.value) {
    if (!(await confirm.ask({ title: t('Discard changes?', '¿Descartar los cambios?'), confirmLabel: t('Discard', 'Descartar'), cancelLabel: t('Keep editing', 'Seguir editando'), danger: true }))) return
  } else if (editingId.value && !(await finishEdit())) return
  emit('close')
}

const deleting = ref(false)
async function remove() {
  if (!note.value || deleting.value) return
  const sure = await confirm.ask({
    title: t('Delete this note?', '¿Eliminar esta nota?'),
    body: t(`The note from ${day.value} will be deleted. This can't be undone.`, `Se eliminará la nota del ${day.value}. Esta acción no se puede deshacer.`),
    confirmLabel: t('Delete note', 'Eliminar nota'),
    cancelLabel: t('Cancel', 'Cancelar'),
    danger: true,
  })
  if (!sure) return
  deleting.value = true
  // Read back: a delete RLS refuses removes no row and reports no error.
  const { data, error } = await supabase.from('visit_notes').delete().eq('id', note.value.id).select('id')
  deleting.value = false
  if (error || !data?.length) {
    showToast(t('The note was not deleted: your role cannot delete it.', 'No se ha eliminado la nota: tu rol no puede eliminarla.'), 'error')
    return
  }
  emit('changed')
  emit('close')
}
</script>

<template>
  <RecordSheet :title="day || t('Visit note', 'Nota de visita')" :sub="sub" :width="640" :tall="editing" cy="note-sheet" @close="close">
    <div v-if="loading" class="space-y-3 py-2"><UiSkeleton v-for="i in 4" :key="i" class="h-10 rounded-ctl" /></div>
    <p v-else-if="failed || !note" class="text-[14px] text-ink-900">
      {{ t("Couldn't load the note.", 'No se ha podido cargar la nota.') }}
      <button type="button" class="ml-1 min-h-11 underline decoration-line-control underline-offset-[3px]" @click="load">{{ t('Retry', 'Reintentar') }}</button>
    </p>

    <div v-else-if="templateEditId" data-cy="note-sheet-template">
      <DocBlocks :fields="templateEditFields" mode="fill" kind="note" @update:fields="onTemplateEditFields" />
    </div>
    <div v-else-if="editingId" data-note-root class="flex flex-col gap-4">
      <StaffNotePhrases v-if="context" :account-id="context.accountId" :appointment-type-id="note.appointments?.appointment_type_id" editable />
      <template v-if="editStructured">
        <label v-for="key in NOTE_SECTIONS" :key="key" class="block" :data-phrase-section="key">
          <span class="block pb-1 text-[13px] text-ink-muted">{{ sectionLabel(key) }}</span>
          <textarea v-model="editSections[key]" :rows="rowsFor(editSections[key])" :class="boxClass" :data-cy="`note-sheet-edit-${key.toLowerCase()}`" @input="onSectionInput" />
        </label>
      </template>
      <textarea v-else v-model="editDraft" :rows="rowsFor(editDraft) + 3" :aria-label="t('Note', 'Nota')" :class="boxClass" data-cy="note-sheet-edit-text" @input="onEditInput" />
    </div>
    <PatientsVisitNoteSections v-else :body="note.body" :fields="note.fields" />

    <template v-if="note && !loading" #footer>
      <template v-if="editing">
        <AppointmentsNoteSaveStatus v-if="editingId" :state="editState" :error-kind="editErrorKind" />
        <p v-else-if="templateEditFailed" role="alert" class="text-[13px] text-danger-text">{{ t('Not saved. Check the connection, or your role may not change this note.', 'No se ha guardado. Revisa la conexión, o puede que tu rol no pueda modificar esta nota.') }}</p>
        <div class="grid grid-cols-2 gap-2">
          <AppButton :disabled="editState === 'saving' || templateEditSaving" data-cy="note-sheet-cancel" @click="cancel">{{ t('Cancel', 'Cancelar') }}</AppButton>
          <AppButton variant="primary" :disabled="editingId ? editState === 'saving' || !editDraft.trim() : templateEditSaving || !templateEditBody" data-cy="note-sheet-save" @click="done">{{ templateEditSaving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</AppButton>
        </div>
      </template>
      <template v-else>
        <AppButton v-if="can('visit_notes_edit')" variant="primary" data-cy="note-sheet-edit" @click="beginEdit(note)">{{ t('Edit note', 'Editar nota') }}</AppButton>
        <AppButton :to="`/calendar/${note.appointment_id}`" data-cy="note-sheet-visit">{{ t('Open the visit', 'Abrir la visita') }}</AppButton>
        <AppButton v-if="can('visit_notes_delete')" variant="quiet" :disabled="deleting" class="!text-danger-text" data-cy="note-sheet-delete" @click="remove">{{ deleting ? t('Deleting…', 'Eliminando…') : t('Delete note', 'Eliminar nota') }}</AppButton>
      </template>
    </template>
  </RecordSheet>
</template>
