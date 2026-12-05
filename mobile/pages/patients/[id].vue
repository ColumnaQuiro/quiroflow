<script setup lang="ts">
// The patient record on the staff app: who they are and what to watch for
// before walking in, then what has been happening.
//
// Everything follows the person's role, the way the web record does:
//   - money (bonos, balance) only with billing_history_view, the key that
//     gates the web's Money tab;
//   - recent visits and their notes only with visit_notes_access (and RLS on
//     visit_notes says the same);
//   - files as RLS returns them (docs_files_scope);
//   - Book not offered on a read-only calendar or with no calendar at all;
//   - WhatsApp only with inbox_access, and never to a minor or a
//     do-not-contact patient (the web hides every send entry point for them).
// Reads go through the same RLS as the web, and every figure about money
// comes from usePatientFinancialSummary -- the composable behind the web's
// balance pill and Billing tab -- never from arithmetic of its own here.
//
// Each section loads on its own, in parallel, with its own skeleton and its
// own error, so a slow or failing one does not hold up or blank the rest.
import { formatEur } from '../../../utils/billing'
import { openEndedPlanLabel, planVisitsToBook } from '../../../utils/planRenewal'
import { formatPhoneDisplay, toE164 } from '../../../utils/phone'
import { patientGoalItems } from '../../../utils/patientGoals'

definePageMeta({ layout: 'practitioner' })

const user = useSupabaseUser()
watch(user, (u) => { if (!u) navigateTo('/login') }, { immediate: true })

const route = useRoute()
const router = useRouter()
const patientId = route.params.id as string
const supabase = useSupabaseClient()
const config = useRuntimeConfig()
const t = useT()
const { context, loading: contextLoading, can, restricted, ownDiaryOnly } = usePractitionerContext()

interface Patient {
  id: string
  first_name: string
  last_name: string | null
  email: string | null
  date_of_birth: string | null
  created_at: string
  photo_storage_path: string | null
  red_flags: string | null
  yellow_flags: string | null
  sticky_note: string | null
  chief_complaint: string | null
  diagnosis: string | null
  goals: string | null
  is_minor: boolean
  do_not_contact: boolean
  practitioner: { full_name: string } | null
  clinic: { timezone: string | null } | null
}
interface ContactNumber { id: string; number: string; country_code: string; is_whatsapp: boolean }

const locale = computed(() => t('en-GB', 'es-ES'))

// -- The patient: header, alerts ----------------------------------------------
const patient = ref<Patient | null>(null)
const patientLoading = ref(true)
const patientError = ref('')
async function loadPatient() {
  const { data, error } = await supabase
    .from('patients')
    .select(
      'id, first_name, last_name, email, date_of_birth, created_at, photo_storage_path, red_flags, yellow_flags, sticky_note, chief_complaint, diagnosis, goals, is_minor, do_not_contact, practitioner:team_members!patients_default_practitioner_id_fkey(full_name), clinic:clinics(timezone)',
    )
    .eq('id', patientId)
    .maybeSingle()
  if (error) patientError.value = t('Could not load this patient.', 'No se ha podido cargar el paciente.')
  patient.value = (data as unknown as Patient) ?? null
  patientLoading.value = false
}

// The owner's access log (Settings -> Activity log on the web) records who
// opened which patient's record, here as on the web's patient page. Once the
// clinic is known as well as the patient; fire-and-forget, so a log row that
// fails to write never stands between a practitioner and the record.
const accessLogged = ref(false)
watch(
  () => [patient.value?.id, context.value?.accountId] as const,
  ([id, accountId]) => {
    if (!id || !accountId || accessLogged.value) return
    accessLogged.value = true
    supabase
      .rpc('log_patient_access', { p_account_id: accountId, p_kind: 'record_opened', p_patient_id: id })
      .then(({ error }) => {
        if (error) console.warn('[access-log]', error.message)
      })
  },
  { immediate: true },
)

const timeZone = computed(() => patient.value?.clinic?.timezone || DEFAULT_CLINIC_TIMEZONE)
const fullName = computed(() => [patient.value?.first_name, patient.value?.last_name].filter(Boolean).join(' '))
const initials = computed(() => [patient.value?.first_name?.[0], patient.value?.last_name?.[0]].filter(Boolean).join('').toUpperCase() || '?')
const photoUrl = computed(() =>
  patient.value?.photo_storage_path ? supabase.storage.from('patient-photos').getPublicUrl(patient.value.photo_storage_path).data.publicUrl : null,
)
const photoFailed = ref(false)

const age = computed(() => {
  if (!patient.value?.date_of_birth) return null
  const dob = new Date(patient.value.date_of_birth)
  const now = new Date()
  let years = now.getFullYear() - dob.getFullYear()
  const m = now.getMonth() - dob.getMonth()
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) years--
  return years
})
const identityLine = computed(() => {
  if (!patient.value) return ''
  const since = new Date(patient.value.created_at).toLocaleDateString(locale.value, { month: 'short', year: 'numeric' })
  return [age.value !== null ? String(age.value) : null, `${t('patient since', 'paciente desde')} ${since}`, patient.value.practitioner?.full_name ?? null]
    .filter(Boolean)
    .join(' · ')
})

const alerts = computed(() => {
  const p = patient.value
  if (!p) return []
  const rows: { key: string; tone: 'danger' | 'warning' | 'note'; text: string }[] = []
  if (p.red_flags?.trim()) rows.push({ key: 'red', tone: 'danger', text: p.red_flags.trim() })
  if (p.yellow_flags?.trim()) rows.push({ key: 'yellow', tone: 'warning', text: p.yellow_flags.trim() })
  if (p.sticky_note?.trim()) rows.push({ key: 'note', tone: 'note', text: p.sticky_note.trim() })
  return rows
})

