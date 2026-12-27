<script setup lang="ts">
// The visit, at the table (Mi día redesign, canvas A2 "M1", 7 Dec 2026): the
// note as a document, with nothing between it and the practitioner but what
// must not be missed.
//
//   top bar      back and the record, then the patient: photo, name, "10:30 ·
//                Ajuste · visita 4 de 12" (8 Dec 2026, canvas M1)
//   flags        the red flag and the yellow one, always in view, never folded
//   type         "Mantenimiento ▾" (PatientTypeSheet) and why they come
//   tabs         Nota · Ficha (the web's own patient column) · Historial
//                (VisitHistoryList) · Archivos (StaffPatientFiles)
//   the note     a template link (SOAP or free text), the SOAP fields with what
//                each said last time in grey under it (usePreviousVisitNote,
//                reference only), the listing inside Action as chips that
//                cycle side with each tap, the exercises on their app under
//                Plan
//   bottom bar   where the note stands ("✓ Guardado · 10:07") and one button:
//                "Terminar visita" (billing_access), "Firmar y completar"
//                (without it), "Firmar nota" (read-only calendar). A visit
//                already completed says so, with "Ver la cita".
//
// "Terminar visita" signs -- the note saved, the visit completed, as the web's
// Mi día does (utils/completeVisit) -- and opens the visit's window over it
// (VisitCheckoutSheet, told when the note was signed): charge, what comes
// after the plan, the next visit, one "Procesar". When that closes, back to
// where the visit was opened from, with a line saying what was done. No Undo:
// a factura, once issued, is append-only.
//
// Gone from the visit, as on the web: the pain score (the data stays), the
// previous visit's card (its text is the grey line under each field), the
// plan-renewal card (it is the window's "Qué sigue"), money, the stage track
// and the visit's own actions -- arrival, no-show, move, cancel, undo -- which
// are the window's, one tap away on "Ver la cita" / "Terminar visita".
//
// Everything follows the person's role, as before: notes with
// visit_notes_access; writing today's as you type needs visit_notes_edit too
// (useVisitNoteDraft explains why), and without it the role adds one note with
// "Guardar nota", as the web's Add note allows.
import { listingActionLine, listingSummary, sideLettersFor, syncListingLine, type Listings } from '../../../utils/spinalListings'
import { romNoteLine, syncRomLine, type RomRecord, type RomRegion } from '../../../utils/rangeOfMotion'

definePageMeta({ layout: 'practitioner' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

const route = useRoute()
const router = useRouter()
const appointmentId = route.params.id as string
const t = useT()
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))

interface Appointment {
  id: string
  patient_id: string
  starts_at: string
  ends_at: string
  status: string
  note: string | null
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  confirmation_status: string | null
  source: string | null
  appointment_type_id: string | null
  practitioner_id: string | null
  clinic_id: string | null
  room_id: string | null
  team_members: { full_name: string } | null
  patients: { first_name: string; last_name: string | null; red_flags: string | null; yellow_flags: string | null; sticky_note: string | null; chief_complaint: string | null; date_of_birth: string | null } | null
  appointment_types: { name: string; default_price_cents: number } | null
  clinics: { timezone: string | null } | null
}

const supabase = useSupabaseClient()
const { context, loading: contextLoading, can, restricted } = usePractitionerContext()
// Listings and exercises the clinic switched off (Settings › Clinic type) are not offered.
const clinicType = useClinicType()
const { fire } = useAutomations()
const { keyboardHeight } = useKeyboardInset()
const { showToast } = useToast()
const { privacy } = usePrivacyMode()
const { preference: lang } = useLang()

const appointment = ref<Appointment | null>(null)
const onDuty = useOnDuty(supabase, () => context.value?.accountId)
const roomName = ref<string | null>(null)
const loading = ref(true)

async function loadAppointment() {
  const { data } = await supabase
    .from('appointments')
    .select(
      'id, patient_id, starts_at, ends_at, status, note, checked_in_at, flow_with_practitioner_at, practitioner_by_flow, flow_checkout_at, confirmation_status, source, appointment_type_id, practitioner_id, clinic_id, room_id, team_members(full_name), patients(first_name, last_name, red_flags, yellow_flags, sticky_note, chief_complaint, date_of_birth), appointment_types(name, default_price_cents), clinics(timezone)',
    )
    .eq('id', appointmentId)
    .maybeSingle()
  appointment.value = data as unknown as Appointment
  loading.value = false
  const roomId = appointment.value?.room_id
  if (roomId && !roomName.value) {
    const { data: room } = await supabase.from('calendar_resources').select('name').eq('id', roomId).maybeSingle()
    roomName.value = (room as { name: string } | null)?.name ?? null
  }
}

const timeZone = computed(() => appointment.value?.clinics?.timezone || DEFAULT_CLINIC_TIMEZONE)
const fullName = computed(() => fullNameOf(appointment.value?.patients))
const typeName = computed(() => appointment.value?.appointment_types?.name ?? t('Appointment', 'Cita'))
/** "Ajuste · Sala 2", under the name in the patient sheet. */
const visitMeta = computed(() => [typeName.value, roomName.value].filter(Boolean).join(' · '))

