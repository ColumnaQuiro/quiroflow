<script setup lang="ts">
import type { Json } from '~/types/database.types'
import type { DocField } from '~/utils/docFields'
import { appendToNote, blankNoteFields, composeTemplatedNote, copyNoteValues, noteFieldAnswered, patientAnswerIndex, prefillNoteFields, withOriginsCleared } from '~/utils/noteTemplates'

// Today's note on a clinic's own template (utils/noteTemplates.ts), where My
// Day would otherwise show the four SOAP boxes. It is the same visit_notes
// row, saved the same way as it is typed (useVisitNoteAutosave): the blocks
// with their answers go in `fields`, and the whole note as text in `body`.
//
// A note not started yet opens with what is already known: the patient's own
// answers on the forms the template's fields point at, and what the last note
// on this template held for the fields set to remember it. Nothing of that is
// saved until the practitioner changes something or signs -- opening a visit
// to look at it must not write a note nobody wrote.
const props = defineProps<{
  appointmentId: string
  patientId: string
  template: { id: string | null; name: string; fields: DocField[] }
  /** The visit's note on a template, when it already has one. */
  note?: { id: string; fields: DocField[] } | null
}>()
const emit = defineEmits<{ saved: [] }>()

const supabase = useSupabaseClient()
const t = useT()
const { showToast } = useToast()

const fields = ref<DocField[]>([])
const noteId = ref<string | null>(null)
const loading = ref(true)
// Fixed per mount: My Day keys the charting pane by appointment.
const writingFor = props.appointmentId

const autosave = useVisitNoteAutosave({
  appointmentId: () => writingFor,
  noteId,
  body: () => composeTemplatedNote(fields.value, t),
  extra: () => ({ fields: fields.value as unknown as Json, template_id: props.template.id, template_name: props.template.name }),
  onSaved: (_row, created) => {
    if (created) emit('saved')
  },
})
const { state: saveState, errorKind: saveErrorKind, savedAt } = autosave

/** The patient's last note written on this template, at another visit. */
async function lastNoteFields(): Promise<DocField[] | null> {
  if (!props.template.id) return null
  const { data } = await supabase
    .from('visit_notes')
    .select('fields, created_at, appointments!inner(patient_id)')
    .eq('appointments.patient_id', props.patientId)
    .eq('template_id', props.template.id)
    .neq('appointment_id', props.appointmentId)
    .not('fields', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
  const row = (data as unknown as { fields: DocField[] | null }[] | null)?.[0]
  return Array.isArray(row?.fields) ? row.fields : null
}

// The last note on this template, read once on opening: the fields set to
// remember it start from it, and "Copiar última nota" copies all of it.
const lastFields = ref<DocField[] | null>(null)
const copied = ref(false)

async function load() {
  loading.value = true
  if (props.note) {
    noteId.value = props.note.id
    fields.value = props.note.fields
    autosave.reset()
    loading.value = false
    lastFields.value = await lastNoteFields()
    return
  }
  const blank = blankNoteFields(props.template.fields)
  const wantsAnswers = blank.some((f) => f.fillFrom)
  const wantsLast = blank.some((f) => f.remember)
  const [docs, last] = await Promise.all([
    wantsAnswers
      ? supabase.from('patient_docs').select('template_id, fields, completed_at').eq('patient_id', props.patientId).not('completed_at', 'is', null).order('completed_at', { ascending: false }).limit(20)
      : Promise.resolve({ data: [] }),
    lastNoteFields(),
  ])
  lastFields.value = last
  const answers = patientAnswerIndex((docs.data as { template_id: string | null; fields: unknown }[] | null) ?? [])
  fields.value = prefillNoteFields(blank, { answers, last: wantsLast ? last : null }, t)
  loading.value = false
}
onMounted(load)

const fromPatient = computed(() => fields.value.filter((f) => f.origin === 'patient').length)

function onFields(next: DocField[]) {
  fields.value = withOriginsCleared(fields.value, next)
  autosave.changed()
}

/**
 * Writes the note now, typed in or not: "Sign" commits what is on screen,
 * including answers that arrived filled in and were left as they are.
 * Resolves false when the write failed, so the caller keeps the visit open.
 */
async function save(): Promise<boolean> {
  await autosave.saveNowForced()
  return autosave.state.value !== 'error'
}

async function copyLastNote() {
  const last = lastFields.value ?? (await lastNoteFields())
  if (!last) {
    showToast(t('This patient has no earlier note on this template.', 'Este paciente no tiene una nota anterior con esta plantilla.'), 'info')
    return
  }
  fields.value = copyNoteValues(fields.value, last, t)
  copied.value = true
  autosave.changed()
}
/**
 * Offered while the practitioner has written nothing (what arrived filled in
 * from the patient or the last note does not count) and there is a last note
 * on this template to copy.
 */
const canCopyLast = computed(() => !loading.value && !copied.value && !!lastFields.value?.some(noteFieldAnswered) && !fields.value.some((f) => !f.origin && noteFieldAnswered(f)))

/** A form answer or a section of the last visit, added to the note's first text field. */
function bringSection(_section: string, text: string) {
  const next = appendToNote(fields.value, text)
  if (!next) {
    showToast(t('This template has no text field to bring that into.', 'Esta plantilla no tiene un campo de texto donde traerlo.'), 'info')
    return
  }
  fields.value = next
  autosave.changed()
}

// The listing beside the note is its own record (visit_listings) and the
// history shows it with the note; a templated note has no Action line to
// repeat it in.
function setListingLine(_line: string) {}

/** "Reintentar" on a failed save. */
function retry() {
  void autosave.save()
}

// Where the note stands is drawn by the page (Mi Día's line at the bottom
// right), as it is for the SOAP note.
defineExpose({ save, copyLastNote, canCopyLast, setListingLine, bringSection, saveState, saveErrorKind, savedAt, retry })
</script>

<template>
  <div class="py-4" data-cy="templated-note" :data-ready="loading ? undefined : 'true'">
    <div v-if="fromPatient" class="mb-3">
      <p class="text-[12.5px] text-ink-600" data-cy="templated-note-prefilled">
        {{
          fromPatient === 1
            ? t('1 field arrives filled in with what the patient answered. Check it before signing.', '1 campo llega relleno con lo que contestó el paciente. Revísalo antes de firmar.')
            : t(`${fromPatient} fields arrive filled in with what the patient answered. Check them before signing.`, `${fromPatient} campos llegan rellenos con lo que contestó el paciente. Revísalos antes de firmar.`)
        }}
      </p>
    </div>
    <div v-if="loading" class="space-y-3">
      <UiSkeleton v-for="i in 4" :key="i" class="h-9 w-full rounded-ctl" />
    </div>
    <p v-else-if="fields.length === 0" class="text-[13px] text-ink-muted">
      {{ t('This template has no fields yet. Add them in Settings › Note templates.', 'Esta plantilla aún no tiene campos. Añádelos en Ajustes › Plantillas de nota.') }}
    </p>
    <DocBlocks v-else :fields="fields" mode="fill" kind="note" @update:fields="onFields" />
  </div>
</template>
