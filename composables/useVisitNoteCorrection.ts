import type { Json } from '../types/database.types'
import type { DocField } from '../utils/docFields'
import { composeTemplatedNote, withOriginsCleared } from '../utils/noteTemplates'
import { NOTE_SECTIONS, composeVisitNote, parseVisitNote, visitNoteEditSections, type NoteSection } from '../utils/visitNote'

// Correcting a visit note already written, in the shape it was written in.
// Behind the pencil of the web's note history (components/patients/
// VisitNotesTab.vue) and of the app's (mobile StaffNoteSheet.vue).
//
// - A charted note is corrected in its four boxes rather than as one block of
//   text with "Subjective:" typed into it -- which is what the pencil used to
//   open, and where deleting a label by accident quietly turned a section
//   into loose text. The boxes are put back together in the charting pane's
//   own shape (composeVisitNote) and saved as they are typed
//   (useVisitNoteEditing). A note written as free text is corrected as free
//   text.
// - A note on a clinic's template is corrected in its own fields. Not saved
//   as it is typed: "Cancel" has to put a drawing or a ticked option back, and
//   the note is whole only once its text and its fields are written together
//   -- which Save does, in one write.
//
// Who may change which note is the database's to say ('staff update
// visit_notes': visit_notes_edit, and only their own under visit_notes_scope
// 'own'); a refusal is shown, not hidden.
export interface CorrectableNote {
  id: string
  appointment_id: string
  body: string
  fields: DocField[] | null
}

export function useVisitNoteCorrection(onSaved: (id: string, saved: { body: string; fields?: DocField[] }) => void) {
  const supabase = useSupabaseClient()
  const t = useT()
  const { editingId, editDraft, startEdit, finishEdit, cancelEdit, onEditInput, editState, editErrorKind } = useVisitNoteEditing((id, body) => onSaved(id, { body }))

  const editSections = reactive<Record<NoteSection, string>>({ Subjective: '', Objective: '', Action: '', Plan: '' })
  const editStructured = ref(false)
  const templateEditId = ref<string | null>(null)
  const templateEditFields = ref<DocField[]>([])
  const templateEditSaving = ref(false)
  const templateEditFailed = ref(false)
  const templateEditBody = computed(() => composeTemplatedNote(templateEditFields.value, t))

  function onTemplateEditFields(next: DocField[]) {
    templateEditFields.value = withOriginsCleared(templateEditFields.value, next)
  }
  async function saveTemplateEdit(): Promise<boolean> {
    const id = templateEditId.value
    const fields = templateEditFields.value
    const body = templateEditBody.value
    if (!id || !body || templateEditSaving.value) return false
    templateEditSaving.value = true
    templateEditFailed.value = false
    // Read back: a write RLS refuses changes no row and reports no error.
    const { data, error } = await supabase.from('visit_notes').update({ fields: fields as unknown as Json, body }).eq('id', id).select('id')
    templateEditSaving.value = false
    if (error || !data?.length) {
      templateEditFailed.value = true
      return false
    }
    onSaved(id, { body, fields })
    templateEditId.value = null
    return true
  }

  async function beginEdit(note: CorrectableNote) {
    if (Array.isArray(note.fields)) {
      if (!(await finishEdit())) return
      templateEditFailed.value = false
      templateEditFields.value = JSON.parse(JSON.stringify(note.fields)) as DocField[]
      templateEditId.value = note.id
      return
    }
    templateEditId.value = null
    await startEdit(note, note.appointment_id)
    if (editingId.value !== note.id) return
    editStructured.value = parseVisitNote(note.body).structured
    Object.assign(editSections, visitNoteEditSections(note.body))
  }
  function onSectionInput() {
    // Four empty boxes are an empty note, not four bare labels: left blank, the
    // autosave writes nothing and Save stays off, as with the single box.
    const blank = NOTE_SECTIONS.every((s) => !editSections[s].trim())
    editDraft.value = blank ? '' : composeVisitNote(editSections)
    onEditInput()
  }

  return {
    editingId, editDraft, editSections, editStructured, beginEdit, finishEdit, cancelEdit, onEditInput, onSectionInput, editState, editErrorKind,
    templateEditId, templateEditFields, templateEditBody, templateEditSaving, templateEditFailed, onTemplateEditFields, saveTemplateEdit,
  }
}