// -- What the role allows --------------------------------------------------------
const readOnlyCalendar = computed(() => restricted('calendar_read_only'))
const canReadNotes = computed(() => can('visit_notes_access'))
const canWriteNotes = computed(() => can('visit_notes_access') && can('visit_notes_edit'))
const canAddNote = computed(() => can('visit_notes_access') && !can('visit_notes_edit'))
const notesScopeAll = computed(() => !!context.value && (context.value.isOwner || context.value.permissions.visit_notes_scope === 'all'))

// -- The patient, in one line ----------------------------------------------------
// Where they are in their latest plan, for "plan 11/12": the visits completed
// since it started (as the patient record and care_plan_continuity_alerts count
// them) before this one, plus this one.
interface Plan { total_visits: number | null; started_at: string }
const plan = ref<Plan | null>(null)
const visitNumber = ref<number | null>(null)
async function loadPlan() {
  const a = appointment.value
  if (!a) return
  const { data } = await supabase.from('care_plans').select('total_visits, started_at').eq('patient_id', a.patient_id).order('created_at', { ascending: false }).limit(1)
  plan.value = ((data as Plan[] | null) ?? [])[0] ?? null
  if (!plan.value) return
  const { count } = await supabase
    .from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('patient_id', a.patient_id)
    .eq('status', 'completed')
    .is('deleted_at', null)
    .neq('id', a.id)
    .gte('starts_at', plan.value.started_at)
    .lt('starts_at', a.starts_at)
  visitNumber.value = (count ?? 0) + 1
}
// "10:30 · Ajuste · visita 4 de 12", under the name.
const visitLine = computed(() => {
  const a = appointment.value
  if (!a) return ''
  const n = plan.value?.total_visits && visitNumber.value ? t(`visit ${visitNumber.value} of ${plan.value.total_visits}`, `visita ${visitNumber.value} de ${plan.value.total_visits}`) : ''
  return [clockLabel(clinicTimeLabel(new Date(a.starts_at), timeZone.value)), typeName.value, n].filter(Boolean).join(' · ')
})
const initials = computed(() => nameInitials(appointment.value?.patients))
const redFlags = computed(() => appointment.value?.patients?.red_flags?.trim() ?? '')
const yellowFlag = computed(() => appointment.value?.patients?.yellow_flags?.trim() ?? '')
const reason = computed(() => appointment.value?.patients?.chief_complaint?.trim() ?? '')

// The patient's type, "Mantenimiento ▾": changed in PatientTypeSheet.
const typeNames = ref<string[]>([])
async function loadTypes() {
  const a = appointment.value
  if (!a) return
  const { data } = await supabase.from('patient_type_members').select('patient_types(name)').eq('patient_id', a.patient_id)
  typeNames.value = ((data ?? []) as unknown as { patient_types: { name: string } | null }[]).map((r) => r.patient_types?.name).filter((x): x is string => !!x)
}
const typeOpen = ref(false)
const canEditType = computed(() => can('patients_edit') && !readOnlyCalendar.value)

// Nota · Ficha · Historial · Archivos
type Tab = 'note' | 'patient' | 'history' | 'files'
const tab = ref<Tab>('note')
const TABS = computed<{ key: Tab; label: string }[]>(() =>
  [
    { key: 'note' as const, label: t('Note', 'Nota') },
    { key: 'patient' as const, label: t('Patient', 'Ficha') },
    canReadNotes.value ? { key: 'history' as const, label: t('History', 'Historial') } : null,
    { key: 'files' as const, label: t('Files', 'Archivos') },
  ].filter((x): x is { key: Tab; label: string } => !!x),
)
const historyFilter = ref<'all' | 'exercise'>('all')
function openHistory(filter: 'all' | 'exercise' = 'all') {
  historyFilter.value = filter
  tab.value = 'history'
}

// -- Today's note ------------------------------------------------------------------
const note = useVisitNoteDraft({
  appointmentId,
  accountId: () => context.value?.accountId,
  teamMemberId: () => context.value?.teamMemberId,
  canRead: () => canReadNotes.value,
  canWrite: () => canWriteNotes.value,
  canAdd: () => canAddNote.value,
  scopeAll: () => notesScopeAll.value,
})
const noteDraft = note.draft
// The four SOAP sections the web charts in (SoapNoteFields), or free text. A
// note already in sections opens in sections; otherwise the last choice on
// this device, SOAP to start with. The clinic's own note templates are written
// on the web.
const NOTE_MODE_KEY = 'quiroflow_note_mode'
const noteMode = ref<'free' | 'soap'>('soap')
try {
  if (localStorage.getItem(NOTE_MODE_KEY) === 'free') noteMode.value = 'free'
} catch {}
watch(
  () => note.loading.value,
  (l) => {
    if (!l && parseVisitNote(noteDraft.value).structured) noteMode.value = 'soap'
  },
)
const templateMenuOpen = ref(false)
function setNoteMode(m: 'free' | 'soap') {
  templateMenuOpen.value = false
  noteMode.value = m
  try {
    localStorage.setItem(NOTE_MODE_KEY, m)
  } catch {}
}
const NOTE_MODES = computed(() => [
  { key: 'soap' as const, label: 'SOAP' },
  { key: 'free' as const, label: t('Free text', 'Texto libre') },
])
const noteModeLabel = computed(() => NOTE_MODES.value.find((m) => m.key === noteMode.value)?.label ?? 'SOAP')

