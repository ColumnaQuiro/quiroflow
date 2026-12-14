<script setup lang="ts">
import { patientGoalItems } from '~/utils/patientGoals'
import { visitNotePreview } from '~/utils/visitNote'
import type { Tables } from '~/types/database.types'

// Everything clinical, on one surface, in the order a practitioner reads it.
//
// The band across the top is what you need before the patient is in the
// room: what they came in for, what you think it is, and anything that
// should stop you. Below it, the notes on the left and the plan on the
// right -- the last visit expanded, because "what did I do last time" is
// the question, and the ones before it collapsed to a line each.
//
// Notes are stored as one text column but written in four labelled
// sections; utils/visitNote knows the convention, and that is why this can
// render them with their structure rather than as a wall of text with the
// labels still in it.
const props = defineProps<{ patientId: string }>()
// Home exercises (components/exercises/Staff.vue): assigned as the signed-in member.
const exercisesStore = useAccountStore()
// Home exercises the clinic switched off (Settings › Clinic type) are not shown.
const clinicType = useClinicType()
const exercisesAccountId = computed(() => exercisesStore.teamMember?.account_id ?? null)
const exercisesTeamMemberId = computed(() => exercisesStore.teamMember?.id ?? null)

const supabase = useSupabaseClient()
const t = useT()
const { formatLongDate } = useDates()
const { can } = usePermission()

const patient = ref<Pick<Tables<'patients'>, 'chief_complaint' | 'diagnosis' | 'red_flags' | 'yellow_flags' | 'goals' | 'user_id' | 'first_name' | 'preferred_language' | 'is_minor' | 'do_not_contact'> | null>(null)

interface NoteRow {
  id: string
  body: string
  // A note written on a clinic template: its blocks, and what the template was called.
  fields: unknown
  template_name: string | null
  created_at: string
  appointment_id: string
  appointments: {
    starts_at: string
    appointment_types: { name: string } | null
    team_members: { full_name: string } | null
    practitioner_name: string | null
  } | null
}
const notes = ref<NoteRow[]>([])
const loading = ref(true)
// Several open at once: reading a course of care means reading the visits
// one after another, and an accordion that shut the last note whenever the
// next one opened made that impossible (asked for 4 Nov 2026, with a video
// of someone clicking Open down the list and losing each note in turn).
const expanded = ref<Set<string>>(new Set())
const notesAppointmentId = ref<string | null>(null)
// The band displays; the panel edits. Showing the panel beside the band put
// the same five columns on screen twice.
const editingClinical = ref(false)
const latestAppointmentId = ref<string | null>(null)

// Silent when an editor closes: the list is already on screen, and blanking
// it to skeletons to pick up one changed note lost the reader's place.
async function load({ silent = false } = {}) {
  if (!silent) loading.value = true
  const [{ data: p }, { data: rows }, { data: appts }] = await Promise.all([
    supabase.from('patients').select('chief_complaint, diagnosis, red_flags, yellow_flags, goals, user_id, first_name, preferred_language, is_minor, do_not_contact').eq('id', props.patientId).maybeSingle(),
    supabase
      .from('visit_notes')
      .select('id, body, fields, template_name, created_at, appointment_id, appointments!inner(starts_at, patient_id, appointment_types(name), team_members(full_name), practitioner_name)')
      .eq('appointments.patient_id', props.patientId),
    // A note belongs to an appointment -- there is no such thing as a
    // free-floating one -- so "Add note" needs the visit to attach it to.
    supabase
      .from('appointments')
      .select('id')
      .eq('patient_id', props.patientId)
      .is('deleted_at', null)
      .order('starts_at', { ascending: false })
      .limit(1),
  ])
  patient.value = p
  // Newest VISIT first. Ordering by the note's own created_at puts a
  // back-dated or late-written note in the wrong place -- and it is the
  // visit date the row displays, so the two must agree.
  notes.value = ((rows as unknown as NoteRow[]) ?? []).slice().sort((a, b) => {
    const at = a.appointments?.starts_at ?? a.created_at
    const bt = b.appointments?.starts_at ?? b.created_at
    return bt.localeCompare(at)
  })
  latestAppointmentId.value = appts?.[0]?.id ?? null
  // The newest note opens itself: it is the one being asked about. After an
  // edit, the notes that were open stay open.
  const ids = new Set(notes.value.map((n) => n.id))
  const kept = silent ? [...expanded.value].filter((id) => ids.has(id)) : []
  expanded.value = new Set(kept.length > 0 ? kept : notes.value.slice(0, 1).map((n) => n.id))
  loading.value = false
}
onMounted(() => load())
watch(() => props.patientId, () => load())