// Minors and do-not-contact patients get no messages from anywhere.
const canContact = computed(() => !!patient.value && !patient.value.is_minor && !patient.value.do_not_contact)

// -- Contact numbers --------------------------------------------------------
const numbers = ref<ContactNumber[]>([])
const numbersLoading = ref(true)
const numbersError = ref('')
async function loadNumbers() {
  const { data, error } = await supabase.from('patient_contact_numbers').select('id, number, country_code, is_whatsapp').eq('patient_id', patientId).order('created_at')
  if (error) numbersError.value = t('Could not load the contact numbers.', 'No se han podido cargar los teléfonos.')
  numbers.value = (data as ContactNumber[]) ?? []
  numbersLoading.value = false
}
const primaryNumber = computed(() => numbers.value[0] ?? null)
const whatsappNumber = computed(() => numbers.value.find((n) => n.is_whatsapp) ?? null)
function telHref(n: ContactNumber) {
  return `tel:${formatPhoneDisplay(n.number, n.country_code).replace(/[^\d+]/g, '')}`
}

// -- Care plan and the next visit -------------------------------------------
interface Plan { id: string; name: string; total_visits: number | null; frequency_value: number; frequency_unit: string; visits_per_period: number | null; started_at: string; payment_kind: string | null; package_purchase_id: string | null; patient_membership_id: string | null }
interface NextAppt { id: string; starts_at: string; appointment_types: { name: string } | null }
const plan = ref<Plan | null>(null)
const completedInPlan = ref(0)
const nextAppt = ref<NextAppt | null>(null)
// Every booked visit ahead, not only the next one (the web's Appointments tab).
const upcomingVisits = ref<NextAppt[]>([])
const upcomingOpen = ref(false)
const planLoading = ref(true)
const planError = ref('')
async function loadPlan() {
  planError.value = ''
  const [{ data: plans, error: planErr }, { data: upcoming, error: apptErr }] = await Promise.all([
    supabase.from('care_plans').select('id, name, total_visits, frequency_value, frequency_unit, visits_per_period, started_at, payment_kind, package_purchase_id, patient_membership_id, next_phases').eq('patient_id', patientId).order('created_at', { ascending: false }).limit(1),
    supabase
      .from('appointments')
      .select('id, starts_at, appointment_types(name)')
      .eq('patient_id', patientId)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .gt('starts_at', new Date().toISOString())
      .order('starts_at')
      .limit(20),
  ])
  plan.value = ((plans as Plan[] | null) ?? [])[0] ?? null
  const ahead = (upcoming as unknown as NextAppt[] | null) ?? []
  nextAppt.value = ahead[0] ?? null
  upcomingVisits.value = ahead
  // Visits completed SINCE THE PLAN STARTED, as care_plan_continuity_alerts
  // (0131) and PhaseStats count them -- not every visit the patient has ever
  // had, which would put a returning patient's new plan half done on day one.
  if (plan.value) {
    const { count, error } = await supabase
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('patient_id', patientId)
      .eq('status', 'completed')
      .is('deleted_at', null)
      .gte('starts_at', plan.value.started_at)
    if (error) planError.value = t('Could not load the care plan.', 'No se ha podido cargar el plan.')
    completedInPlan.value = count ?? 0
  }
  if (planErr || apptErr) planError.value = t('Could not load the care plan.', 'No se ha podido cargar el plan.')
  planLoading.value = false
}
// "Añadir plan" / "Editar" (CarePlanSheet): anyone who sees the patient, as
// on the web's Clinical tab; RLS scopes it like the patient.
const planSheetOpen = ref(false)
const clinicToday = computed(() => clinicDateOf(new Date(), timeZone.value))
function onPlanSaved() {
  planSheetOpen.value = false
  planLoading.value = true
  loadPlan()
}
const planPercent = computed(() => (plan.value && plan.value.total_visits && plan.value.total_visits > 0 ? Math.min(100, Math.round((completedInPlan.value / plan.value.total_visits) * 100)) : 0))
function apptWhen(iso: string) {
  const d = new Date(iso)
  return `${shortDayLabel(d, locale.value, timeZone.value)} ${clinicTimeLabel(d, timeZone.value)}`
}

// -- Money: bonos and balance (billing_history_view) -------------------------
const showMoney = computed(() => can('billing_history_view'))
// Handed an empty id until the role is known to see money, so nothing is
// fetched for a role that does not.
const money = usePatientFinancialSummary(() => (showMoney.value ? patientId : ''))
// The web Billing tab's rules: paying needs payments_allocate; selling a bono
// needs packages_edit or billing_config (and taking money for it, the same).
const canTakePayments = computed(() => can('payments_allocate'))
const canSellBonos = computed(() => (can('packages_edit') || can('billing_config')) && can('payments_allocate'))
// Condonar: the web Billing tab's "Write off", same permission.
const canWriteOff = computed(() => can('financials_edit_all'))
const moneyMode = ref<'pay' | 'sell' | null>(null)
const moneyNotice = ref('')
async function onMoneyDone(message: string) {
  moneyMode.value = null
  moneyNotice.value = message
  await money.refresh()
}
// The composable keeps what it loaded for the life of the app, and the app
// stays open all day: a balance read this morning is not the balance now.
// Refreshed on arrival unless a load is already under way.
watch(showMoney, (visible) => {
  if (visible && !money.loading.value) money.refresh()
}, { immediate: true })
const bonoSummary = computed(() => {
  const list = money.activePackages.value
  if (list.length === 0) return null
  const left = list.reduce((sum, p) => sum + Math.max(0, p.sessions_total - p.sessions_used), 0)
  const sub = list.length === 1 ? `${list[0].package_name}${list[0].shared && list[0].ownerName ? ` · ${t('shared by', 'de')} ${list[0].ownerName}` : ''}` : t(`${list.length} bonos`, `${list.length} bonos`)
  return { left, sub }
})