// The listing writes itself into the note as one line ("Ajustado: …"): Action's
// first line in sections, the note's first line as free text -- through the
// note's own save-as-you-type.
const soapRef = ref<{ setListingLine: (line: string) => void; setRomLine: (region: RomRegion, line: string) => void } | null>(null)
const listingsRef = ref<{ copyPrevious: () => void; canCopyPrevious: boolean } | null>(null)
function onListingsChange(l: Listings) {
  if (!canWriteNotes.value) return
  const line = listingActionLine(listingSummary(l, (x) => x, sideLettersFor(t)), t)
  if (noteMode.value === 'soap' && soapRef.value) soapRef.value.setListingLine(line)
  else {
    const next = syncListingLine(noteDraft.value, line)
    if (next === noteDraft.value) return
    noteDraft.value = next
    note.onInput()
  }
}

// The range of motion writes one line per zone ("Movilidad CX: …"): into
// Objective in sections, at the end of the note as free text.
function onRomChange(region: RomRegion, rec: RomRecord) {
  if (!canWriteNotes.value) return
  const line = romNoteLine(region, rec, t)
  if (noteMode.value === 'soap' && soapRef.value) soapRef.value.setRomLine(region, line)
  else {
    const next = syncRomLine(noteDraft.value, region, line, [t('Range of motion', 'Movilidad')])
    if (next === noteDraft.value) return
    noteDraft.value = next
    note.onInput()
  }
}

// The previous visit, under each field in grey: reference only, nothing is
// copied from it (the web's usePreviousVisitNote).
const { previous: previousVisit } = usePreviousVisitNote(() => appointmentId)
const previousForNote = computed(() => {
  const p = previousVisit.value
  if (!p || !canReadNotes.value) return null
  return { day: new Date(p.startsAt).toLocaleDateString(locale.value, { day: 'numeric', month: 'short', timeZone: timeZone.value }).replace('.', ''), sections: p.sections }
})
// Free text has one field: last time's whole note under it.
const previousFree = computed(() => {
  const p = previousForNote.value
  if (!p) return ''
  return Object.values(p.sections).filter(Boolean).join(' · ')
})