function toggle(id: string) {
  const next = new Set(expanded.value)
  if (!next.delete(id)) next.add(id)
  expanded.value = next
}
const allOpen = computed(() => notes.value.length > 0 && notes.value.every((n) => expanded.value.has(n.id)))
function toggleAll() {
  expanded.value = new Set(allOpen.value ? [] : notes.value.map((n) => n.id))
}

// The whole history on paper (server/api/patients/[id]/clinical-history.get.ts),
// for a report, or for the patient who asks for how their care has gone.
// In the reader's language, since it is the reader who asked for it.
const { preference: lang } = useLang()
const downloading = ref(false)
async function downloadHistory() {
  downloading.value = true
  try {
    const blob = await useStaffFetch<Blob>(`/api/patients/${props.patientId}/clinical-history?lang=${lang.value === 'es' ? 'es' : 'en'}`, { responseType: 'blob' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${t('clinical-history', 'historial-clinico')}.pdf`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  } catch (e: any) {
    useToast().showToast(e?.data?.statusMessage ?? t('Could not prepare the history.', 'No se pudo preparar el historial.'), 'error')
  } finally {
    downloading.value = false
  }
}

function authorOf(note: NoteRow) {
  return note.appointments?.team_members?.full_name ?? note.appointments?.practitioner_name ?? null
}
function visitDate(note: NoteRow) {
  return formatLongDate(note.appointments?.starts_at ?? note.created_at)
}
function visitType(note: NoteRow) {
  return note.appointments?.appointment_types?.name ?? null
}

// The flags are single free-text columns, so each renders as one pill
// carrying its own text. There is no count to show and splitting the prose
// to invent one would be a number nobody wrote.

const goalChips = computed(() => patientGoalItems(patient.value?.goals))

// Modal dialogs on this screen: focus stays inside while open, Escape closes,
// focus returns to what opened it (useFocusTrap, following each v-if).
const clinicalTitleId = useId()
const clinicalPanel = ref<HTMLElement | null>(null)
useFocusTrap(clinicalPanel, () => { editingClinical.value = false; load({ silent: true }) }, () => editingClinical.value)
function closeNotes() {
  notesAppointmentId.value = null
  load({ silent: true })
}
</script>

<template>
  <!-- Sections in rows over hairlines, in the order a practitioner reads them
       before the patient is in the room (canvas «Pacientes — lujo y
       simplicidad», 11 Dec 2026): the clinical details, the visit notes, the
       plan, the goals, the home exercises. The flags and the pinned note are
       in the record's left column, on every tab. -->
  <div class="flex flex-col">
    <section aria-labelledby="clin-band" class="border-b border-line-divider pb-5 pt-2">
      <div class="flex items-center">
        <h2 id="clin-band" class="flex-1 text-[16px] font-medium text-ink-900">{{ t('Clinical details', 'Datos clínicos') }}</h2>
        <button
          v-if="can('patients_edit')"
          type="button"
          class="-my-1 flex h-8 w-8 items-center justify-center rounded-ctlSm text-ink-muted2 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus touch:h-10 touch:w-10"
          :title="t('Edit clinical details', 'Editar datos clínicos')"
          :aria-label="t('Edit clinical details', 'Editar datos clínicos')"
          data-cy="clinical-edit"
          @click="editingClinical = true"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4"><path d="M10.5 2.5l3 3-8 8H2.5v-3z" /></svg>
          <span class="sr-only">{{ t('Edit clinical details', 'Editar datos clínicos') }}</span>
        </button>
      </div>
      <div v-if="loading" class="mt-4 flex flex-col gap-2"><UiSkeleton class="h-4 w-64 rounded" /><UiSkeleton class="h-4 w-48 rounded" /></div>
      <dl v-else class="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-[14px]">
        <dt class="text-ink-muted2">{{ t('Chief complaint', 'Motivo de consulta') }}</dt>
        <dd class="min-w-0 whitespace-pre-line break-words" :class="patient?.chief_complaint?.trim() ? 'text-ink-900' : 'text-ink-muted2'" data-cy="clinical-chief-complaint">{{ patient?.chief_complaint?.trim() || t('Not recorded', 'Sin registrar') }}</dd>
        <dt class="text-ink-muted2">{{ t('Working diagnosis', 'Diagnóstico de trabajo') }}</dt>
        <dd class="min-w-0 whitespace-pre-line break-words" :class="patient?.diagnosis?.trim() ? 'text-ink-900' : 'text-ink-muted2'">{{ patient?.diagnosis?.trim() || t('Not recorded', 'Sin registrar') }}</dd>
      </dl>
      <!-- The clinic's own clinical fields (Settings > Custom fields), under
           the two they extend. Shows nothing without clinical access. -->
      <PatientsCustomFieldsCard :patient-id="patientId" section="clinical" class="mt-4" />
    </section>

    <!-- Notes: the last visit open, the rest a line each until opened. -->
    <section aria-labelledby="clin-notes" class="border-b border-line-divider pt-7">
      <div class="flex flex-wrap items-center gap-2 border-b border-line-divider pb-3">
        <h2 id="clin-notes" class="flex-1 text-[16px] font-medium text-ink-900">
          {{ t('Visit notes', 'Notas de visita') }}
          <span v-if="!loading" class="ml-1 font-normal text-ink-muted2">{{ notes.length }}</span>
        </h2>
        <button
          v-if="!loading && notes.length > 0"
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-ctlSm text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus disabled:opacity-50 touch:h-10 touch:w-10"
          :disabled="downloading"
          :title="downloading ? t('Preparing…', 'Preparando…') : t('Download PDF', 'Descargar PDF')"
          :aria-label="t('Download PDF', 'Descargar PDF')"
          data-cy="clinical-history-pdf"
          @click="downloadHistory"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4"><path d="M8 2.5v8M4.75 7.5 8 10.75 11.25 7.5M3 13.25h10" /></svg>
        </button>
        <UiBtn v-if="!loading && notes.length > 1" variant="ghost" size="sm" data-cy="notes-toggle-all" @click="toggleAll">
          {{ allOpen ? t('Close all', 'Cerrar todas') : t('Open all', 'Abrir todas') }}
        </UiBtn>
        <!-- A note hangs off an appointment, so this opens the charting
             panel for the most recent one rather than pretending a note can
             exist on its own. -->
        <UiBtn v-if="can('patients_edit') && latestAppointmentId" variant="primary" size="sm" @click="notesAppointmentId = latestAppointmentId">
          {{ t('Add note', 'Añadir nota') }}
        </UiBtn>
      </div>

      <div v-if="loading" class="space-y-3 py-4"><UiSkeleton v-for="i in 3" :key="i" class="h-9 rounded-ctl touch:h-11" /></div>
      <p v-else-if="notes.length === 0" class="py-6 text-[13.5px] text-ink-muted2">
        {{ t('No visit notes yet. Each note belongs to a visit and is written from its appointment.', 'Aún no hay notas de visita. Cada nota pertenece a una cita y se escribe desde ella.') }}
      </p>
      <ul v-else data-cy="clinical-notes">
        <li v-for="note in notes" :key="note.id" class="border-b border-line-divider py-3.5 last:border-b-0">
          <button
            type="button"
            class="grid w-full grid-cols-[1fr_auto] items-start gap-x-4 text-left outline-none focus-visible:shadow-focus sm:grid-cols-[136px_1fr_auto]"
            :aria-expanded="expanded.has(note.id)"
            @click="toggle(note.id)"
          >
            <span class="min-w-0">
              <span class="block text-[14px] text-ink-900">{{ visitDate(note) }}</span>
              <span v-if="visitType(note)" class="block text-[12.5px] text-ink-muted2">{{ visitType(note) }}</span>
              <span v-if="note.template_name && note.template_name.trim().toLowerCase() !== (visitType(note) ?? '').trim().toLowerCase()" class="block text-[12.5px] text-ink-muted2" data-cy="clinical-note-template">{{ note.template_name }}</span>
            </span>
            <span class="col-span-2 row-start-2 mt-1 min-w-0 sm:col-span-1 sm:row-start-1 sm:mt-0">
              <span v-if="!expanded.has(note.id)" class="block truncate text-[14px] text-ink-900">
                {{ Array.isArray(note.fields) ? templatedNotePreview(note.fields, t) || visitNotePreview(note.body) : visitNotePreview(note.body) }}
              </span>
              <span class="block text-[12.5px] text-ink-muted2">{{ authorOf(note) ?? t('Author not recorded', 'Autor sin registrar') }}</span>
            </span>
            <UiChevron dir="right" class="mt-1 text-ink-muted2 transition-transform" :class="expanded.has(note.id) ? 'rotate-90' : ''" />
            <span class="sr-only">{{ expanded.has(note.id) ? t('Close', 'Cerrar') : t('Open', 'Abrir') }}</span>
          </button>

          <div v-if="expanded.has(note.id)" class="mt-3 sm:pl-[152px]">
            <!-- Structured notes keep their structure, under the same
                 headings as My Day's history. An unstructured one is shown as
                 written rather than forced into headings it never had. -->
            <PatientsVisitNoteSections :body="note.body" :fields="note.fields" />
            <div class="mt-2.5 flex items-center justify-between gap-3">
              <p class="min-w-0 text-[12.5px] text-ink-muted2">{{ t(`Written ${formatLongDate(note.created_at)}`, `Escrita el ${formatLongDate(note.created_at)}`) }}</p>
              <!-- The same charting panel "Add note" opens, pointed at THIS
                   note's visit. A note on a template is corrected field by
                   field, in the visit's history; this panel edits text, and
                   would flatten it. -->
              <UiBtn v-if="can('visit_notes_edit') && !Array.isArray(note.fields)" variant="ghost" size="sm" class="shrink-0" @click="notesAppointmentId = note.appointment_id">
                {{ t('Edit', 'Editar') }}
              </UiBtn>
            </div>
          </div>
        </li>
      </ul>
    </section>

    <!-- The plan, period by period (the left column has its one line). -->
    <div class="border-b border-line-divider py-7">
      <PatientsPhaseStats :patient-id="patientId" />
    </div>

    <section aria-labelledby="clin-goals" class="border-b border-line-divider py-7">
      <div class="flex items-center">
        <h2 id="clin-goals" class="flex-1 text-[16px] font-medium text-ink-900">{{ t('Goals', 'Objetivos') }}</h2>
        <button v-if="can('patients_edit')" type="button" class="text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px] outline-none hover:decoration-ink-700 focus-visible:shadow-focus" @click="editingClinical = true">
          {{ goalChips.length ? t('Edit', 'Editar') : t('Add', 'Añadir') }}
        </button>
      </div>
      <!-- Goals are one free-text column, so they have no per-goal state to
           show and no outcome measures behind them. -->
      <p v-if="goalChips.length > 0" class="mt-4 text-[14px] text-ink-900">{{ goalChips.join(' · ') }}</p>
      <p v-else class="mt-4 text-[13.5px] text-ink-muted2">{{ t('No goals recorded.', 'Sin objetivos registrados.') }}</p>
    </section>

    <div v-if="exercisesAccountId" class="border-b border-line-divider py-7 empty:hidden">
      <LearnStaffSend :account-id="exercisesAccountId" :patient-id="patientId" :complaint="patient?.chief_complaint" :diagnosis="patient?.diagnosis" />
    </div>

    <!-- Home exercises, full width so each one shows with its picture and
         its week. Patients only see them in the app, so whether this one
         has it -- and the invite if not -- sits in the same place. -->
    <ExercisesStaff v-if="exercisesAccountId && clinicType.on('exercises')" :account-id="exercisesAccountId" :patient-id="patientId" :team-member-id="exercisesTeamMemberId">
      <template v-if="patient" #app>
        <p class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5" data-cy="exercises-app">
          <PatientsAppStatus :patient-id="patientId" :user-id="patient.user_id" :first-name="patient.first_name" :preferred-language="patient.preferred_language" :can-contact="!patient.is_minor && !patient.do_not_contact" />
          <span v-if="!patient.user_id" class="text-[12px] text-ink-muted">{{ t('They see their exercises and videos in the app.', 'Los ejercicios y sus vídeos los ve en la app.') }}</span>
        </p>
      </template>
    </ExercisesStaff>

    <div
      v-if="editingClinical"
      class="fixed inset-0 z-20 flex items-center justify-center bg-scrim/40 p-4"
      v-backdrop-close="() => { editingClinical = false; load({ silent: true }) }"
    >
      <div ref="clinicalPanel" role="dialog" aria-modal="true" :aria-labelledby="clinicalTitleId" class="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-card bg-surface p-5 shadow-drawer">
        <div class="flex items-center justify-between">
          <h2 :id="clinicalTitleId" class="text-[15px] font-semibold text-ink-900">{{ t('Clinical details', 'Datos clínicos') }}</h2>
          <button type="button" :aria-label="t('Close', 'Cerrar')" class="text-ink-faint hover:text-ink-600 -m-2 p-2 touch:-m-3 touch:p-3" @click="editingClinical = false; load({ silent: true })"><UiCloseIcon /></button>
        </div>
        <div class="mt-4">
          <!-- Straight into the form: the button that opens this says "Edit",
               and a read-only card with a second Edit link inside the dialog
               made it two clicks. Done saves and closes. -->
          <PatientsFlagsPanel :patient-id="patientId" start-editing @done="editingClinical = false; load({ silent: true })" />
        </div>
      </div>
    </div>

    <!-- Reloads on the way out, the same as the ✕ does. Without it, editing a
         note and then dismissing by clicking the backdrop left the list
         showing the text that had just been replaced. -->
    <PatientsNotesDialog v-if="notesAppointmentId" :appointment-id="notesAppointmentId" :patient-id="patientId" @close="closeNotes" />
  </div>
</template>
