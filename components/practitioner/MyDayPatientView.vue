<script setup lang="ts">
import { listingActionLine, listingSummary, sideLettersFor, type Listings } from '~/utils/spinalListings'
import { romNoteLine, type RomRecord, type RomRegion } from '~/utils/rangeOfMotion'
import type { DocField } from '~/utils/docFields'
import { templateForAppointmentType } from '~/utils/noteTemplates'
import type { VisitNoteAutosaveState } from '~/composables/useVisitNoteAutosave'
import type { MyDayHistoryFilter } from '~/composables/useMyDayHistory'
interface RoomOption { id: string; name: string }
interface Appointment {
  id: string
  patient_id: string
  clinic_id?: string | null
  practitioner_id?: string | null
  room_id: string | null
  appointment_type_id?: string | null
  starts_at: string
  status: string
  patients: { first_name: string; last_name: string | null } | null
  appointment_types: { name: string; color: string } | null
}

// The visit being charted, on Mi Día (6 Dec 2026 redesign, canvas V3-C1):
// the note as a document, and beside it the patient's history
// (PractitionerHistoryColumn), which opens in full over the note. Who the
// patient is -- flags, notes, type, plan -- is PractitionerPatientRail, a
// column of its own to the left from lg; below lg there is no room for one,
// so `pinnedPatient` puts the same rail, as a bar, over the note where it
// stays while the note scrolls, and the history goes under the note.
//
// Gone from the visit, on purpose: the pain score (the data stays, the
// question moved to the patient's check-in), the previous visit's card (its
// text is now the grey line under each field), the plan-renewal card (it is
// the checkout's), money, and the tabs. "Copiar última nota" went too and came
// back on 9 Dec: practitioners who chart a returning patient from the last
// note had no way left to do it. It is a link at the top of the note, there
// only while nothing has been typed.
// Finishing is the page header's button, which calls `finish` here.
// `stacked`: one column at any width -- the patient, the note, then the
// history under it -- for the videoconsulta's side panel beside the call.
const props = defineProps<{ appointment: Appointment; rooms?: RoomOption[]; visitMeta?: string; appointmentNote?: string | null; pinnedPatient?: boolean; patientName?: string; stacked?: boolean }>()
// `done`: the visit is finished (signed, and completed where this role can
// complete it), and My Day takes it from there -- see signAndComplete.
const emit = defineEmits<{ charted: []; done: [completed: boolean] }>()

const supabase = useSupabaseClient()
const t = useT()
const signing = ref(false)
const { showToast } = useToast()

// PatientsExamAutofill owns the SOAP fields and the visit_notes save --
// this view just drives it (save on "Sign & complete", populate on "Copy
// last note") via the methods it exposes. AppointmentsTemplatedNote, which
// takes its place on a visit written on a note template, exposes the same.
const examRef = ref<{
  save: () => Promise<boolean>
  copyLastNote: () => Promise<void>
  canCopyLast: boolean
  setListingLine: (line: string) => void
  setRomLine?: (region: RomRegion, line: string) => void
  bringSection: (section: 'Subjective' | 'Objective' | 'Action' | 'Plan' | 'Note', text: string) => void
  saveState: VisitNoteAutosaveState
  saveErrorKind: 'offline' | 'refused' | 'failed' | null
  savedAt: Date | null
  retry: () => void
} | null>(null)
const listingsRef = ref<{ setAll: (l: Listings) => void; copyPrevious: () => void; canCopyPrevious: boolean } | null>(null)
const historyRef = ref<{ openPanel: (kind?: MyDayHistoryFilter) => void } | null>(null)
const store = useAccountStore()
const onDuty = useOnDuty(supabase, () => store.accountId)
onMounted(() => void onDuty.ensure())

// Which note this visit is written as: the four SOAP boxes, or one of the
// clinic's note templates (Settings > Note templates). Decided once the visit
// opens, in this order: the note it already has says what it is; failing
// that, the template set for its appointment type; failing that, SOAP.
// Nothing is shown until it is known, so the SOAP boxes never flash up on a
// first visit that is about to open on its template.
interface NoteTemplateRow { id: string; name: string; fields: DocField[]; appointment_type_ids: string[] }
interface TemplatedNoteRow { id: string; fields: DocField[]; template_id: string | null; template_name: string | null }
const SOAP = 'soap'
// A templated note whose template is gone (deleted, or never here: an
// imported one) still opens as what it is.
const ORPHAN = 'note'
const noteTemplates = ref<NoteTemplateRow[]>([])
const noteMode = ref<string | null>(null)
const templatedNote = ref<TemplatedNoteRow | null>(null)
// Once the visit has a note on a template, that is its note: offering SOAP
// beside it would open the same row as loose text and save over its fields.
const modeLocked = ref(false)