const addComposing = computed(() => canAddNote.value && note.addOpen.value)
const noteStatus = computed(() => {
  switch (note.state.value) {
    case 'dirty':
    case 'saving':
      return { text: t('Saving…', 'Guardando…'), retry: false }
    case 'saved':
      return { text: note.savedAt.value ? `✓ ${t('Saved', 'Guardado')} · ${clockLabel(clinicTimeLabel(note.savedAt.value, timeZone.value))}` : `✓ ${t('Saved', 'Guardado')}`, retry: false }
    case 'error':
      if (note.errorKind.value === 'offline') return { text: t('Offline · kept on this phone', 'Sin conexión · guardada en el móvil'), retry: false }
      if (note.errorKind.value === 'refused') return { text: t("Not saved: your role can't change this note", 'No guardada: tu rol no puede cambiar esta nota'), retry: false }
      return { text: t('Not saved', 'Sin guardar'), retry: true }
    default:
      return { text: note.savedAt.value ? `✓ ${t('Saved', 'Guardado')} · ${clockLabel(clinicTimeLabel(note.savedAt.value, timeZone.value))}` : '', retry: false }
  }
})
const addStatus = computed(() => {
  switch (note.state.value) {
    case 'saving':
      return t('Saving…', 'Guardando…')
    case 'dirty':
      return t('Not saved yet · kept on this phone', 'Aún sin guardar · se queda en el móvil')
    case 'error':
      if (note.errorKind.value === 'offline') return t('Offline · kept on this phone, saves when back online', 'Sin conexión · guardada en el móvil, se subirá al volver la conexión')
      if (note.errorKind.value === 'refused') return t("Not saved: your role can't add notes. Kept on this phone.", 'No guardada: tu rol no puede añadir notas. Se queda en el móvil.')
      return t('Not saved yet · kept on this phone, retrying', 'Aún sin guardar · se queda en el móvil, reintentando')
    default:
      return t("Your role can't edit a note once it is saved.", 'Tu rol no puede editar una nota una vez guardada.')
  }
})
function noteAuthor(n: { team_members: { full_name: string } | null }) {
  return n.team_members?.full_name ?? null
}
const SECTION_LABELS = computed<Record<string, string>>(() => ({
  Subjective: t('Subjective', 'Subjetivo'),
  Objective: t('Objective', 'Objetivo'),
  Action: t('Action', 'Acción'),
  Plan: t('Plan', 'Plan'),
}))
// A charted note is four labelled sections (utils/visitNote): shown with the
// labels in the reader's language, the rest as written.
function noteText(body: string) {
  const parsed = parseVisitNote(body)
  if (!parsed.structured) return body.trim()
  return [parsed.preamble, ...parsed.sections.map((s) => `${SECTION_LABELS.value[s.label]}: ${s.text}`)].filter(Boolean).join('\n')
}
// The free-text box grows with what is written, as the SOAP fields do.
const freeBox = ref<HTMLTextAreaElement | null>(null)
function sizeFree() {
  const el = freeBox.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.max(el.scrollHeight, 120)}px`
}
function onFreeInput() {
  sizeFree()
  note.onInput()
}
watch([freeBox, () => note.loading.value], () => void nextTick(sizeFree))

// Leaving the screen waits for the note to be saved. If it can't be (no
// signal), the text is already on the phone and comes back next time.
onBeforeRouteLeave(async () => {
  await note.flush()
  return true
})

// -- Terminar visita ------------------------------------------------------------------
// Signing is the web's (MyDayPatientView.signAndComplete): the note saved, and
// the visit completed through utils/completeVisit -- 'appointment.completed'
// fired only if this tap is what completed it. A note that could not be saved
// keeps the visit open, with the reason on screen: closing it would hide the
// one thing that needs doing. A read-only calendar signs without completing:
// the database refuses that role any change to the appointment.
const busy = ref(false)
const actionError = ref('')
const homeWidget = useStaffHomeWidget()
const isOpen = computed(() => appointment.value?.status === 'booked')
const finishLabel = computed(() => {
  if (busy.value) return t('Signing…', 'Firmando…')
  if (readOnlyCalendar.value) return t('Sign note', 'Firmar nota')
  return can('billing_access') ? t('Finish visit', 'Terminar visita') : t('Sign & complete', 'Firmar y completar')
})
const signedAt = ref<string | null>(null)
async function finishVisit() {
  const a = appointment.value
  if (!a || busy.value) return
  busy.value = true
  actionError.value = ''
  try {
    await note.flush()
    if (note.state.value === 'error' && note.errorKind.value !== 'offline') {
      actionError.value = t("The note couldn't be saved yet. Check the connection and sign again.", 'La nota aún no se ha podido guardar. Revisa la conexión y vuelve a firmar.')
      return
    }
    if (note.state.value === 'error') {
      actionError.value = t('No connection: the note is on this phone and is saved when the connection is back. Sign again then.', 'Sin conexión: la nota está en el móvil y se guarda al volver la conexión. Vuelve a firmar entonces.')
      return
    }
    if (readOnlyCalendar.value) {
      showToast(
        t(
          'Note signed. Your role has a read-only calendar, so the front desk marks the visit complete.',
          'Nota firmada. Tu rol tiene el calendario en solo lectura, así que la visita la marca como completada recepción.',
        ),
        'info',
        8000,
      )
      return
    }
    // On duty and nobody's yet («Sala abierta»): whoever signs it saw them.
    await onDuty.ensure()
    if (!a.practitioner_id && onDuty.isDuty(a.clinic_id, a.appointment_type_id)) await attendVisit(supabase, a.id)
    const { completedNow, error: err } = await completeVisit(supabase, a.id)
    if (err) {
      actionError.value = err
      return
    }
    if (completedNow) fire('appointment.completed', { patientId: a.patient_id, appointmentId: a.id })
    await loadAppointment()
    homeWidget.refresh({ force: true })
    if (appointment.value?.status !== 'completed') {
      actionError.value = t("The note is saved, but the visit couldn't be marked complete. Try again.", 'La nota está guardada, pero no se ha podido completar la visita. Inténtalo de nuevo.')
      return
    }
    signedAt.value = new Date().toISOString()
    sheetOpen.value = true
  } finally {
    busy.value = false
  }
}

// -- The visit's window --------------------------------------------------------------
// After signing, or "Ver la cita" on a visit already completed.
const sheetOpen = ref(false)
function openSheet() {
  signedAt.value = null
  sheetOpen.value = true
}
const who = computed(() => (privacy.value ? '' : fullName.value))
function say(line: string) {
  const text = who.value ? `${who.value}: ${line}` : `${line.charAt(0).toUpperCase()}${line.slice(1)}`
  showToast(text, 'success', 6000)
}
// "<Nombre>: firmada, cobrada con bono y reservada lun 4 · 10:00"
function joinParts(parts: string[]) {
  try {
    return new Intl.ListFormat(uiLocaleTag(lang.value), { type: 'conjunction' }).format(parts)
  } catch {
    return parts.join(', ')
  }
}
function onSheetDone(message: string, parts: string[]) {
  sheetOpen.value = false
  if (signedAt.value) {
    signedAt.value = null
    say(joinParts([t('signed', 'firmada'), ...parts]))
    leave()
    return
  }
  if (message) showToast(message, 'success', 6000)
  void loadAppointment()
}
function onSheetClose() {
  sheetOpen.value = false
  if (signedAt.value) {
    signedAt.value = null
    say(t('visit completed', 'visita completada'))
    leave()
  }
}

function goBack() {
  if (window.history.state?.back) router.back()
  else navigateTo('/calendar')
}
// Done with the visit: back where it was opened from -- Mi día, usually, where
// it now sits under "Antes".
function leave() {
  if (window.history.state?.back) router.back()
  else navigateTo('/my-day')
}

// -- Loading -------------------------------------------------------------------------
onMounted(async () => {
  await loadAppointment()
  loadPlan()
  loadTypes()
})
// Notes need to know the role first: whether to show them, and which note
// this person may write.
let notesLoaded = false
watch(
  [contextLoading, () => appointment.value?.id],
  ([ctxBusy, id]) => {
    if (ctxBusy || !id || !context.value || notesLoaded) return
    notesLoaded = true
    note.load()
  },
  { immediate: true },
)
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-surface">
    <!-- Back and the record; then who -->
    <header class="shrink-0 px-1.5 pt-1">
      <div class="flex items-center gap-0.5">
        <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-900 active:bg-surface-subtle" :aria-label="t('Back', 'Volver')" data-cy="visit-back" @click="goBack">
          <AppChevron dir="left" :size="22" />
        </button>
        <span class="flex-1" />
        <NuxtLink
          v-if="appointment"
          :to="`/patients/${appointment.patient_id}`"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-ink-700 active:bg-surface-subtle"
          :aria-label="t('Open the record', 'Abrir la ficha')"
          data-cy="visit-open-record"
        >
          <svg class="h-5 w-5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5L8 8M11.5 9.5v4h-9v-9h4" /></svg>
        </NuxtLink>
      </div>
      <div v-if="appointment" class="flex items-center gap-3 px-2.5 pb-1 pt-0.5">
        <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-[15px] font-semibold text-ink-700" aria-hidden="true">{{ initials }}</span>
        <div class="min-w-0 flex-1">
          <h1 class="break-words text-[19px] font-semibold leading-tight tracking-[-0.01em] text-ink-900" data-cy="visit-patient-name">{{ fullName }}</h1>
          <p class="text-[13px] tabular-nums text-ink-muted" data-cy="visit-line">{{ visitLine }}</p>
        </div>
      </div>
      <h1 v-else class="px-2.5 py-2 text-[18px] font-semibold text-ink-900">{{ t('Visit', 'Visita') }}</h1>
    </header>

    <div v-if="loading" class="flex-1 space-y-3 px-5 py-4">
      <UiSkeleton class="h-11 w-full rounded-ctl" />
      <UiSkeleton v-for="i in 4" :key="i" class="h-16 w-full rounded-ctl" />
    </div>
    <p v-else-if="!appointment" class="flex flex-1 items-center justify-center px-6 text-center text-sm text-ink-muted">{{ t('Appointment not found.', 'Cita no encontrada.') }}</p>

    <template v-else>
      <!-- What must not be missed, always in view: the red flag and the yellow one -->
      <div class="shrink-0 px-4 pt-2 md:px-[max(1.5rem,calc((100%_-_44rem)/2))]">
        <div v-if="redFlags" class="mb-1.5 flex items-start gap-2.5 rounded-[10px] border border-danger-border bg-danger-bg px-3.5 py-2.5 text-[14px] font-medium leading-[1.45] text-danger-text" role="note" :aria-label="t('Red flag', 'Alerta roja')" data-cy="visit-red-flags">
          <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14V2.5M4 3h7.5l-1.5 2.75L11.5 8.5H4" /></svg>
          <span class="min-w-0 whitespace-pre-wrap break-words">{{ redFlags }}</span>
        </div>
        <div v-if="yellowFlag" class="mb-1.5 flex items-start gap-2.5 rounded-[10px] border border-warning-border bg-warning-bg px-3.5 py-2.5 text-[14px] leading-[1.45] text-warning-text" role="note" :aria-label="t('Yellow flag', 'Alerta amarilla')" data-cy="visit-yellow-flag">
          <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14V2.5M4 3h7.5l-1.5 2.75L11.5 8.5H4" /></svg>
          <span class="min-w-0 whitespace-pre-wrap break-words">{{ yellowFlag }}</span>
        </div>
        <!-- Their type and why they come -->
        <div class="flex min-w-0 items-center gap-2 py-1">
          <button
            type="button"
            class="flex h-9 max-w-[55%] shrink-0 items-center gap-1 rounded-pill border border-line-control px-3 text-[13.5px] text-ink-900 active:bg-surface-subtle disabled:opacity-60"
            :disabled="!canEditType"
            :aria-label="t('Change the patient type', 'Cambiar el tipo de paciente')"
            data-cy="visit-patient-type"
            @click="typeOpen = true"
          >
            <span class="min-w-0 truncate">{{ typeNames.join(', ') || t('No type', 'Sin tipo') }}</span>
            <AppChevron v-if="canEditType" dir="down" :size="14" class="shrink-0 text-ink-muted" />
          </button>
          <p v-if="reason" class="min-w-0 flex-1 truncate text-[13px] text-ink-muted" data-cy="visit-reason"><span class="text-ink-700">{{ t('Reason', 'Motivo') }}:</span> {{ reason }}</p>
        </div>
        <!-- Nota · Ficha · Historial · Archivos -->
        <div v-glide role="tablist" :aria-label="t('Visit', 'Visita')" class="-mx-1 flex border-b border-line" data-cy="visit-tabs">
          <button
            v-for="x in TABS"
            :key="x.key"
            type="button"
            role="tab"
            :aria-selected="tab === x.key"
            class="relative flex h-11 flex-1 items-center justify-center text-[14px]"
            :class="tab === x.key ? 'font-semibold text-ink-900' : 'text-ink-muted'"
            :data-cy="`visit-tab-${x.key}`"
            @click="tab = x.key"
          >
            {{ x.label }}
            <span v-if="tab === x.key" class="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-ink-900" aria-hidden="true" />
          </button>
        </div>
      </div>

      <!-- Ficha: the web's own patient column -->
      <div v-if="tab === 'patient'" class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-1 pb-6 md:px-[max(1rem,calc((100%_-_44rem)/2))]" data-cy="visit-tab-patient-panel">
        <PractitionerPatientRail :patient-id="appointment.patient_id" :appointment-id="appointment.id" :starts-at="appointment.starts_at" :status="appointment.status" :visit-meta="visitMeta" :appointment-note="appointment.note" class="[&>div]:!px-4 [&>div]:!pt-3" />
      </div>
      <!-- Historial -->
      <VisitHistoryList v-else-if="tab === 'history'" :patient-id="appointment.patient_id" :appointment-id="appointment.id" :initial-filter="historyFilter" class="min-h-0 flex-1 md:px-[max(0px,calc((100%_-_44rem)/2))]" />
      <!-- Archivos -->
      <div v-else-if="tab === 'files'" class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-6 pt-3 md:px-[max(1.5rem,calc((100%_-_44rem)/2))]" data-cy="visit-tab-files-panel">
        <StaffPatientFiles v-if="context" :patient-id="appointment.patient_id" :account-id="context.accountId" :team-member-id="context.teamMemberId" />
      </div>

      <div v-show="tab === 'note'" class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 pb-6 md:px-[max(1.5rem,calc((100%_-_44rem)/2))]" :style="keyboardHeight ? { paddingBottom: `${keyboardHeight + 16}px` } : undefined" data-note-root data-cy="visit-note">
        <p v-if="appointment.status === 'cancelled'" class="mt-3 rounded-[12px] bg-surface-subtle px-3.5 py-3 text-[14px] text-ink-700">{{ t('This visit was cancelled.', 'Esta cita se canceló.') }}</p>
        <p v-else-if="appointment.status === 'no_show'" class="mt-3 rounded-[12px] bg-surface-subtle px-3.5 py-3 text-[14px] text-ink-700">{{ t('Marked as a no-show.', 'Marcada como no vino.') }}</p>

        <p v-if="!canReadNotes" class="py-6 text-[14px] text-ink-muted">{{ t("Your role doesn't include visit notes.", 'Tu rol no incluye las notas de visita.') }}</p>
        <template v-else>
          <div v-if="note.loading.value" class="space-y-3 py-4">
            <UiSkeleton v-for="i in 4" :key="i" class="h-12 w-full rounded-ctl" />
          </div>
          <p v-else-if="note.loadError.value" class="py-4 text-[14px] text-ink-900">
            {{ t("Couldn't load the note.", 'No se ha podido cargar la nota.') }}
            <button type="button" class="ml-1 min-h-11 underline decoration-line-control underline-offset-[3px]" @click="note.load()">{{ t('Retry', 'Reintentar') }}</button>
          </p>
          <template v-else>
            <!-- Other notes on this same visit: someone else's, or (read-only) all of them -->
            <ul v-if="(canWriteNotes ? note.otherNotes.value : note.notes.value).length > 0" class="border-b border-line py-2" data-cy="visit-note-others">
              <li v-for="n in canWriteNotes ? note.otherNotes.value : note.notes.value" :key="n.id" class="py-2">
                <p class="text-[12.5px] text-ink-muted">{{ [noteAuthor(n), clockLabel(clinicTimeLabel(new Date(n.created_at), timeZone))].filter(Boolean).join(' · ') }}</p>
                <p class="mt-0.5 whitespace-pre-wrap text-[15px] leading-[1.5] text-ink-900">{{ noteText(n.body) }}</p>
              </li>
            </ul>
            <p v-else-if="!canWriteNotes && !addComposing && !(canAddNote && note.savedAt.value)" class="py-4 text-[14px] text-ink-muted">{{ t('No note for this visit yet.', 'Aún no hay nota de esta visita.') }}</p>

            <!-- Add mode: written once, saved by the button, then read-only -->
            <template v-if="addComposing">
              <textarea
                v-model="noteDraft"
                rows="6"
                :readonly="note.state.value === 'saving'"
                :placeholder="t('Type, or tap the microphone on the keyboard to dictate…', 'Escribe, o pulsa el micrófono del teclado para dictar…')"
                class="mt-3 block w-full resize-none border-0 bg-transparent p-0 text-[16px] leading-[1.5] text-ink-900 placeholder:text-ink-faint focus:outline-none focus:ring-0"
                data-cy="visit-note-input"
                @input="note.onInput()"
              ></textarea>
              <div class="mt-2 flex items-center justify-between gap-3 border-t border-line pt-2">
                <p class="text-[13px] leading-snug text-ink-muted" role="status" data-cy="visit-note-status">{{ addStatus }}</p>
                <button
                  type="button"
                  class="flex h-11 shrink-0 items-center rounded-[12px] bg-brand px-4 text-[15px] font-medium text-brand-on disabled:opacity-50"
                  :disabled="!noteDraft.trim() || note.state.value === 'saving' || (note.state.value === 'error' && note.errorKind.value !== 'refused')"
                  data-cy="visit-note-save"
                  @click="note.submit()"
                >
                  {{ note.state.value === 'saving' ? t('Saving…', 'Guardando…') : t('Save note', 'Guardar nota') }}
                </button>
              </div>
            </template>

            <template v-if="canWriteNotes">
              <!-- Which note this is: the four SOAP fields, or free text -->
              <div class="relative flex items-center gap-2 border-b border-line py-3">
                <span class="text-[13px] text-ink-muted">{{ t('Template', 'Plantilla') }}:</span>
                <button
                  type="button"
                  class="min-h-11 text-[14px] text-ink-900 underline decoration-line-control underline-offset-[3px]"
                  :aria-expanded="templateMenuOpen"
                  aria-haspopup="menu"
                  :title="t('Change the template', 'Cambiar la plantilla')"
                  data-cy="visit-note-template"
                  @click="templateMenuOpen = !templateMenuOpen"
                >{{ noteModeLabel }}</button>
                <template v-if="templateMenuOpen">
                  <button type="button" class="fixed inset-0 z-20 cursor-default" tabindex="-1" :aria-label="t('Close the menu', 'Cerrar el menú')" @click="templateMenuOpen = false" />
                  <div class="absolute left-0 top-full z-30 min-w-[200px] overflow-hidden rounded-[12px] border border-line bg-surface py-1 shadow-popover" role="menu">
                    <button
                      v-for="m in NOTE_MODES"
                      :key="m.key"
                      type="button"
                      role="menuitemradio"
                      :aria-checked="noteMode === m.key"
                      class="flex min-h-11 w-full items-center gap-2.5 px-4 text-left text-[15px] text-ink-900 active:bg-surface-subtle"
                      :data-cy="`visit-note-mode-${m.key}`"
                      @click="setNoteMode(m.key)"
                    >
                      <svg class="h-4 w-4 shrink-0" :class="noteMode === m.key ? 'text-ink-900' : 'text-transparent'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
                      {{ m.label }}
                    </button>
                  </div>
                </template>
              </div>
              <StaffNotePhrases v-if="context" :account-id="context.accountId" :appointment-type-id="appointment.appointment_type_id" editable />
              <SoapNoteFields v-if="noteMode === 'soap'" ref="soapRef" v-model="noteDraft" :previous="previousForNote" @input="note.onInput()" @blur="note.save()">
                <template #after-Objective>
                  <RomVisitButton v-if="context && clinicType.on('rom')" class="mt-2" :appointment-id="appointment.id" :account-id="context.accountId" :team-member-id="context.teamMemberId" :editable="canWriteNotes" @change="onRomChange" />
                </template>
                <template #head-Action>
                  <button v-if="clinicType.on('listings') && listingsRef?.canCopyPrevious" type="button" class="ml-auto min-h-9 text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px]" data-cy="listings-copy-previous" @click="listingsRef?.copyPrevious()">{{ t('Same as last time', 'Igual que la última') }}</button>
                </template>
                <template #after-Action>
                  <AppointmentsSpinalListings v-if="context && clinicType.on('listings')" ref="listingsRef" inline scroll class="mt-1" :appointment-id="appointment.id" :account-id="context.accountId" :team-member-id="context.teamMemberId" :editable="canWriteNotes" @change="onListingsChange" />
                </template>
                <template #after-Plan>
                  <PractitionerVisitExercises v-if="context && clinicType.on('exercises')" :account-id="context.accountId" :patient-id="appointment.patient_id" :team-member-id="context.teamMemberId" :editable="canWriteNotes" @plan="openHistory('exercise')" />
                </template>
              </SoapNoteFields>
              <template v-else>
                <div class="flex flex-col gap-1.5 border-b border-line py-3.5">
                  <span id="visit-free-label" class="text-[13px] font-medium text-ink-700">{{ t('Note', 'Nota') }}</span>
                  <textarea
                    ref="freeBox"
                    v-model="noteDraft"
                    rows="5"
                    aria-labelledby="visit-free-label"
                    :placeholder="t('Type, or tap the microphone on the keyboard to dictate…', 'Escribe, o pulsa el micrófono del teclado para dictar…')"
                    class="block min-h-[120px] w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[16px] leading-[1.5] text-ink-900 placeholder:text-ink-faint focus:outline-none focus:ring-0"
                    data-cy="visit-note-input"
                    @input="onFreeInput"
                    @blur="note.save()"
                  ></textarea>
                  <p v-if="previousFree" class="line-clamp-3 text-[13px] leading-[1.45] text-ink-muted2"><span class="tabular-nums">{{ previousForNote?.day }}</span> · {{ previousFree }}</p>
                </div>
                <div v-if="clinicType.on('listings')" class="flex flex-col gap-1.5 border-b border-line py-3.5">
                  <div class="flex items-baseline">
                    <span class="text-[13px] font-medium text-ink-700">{{ t('Listings', 'Listados') }}</span>
                    <button v-if="listingsRef?.canCopyPrevious" type="button" class="ml-auto min-h-9 text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px]" data-cy="listings-copy-previous" @click="listingsRef?.copyPrevious()">{{ t('Same as last time', 'Igual que la última') }}</button>
                  </div>
                  <AppointmentsSpinalListings v-if="context" ref="listingsRef" inline scroll :appointment-id="appointment.id" :account-id="context.accountId" :team-member-id="context.teamMemberId" :editable="canWriteNotes" @change="onListingsChange" />
                </div>
                <div v-if="context && clinicType.on('rom')" class="border-b border-line py-3.5">
                  <RomVisitButton :appointment-id="appointment.id" :account-id="context.accountId" :team-member-id="context.teamMemberId" :editable="canWriteNotes" @change="onRomChange" />
                </div>
                <div v-if="clinicType.on('exercises')" class="py-3.5">
                  <PractitionerVisitExercises v-if="context" :account-id="context.accountId" :patient-id="appointment.patient_id" :team-member-id="context.teamMemberId" :editable="canWriteNotes" @plan="openHistory('exercise')" />
                </div>
              </template>
              <!-- Drawings made in this visit (root components/whiteboard), and the button for a new one. -->
              <WhiteboardVisitBoards
                v-if="context"
                :account-id="context.accountId"
                :patient-id="appointment.patient_id"
                :appointment-id="appointment.id"
                :team-member-id="context.teamMemberId"
                :editable="canWriteNotes"
                :patient-name="fullName"
                :patient-first-name="appointment.patients?.first_name"
              />
            </template>
          </template>
        </template>
      </div>

      <!-- Where the note stands, and the one button -->
      <div v-if="keyboardHeight === 0" class="shrink-0 border-t border-line bg-surface px-4 pt-2.5 md:px-[max(1.5rem,calc((100%_-_44rem)/2))]" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)" data-cy="visit-footer">
        <p v-if="actionError" role="alert" class="pb-2 text-[13px] leading-snug text-ink-900" data-cy="visit-error">{{ actionError }}</p>
        <div class="flex items-center gap-3">
          <p v-if="canWriteNotes && !addComposing" class="min-w-0 flex-1 truncate text-[13px] text-ink-muted" role="status" data-cy="visit-note-status">
            {{ noteStatus.text }}
            <button v-if="noteStatus.retry" type="button" class="ml-1 min-h-11 text-ink-900 underline decoration-line-control underline-offset-[3px]" @click="note.save()">{{ t('Retry', 'Reintentar') }}</button>
          </p>
          <span v-else class="flex-1" />
          <button
            v-if="isOpen"
            type="button"
            class="flex h-[50px] shrink-0 items-center justify-center rounded-[12px] bg-brand px-5 text-[16px] font-medium text-brand-on disabled:opacity-60"
            :disabled="busy"
            data-cy="visit-finish"
            @click="finishVisit"
          >
            {{ finishLabel }}
          </button>
          <button
            v-else-if="appointment.status === 'completed'"
            type="button"
            class="flex h-[50px] shrink-0 items-center gap-1.5 rounded-[12px] px-2 text-[15px] text-ink-700 active:bg-surface-subtle"
            data-cy="visit-completed"
            @click="openSheet"
          >
            <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
            {{ t('Visit completed', 'Visita completada') }} · <span class="text-ink-900 underline decoration-line-control underline-offset-[3px]">{{ t('View the visit', 'Ver la cita') }}</span>
          </button>
        </div>
      </div>
    </template>

    <PatientTypeSheet v-if="typeOpen && appointment" :patient-id="appointment.patient_id" @changed="(n) => (typeNames = n)" @close="typeOpen = false" />
    <VisitCheckoutSheet
      v-if="sheetOpen && appointment"
      :appointment="appointment"
      :practitioner-name="appointment.team_members?.full_name ?? null"
      :signed-note-at="signedAt"
      from-visit
      @changed="loadAppointment"
      @done="onSheetDone"
      @close="onSheetClose"
    />
  </div>
</template>