// -- Forms (patient_docs) -----------------------------------------------------
const receptionOpen = ref(false)

// The clinical summary the web's Clinical tab opens with: why they came,
// the working diagnosis, and the goals (one free-text column, shown as chips
// split the way the web splits them).
const goalChips = computed(() => patientGoalItems(patient.value?.goals))
const hasClinical = computed(() => !!(patient.value?.chief_complaint?.trim() || patient.value?.diagnosis?.trim() || goalChips.value.length))

// "Editar": numbers, email, flags and the sticky note (EditPatientSheet).
// patients_edit is what the web's details and panels need too.
const canEdit = computed(() => can('patients_edit'))
const editOpen = ref(false)
function onEdited() {
  loadPatient()
  loadNumbers()
}
interface Doc { id: string; title: string; completed_at: string | null; public_token: string | null }
const docs = ref<Doc[]>([])
const docsLoading = ref(true)
// Tapping a form opens what was answered and signed (DocViewSheet).
const viewDocId = ref<string | null>(null)
const docsError = ref('')
async function loadDocs() {
  const { data, error } = await supabase.from('patient_docs').select('id, title, completed_at, public_token').eq('patient_id', patientId).order('created_at', { ascending: false })
  if (error) docsError.value = t('Could not load the forms.', 'No se han podido cargar los formularios.')
  docs.value = (data as unknown as Doc[]) ?? []
  docsLoading.value = false
}
// The web's own send path for a form (DocsTab.sendViaWhatsApp): its public
// link in a wa.me message from the phone's WhatsApp. The link points at the
// deployed app, not at the WebView's own origin.
const docSendDigits = computed(() => {
  const n = whatsappNumber.value ?? primaryNumber.value
  return n ? toE164(n.number, n.country_code) : null
})
function sendDoc(doc: Doc) {
  if (!doc.public_token || !docSendDigits.value) return
  const link = `${(config.public as { apiBase?: string }).apiBase ?? ''}/doc/${doc.public_token}`
  const message = `${t('Hi! Please complete this document:', '¡Hola! Por favor completa este documento:')} ${link}`
  const url = `https://wa.me/${docSendDigits.value}?text=${encodeURIComponent(message)}`
  openWhenReady(async () => url)
}

// -- Actions ------------------------------------------------------------------
const canBook = computed(() => {
  if (!context.value || restricted('calendar_read_only')) return false
  return context.value.isOwner || context.value.permissions.calendar_scope !== 'none'
})
// Not canContact: "do not contact" stops automatic messages and campaigns,
// not a person opening their thread to write to them. A minor, still not.
const canWhatsApp = computed(() => !!patient.value && !patient.value.is_minor && can('inbox_access') && !!whatsappNumber.value)

// The app's own Inbox thread with this patient, which sends through the same
// route as the web Inbox and holds the same 24-hour rule.
function openWhatsApp() {
  pendingConversationKey.value = patientId
  navigateTo('/inbox')
}

const actionCount = computed(() => [!!primaryNumber.value, canWhatsApp.value, canBook.value].filter(Boolean).length)

const bookOpen = ref(false)
// Opened from the plan card: the sheet starts with "the rest of the plan" on.
const bookPlan = ref(false)
function openBookPlan() {
  bookPlan.value = true
  bookOpen.value = true
}
// Visits the plan has with nothing booked yet, roughly -- the sheet counts
// them properly; this only decides whether to offer it.
const planUnbooked = computed(() => (plan.value ? planVisitsToBook(plan.value, completedInPlan.value, upcomingVisits.value.filter((a) => a.starts_at >= plan.value!.started_at).length) : 0))
const bookedNotice = ref('')
let noticeTimer: ReturnType<typeof setTimeout> | undefined
function onBooked(e: { startsAt: string; count?: number }) {
  bookOpen.value = false
  bookPlan.value = false
  bookedNotice.value = (e.count ?? 1) > 1 ? t(`${e.count} visits booked, from ${apptWhen(e.startsAt)}`, `${e.count} citas reservadas, desde ${apptWhen(e.startsAt)}`) : `${t('Booked', 'Reservada')} ${apptWhen(e.startsAt)}`
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (bookedNotice.value = ''), 5000)
  loadPlan()
}

// /patients/<id>?book=1 opens the sheet on arrival (My Day links here). The
// query is taken off again so going back, or a reload, does not reopen it.
watch(
  [() => route.query.book, contextLoading],
  ([book, busy]) => {
    if (book !== '1' || busy) return
    if (canBook.value) bookOpen.value = true
    const { book: _drop, ...rest } = route.query
    router.replace({ query: rest })
  },
  { immediate: true },
)

function goBack() {
  if (window.history.state?.back) router.back()
  else navigateTo('/patients')
}

// -- Tabs -----------------------------------------------------------------------
// The record was one long column of fourteen cards -- clinical next to money
// next to forms -- and what someone came for was always a long scroll away.
// Who they are, the alerts and the actions stay on top; the rest is in tabs,
// each shown only to a role that has something in it (the rules above are
// unchanged). ?tab= opens one directly and is kept in the address, so going
// back to the record lands on the same tab.
type RecordTab = 'summary' | 'clinical' | 'progress' | 'blind-spot' | 'money' | 'files'
const tabs = computed(() => {
  const list: { key: RecordTab; label: string }[] = [
    { key: 'summary', label: t('Summary', 'Resumen') },
    { key: 'clinical', label: t('Clinical', 'Clínico') },
  ]
  if (can('progress_access') || can('visit_notes_access')) list.push({ key: 'progress', label: t('Progress', 'Progreso') })
  // The web record's rule: the account has Blind Spot, the role sees progress.
  if ((can('progress_access') || can('visit_notes_access')) && context.value?.hasBlindSpot) list.push({ key: 'blind-spot', label: t('Blind spot', 'Punto ciego') })
  if (showMoney.value) list.push({ key: 'money', label: t('Payments', 'Pagos') })
  list.push({ key: 'files', label: t('Files', 'Archivos') })
  return list
})
const tab = computed<RecordTab>(() => {
  const wanted = route.query.tab as RecordTab | undefined
  return wanted && tabs.value.some((x) => x.key === wanted) ? wanted : 'summary'
})
function setTab(key: RecordTab) {
  router.replace({ query: { ...route.query, tab: key === 'summary' ? undefined : key } })
}
// Arrows move between tabs, as on the web record's tablist.
function onTabKeydown(e: KeyboardEvent) {
  const i = tabs.value.findIndex((x) => x.key === tab.value)
  const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -2
  if (next === -2 || next < 0 || next >= tabs.value.length) return
  e.preventDefault()
  setTab(tabs.value[next]!.key)
}