async function chooseNoteMode() {
  const [tpls, existing] = await Promise.all([
    supabase.from('note_templates').select('id, name, fields, appointment_type_ids').order('name'),
    supabase.from('visit_notes').select('id, fields, template_id, template_name').eq('appointment_id', props.appointment.id).order('created_at', { ascending: false }).limit(1),
  ])
  // Either read failing leaves the visit exactly as it was before templates.
  if (tpls.error || existing.error) {
    noteMode.value = SOAP
    return
  }
  noteTemplates.value = (tpls.data as unknown as NoteTemplateRow[]) ?? []
  const note = (existing.data as unknown as TemplatedNoteRow[] | null)?.[0]
  if (note && Array.isArray(note.fields)) {
    templatedNote.value = note
    modeLocked.value = true
    noteMode.value = note.template_id ?? ORPHAN
  } else if (note) {
    noteMode.value = SOAP
  } else {
    noteMode.value = templateForAppointmentType(noteTemplates.value, props.appointment.appointment_type_id)?.id ?? SOAP
  }
}
onMounted(chooseNoteMode)

const activeTemplate = computed<{ id: string | null; name: string; fields: DocField[] } | null>(() => {
  if (!noteMode.value || noteMode.value === SOAP) return null
  const template = noteTemplates.value.find((x) => x.id === noteMode.value)
  const note = templatedNote.value
  if (note && (note.template_id ?? ORPHAN) === noteMode.value) return { id: note.template_id, name: note.template_name ?? template?.name ?? t('Note', 'Nota'), fields: note.fields }
  return template ? { id: template.id, name: template.name, fields: template.fields } : null
})
const noteModeOptions = computed(() => {
  const options = [{ value: SOAP, label: 'SOAP' }, ...noteTemplates.value.map((x) => ({ value: x.id, label: x.name }))]
  const current = noteMode.value
  if (current && !options.some((o) => o.value === current)) options.push({ value: current, label: templatedNote.value?.template_name ?? t('Note', 'Nota') })
  return options
})
const showNoteMode = computed(() => noteMode.value !== null && (noteTemplates.value.length > 0 || noteMode.value !== SOAP))
const noteModeLabel = computed(() => noteModeOptions.value.find((o) => o.value === noteMode.value)?.label ?? 'SOAP')
// "Plantilla: SOAP" is a link that opens the list of the clinic's templates.
const templateMenuOpen = ref(false)
const templateMenu = ref<HTMLElement | null>(null)
function closeTemplateMenu(e: MouseEvent) {
  if (templateMenu.value && !templateMenu.value.contains(e.target as Node)) templateMenuOpen.value = false
}
onMounted(() => document.addEventListener('click', closeTemplateMenu))
onBeforeUnmount(() => document.removeEventListener('click', closeTemplateMenu))
function pickNoteMode(next: string) {
  templateMenuOpen.value = false
  void switchNoteMode(next)
}

async function switchNoteMode(next: string) {
  if (next === noteMode.value || modeLocked.value) return
  // What is typed in the pane about to go is saved first; it stays on the
  // visit as a note of its own.
  if (examRef.value && !(await examRef.value.save())) {
    showToast(t("The note couldn't be saved yet, so the template was not changed.", 'La nota aún no se ha podido guardar, así que no se ha cambiado la plantilla.'), 'error', 6000)
    return
  }
  noteMode.value = next
}
function onTemplatedSaved() {
  modeLocked.value = true
  emit('charted')
}
const { can, restricted } = usePermission()
// Listings and exercises the clinic switched off (Settings › Clinic type) are not offered.
const clinicType = useClinicType()
const canEditNotes = computed(() => can('visit_notes_edit'))
// The note's boxes, for quick text to write into.
const noteRoot = ref<HTMLElement | null>(null)
// A read-only calendar changes no appointment, its own visits included: the
// "staff update appointments" policy refuses it outright. So for that role the
// button signs the note and leaves completing the visit to someone who can,
// rather than offering "complete" and failing every time it is pressed.
const readOnlyCalendar = computed(() => restricted('calendar_read_only'))

// The listing beside the note writes itself into Action as one line, kept in
// step as segments are tapped (utils/spinalListings).
function onListingsChange(l: Listings) {
  examRef.value?.setListingLine(listingActionLine(listingSummary(l, (x) => x, sideLettersFor(t)), t))
}