onMounted(() => {
  loadPatient()
  loadNumbers()
  loadPlan()
  loadDocs()
})
onBeforeUnmount(() => clearTimeout(noticeTimer))
</script>


<template>
  <!-- A wide iPad keeps the patients list beside the record. -->
  <div class="flex h-full min-h-0">
  <StaffPatientList class="hidden lg:flex lg:w-80 lg:shrink-0 lg:border-r lg:border-line" :selected-id="patientId" />
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    <!-- Named for the patient, not "Patient", once they are loaded. -->
    <AppPageHeader :title="patient ? `${patient.first_name} ${patient.last_name ?? ''}`.trim() : t('Patient', 'Paciente')" back back-hidden-class="lg:hidden" lip="surface" @back="goBack">
      <button v-if="patient && canEdit" type="button" class="h-9 shrink-0 rounded-ctl px-2 text-[14px] font-normal text-brand-text" data-cy="patient-edit" @click="editOpen = true">{{ t('Edit', 'Editar') }}</button>
    </AppPageHeader>

    <p v-if="!patientLoading && !patient" class="flex flex-1 items-center justify-center px-6 text-center text-sm" :class="patientError ? 'text-danger-text' : 'text-ink-muted'">
      {{ patientError || t('Patient not found.', 'Paciente no encontrado.') }}
    </p>

    <div v-else class="flex-1 overflow-y-auto" data-cy="patient-record">
      <!-- Who, what to watch for, and what can be done: on every tab. -->
      <div class="space-y-3 bg-surface px-3.5 pb-3.5 pt-3 md:px-6">
        <div v-if="patientLoading" class="flex items-center gap-3">
          <UiSkeleton class="h-14 w-14 shrink-0 rounded-full" />
          <div class="flex-1 space-y-1.5">
            <UiSkeleton class="h-4 w-40 rounded-ctlSm" />
            <UiSkeleton class="h-3 w-56 rounded-ctlSm" />
          </div>
        </div>
        <div v-else-if="patient" class="flex items-center gap-3">
          <img v-if="photoUrl && !photoFailed" :src="photoUrl" alt="" class="h-14 w-14 shrink-0 rounded-full object-cover" @error="photoFailed = true" />
          <span v-else class="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[19px] font-semibold text-brand-text">{{ initials }}</span>
          <div class="min-w-0 flex-1">
            <h1 class="truncate text-[19px] font-semibold text-ink-900" data-cy="patient-name">{{ fullName }}</h1>
            <p class="truncate text-[13px] text-ink-muted">{{ identityLine }}</p>
          </div>
        </div>

        <!-- Alerts: red and yellow flags, and the sticky note -->
        <ul v-if="alerts.length > 0" class="space-y-1.5 rounded-card border border-danger-border bg-danger-bg2 px-3 py-2.5" data-cy="patient-alerts">
          <li v-for="a in alerts" :key="a.key" class="flex gap-2 text-[13.5px] leading-snug text-ink-900">
            <svg v-if="a.tone !== 'note'" width="15" height="15" viewBox="0 0 16 16" fill="none" class="mt-[2px] shrink-0" :class="a.tone === 'danger' ? 'text-danger-text' : 'text-warning-accent'" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M8 2l6.2 11H1.8z" stroke-linejoin="round" /><path d="M8 6.5v3M8 11.5v.1" stroke-linecap="round" />
            </svg>
            <svg v-else width="15" height="15" viewBox="0 0 16 16" fill="none" class="mt-[2px] shrink-0 text-warning-text" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M3 2.5h10v7.5l-3 3.5H3z" stroke-linejoin="round" /><path d="M10 13.5V10h3" stroke-linejoin="round" />
            </svg>
            <span class="min-w-0 whitespace-pre-wrap">
              <span class="sr-only">{{ a.tone === 'danger' ? t('Red flag:', 'Señal roja:') : a.tone === 'warning' ? t('Yellow flag:', 'Señal amarilla:') : t('Note:', 'Nota:') }}</span>{{ a.text }}
            </span>
          </li>
        </ul>

        <!-- Call / WhatsApp / Book / Take payment, as round buttons -->
        <div v-if="patient && (actionCount > 0 || (showMoney && canTakePayments))" class="flex justify-around gap-2">
          <a v-if="primaryNumber" :href="telHref(primaryNumber)" class="flex w-16 flex-col items-center gap-1.5 text-[12.5px] font-normal text-ink-700" data-cy="patient-call">
            <span class="flex h-12 w-12 items-center justify-center rounded-full border border-line-control bg-surface">
              <svg width="19" height="19" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M3.2 2h2.4l1.2 3-1.6 1a8 8 0 004.8 4.8l1-1.6 3 1.2v2.4A1.2 1.2 0 0112.8 14 10.8 10.8 0 012 3.2 1.2 1.2 0 013.2 2z" stroke-linejoin="round" /></svg>
            </span>
            {{ t('Call', 'Llamar') }}
          </a>
          <button v-if="canWhatsApp" type="button" class="flex w-16 flex-col items-center gap-1.5 text-[12.5px] font-normal text-ink-700" data-cy="patient-whatsapp" @click="openWhatsApp">
            <span class="flex h-12 w-12 items-center justify-center rounded-full border border-line-control bg-surface">
              <svg width="19" height="19" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M2.5 13.5l.8-2.6A5.8 5.8 0 118 13.8a5.8 5.8 0 01-2.9-.8z" stroke-linejoin="round" /></svg>
            </span>
            WhatsApp
          </button>
          <button v-if="canBook" type="button" class="flex w-16 flex-col items-center gap-1.5 text-[12.5px] font-normal text-brand-text" data-cy="patient-book" @click="bookOpen = true">
            <span class="flex h-12 w-12 items-center justify-center rounded-full bg-brand text-brand-on">
              <svg width="19" height="19" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 3.5h11v10h-11zM2.5 6.6h11M5.6 2v2M10.4 2v2M8 8.4v3.4M6.3 10.1h3.4" /></svg>
            </span>
            {{ t('Book', 'Reservar') }}
          </button>
          <button v-if="showMoney && canTakePayments" type="button" class="flex w-16 flex-col items-center gap-1.5 text-[12.5px] font-normal text-ink-700" data-cy="patient-charge" @click="moneyMode = 'pay'">
            <span class="flex h-12 w-12 items-center justify-center rounded-full border border-line-control bg-surface">
              <svg width="19" height="19" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 4h12v8H2zM2 6.8h12M4.8 9.6h2.4" stroke-linejoin="round" /></svg>
            </span>
            {{ t('Charge', 'Cobrar') }}
          </button>
        </div>

        <p v-if="bookedNotice" class="rounded-card border border-success-border bg-success-bg px-3 py-2 text-[13px] font-normal text-success-text" role="status" data-cy="patient-booked-notice">{{ bookedNotice }}</p>
        <p v-if="moneyNotice" class="rounded-card border border-success-border bg-success-bg px-3 py-2 text-[13px] font-normal text-success-text" role="status" data-cy="patient-money-notice">{{ moneyNotice }}</p>
      </div>

      <!-- The tabs: they stay at the top while the tab's content scrolls, and
           scroll sideways themselves when six do not fit a phone's width. -->
      <div role="tablist" :aria-label="t('Patient record sections', 'Secciones de la ficha')" class="sticky top-0 z-10 flex overflow-x-auto border-b border-line bg-surface px-1.5 [scrollbar-width:none] md:px-4" data-cy="patient-tabs" @keydown="onTabKeydown">
        <button
          v-for="x in tabs"
          :key="x.key"
          type="button"
          role="tab"
          :id="`patient-tab-${x.key}`"
          :aria-selected="tab === x.key"
          :aria-controls="`patient-panel-${x.key}`"
          :tabindex="tab === x.key ? 0 : -1"
          class="h-11 flex-1 shrink-0 whitespace-nowrap px-2.5 text-[13.5px]"
          :class="tab === x.key ? 'font-semibold text-ink-900 shadow-[inset_0_-2px_0_rgb(var(--color-brand))]' : 'font-normal text-ink-muted'"
          :data-cy="`patient-tab-${x.key}`"
          @click="setTab(x.key)"
        >
          {{ x.label }}
        </button>
      </div>

      <div :id="`patient-panel-${tab}`" role="tabpanel" :aria-labelledby="`patient-tab-${tab}`" class="space-y-2.5 px-3.5 py-3 md:px-6 md:py-4">
        <!-- ===== Resumen ===== -->
        <template v-if="tab === 'summary'">
          <!-- Care plan, or just the next visit when there is no plan -->
          <section class="rounded-card border border-line bg-surface shadow-card px-3.5 py-3" data-cy="patient-plan">
            <template v-if="planLoading">
              <UiSkeleton class="h-3 w-24 rounded-ctlSm" />
              <UiSkeleton class="mt-2.5 h-4 w-32 rounded-ctlSm" />
              <UiSkeleton class="mt-2 h-[7px] w-full rounded-full" />
            </template>
            <p v-else-if="planError" class="text-[13px] text-danger-text">{{ planError }}</p>
            <template v-else>
              <div class="flex items-center justify-between gap-2">
                <h2 class="text-[11px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ plan ? t('Care plan', 'Plan de cuidados') : t('Next visit', 'Próxima visita') }}</h2>
                <span class="flex items-center gap-2">
                  <span v-if="plan" class="text-[12.5px] text-ink-muted2">{{ cadenceLabel(plan, t) }}</span>
                  <button type="button" class="-my-2 flex h-9 items-center px-1 text-[12.5px] font-normal text-brand-text" data-cy="patient-plan-edit" @click="planSheetOpen = true">{{ plan ? t('Edit', 'Editar') : t('+ Add plan', '+ Añadir plan') }}</button>
                </span>
              </div>
              <!-- With calendar_scope 'own' the visits a colleague saw are not
                   readable here, so the count would come out short: "visit 2 of
                   12" on a plan half done. The plan's length instead, as the
                   visit screen does. -->
              <p v-if="plan && ownDiaryOnly" class="mt-1 text-[14px] font-normal text-ink-900" data-cy="patient-plan-progress">
                {{ plan.total_visits === null ? t('No end', 'Sin fin') : t(`${plan.total_visits} visits`, `${plan.total_visits} visitas`) }}
              </p>
              <template v-else-if="plan && plan.total_visits === null">
                <p class="mt-1 text-[14px] font-medium text-ink-900 first-letter:uppercase" data-cy="patient-plan-progress">{{ openEndedPlanLabel(completedInPlan, plan.started_at, t) }}</p>
                <PatientsPlanPeriods v-if="plan.started_at" :patient-id="patient!.id" :plan="plan" :time-zone="timeZone" />
              </template>
              <template v-else-if="plan && plan.total_visits !== null">
                <p class="mt-1 text-[14px] font-semibold text-ink-900" data-cy="patient-plan-progress">
                  {{ t('Visit', 'Visita') }} {{ Math.min(completedInPlan, plan.total_visits) }} {{ t('of', 'de') }} {{ plan.total_visits }}
                </p>
                <div class="mt-1.5 h-[7px] overflow-hidden rounded-full bg-brand-tint">
                  <div class="h-full rounded-full bg-brand" :style="{ width: `${planPercent}%` }" />
                </div>
                <PatientsPlanPeriods v-if="plan.started_at" :patient-id="patient!.id" :plan="plan" :time-zone="timeZone" />
              </template>
              <!-- How it is paid (the web's line on the plan card). Without the
                   whole diary the visits left are unknown, so no coverage then. -->
              <PatientsPlanPayment v-if="plan" :plan="plan" :visits-left="ownDiaryOnly || plan.total_visits === null ? 0 : Math.max(0, plan.total_visits - completedInPlan)" />
              <p class="mt-1.5 text-[12.5px]" :class="nextAppt ? 'text-ink-muted2' : 'text-warning-text'">
                <template v-if="nextAppt">{{ t('Next', 'Próxima') }}: {{ apptWhen(nextAppt.starts_at) }}<template v-if="nextAppt.appointment_types?.name"> · {{ nextAppt.appointment_types.name }}</template></template>
                <template v-else-if="ownDiaryOnly">{{ t('Nothing booked with you.', 'Nada reservado contigo.') }}</template>
                <template v-else>{{ t('Nothing booked.', 'Nada reservado.') }}</template>
              </p>
              <!-- The rest of what is booked ahead -->
              <template v-if="upcomingVisits.length > 1">
                <button type="button" class="mt-1 text-[12.5px] font-normal text-brand-text" :aria-expanded="upcomingOpen" data-cy="patient-upcoming-toggle" @click="upcomingOpen = !upcomingOpen">
                  {{ upcomingOpen ? t('Hide', 'Ocultar') : t(`${upcomingVisits.length - 1} more booked`, `${upcomingVisits.length - 1} más reservadas`) }}
                </button>
                <ul v-if="upcomingOpen" class="mt-1 space-y-1" data-cy="patient-upcoming">
                  <li v-for="a in upcomingVisits.slice(1)" :key="a.id">
                    <NuxtLink :to="`/calendar/${a.id}`" class="flex items-center justify-between gap-2 text-[13px] text-ink-700">
                      <span class="truncate">{{ apptWhen(a.starts_at) }}<template v-if="a.appointment_types?.name"> · {{ a.appointment_types.name }}</template></span>
                      <AppChevron :size="11" />
                    </NuxtLink>
                  </li>
                </ul>
              </template>
              <button v-if="plan && canBook && !ownDiaryOnly && planUnbooked > 1" type="button" class="mt-2 flex h-10 w-full items-center justify-center rounded-ctl border border-brand bg-brand-tint text-[13px] font-normal text-brand-text" data-cy="patient-book-plan" @click="openBookPlan">
                {{ plan.total_visits === null ? t(`Book the next ${planUnbooked} visits`, `Reservar las próximas ${planUnbooked} visitas`) : t(`Book the plan's visits (${planUnbooked} left)`, `Reservar las visitas del plan (quedan ${planUnbooked})`) }}
              </button>
            </template>
          </section>

          <!-- Bonos and balance at a glance; Pagos has the rest -->
          <template v-if="showMoney">
            <div v-if="contextLoading" class="grid grid-cols-2 gap-2">
              <UiSkeleton class="h-[74px] rounded-card" />
              <UiSkeleton class="h-[74px] rounded-card" />
            </div>
            <div v-else class="grid grid-cols-2 gap-2">
              <button type="button" class="rounded-card border border-line bg-surface px-3.5 py-3 text-left shadow-card" data-cy="patient-summary-bonos" @click="setTab('money')">
                <span class="mb-1 block text-[11px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ t('Bonos', 'Bonos') }}</span>
                <UiSkeleton v-if="money.loading.value" class="h-4 w-24 rounded-ctlSm" />
                <span v-else class="block text-[14px] font-normal text-ink-900">{{ bonoSummary ? `${bonoSummary.left} ${bonoSummary.left === 1 ? t('session left', 'sesión') : t('sessions left', 'sesiones')}` : t('None active', 'Ninguno activo') }}</span>
              </button>
              <button type="button" class="rounded-card border border-line bg-surface px-3.5 py-3 text-left shadow-card" data-cy="patient-summary-balance" @click="setTab('money')">
                <span class="mb-1 block text-[11px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ t('Balance', 'Saldo') }}</span>
                <UiSkeleton v-if="money.loading.value" class="h-4 w-24 rounded-ctlSm" />
                <span v-else-if="money.outstandingCents.value > 0" class="block text-[14px] font-normal text-danger-text">{{ formatEur(money.outstandingCents.value) }} {{ t('due', 'pendiente') }}</span>
                <span v-else class="block text-[14px] font-normal text-success-text">{{ t('Up to date', 'Al día') }}</span>
              </button>
            </div>
          </template>

          <!-- Contact -->
          <section class="rounded-card border border-line bg-surface shadow-card px-3.5 py-3" data-cy="patient-contact">
            <h2 class="text-[11px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Contact', 'Contacto') }}</h2>
            <div v-if="numbersLoading || patientLoading" class="mt-2 space-y-1.5">
              <UiSkeleton class="h-4 w-44 rounded-ctlSm" />
              <UiSkeleton class="h-4 w-52 rounded-ctlSm" />
            </div>
            <template v-else>
              <p v-if="numbersError" class="mt-1.5 text-[13px] text-danger-text">{{ numbersError }}</p>
              <a v-for="n in numbers" :key="n.id" :href="telHref(n)" class="mt-1 flex min-h-9 items-center gap-1.5 text-[13.5px] text-ink-900">
                <span class="tabular-nums">{{ formatPhoneDisplay(n.number, n.country_code) }}</span>
                <span v-if="n.is_whatsapp" class="text-[12px] text-success-text">· WhatsApp</span>
              </a>
              <a v-if="patient?.email" :href="`mailto:${patient.email}`" class="mt-1 flex min-h-9 items-center truncate text-[13.5px] text-ink-900">{{ patient.email }}</a>
              <p v-if="!patient?.email && numbers.length === 0 && !numbersError" class="mt-1.5 text-[13px] text-ink-faint">{{ t('No contact details on file.', 'No hay datos de contacto.') }}</p>
            </template>
          </section>
        </template>

        <!-- ===== Clínico ===== -->
        <template v-else-if="tab === 'clinical'">
          <!-- Clinical summary: chief complaint, working diagnosis, goals -->
          <section v-if="patient" class="rounded-card border border-line bg-surface shadow-card px-3.5 py-3" data-cy="patient-clinical">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-[11px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Clinical summary', 'Resumen clínico') }}</h2>
              <button v-if="canEdit" type="button" class="-my-2 flex h-9 items-center px-1 text-[12.5px] font-normal text-brand-text" data-cy="patient-clinical-edit" @click="editOpen = true">{{ hasClinical ? t('Edit', 'Editar') : t('+ Add', '+ Añadir') }}</button>
            </div>
            <template v-if="hasClinical">
              <dl class="mt-1.5 space-y-1.5">
                <div v-if="patient.chief_complaint?.trim()">
                  <dt class="text-[11.5px] text-ink-muted2">{{ t('Chief complaint', 'Motivo de consulta') }}</dt>
                  <dd class="whitespace-pre-wrap text-[14px] leading-snug text-ink-900" data-cy="patient-chief-complaint">{{ patient.chief_complaint }}</dd>
                </div>
                <div v-if="patient.diagnosis?.trim()">
                  <dt class="text-[11.5px] text-ink-muted2">{{ t('Working diagnosis', 'Diagnóstico de trabajo') }}</dt>
                  <dd class="whitespace-pre-wrap text-[14px] leading-snug text-ink-900" data-cy="patient-diagnosis">{{ patient.diagnosis }}</dd>
                </div>
              </dl>
              <div v-if="goalChips.length" class="mt-2 flex flex-wrap gap-1.5" data-cy="patient-goals">
                <span v-for="g in goalChips" :key="g" class="rounded-pill bg-chip-bg px-2 py-0.5 text-[12px] text-chip-text">{{ g }}</span>
              </div>
            </template>
            <p v-else class="mt-1.5 text-[13px] text-ink-faint">{{ t('No complaint or diagnosis recorded.', 'Sin motivo ni diagnóstico registrados.') }}</p>
          </section>

          <!-- Recent visits and their notes: clinical access only -->
          <StaffPatientVisits v-if="!contextLoading && can('visit_notes_access')" :patient-id="patientId" :time-zone="timeZone" :show-money="showMoney" />

          <!-- Home exercises given to this patient, and how their week has gone -->
          <ExercisesStaff v-if="context && patient" :account-id="context.accountId" :patient-id="patient.id" :team-member-id="context.teamMemberId" />
          <LearnStaffSend v-if="context && patient" :account-id="context.accountId" :patient-id="patient.id" :complaint="patient.chief_complaint" :diagnosis="patient.diagnosis" />
        </template>

        <!-- ===== Progreso: the web's own tab -- pain visit by visit, and
             every posture assessment with its chart and a new one taken with
             this device's camera (/patients/posture/<id>). ===== -->
        <template v-else-if="tab === 'progress'">
          <PatientsProgressTab v-if="patient && !contextLoading" :patient-id="patientId" :patient="{ first_name: patient.first_name, last_name: patient.last_name, clinic_id: null }" :can="(p: string) => can(p as never)" />
        </template>

        <!-- ===== Punto ciego: the web's own tab -- each test with both eyes'
             maps and the report, and a new test on this device
             (/patients/blind-spot/<id>). ===== -->
        <template v-else-if="tab === 'blind-spot'">
          <BlindspotTab v-if="!contextLoading" :patient-id="patientId" />
        </template>

        <!-- ===== Pagos ===== -->
        <template v-else-if="tab === 'money'">
          <div v-if="contextLoading" class="grid grid-cols-2 gap-2">
            <UiSkeleton class="h-[74px] rounded-card" />
            <UiSkeleton class="h-[74px] rounded-card" />
          </div>
          <div v-else-if="showMoney" class="grid grid-cols-2 gap-2" data-cy="patient-money">
            <section class="rounded-card border border-line bg-surface shadow-card px-3.5 py-3">
              <h2 class="mb-1.5 text-[11px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Bonos', 'Bonos') }}</h2>
              <template v-if="money.loading.value">
                <UiSkeleton class="h-4 w-24 rounded-ctlSm" />
                <UiSkeleton class="mt-1.5 h-3 w-16 rounded-ctlSm" />
              </template>
              <template v-else-if="bonoSummary">
                <p class="text-[14px] font-normal text-ink-900" data-cy="patient-bonos">{{ bonoSummary.left }} {{ bonoSummary.left === 1 ? t('session left', 'sesión') : t('sessions left', 'sesiones') }}</p>
                <p class="truncate text-[12.5px] text-ink-muted2">{{ bonoSummary.sub }}</p>
              </template>
              <template v-else>
                <p class="text-[14px] font-semibold text-ink-900" data-cy="patient-bonos">{{ t('None active', 'Ninguno activo') }}</p>
              </template>
            </section>
            <section class="rounded-card border border-line bg-surface shadow-card px-3.5 py-3">
              <h2 class="mb-1.5 text-[11px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Balance', 'Saldo') }}</h2>
              <template v-if="money.loading.value">
                <UiSkeleton class="h-4 w-24 rounded-ctlSm" />
                <UiSkeleton class="mt-1.5 h-3 w-16 rounded-ctlSm" />
              </template>
              <template v-else-if="money.outstandingCents.value > 0">
                <p class="text-[14px] font-normal text-danger-text" data-cy="patient-balance">{{ formatEur(money.outstandingCents.value) }} {{ t('due', 'pendiente') }}</p>
                <p class="truncate text-[12.5px] text-ink-muted2">{{ t('Unpaid charges', 'Cargos sin pagar') }}</p>
              </template>
              <template v-else>
                <p class="text-[14px] font-semibold text-success-text" data-cy="patient-balance">{{ t('Up to date', 'Al día') }}</p>
                <p class="truncate text-[12.5px] text-ink-muted2">
                  {{ money.availableCents.value > 0 ? `${formatEur(money.availableCents.value)} ${t('available', 'disponible')}` : `${formatEur(0)} ${t('due', 'pendiente')}` }}
                </p>
              </template>
            </section>
          </div>
          <!-- Taking money at the desk, as the web's Billing tab allows the role -->
          <div v-if="showMoney && (canTakePayments || canSellBonos)" class="grid gap-2" :class="canTakePayments && canSellBonos ? 'grid-cols-2' : 'grid-cols-1'" data-cy="patient-money-actions">
            <AppButton variant="primary" v-if="canTakePayments" data-cy="patient-take-payment" @click="moneyMode = 'pay'">{{ t('Take payment', 'Cobrar') }}</AppButton>
            <AppButton v-if="canSellBonos" data-cy="patient-sell-bono" @click="moneyMode = 'sell'">{{ t('Sell a bono', 'Vender bono') }}</AppButton>
          </div>
        </template>

        <!-- ===== Archivos: forms, then files ===== -->
        <template v-else-if="tab === 'files'">
          <section class="rounded-card border border-line bg-surface shadow-card px-3.5 py-3" data-cy="patient-forms">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-[11px] font-semibold uppercase tracking-[.05em] text-ink-muted">{{ t('Forms', 'Formularios') }}</h2>
              <!-- Hand the iPad to the patient to fill in and sign their forms -->
              <button type="button" class="tap-target inline-flex h-7 items-center gap-1 rounded-ctl bg-brand-tint px-2.5 text-[12px] font-normal text-brand-text" data-cy="patient-reception" @click="receptionOpen = true">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20c4-1 5-7 9-11l3 3c-4 4-10 5-11 9" /><path d="M14 8l2-2 2 2-2 2" /></svg>
                {{ t('Sign at reception', 'Firmar en recepción') }}
              </button>
            </div>
            <div v-if="docsLoading" class="mt-2 space-y-2">
              <UiSkeleton class="h-4 w-full rounded-ctlSm" />
              <UiSkeleton class="h-4 w-full rounded-ctlSm" />
            </div>
            <p v-else-if="docsError" class="mt-1.5 text-[13px] text-danger-text">{{ docsError }}</p>
            <p v-else-if="docs.length === 0" class="mt-1.5 text-[13px] text-ink-faint">{{ t('No forms yet.', 'Aún no hay formularios.') }}</p>
            <ul v-else class="mt-1.5 space-y-1.5">
              <li v-for="d in docs" :key="d.id" class="flex items-center justify-between gap-2">
                <button type="button" class="min-w-0 truncate text-left text-[13.5px] text-ink-900 underline-offset-2 active:underline" data-cy="patient-form-open" @click="viewDocId = d.id">{{ d.title }}</button>
                <span v-if="d.completed_at" class="inline-flex h-6 shrink-0 items-center rounded-pill bg-success-bg px-2.5 text-[11.5px] font-normal text-success-text">{{ t('Signed', 'Firmado') }}</span>
                <button
                  v-else-if="canContact && docSendDigits && d.public_token"
                  type="button"
                  class="tap-target inline-flex h-7 shrink-0 items-center rounded-ctl bg-warning-bg px-2.5 text-[11.5px] font-normal text-warning-text"
                  data-cy="patient-form-send"
                  @click="sendDoc(d)"
                >
                  {{ t('Not signed · Send', 'Sin firmar · Enviar') }}
                </button>
                <span v-else class="inline-flex h-6 shrink-0 items-center rounded-pill bg-warning-bg px-2.5 text-[11.5px] font-normal text-warning-text">{{ t('Not signed', 'Sin firmar') }}</span>
              </li>
            </ul>
          </section>

          <!-- Files, as RLS returns them for this role -->
          <StaffPatientFiles v-if="context" :patient-id="patientId" :account-id="context.accountId" :team-member-id="context.teamMemberId" />
        </template>
      </div>
    </div>

    <BookVisitSheet v-if="bookOpen" :patient-id="patientId" :follow-plan="bookPlan" @booked="onBooked" @close="bookOpen = false; bookPlan = false" />
    <RecordMoneySheet v-if="moneyMode" :patient-id="patientId" :mode="moneyMode" :can-pay="canTakePayments" :can-sell="canSellBonos" :can-write-off="canWriteOff" @done="onMoneyDone" @close="moneyMode = null" />
    <CarePlanSheet v-if="planSheetOpen" :patient-id="patientId" :plan="plan" :today="clinicToday" @saved="onPlanSaved" @close="planSheetOpen = false" />
    <DocViewSheet v-if="viewDocId" :doc-id="viewDocId" @close="viewDocId = null" />
    <EditPatientSheet v-if="editOpen && patient" :patient-id="patientId" :patient="patient" @saved="onEdited" @close="editOpen = false" />
    <ReceptionSetupSheet v-if="receptionOpen" :patient-id="patientId" @close="receptionOpen = false" />
  </div>
  </div>
</template>