// The range of motion writes one line per zone into Objective
// ("Movilidad CX: flexión ½…"), kept in step as the cross is marked. A note
// on a template has no Objective: there the lines show under the button.
function onRomChange(region: RomRegion, rec: RomRecord) {
  examRef.value?.setRomLine?.(region, romNoteLine(region, rec, t))
}

// The previous visit, under each field of today's note in grey. "Copiar
// última nota" copies exactly these lines into an empty SOAP note.
const { previous: previousVisit } = usePreviousVisitNote(() => props.appointment.id)
const previousForNote = computed(() => {
  const p = previousVisit.value
  if (!p) return null
  return { day: new Date(p.startsAt).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' }).replace('.', ''), sections: p.sections }
})

async function signAndComplete() {
  signing.value = true
  // Status first, note second: ExamAutofill's save() fires its own 'saved'
  // -> 'charted' reload the moment a first note is created, and that reload
  // re-fetches this appointment's status. Doing the status update after
  // that save would race it -- the reload can win and land before the
  // update commits, showing "Booked" until the next refresh. Flipping the
  // order means any reload the save triggers already sees "completed".
  //
  // Selected back: an update RLS refuses changes no row and reports no error,
  // and the button used to finish as if it had worked, the visit still
  // "Booked" and nothing on screen to say so. The note is saved either way.
  //
  // The two failures are told apart, because "try again" is only true of one
  // of them: an error is the request failing, and retrying can work; no row
  // changed is the database refusing this person, and retrying never will.
  //
  // Done, the visit closes and My Day goes back to the day's list, where it
  // now shows as completed -- as PracticeHub does. It used to stay open on
  // the note with only the autosave's "Saved" to show for it, so nothing
  // said the patient had been dealt with. Anything short of done stays open,
  // with the failure on screen: closing a note whose save failed would hide
  // the one thing that needs doing.
  const noteUnsaved = () =>
    showToast(t("The note couldn't be saved yet. It's still open: check the connection and sign again.", 'La nota aún no se ha podido guardar. Sigue abierta: revisa la conexión y vuelve a firmar.'), 'error', 8000)
  // Nothing mounted is nothing unsaved.
  const saveNote = async () => (await examRef.value?.save()) ?? true
  let done = false
  let completed = false
  try {
    if (readOnlyCalendar.value) {
      if (!(await saveNote())) {
        noteUnsaved()
        return
      }
      done = true
      showToast(
        t(
          'Note signed. Your role has a read-only calendar, so the front desk marks the visit complete. To change that: Settings › Roles & Permissions.',
          'Nota firmada. Tu rol tiene el calendario en solo lectura, así que la visita la marca como completada recepción. Para cambiarlo: Ajustes › Roles y permisos.',
        ),
        'info',
        8000,
      )
      return
    }
    // On duty and nobody's yet («Sala abierta»): whoever signs it saw them.
    if (props.appointment.practitioner_id === null && onDuty.isDuty(props.appointment.clinic_id, props.appointment.appointment_type_id)) await attendVisit(supabase, props.appointment.id)
    const { data: changed, error } = await supabase.from('appointments').update({ status: 'completed' }).eq('id', props.appointment.id).select('id')
    const saved = await saveNote()
    if (!saved) noteUnsaved()
    else if (error) showToast(t("The note is saved, but the visit couldn't be marked complete. Try again.", 'La nota está guardada, pero no se ha podido completar la visita. Inténtalo de nuevo.'), 'error', 6000)
    else if (!changed?.length)
      showToast(
        t(
          "The note is saved, but your role can't change this appointment, so the visit wasn't marked complete. Ask the front desk to complete it.",
          'La nota está guardada, pero tu rol no tiene permiso para cambiar esta cita, así que la visita no se ha completado. Pide a recepción que la complete.',
        ),
        'error',
        8000,
      )
    else done = completed = true
  } finally {
    signing.value = false
    emit('charted')
    if (done) emit('done', completed)
  }
}

function copyLastNote() {
  void examRef.value?.copyLastNote()
}
function bring(section: 'Subjective' | 'Objective' | 'Action' | 'Plan' | 'Note', text: string) {
  examRef.value?.bringSection(section, text)
}

// The note's quiet links ("Copiar última nota", "Igual que la última").
const copyLinkClass = 'text-[12.5px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900'

/** The header's "Terminar visita" / "Firmar y completar". */
defineExpose({ finish: signAndComplete, signing, readOnlyCalendar })
</script>

<template>
  <div class="relative flex min-h-full flex-col" :class="stacked ? '' : 'lg:h-full lg:min-h-0 lg:flex-row'">
    <!-- Below lg: the patient, pinned over the note while it scrolls. -->
    <div v-if="pinnedPatient" class="sticky top-0 z-10 border-b border-line bg-surface">
      <PractitionerPatientRail
        :patient-id="appointment.patient_id"
        :appointment-id="appointment.id"
        :starts-at="appointment.starts_at"
        :status="appointment.status"
        :visit-meta="visitMeta"
        :appointment-note="appointmentNote"
        variant="bar"
      />
    </div>

    <section class="relative flex min-w-0 flex-1 flex-col" :class="stacked ? '' : 'lg:overflow-y-auto'" :aria-label="t(`Today's note`, 'Nota de hoy')" data-cy="myday-today">
      <div ref="noteRoot" class="w-full flex-1 px-4 pb-6 pt-3 sm:px-9">
        <!-- Which note this is: SOAP or one of the clinic's templates. Fixed once written. -->
        <div v-if="showNoteMode" ref="templateMenu" class="relative flex items-center gap-3 border-b border-line py-4">
          <span class="text-[12.5px] font-medium text-ink-700">{{ t('Template', 'Plantilla') }}</span>
          <button
            type="button"
            class="ml-auto text-[12.5px] text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900 disabled:cursor-default disabled:no-underline disabled:text-ink-muted2"
            :disabled="modeLocked || !canEditNotes"
            :title="modeLocked ? t(`This visit's note is written on it.`, 'La nota de esta visita está escrita con ella.') : t('Change the template', 'Cambiar la plantilla')"
            :aria-expanded="templateMenuOpen"
            aria-haspopup="menu"
            data-cy="myday-note-template"
            @click="templateMenuOpen = !templateMenuOpen"
          >{{ noteModeLabel }}</button>
          <div v-if="templateMenuOpen" class="absolute right-0 top-full z-30 mt-1 min-w-[220px] rounded-ctl border border-line bg-surface py-1 shadow-popover" role="menu">
            <button
              v-for="o in noteModeOptions"
              :key="o.value"
              type="button"
              role="menuitemradio"
              :aria-checked="o.value === noteMode"
              class="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-ink-700 hover:bg-surface-subtle"
              data-cy="myday-note-template-option"
              @click="pickNoteMode(o.value)"
            >
              <svg class="h-3.5 w-3.5 shrink-0" :class="o.value === noteMode ? 'text-ink-900' : 'text-transparent'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
              <span class="min-w-0 flex-1 truncate">{{ o.label }}</span>
            </button>
          </div>
        </div>

        <!-- The clinic's quick text (Settings › Quick text): a button per phrase,
        and "/" in any box of the note. -->
        <AppointmentsNotePhrases
          v-if="noteMode !== null && store.accountId"
          :class="showNoteMode ? 'pt-4' : 'pt-1'"
          :root="noteRoot"
          :account-id="store.accountId"
          :appointment-type-id="appointment.appointment_type_id ?? null"
          :editable="canEditNotes"
          :manage-to="can('settings_access') && can('clinic_config') ? '/settings/note-phrases' : null"
        />
        <div v-if="noteMode === null" class="space-y-3 py-4">
          <UiSkeleton v-for="i in 4" :key="i" class="h-9 w-full rounded-ctl" />
        </div>
        <template v-else-if="activeTemplate">
          <div v-if="canEditNotes && examRef?.canCopyLast" class="flex pt-4">
            <button type="button" :class="['ml-auto', copyLinkClass]" data-cy="myday-copy-last-note" @click="copyLastNote">{{ t('Copy last note', 'Copiar última nota') }}</button>
          </div>
          <AppointmentsTemplatedNote
            :key="noteMode"
            ref="examRef"
            :appointment-id="appointment.id"
            :patient-id="appointment.patient_id"
            :template="activeTemplate"
            :note="templatedNote && (templatedNote.template_id ?? ORPHAN) === noteMode ? templatedNote : null"
            @saved="onTemplatedSaved"
          />
          <!-- A note on a template has no Action line: the listing and the
          exercises follow it, in the same style. -->
          <div v-if="store.accountId && clinicType.on('listings')" class="flex flex-col gap-2 border-b border-line py-4">
            <div class="flex items-baseline">
              <span class="text-[12.5px] font-medium text-ink-700">{{ t('Listings', 'Listados') }}</span>
              <button v-if="listingsRef?.canCopyPrevious" type="button" class="ml-auto text-[12.5px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" data-cy="listings-copy-previous" @click="listingsRef?.copyPrevious()">{{ t('Same as last time', 'Igual que la última') }}</button>
            </div>
            <AppointmentsSpinalListings ref="listingsRef" inline :appointment-id="appointment.id" :account-id="store.accountId" :team-member-id="store.teamMember?.id ?? null" :editable="canEditNotes" @change="onListingsChange" />
          </div>
          <div v-if="store.accountId && clinicType.on('rom')" class="border-b border-line py-4">
            <RomVisitButton lines :appointment-id="appointment.id" :account-id="store.accountId" :team-member-id="store.teamMember?.id ?? null" :editable="canEditNotes" />
          </div>
          <div v-if="store.accountId && clinicType.on('exercises')" class="flex flex-col gap-2 py-4">
            <PractitionerVisitExercises :account-id="store.accountId" :patient-id="appointment.patient_id" :team-member-id="store.teamMember?.id ?? null" :editable="canEditNotes" @plan="historyRef?.openPanel('exercise')" />
          </div>
        </template>
        <PatientsExamAutofill v-else ref="examRef" :appointment-id="appointment.id" :patient-id="appointment.patient_id" :previous="previousForNote" @saved="emit('charted')">
          <template #head-Subjective>
            <button v-if="canEditNotes && examRef?.canCopyLast" type="button" :class="['ml-auto', copyLinkClass]" :title="previousForNote ? t(`What the ${previousForNote.day} visit said, in every section`, `Lo que dice la visita del ${previousForNote.day}, en cada apartado`) : undefined" data-cy="myday-copy-last-note" @click="copyLastNote">{{ t('Copy last note', 'Copiar última nota') }}</button>
          </template>
          <template #after-Objective>
            <RomVisitButton v-if="store.accountId && clinicType.on('rom')" class="mt-2" :appointment-id="appointment.id" :account-id="store.accountId" :team-member-id="store.teamMember?.id ?? null" :editable="canEditNotes" @change="onRomChange" />
          </template>
          <template #head-Action>
            <button v-if="clinicType.on('listings') && listingsRef?.canCopyPrevious" type="button" class="ml-auto text-[12.5px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" data-cy="listings-copy-previous" @click="listingsRef?.copyPrevious()">{{ t('Same as last time', 'Igual que la última') }}</button>
          </template>
          <template #after-Action>
            <AppointmentsSpinalListings v-if="store.accountId && clinicType.on('listings')" ref="listingsRef" inline class="mt-1" :appointment-id="appointment.id" :account-id="store.accountId" :team-member-id="store.teamMember?.id ?? null" :editable="canEditNotes" @change="onListingsChange" />
          </template>
          <template #after-Plan>
            <PractitionerVisitExercises v-if="store.accountId && clinicType.on('exercises')" :account-id="store.accountId" :patient-id="appointment.patient_id" :team-member-id="store.teamMember?.id ?? null" :editable="canEditNotes" @plan="historyRef?.openPanel('exercise')" />
          </template>
        </PatientsExamAutofill>
        <!-- Drawings made in this visit, and the button for a new one. -->
        <WhiteboardVisitBoards
          v-if="noteMode !== null && store.accountId"
          :account-id="store.accountId"
          :patient-id="appointment.patient_id"
          :appointment-id="appointment.id"
          :team-member-id="store.teamMember?.id ?? null"
          :editable="canEditNotes"
          :patient-name="patientName"
          :patient-first-name="patientName?.split(' ')[0]"
        />
      </div>

      <!-- Where the note stands, at the bottom right of the note. -->
      <div class="pointer-events-none sticky bottom-0 flex justify-end px-4 pb-3 sm:px-9">
        <div class="pointer-events-auto">
          <PractitionerNoteSaveLine
            v-if="examRef"
            :state="examRef.saveState"
            :error-kind="examRef.saveErrorKind"
            :saved-at="examRef.savedAt"
            @retry="examRef?.retry()"
          />
        </div>
      </div>
    </section>

    <PractitionerHistoryColumn
      ref="historyRef"
      :patient-id="appointment.patient_id"
      :appointment-id="appointment.id"
      :patient-name="patientName ?? ''"
      :can-edit-notes="canEditNotes"
      :stacked="stacked"
      @bring="bring"
    />
  </div>
</template>
