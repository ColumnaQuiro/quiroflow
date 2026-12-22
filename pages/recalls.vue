<script setup lang="ts">
import type { Tables } from '~/types/database.types'
import { searchNameWords } from '~/utils/searchText'
import { fetchAllRows, fetchByIds } from '~/composables/useFetchAllRows'
import { formatMoney } from '~/utils/money'
import type { CareStop } from '~/composables/useCareStopReasons'

// Recordatorios: patients with no appointment ahead, worked through by the
// front desk. Design: the "QuiroFlow Recordatorios" canvas.
//
// Four tabs, one per place a patient can be in the queue:
//   Por contactar  recall_candidates -- lapsed, not snoozed, not dismissed
//   Planes con retraso  care_plan_continuity_alerts -- on a care plan and
//                  overdue by its own cadence (RecallsLatePlans; it was the
//                  Care Plan Alerts page, which now redirects here)
//   Pospuestos     recall_parked 'snoozed' -- back on their own on a date
//   Descartados    recall_parked 'dismissed' -- back on their own if they
//                  attend again and lapse (20260924153000), or by Restaurar
//
// Every row action is its own control. The old single "Acción…" <select>
// fired whatever was picked -- sending, logging, prioritising and dismissing
// all in one list with no undo. Overdue counts from the last visit the
// patient ATTENDED: a no-show no longer resets the clock, and is named
// under the date instead.
//
// Each recall has an owner (recall_assignments, 20261022185125): picked per
// row or for a selection, else the clinic's default from Settings > Recalls,
// resolved by the view as assigned_to. The list opens on "Mine" for someone
// who has any, so the calls are split and nobody rings the same patient twice.

type Recall = Tables<'recall_candidates'>
type Parked = Tables<'recall_parked'>
type TeamMember = Pick<Tables<'team_members'>, 'id' | 'full_name' | 'deleted_at'>
interface ContactLogRow {
  patient_id: string
  action: string
  created_at: string
  created_by: string | null
  note: string | null
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const exportsBlocked = useExportsBlocked()
const today = useClinicToday()
const { planWord } = useClinicType()
const { formatShortDate } = useDates()
const logAccess = useAccessLog()
const { preference: language } = useLang()
const { showToast } = useToast()

type Tab = 'queue' | 'late' | 'snoozed' | 'dismissed'
// The tab is in the address (?tab=late-plans, ?tab=snoozed...), so the Panel's
// "N care plans late" and the old /care-plan-alerts land on the right one.
const TAB_QUERY: Record<Tab, string | undefined> = { queue: undefined, late: 'late-plans', snoozed: 'snoozed', dismissed: 'dismissed' }
function tabFromQuery(q: unknown): Tab {
  return (Object.keys(TAB_QUERY) as Tab[]).find((k) => TAB_QUERY[k] !== undefined && TAB_QUERY[k] === q) ?? 'queue'
}
const route = useRoute()
const router = useRouter()
const tab = ref<Tab>(tabFromQuery(route.query.tab))
watch(() => route.query.tab, (q) => {
  tab.value = tabFromQuery(q)
})
watch(tab, (next) => {
  if ((route.query.tab ?? undefined) !== TAB_QUERY[next]) router.replace({ query: { ...route.query, tab: TAB_QUERY[next] } })
})
// How many plans are late, for the tab; the list itself loads in its tab.
const lateCount = ref<number | null>(null)
async function loadLateCount() {
  const { count } = await supabase.from('care_plan_continuity_alerts').select('patient_id', { count: 'exact', head: true })
  lateCount.value = count ?? 0
}
const ready = ref(false)

const recalls = ref<Recall[]>([])
const parked = ref<Parked[]>([])
const parkedCounts = ref<{ snoozed: number | null; dismissed: number | null }>({ snoozed: null, dismissed: null })
const teamMembers = ref<TeamMember[]>([])
const lastActionByPatient = ref<Record<string, ContactLogRow>>({})
const actionCountByPatient = ref<Record<string, number>>({})
const hasPhoneByPatient = ref<Record<string, boolean>>({})
const balanceByPatient = ref<Record<string, number>>({})
const onPlan = ref<Set<string>>(new Set())
const loading = ref(true)
// A failed read is said, with a way to try again; it used to fall through to
// "Nobody matches these filters", which reads as an empty queue.
const loadError = ref(false)
// Contact history, phones, balances and care plans arrive after the rows: the
// cells that read them show a skeleton meanwhile rather than "Not contacted
// yet" or "—", which would be wrong for a second.
const contextPending = ref(false)

// --- Filters: two dropdowns in the bar, the rest behind the funnel -----------
const search = ref('')
const practitionerFilter = ref('')
// 'mine' | 'unassigned' | '' (everyone) | a team member's id. Starts empty and
// is settled once on mount (initialAssigneeFilter), before the first load.
const assigneeFilter = ref('')
const minWeeksOverdue = ref(3)
const WEEK_OPTIONS = [1, 2, 3, 4, 6, 8, 12]
const notContactedOnly = ref(false)
const moreFiltersOpen = ref(false)
// Alternative to minWeeksOverdue: "last seen on/after this date". Takes over
// the overdue threshold when set; combining the two has no coherent meaning.
const dateFrom = ref('')
const balanceFilter = ref<'any' | 'credit' | 'debit'>('any')
const tagFilter = ref('')
// Practitioner is in the bar on Snoozed and Dismissed, under the funnel on
// the queue (where the bar has the overdue and assignee dropdowns).
const extraFilterCount = computed(() => [practitionerFilter.value, notContactedOnly.value, dateFrom.value, balanceFilter.value !== 'any', tagFilter.value].filter(Boolean).length)
function clearExtraFilters() {
  practitionerFilter.value = ''
  notContactedOnly.value = false
  dateFrom.value = ''
  balanceFilter.value = 'any'
  tagFilter.value = ''
}

// --- Paging. No exact total for the queue, deliberately: recall_candidates
// joins through per-row RLS helpers, and a second full evaluation to count it
// pushed real accounts past Postgres's statement timeout. pageSize+1 rows
// answers "is there more" for the cost of the page itself.
const PAGE_SIZE = 50
const page = ref(1)
const hasNextPage = ref(false)
const maxKnownPage = ref(1)
const visiblePages = computed(() => Array.from({ length: Math.min(maxKnownPage.value, 10) }, (_, i) => i + 1))
// Tag substring matching and "not contacted" depend on data one PostgREST
// predicate cannot express, so with either on, every matching row is loaded
// and filtered here -- correctness over speed for two rarely-used filters.
const isPaginated = computed(() => !tagFilter.value && !notContactedOnly.value)
// Which of the two the rows on screen were fetched as. What is fetched depends
// only on that, not on the tag typed: see onClientFilterChange.
let loadedPaginated = true

// Every column but balance_cents: Postgres drops the balances join when
// nothing reads it (11.7ms against 363ms on a real account). Balances for the
// rows on screen are fetched by id instead.
const RECALL_COLUMNS =
  'patient_id, account_id, first_name, last_name, email, tags, recall_priority, default_practitioner_id, last_appointment_at, days_since_last_appointment, preferred_language, clinic_id, last_no_show_at, assigned_to, first_visit_deferred_at'

// The list follows the clinic chosen in the sidebar. Patients from before
// clinics were assigned carry none, and belong to every clinic's list.
function scopeToClinic<Q extends { or: (f: string) => Q }>(query: Q): Q {
  return store.currentClinicId && store.clinics.length > 1 ? query.or(`clinic_id.eq.${store.currentClinicId},clinic_id.is.null`) : query
}
// Accent-folded words, matched against the views' search_name: first name,
// surnames and preferred name, as every patient search matches them.
function searchTokens() {
  return searchNameWords(search.value)
}

function buildQueueQuery() {
  let query = (
    balanceFilter.value !== 'any'
      ? supabase.from('recall_candidates').select(`${RECALL_COLUMNS}, balance_cents`)
      : supabase.from('recall_candidates').select(RECALL_COLUMNS)
  ) as any
  for (const token of searchTokens()) query = query.ilike('search_name', `%${token}%`)
  query = scopeToClinic(query)
  if (practitionerFilter.value) query = query.eq('default_practitioner_id', practitionerFilter.value)
  const assignee = assigneeFilter.value === 'mine' ? (store.teamMember?.id ?? null) : assigneeFilter.value
  if (assigneeFilter.value === 'unassigned' || (assigneeFilter.value === 'mine' && !assignee)) query = query.is('assigned_to', null)
  else if (assignee) query = query.eq('assigned_to', assignee)
  if (dateFrom.value) query = query.gte('last_appointment_at', `${dateFrom.value}T00:00:00`)
  else query = query.gte('days_since_last_appointment', minWeeksOverdue.value * 7)
  if (balanceFilter.value === 'credit') query = query.gt('balance_cents', 0)
  if (balanceFilter.value === 'debit') query = query.lt('balance_cents', 0)
  return query.order('recall_priority', { ascending: false, nullsFirst: false }).order('days_since_last_appointment', { ascending: false })
}

function buildParkedQuery(kind: 'snoozed' | 'dismissed') {
  let query = supabase
    .from('recall_parked')
    .select('patient_id, account_id, clinic_id, first_name, last_name, default_practitioner_id, last_appointment_at, days_since_last_appointment, recall_snoozed_until, recall_dismissed_at, parked_as')
    .eq('parked_as', kind) as any
  for (const token of searchTokens()) query = query.ilike('search_name', `%${token}%`)
  query = scopeToClinic(query)
  if (practitionerFilter.value) query = query.eq('default_practitioner_id', practitionerFilter.value)
  return kind === 'snoozed' ? query.order('recall_snoozed_until', { ascending: true }) : query.order('recall_dismissed_at', { ascending: false, nullsFirst: false })
}

async function loadParkedCounts() {
  const count = async (kind: 'snoozed' | 'dismissed') => {
    let q = supabase.from('recall_parked').select('patient_id', { count: 'exact', head: true }).eq('parked_as', kind) as any
    q = scopeToClinic(q)
    const { count: n } = await q
    return n ?? 0
  }
  const [snoozed, dismissed] = await Promise.all([count('snoozed'), count('dismissed')])
  parkedCounts.value = { snoozed, dismissed }
}

let loadToken = 0
async function load() {
  const token = ++loadToken
  loading.value = true
  // Its own component loads it.
  if (tab.value === 'late') {
    loading.value = false
    return
  }
  if (tab.value === 'queue') {
    let query = buildQueueQuery()
    loadedPaginated = isPaginated.value
    if (isPaginated.value) {
      const from = (page.value - 1) * PAGE_SIZE
      query = query.range(from, from + PAGE_SIZE)
    }
    const { data, error } = await query
    if (token !== loadToken) return
    if (error) console.error('[recalls] load error', error)
    loadError.value = !!error
    const rows = (data ?? []) as Recall[]
    if (isPaginated.value) {
      hasNextPage.value = rows.length > PAGE_SIZE
      recalls.value = rows.slice(0, PAGE_SIZE)
      maxKnownPage.value = Math.max(maxKnownPage.value, hasNextPage.value ? page.value + 1 : page.value)
    } else {
      hasNextPage.value = false
      recalls.value = rows
    }
    const context = loadContactContext(recalls.value.map((r) => r.patient_id!).filter(Boolean), token)
    // The rows are on screen as soon as they arrive, and the contact context
    // fills its cells after. Not with "not contacted" on, though: that filter
    // reads the context, so the rows would show and then half of them vanish.
    if (!notContactedOnly.value) loading.value = false
    await context
  } else {
    const { data, error } = await buildParkedQuery(tab.value).range(0, 499)
    if (token !== loadToken) return
    if (error) console.error('[recalls] parked load error', error)
    loadError.value = !!error
    parked.value = (data ?? []) as Parked[]
    hasNextPage.value = false
    if (tab.value === 'dismissed') await loadStopReasonsFor(parked.value.map((p) => p.patient_id!), token)
  }
  if (token !== loadToken) return
  loading.value = false
}

// Contact history, phone on file, balances and care plans for the rows on
// screen -- a bounded page, or the full fallback set.
async function loadContactContext(ids: string[], token: number) {
  if (ids.length === 0) {
    lastActionByPatient.value = {}
    actionCountByPatient.value = {}
    hasPhoneByPatient.value = {}
    balanceByPatient.value = {}
    onPlan.value = new Set()
    contextPending.value = false
    return
  }
  contextPending.value = true
  const [logs, phones, balances, plans] = await Promise.all([
    fetchByIds(ids, (chunk) => supabase.from('contact_log').select('patient_id, action, created_at, created_by, note').in('patient_id', chunk).order('created_at', { ascending: false })),
    fetchByIds(ids, (chunk) => supabase.from('patients').select('id, has_phone').in('id', chunk)),
    fetchBalances(ids),
    fetchByIds(ids, (chunk) => supabase.from('care_plan_continuity_alerts').select('patient_id').in('patient_id', chunk)),
  ])
  if (token !== loadToken) return
  const last: Record<string, ContactLogRow> = {}
  const counts: Record<string, number> = {}
  for (const row of logs as ContactLogRow[]) {
    if (!last[row.patient_id]) last[row.patient_id] = row
    counts[row.patient_id] = (counts[row.patient_id] ?? 0) + 1
  }
  lastActionByPatient.value = last
  actionCountByPatient.value = counts
  const phoneMap: Record<string, boolean> = {}
  for (const p of phones) phoneMap[p.id] = p.has_phone
  hasPhoneByPatient.value = phoneMap
  balanceByPatient.value = balances
  onPlan.value = new Set(plans.map((p) => p.patient_id!).filter(Boolean))
  contextPending.value = false
}

async function fetchBalances(ids: string[]): Promise<Record<string, number>> {
  const rows = await fetchByIds(ids, (chunk) => supabase.from('patient_live_balances').select('patient_id, balance_cents').in('patient_id', chunk))
  const out: Record<string, number> = {}
  for (const b of rows) out[b.patient_id!] = b.balance_cents ?? 0
  return out
}

const teamDirectory = useTeamDirectory()
async function loadTeamMembers() {
  // A failed read left the list empty before; it still does.
  await teamDirectory.ensureLoaded().catch(() => {})
  teamMembers.value = teamDirectory.all.value
}
// Who a recall can be given to: a former colleague still names old contact
// log entries, but is offered nowhere.
const assignableMembers = computed(() => teamMembers.value.filter((m) => !m.deleted_at))

// "Mine" when the person has recalls of their own, else everyone. The
// sidebar's badge request already counted them (get_nav_badges'
// recalls_mine, the same 3-week threshold the list opens with), so this
// waits for that answer rather than running the view a second time. The
// sidebar asks on its first mount for anyone who may open this page, so the
// answer comes, as slowly as the view does; the limit is for a request that
// fails, when the list opens on everyone.
async function initialAssigneeFilter() {
  if (!store.teamMember) return ''
  const mine = await waitForRecallsMine(10_000)
  return mine && mine > 0 ? 'mine' : ''
}

function resetView() {
  maxKnownPage.value = 1
  page.value = 1
  selectedIds.value = new Set()
  openMenu.value = null
}
// A filter or a tab: the list, and nothing else. The parked counts and the
// sidebar badge depend on the clinic alone, so reloading them per filter was
// two exact counts and a badge refresh for numbers that could not move.
function reloadList() {
  resetView()
  load()
}
const { refresh: refreshNavBadges, recallsMine } = useNavBadges()
function waitForRecallsMine(ms: number): Promise<number | null> {
  if (recallsMine.value !== null) return Promise.resolve(recallsMine.value)
  return new Promise((resolve) => {
    const stop = watch(recallsMine, (v) => {
      if (v === null) return
      clearTimeout(timer)
      stop()
      resolve(v)
    })
    const timer = setTimeout(() => {
      stop()
      resolve(null)
    }, ms)
  })
}
// After snoozing, dismissing or restoring someone, which moves every count.
function refreshAll() {
  refreshNavBadges(['recalls'])
  reloadList()
  loadParkedCounts()
}

// Synchronous, so the first setting (below) can be told apart from a choice.
let settlingAssigneeFilter = false
watch(assigneeFilter, () => {
  if (!settlingAssigneeFilter) reloadList()
}, { flush: 'sync' })
onMounted(async () => {
  const [, filter] = await Promise.all([loadTeamMembers(), initialAssigneeFilter(), loadParkedCounts(), loadLateCount()])
  settlingAssigneeFilter = true
  assigneeFilter.value = filter
  settlingAssigneeFilter = false
  await load()
  ready.value = true
})
function goToPage(p: number) {
  page.value = Math.max(1, p)
  load()
}
let searchDebounce: ReturnType<typeof setTimeout> | undefined
watch(search, () => {
  clearTimeout(searchDebounce)
  searchDebounce = setTimeout(reloadList, 300)
})
watch([practitionerFilter, dateFrom, minWeeksOverdue, balanceFilter, tab], reloadList)
// The sidebar recounts its own badge on a clinic switch.
watch(() => store.currentClinicId, () => {
  reloadList()
  loadParkedCounts()
})
// Tag and "not contacted" are applied in `filtered`, over rows that do not
// depend on them -- only on whether they are fetched a page at a time or all
// at once. So a fetch only when that flips (the first letter of a tag, the
// last one deleted); each keystroke in between reloaded the full set.
function onClientFilterChange() {
  if (tab.value === 'queue' && isPaginated.value !== loadedPaginated) {
    reloadList()
    return
  }
  selectedIds.value = new Set()
  openMenu.value = null
}
let tagDebounce: ReturnType<typeof setTimeout> | undefined
watch(tagFilter, () => {
  clearTimeout(tagDebounce)
  tagDebounce = setTimeout(onClientFilterChange, 300)
})
watch(notContactedOnly, onClientFilterChange)

const filtered = computed(() =>
  recalls.value.filter((r) => {
    if (tagFilter.value && !(r.tags ?? []).some((tag) => tag.toLowerCase().includes(tagFilter.value.toLowerCase()))) return false
    if (notContactedOnly.value && lastActionByPatient.value[r.patient_id!]) return false
    return true
  }),
)

// --- How a row reads --------------------------------------------------------
function practitionerName(id: string | null) {
  return teamMembers.value.find((m) => m.id === id)?.full_name ?? t('Unassigned', 'Sin asignar')
}
function assigneeName(id: string | null) {
  return id ? (teamMembers.value.find((m) => m.id === id)?.full_name ?? t('Unassigned', 'Sin asignar')) : t('Unassigned', 'Sin asignar')
}
function initials(r: { first_name: string | null; last_name: string | null }) {
  return ((r.first_name?.[0] ?? '') + (r.last_name?.[0] ?? '')).toUpperCase() || '?'
}
function fullName(r: { first_name: string | null; last_name: string | null }) {
  return fullNameOf(r)
}
function longDate(iso: string | null) {
  if (!iso) return t('N/A', 'N/D')
  return new Date(iso).toLocaleDateString(uiLocaleTag(language.value), { day: 'numeric', month: 'short', year: 'numeric' })
}
function weeksOf(days: number | null) {
  return Math.floor((days ?? 0) / 7)
}
function overdueLabel(days: number | null) {
  const w = weeksOf(days)
  return w === 1 ? t('1 week overdue', '1 semana de retraso') : t(`${w} weeks overdue`, `${w} semanas de retraso`)
}
// A no-show since the last attended visit: said, because the overdue clock
// no longer counts it.
function noShowNote(r: Recall) {
  if (!r.last_no_show_at || !r.last_appointment_at || r.last_no_show_at <= r.last_appointment_at) return null
  return t(`Didn't come on ${formatShortDate(r.last_no_show_at)}`, `No vino el ${formatShortDate(r.last_no_show_at)}`)
}
// Only money keeps colour: a debt soft red, credit soft green, zero nothing.
function balanceText(patientId: string) {
  const c = balanceByPatient.value[patientId] ?? 0
  if (c < 0) return { text: t(`Owes ${formatMoney(-c)}`, `Debe ${formatMoney(-c)}`), cls: 'bg-danger-bg font-medium text-danger-text' }
  if (c > 0) return { text: t(`${formatMoney(c)} in credit`, `${formatMoney(c)} a favor`), cls: 'bg-success-bg text-success-text' }
  return null
}
// The grey line under a name: practitioner, priority, care plan, tags -- as
// words, not pills.
type SubPart = { kind: 'text' | 'priority' | 'plan'; text: string; cy?: string }
function subParts(r: Recall): SubPart[] {
  const parts: SubPart[] = []
  if (r.default_practitioner_id) parts.push({ kind: 'text', text: practitionerName(r.default_practitioner_id), cy: 'recall-practitioner' })
  if (r.recall_priority) parts.push({ kind: 'priority', text: t('Priority', 'Prioridad'), cy: 'recall-priority' })
  if (onPlan.value.has(r.patient_id!)) parts.push({ kind: 'plan', text: planWord.value })
  for (const tag of r.tags ?? []) parts.push({ kind: 'text', text: tag })
  return parts
}
const ACTION_LABELS: Record<string, [string, string]> = {
  sent_whatsapp: ['WhatsApp sent', 'WhatsApp enviado'],
  called_no_answer: ['Called, no answer', 'Llamada, sin respuesta'],
  called_left_message: ['Left a message', 'Dejé un mensaje'],
  booked: ['Booked', 'Reservó cita'],
  other: ['Contacted', 'Contactado'],
}
function hasPhone(patientId: string) {
  return hasPhoneByPatient.value[patientId] ?? false
}
function lastContact(r: Recall): { text: string; sub: string | null; tone: 'done' | 'none' | 'warn' } {
  const entry = lastActionByPatient.value[r.patient_id!]
  if (entry) {
    const pair = ACTION_LABELS[entry.action]
    const who = entry.created_by ? teamMembers.value.find((m) => m.id === entry.created_by)?.full_name?.split(/\s+/)[0] : entry.note?.startsWith('Automation') ? t('automatic', 'automático') : null
    return { text: pair ? t(pair[0], pair[1]) : entry.action, sub: [formatShortDate(entry.created_at), who].filter(Boolean).join(' · '), tone: 'done' }
  }
  if (!hasPhone(r.patient_id!) && !r.email) return { text: t('No phone or email', 'Sin teléfono ni correo'), sub: null, tone: 'warn' }
  return { text: t('Not contacted yet', 'Aún sin contacto'), sub: null, tone: 'none' }
}

// --- Row actions ----------------------------------------------------------------
const openMenu = ref<{ id: string; kind: 'log' | 'more' } | null>(null)
function toggleMenu(id: string, kind: 'log' | 'more') {
  openMenu.value = openMenu.value?.id === id && openMenu.value.kind === kind ? null : { id, kind }
}
function onDocumentClick(e: MouseEvent) {
  if (openMenu.value && !(e.target as HTMLElement).closest('[data-row-menu]')) openMenu.value = null
}
onMounted(() => document.addEventListener('click', onDocumentClick))
onUnmounted(() => document.removeEventListener('click', onDocumentClick))

async function refreshLastAction(patientId: string) {
  const { data } = await supabase.from('contact_log').select('patient_id, action, created_at, created_by, note').eq('patient_id', patientId).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (data) {
    lastActionByPatient.value = { ...lastActionByPatient.value, [patientId]: data as ContactLogRow }
    actionCountByPatient.value = { ...actionCountByPatient.value, [patientId]: (actionCountByPatient.value[patientId] ?? 0) + 1 }
  }
}

// After a call that got nobody, the next step is offered, not forced: try
// again in a couple of days (a snooze), or leave them where they are.
const followUp = ref<{ patientId: string; name: string; action: string } | null>(null)
let followUpTimer: ReturnType<typeof setTimeout> | undefined
async function logCall(r: Recall, action: 'called_no_answer' | 'called_left_message' | 'booked') {
  openMenu.value = null
  const { error } = await supabase.from('contact_log').insert({ account_id: store.accountId!, patient_id: r.patient_id!, action, created_by: store.teamMember?.id ?? null })
  if (error) {
    showToast(error.message, 'error')
    return
  }
  await refreshLastAction(r.patient_id!)
  if (action === 'booked') {
    showToast(t('Logged as booked. Book the slot in the calendar if it is not there yet.', 'Registrado como reservado. Si aún no está en el calendario, resérvala allí.'))
    return
  }
  clearTimeout(followUpTimer)
  followUp.value = { patientId: r.patient_id!, name: fullName(r), action }
  followUpTimer = setTimeout(() => (followUp.value = null), 15000)
}

async function togglePriority(r: Recall) {
  openMenu.value = null
  const next = !r.recall_priority
  await supabase.from('patients').update({ recall_priority: next }).eq('id', r.patient_id!)
  r.recall_priority = next
}

// --- Snooze ------------------------------------------------------------------------
function isoDateIn(days: number) {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const SNOOZE_SPANS = computed(() => [
  { days: 7, label: t('1 week', '1 semana') },
  { days: 14, label: t('2 weeks', '2 semanas') },
  { days: 30, label: t('1 month', '1 mes') },
  { days: 91, label: t('3 months', '3 meses') },
])
const snoozeFor = ref<{ ids: string[]; name: string } | null>(null)
const snoozeUntil = ref('')
const snoozing = ref(false)
function openSnooze(ids: string[], name: string) {
  openMenu.value = null
  snoozeFor.value = { ids, name }
  snoozeUntil.value = isoDateIn(14)
}
async function snooze(ids: string[], until: string) {
  snoozing.value = true
  try {
    // fetchByIds: a bulk snooze can be hundreds of ids, past one URL.
    await fetchByIds(ids, (chunk) => supabase.from('patients').update({ recall_snoozed_until: until }).in('id', chunk).select('id'))
  } catch (e: any) {
    showToast(e?.message ?? String(e), 'error')
    return false
  } finally {
    snoozing.value = false
  }
  showToast(t(`Snoozed until ${formatShortDate(until)}`, `Pospuesto hasta el ${formatShortDate(until)}`))
  refreshAll()
  return true
}
async function confirmSnooze() {
  if (!snoozeFor.value || !snoozeUntil.value) return
  if (await snooze(snoozeFor.value.ids, snoozeUntil.value)) snoozeFor.value = null
}
async function followUpSnooze(days: number) {
  if (!followUp.value) return
  const id = followUp.value.patientId
  followUp.value = null
  await snooze([id], isoDateIn(days))
}

// --- Dismiss / restore / reactivate --------------------------------------------
const dismissFor = ref<{ ids: string[]; name: string } | null>(null)
const dismissing = ref(false)
function openDismiss(ids: string[], name: string) {
  openMenu.value = null
  dismissFor.value = { ids, name }
  dismissReasonId.value = ''
  dismissNote.value = ''
  if (!stopReasonsLoaded.value) loadStopReasons()
}
async function confirmDismiss() {
  if (!dismissFor.value) return
  dismissing.value = true
  try {
    await fetchByIds(dismissFor.value.ids, (chunk) =>
      supabase.from('patients').update({ recall_status: 'dismissed', recall_dismissed_at: new Date().toISOString() }).in('id', chunk).select('id'),
    )
  } catch (e: any) {
    showToast(e?.message ?? String(e), 'error')
    return
  } finally {
    dismissing.value = false
  }
  // The reason, when one was given, after the dismissal: a reason that fails
  // to save does not undo it, and says so.
  if (dismissReasonId.value) {
    const { error } = await supabase.rpc('record_care_stop', { p_patient_ids: dismissFor.value.ids, p_reason_id: dismissReasonId.value, p_note: dismissNote.value })
    if (error) showToast(t(`Dismissed, but the reason was not saved: ${error.message}`, `Descartado, pero el motivo no se ha guardado: ${error.message}`), 'error')
  }
  dismissFor.value = null
  showToast(t('Dismissed from recalls.', 'Descartado de recordatorios.'))
  refreshAll()
}

// --- Reasons for stopping care (Settings > Recalls) ------------------------------
// Optional on Descartar; shown, set and changed on the Dismissed tab. Snooze
// is "not now", not a reason, so it asks for none.
const { reasons: stopReasons, loaded: stopReasonsLoaded, load: loadStopReasons, nameOf: stopReasonName, fetchCurrent: fetchCurrentStops } = useCareStopReasons()
const dismissReasonId = ref('')
const dismissNote = ref('')
const stopByPatient = ref<Record<string, CareStop>>({})
const stopFor = ref<Parked | null>(null)
async function loadStopReasonsFor(ids: string[], token: number) {
  const [stops] = await Promise.all([fetchCurrentStops(ids), stopReasonsLoaded.value ? null : loadStopReasons()])
  if (token === loadToken) stopByPatient.value = stops
}
async function onStopSaved() {
  stopFor.value = null
  await loadStopReasonsFor(parked.value.map((p) => p.patient_id!), loadToken)
}
async function restore(p: Parked) {
  const values = p.parked_as === 'dismissed' ? { recall_status: 'active', recall_dismissed_at: null } : { recall_snoozed_until: null }
  const { error } = await supabase.from('patients').update(values).eq('id', p.patient_id!)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  showToast(p.parked_as === 'dismissed' ? t('Back in recalls.', 'De vuelta en recordatorios.') : t('Back in the list.', 'De vuelta en la lista.'))
  refreshAll()
}

// --- WhatsApp ----------------------------------------------------------------------
const sendingTo = ref<Recall | null>(null)
function onSent() {
  if (sendingTo.value) refreshLastAction(sendingTo.value.patient_id!)
  sendingTo.value = null
}
const historyFor = ref<Recall | null>(null)

// --- Selection (applies to the current view) -----------------------------------
const selectedIds = ref<Set<string>>(new Set())
const selectedRecalls = computed(() => filtered.value.filter((r) => selectedIds.value.has(r.patient_id!)))
const allVisibleSelected = computed(() => filtered.value.length > 0 && filtered.value.every((r) => selectedIds.value.has(r.patient_id!)))
// Nobody without a phone is sent a WhatsApp: the bulk send says how many it
// skips instead of failing on them one by one.
const reachableSelected = computed(() => selectedRecalls.value.filter((r) => hasPhone(r.patient_id!)))
const unreachableCount = computed(() => selectedRecalls.value.length - reachableSelected.value.length)
function toggleSelectAll() {
  const next = new Set(selectedIds.value)
  if (allVisibleSelected.value) for (const r of filtered.value) next.delete(r.patient_id!)
  else for (const r of filtered.value) next.add(r.patient_id!)
  selectedIds.value = next
}
function toggleSelect(id: string) {
  const next = new Set(selectedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selectedIds.value = next
}
const bulkWhatsAppOpen = ref(false)
function onBulkSent() {
  for (const r of reachableSelected.value) refreshLastAction(r.patient_id!)
}
function closeBulkWhatsApp() {
  bulkWhatsAppOpen.value = false
  selectedIds.value = new Set()
}
const assignMenuOpen = ref(false)
async function bulkAssignPractitioner(teamMemberId: string) {
  const ids = selectedRecalls.value.map((r) => r.patient_id!)
  if (ids.length === 0) return
  await fetchByIds(ids, (chunk) => supabase.from('patients').update({ default_practitioner_id: teamMemberId }).in('id', chunk).select('id'))
  for (const r of recalls.value) if (ids.includes(r.patient_id!)) r.default_practitioner_id = teamMemberId
  assignMenuOpen.value = false
  selectedIds.value = new Set()
}
// --- Who follows them up ---------------------------------------------------------
// Through the server, which tells the colleague (staffPush recall_assignments).
// A row the filter no longer matches leaves the list there and then.
const assigning = ref(false)
const assignToMenuOpen = ref(false)
function matchesAssigneeFilter(assignedTo: string | null) {
  if (assigneeFilter.value === 'unassigned') return assignedTo === null
  if (assigneeFilter.value === 'mine') return assignedTo !== null && assignedTo === store.teamMember?.id
  return !assigneeFilter.value || assignedTo === assigneeFilter.value
}
async function assignRecalls(ids: string[], teamMemberId: string | null) {
  if (ids.length === 0) return false
  assigning.value = true
  try {
    await $fetch('/api/recalls/assign', { method: 'POST', body: { patientIds: ids, teamMemberId } })
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? e?.message ?? String(e), 'error')
    return false
  } finally {
    assigning.value = false
  }
  const set = new Set(ids)
  for (const r of recalls.value) if (set.has(r.patient_id!)) r.assigned_to = teamMemberId
  recalls.value = recalls.value.filter((r) => !set.has(r.patient_id!) || matchesAssigneeFilter(r.assigned_to))
  refreshNavBadges(['recalls'])
  if (ids.length > 1) {
    showToast(teamMemberId ? t(`${ids.length} assigned to ${assigneeName(teamMemberId)}`, `${ids.length} asignados a ${assigneeName(teamMemberId)}`) : t(`${ids.length} left unassigned`, `${ids.length} sin asignar`))
    assignToMenuOpen.value = false
    selectedIds.value = new Set()
  }
  return true
}
async function onRowAssign(r: Recall, e: Event) {
  const select = e.target as HTMLSelectElement
  // Not saved: the picker goes back to who it was.
  if (!(await assignRecalls([r.patient_id!], select.value || null))) select.value = r.assigned_to ?? ''
}

const selectionName = computed(() => (selectedRecalls.value.length === 1 ? fullName(selectedRecalls.value[0]) : t(`${selectedRecalls.value.length} patients`, `${selectedRecalls.value.length} pacientes`)))

// --- Export ----------------------------------------------------------------------
function csvEscape(v: string) {
  return /[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}
const exporting = ref(false)
async function exportCsv() {
  exporting.value = true
  const all = await fetchAllRows<Recall>((from, to) => buildQueueQuery().range(from, to))
  const matched = all.filter((r) => {
    if (tagFilter.value && !(r.tags ?? []).some((tag) => tag.toLowerCase().includes(tagFilter.value.toLowerCase()))) return false
    if (notContactedOnly.value && lastActionByPatient.value[r.patient_id!]) return false
    return true
  })
  const balances = await fetchBalances(matched.map((r) => r.patient_id!).filter(Boolean))
  const header = [t('Patient', 'Paciente'), t('Last visit', 'Última visita'), t('Days overdue', 'Días de retraso'), t('Practitioner', 'Profesional'), t('Assigned to', 'Asignado a'), t('Balance', 'Saldo'), t('Last contact', 'Último contacto')]
  const rows = matched.map((r) => [fullName(r), longDate(r.last_appointment_at), String(r.days_since_last_appointment ?? ''), practitionerName(r.default_practitioner_id), assigneeName(r.assigned_to), formatMoney(balances[r.patient_id!] ?? 0), lastContact(r).text])
  const csv = [header, ...rows].map((cols) => cols.map(csvEscape).join(',')).join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `recordatorios-${today.value}.csv`
  a.click()
  URL.revokeObjectURL(url)
  logAccess('export', null, { export: 'recalls', rows: rows.length })
  exporting.value = false
}

const tabs = computed(() => [
  { key: 'queue' as const, label: t('To contact', 'Por contactar'), count: null },
  { key: 'late' as const, label: t('Care plans late', 'Planes con retraso'), count: lateCount.value },
  { key: 'snoozed' as const, label: t('Snoozed', 'Pospuestos'), count: parkedCounts.value.snoozed },
  { key: 'dismissed' as const, label: t('Dismissed', 'Descartados'), count: parkedCounts.value.dismissed },
])

// Dropdown filters: text and a chevron, no border; grey fill only when not
// at their usual value.
function dropClass(offDefault: boolean) {
  return [
    'h-8 cursor-pointer appearance-none rounded-ctl pl-2.5 pr-7 [field-sizing:content] text-[13px] outline-none focus-visible:shadow-focus touch:h-11',
    offDefault ? 'bg-surface-subtle font-medium text-ink-900' : 'bg-transparent text-ink-700 hover:bg-surface-subtle',
  ]
}
const ICON_BTN = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus disabled:cursor-not-allowed disabled:text-ink-faint3 disabled:hover:bg-transparent touch:h-11 touch:w-11'
const MENU_ITEM = 'min-h-9 touch:min-h-11 rounded-ctlSm px-2.5 text-left text-[13.5px] text-ink-900 hover:bg-surface-subtle'
const LINK_BTN = 'h-9 touch:h-11 rounded-ctl px-2.5 text-[13px] text-ink-700 hover:bg-surface-subtle hover:text-ink-900'
// The queue's columns, from xl. Below that the row stacks: eight columns
// beside a 236px sidebar left the patient's name ~30px at 1024 and wrapped
// the overdue chip into two lines even at 1440. The practitioner now sits
// under the name, as it already did on the Snoozed and Dismissed tabs.
const QUEUE_COLUMNS = 'xl:grid-cols-[36px_minmax(0,2fr)_140px_144px_104px_minmax(0,1.4fr)_224px]'
</script>

<template>
  <div class="flex h-full flex-col" data-cy="recalls-page" :data-ready="ready ? 'true' : 'false'">
    <UiPageHeader :title="t('Recalls', 'Recuperaciones')" />

    <div class="flex-1 overflow-y-auto bg-surface px-4 pb-24 pt-5 sm:px-10 sm:pt-7">
      <!-- Tabs, an ink underline; the page's one action at the end of the row. -->
      <div class="flex items-center gap-2 border-b border-line">
        <div role="tablist" class="flex min-w-0 flex-1 gap-5 overflow-x-auto sm:gap-[22px]">
          <button
            v-for="tb in tabs"
            :key="tb.key"
            type="button"
            role="tab"
            :aria-selected="tab === tb.key"
            :data-cy="`recalls-tab-${tb.key}`"
            class="-mb-px flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-0.5 text-[13.5px] touch:h-11"
            :class="tab === tb.key ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
            @click="tab = tb.key"
          >
            {{ tb.label }}
            <span v-if="tb.count !== null" class="text-[12px] font-normal tabular-nums text-ink-muted">{{ tb.count }}</span>
          </button>
        </div>
        <button
          v-if="tab === 'queue'"
          type="button"
          data-cy="recalls-export"
          :class="ICON_BTN"
          :disabled="exporting || exportsBlocked"
          :aria-label="t('Export CSV', 'Exportar CSV')"
          :data-tip="exporting ? t('Exporting…', 'Exportando…') : t('Export CSV', 'Exportar CSV')"
          @click="exportCsv"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" class="h-4 w-4"><path d="M8 10V2.25M4.75 5.25L8 2.25l3.25 3" /><path d="M2.75 10.5v1.75a1.5 1.5 0 0 0 1.5 1.5h7.5a1.5 1.5 0 0 0 1.5-1.5V10.5" /></svg>
        </button>
        <ExportTrialTip v-if="tab === 'queue'" />
      </div>

      <RecallsLatePlans v-if="tab === 'late'" class="mt-5" @count="lateCount = $event" />

      <template v-else>
        <!-- Filters: search, at most two dropdowns, the rest under the funnel -->
        <div class="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <label class="flex h-[34px] w-full items-center gap-2 rounded-ctl border border-line-control bg-surface px-3 focus-within:border-ink-500 focus-within:shadow-focus touch:h-11 sm:w-60">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" class="shrink-0 text-ink-faint" aria-hidden="true"><circle cx="6" cy="6" r="4.2" /><path d="M9.2 9.2L12 12" /></svg>
            <input v-model="search" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" data-cy="recalls-search" :aria-label="t('Search patient', 'Buscar paciente')" :placeholder="t('Search patient', 'Buscar paciente')" class="min-w-0 flex-1 bg-transparent text-[13px] text-ink-900 outline-none placeholder:text-ink-faint" />
          </label>
          <div class="flex flex-wrap items-center gap-0.5">
            <template v-if="tab === 'queue'">
              <span class="relative inline-flex">
                <select v-model.number="minWeeksOverdue" :disabled="!!dateFrom" data-cy="recalls-weeks" :aria-label="t('Overdue', 'Retraso')" :class="[dropClass(minWeeksOverdue !== 3), 'disabled:opacity-40']">
                  <option v-for="w in WEEK_OPTIONS" :key="w" :value="w">{{ w === 1 ? t('1 week or more', '1 semana o más') : t(`${w} weeks or more`, `${w} semanas o más`) }}</option>
                </select>
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-500"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /></svg>
              </span>
              <span class="relative inline-flex">
                <select v-model="assigneeFilter" data-cy="recalls-assignee-filter" :aria-label="t('Assigned to', 'Asignado a')" :class="dropClass(!!assigneeFilter)">
                  <option value="mine">{{ t('Assigned to me', 'Asignados a mí') }}</option>
                  <option value="unassigned">{{ t('Unassigned', 'Sin asignar') }}</option>
                  <option value="">{{ t("Everyone's", 'De todo el equipo') }}</option>
                  <option v-for="m in assignableMembers" :key="m.id" :value="m.id">{{ t(`Assigned to ${m.full_name}`, `Asignados a ${m.full_name}`) }}</option>
                </select>
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-500"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /></svg>
              </span>
              <button
                type="button"
                data-cy="recalls-more-filters"
                :aria-expanded="moreFiltersOpen"
                :aria-label="t('More filters', 'Más filtros')"
                :data-tip="t('More filters: practitioner, contact, balance, tag', 'Más filtros: profesional, contacto, saldo, etiqueta')"
                class="relative"
                :class="[ICON_BTN, extraFilterCount || moreFiltersOpen ? 'bg-surface-subtle text-ink-900' : '']"
                @click="moreFiltersOpen = !moreFiltersOpen"
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4"><path d="M2.5 3h11L9.2 8.2v4.3l-2.4 1V8.2z" /></svg>
                <span v-if="extraFilterCount" class="absolute right-1 top-1 text-[10px] font-semibold leading-none tabular-nums text-ink-900">{{ extraFilterCount }}</span>
              </button>
            </template>
            <span v-else class="relative inline-flex">
              <select v-model="practitionerFilter" :aria-label="t('Practitioner', 'Profesional')" :class="dropClass(!!practitionerFilter)">
                <option value="">{{ t('Any practitioner', 'Cualquier profesional') }}</option>
                <option v-for="m in teamMembers" :key="m.id" :value="m.id">{{ m.full_name }}</option>
              </select>
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-500"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /></svg>
            </span>
          </div>
          <p class="text-[12.5px] text-ink-muted xl:ml-auto">
            {{
              tab === 'queue'
                ? t('Overdue counts from the last visit they attended. Priority first, then longest overdue.', 'El retraso cuenta desde la última visita a la que vinieron. Prioridad primero, luego más retraso.')
                : tab === 'snoozed'
                  ? t('Back in the list on their own on the date shown.', 'Vuelven solos a la lista en la fecha indicada.')
                  : t('Back on their own if they attend again and lapse; or restore them now.', 'Vuelven solos si acuden otra vez y vuelve a pasar el plazo; o restáuralos ya.')
            }}
          </p>
        </div>
        <div v-if="tab === 'queue' && moreFiltersOpen" class="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3 border-t border-line pt-3" data-cy="recalls-more-panel">
          <label class="flex flex-col gap-1 text-[12px] text-ink-muted">
            {{ t('Practitioner', 'Profesional') }}
            <select v-model="practitionerFilter" class="h-9 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-900 touch:h-11">
              <option value="">{{ t('Any practitioner', 'Cualquier profesional') }}</option>
              <option v-for="m in teamMembers" :key="m.id" :value="m.id">{{ m.full_name }}</option>
            </select>
          </label>
          <label class="flex flex-col gap-1 text-[12px] text-ink-muted">
            {{ t('Balance', 'Saldo') }}
            <select v-model="balanceFilter" class="h-9 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-900 touch:h-11">
              <option value="any">{{ t('Any', 'Cualquiera') }}</option>
              <option value="debit">{{ t('Owing', 'Debe') }}</option>
              <option value="credit">{{ t('In credit', 'A favor') }}</option>
            </select>
          </label>
          <label class="flex flex-col gap-1 text-[12px] text-ink-muted">
            {{ t('Tag', 'Etiqueta') }}
            <input v-model="tagFilter" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" class="h-9 w-40 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-900 touch:h-11" />
          </label>
          <label class="flex flex-col gap-1 text-[12px] text-ink-muted">
            {{ t('Last visit since (instead of weeks)', 'Última visita desde (en vez de semanas)') }}
            <input v-model="dateFrom" type="date" class="h-9 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-900 touch:h-11" />
          </label>
          <button
            type="button"
            data-cy="recalls-not-contacted"
            :aria-pressed="notContactedOnly"
            class="h-[30px] rounded-full px-3 text-[13px] touch:h-11"
            :class="notContactedOnly ? 'bg-surface-subtle font-medium text-ink-900' : 'text-ink-700 hover:bg-surface-subtle'"
            @click="notContactedOnly = !notContactedOnly"
          >
            {{ t('Not contacted yet', 'Sin contactar') }}
          </button>
          <button v-if="extraFilterCount" type="button" :class="LINK_BTN" @click="clearExtraFilters">{{ t('Clear', 'Borrar') }}</button>
        </div>

        <!-- The list: white, hairlines, no box around it -->
        <div class="mt-4">
          <!-- Bulk bar -->
          <div v-if="tab === 'queue' && selectedIds.size > 0" class="flex flex-wrap items-center gap-2 rounded-ctl bg-surface-subtle px-3 py-2" data-cy="recalls-bulk">
            <strong class="text-[13.5px] font-medium text-ink-900">{{ t(`${selectedIds.size} selected`, `${selectedIds.size} seleccionados`) }}</strong>
            <UiBtn variant="primary" data-cy="recalls-bulk-whatsapp" :disabled="reachableSelected.length === 0" @click="bulkWhatsAppOpen = true">
              {{ t(`WhatsApp to ${reachableSelected.length}`, `WhatsApp a ${reachableSelected.length}`) }}
            </UiBtn>
            <span v-if="unreachableCount" class="text-[12.5px] text-ink-muted" data-cy="recalls-bulk-skipped">{{ t(`${unreachableCount} without a phone, skipped`, `${unreachableCount} sin teléfono, se salta`) }}</span>
            <div class="relative" data-row-menu>
              <button type="button" data-cy="recalls-bulk-assign" :disabled="assigning" :class="LINK_BTN" class="disabled:opacity-50" @click="assignToMenuOpen = !assignToMenuOpen">{{ t('Assign to…', 'Asignar a…') }}</button>
              <div v-if="assignToMenuOpen" role="menu" class="absolute left-0 top-full z-20 mt-1 flex w-52 flex-col rounded-ctl border border-line bg-surface p-1 shadow-popover" data-cy="recalls-bulk-assign-menu">
                <button type="button" role="menuitem" :class="MENU_ITEM" class="!text-ink-muted" @click="assignRecalls(selectedRecalls.map((r) => r.patient_id!), null)">{{ t('Nobody', 'Nadie') }}</button>
                <button v-for="m in assignableMembers" :key="m.id" type="button" role="menuitem" :class="MENU_ITEM" @click="assignRecalls(selectedRecalls.map((r) => r.patient_id!), m.id)">{{ m.full_name }}</button>
              </div>
            </div>
            <div class="relative" data-row-menu>
              <button type="button" :class="LINK_BTN" @click="assignMenuOpen = !assignMenuOpen">{{ t('Assign practitioner', 'Asignar profesional') }}</button>
              <div v-if="assignMenuOpen" role="menu" class="absolute left-0 top-full z-20 mt-1 flex w-52 flex-col rounded-ctl border border-line bg-surface p-1 shadow-popover">
                <button v-for="m in teamMembers" :key="m.id" type="button" role="menuitem" :class="MENU_ITEM" @click="bulkAssignPractitioner(m.id)">{{ m.full_name }}</button>
              </div>
            </div>
            <button type="button" data-cy="recalls-bulk-snooze" :class="LINK_BTN" @click="openSnooze(selectedRecalls.map((r) => r.patient_id!), selectionName)">{{ t('Snooze…', 'Posponer…') }}</button>
            <button type="button" data-cy="recalls-bulk-dismiss" :class="LINK_BTN" @click="openDismiss(selectedRecalls.map((r) => r.patient_id!), selectionName)">{{ t('Dismiss…', 'Descartar…') }}</button>
            <button type="button" class="ml-auto" :class="LINK_BTN" @click="selectedIds = new Set()">{{ t('Clear selection', 'Quitar selección') }}</button>
          </div>

          <!-- A failed read: one line, with a way to try again. -->
          <p v-if="!loading && loadError" role="alert" class="flex flex-wrap items-center gap-2 py-4 text-[13px] text-ink-900" data-cy="recalls-load-error">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="shrink-0"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
            {{ t(`Couldn't load the list. Nothing has been changed.`, 'No se ha podido cargar la lista. No se ha cambiado nada.') }}
            <button type="button" class="underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900" @click="load()">{{ t('Try again', 'Reintentar') }}</button>
          </p>

          <!-- Queue -->
          <template v-else-if="tab === 'queue'">
            <div
              v-if="loading || filtered.length > 0"
              class="hidden h-9 items-center gap-3 border-b border-line px-1 text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted xl:grid"
              :class="QUEUE_COLUMNS"
            >
              <label class="flex h-9 w-9 items-center justify-center"><input type="checkbox" :checked="allVisibleSelected" :aria-label="t('Select all', 'Seleccionar todos')" class="h-[15px] w-[15px] accent-ink-900" @change="toggleSelectAll" /></label>
              <span>{{ t('Patient', 'Paciente') }}</span><span>{{ t('Last visit', 'Última visita') }}</span><span>{{ t('Assigned to', 'Asignado a') }}</span><span class="text-right">{{ t('Balance', 'Saldo') }}</span><span>{{ t('Last contact', 'Último contacto') }}</span><span></span>
            </div>
            <div v-if="loading" class="space-y-3 py-4"><UiSkeleton v-for="i in 6" :key="i" class="h-10 rounded-ctl" /></div>
            <p v-else-if="filtered.length === 0" class="py-6 text-[13px] text-ink-muted" data-cy="recalls-empty">{{ t('Nobody matches these filters', 'Nadie coincide con estos filtros') }}</p>
            <div
              v-for="r in filtered"
              v-else
              :key="r.patient_id!"
              data-cy="recall-row"
              :data-patient-id="r.patient_id"
              class="grid grid-cols-[36px_minmax(0,1fr)] gap-x-3 gap-y-2 border-b border-line-row px-1 py-3 xl:items-center"
              :class="[QUEUE_COLUMNS, selectedIds.has(r.patient_id!) ? 'bg-surface-subtle' : '']"
            >
              <!-- Stacked below xl: everything after the checkbox is pinned to
                   the second column (col-start-2), so no line falls into the
                   checkbox's column. -->
              <label class="flex h-9 w-9 items-center justify-center touch:h-11 touch:w-11">
                <input type="checkbox" :checked="selectedIds.has(r.patient_id!)" :aria-label="t(`Select ${fullName(r)}`, `Seleccionar a ${fullName(r)}`)" class="h-[15px] w-[15px] accent-ink-900" @change="toggleSelect(r.patient_id!)" />
              </label>
              <div class="col-start-2 flex min-w-0 items-center gap-3 xl:col-start-auto">
                <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-[11.5px] font-medium text-ink-600" aria-hidden="true">{{ initials(r) }}</span>
                <div class="min-w-0">
                  <!-- Wraps rather than truncates: a cut-off surname is the one
                       thing the front desk needs to read before ringing. -->
                  <NuxtLink :to="`/patients/${r.patient_id}`" class="block break-words text-[13.5px] leading-snug text-ink-900 hover:underline"><span class="pii">{{ fullName(r) }}</span></NuxtLink>
                  <p v-if="subParts(r).length" class="mt-0.5 text-[12px] leading-snug text-ink-muted">
                    <template v-for="(part, i) in subParts(r)" :key="i">
                      <span v-if="i > 0" aria-hidden="true"> · </span>
                      <button v-if="part.kind === 'plan'" type="button" class="hover:text-ink-900 hover:underline" :data-tip="t('See care plans late', 'Ver planes con retraso')" @click="tab = 'late'">{{ part.text }}</button>
                      <span v-else :class="part.kind === 'priority' ? 'font-medium text-ink-900' : ''" :data-cy="part.cy">{{ part.text }}</span>
                    </template>
                  </p>
                </div>
              </div>
              <div class="col-start-2 flex flex-col items-start xl:col-start-auto">
                <!-- Never came: cancelled their first visit saying they would
                     book later (20261115172804), counted from when they said it. -->
                <template v-if="!r.last_appointment_at && r.first_visit_deferred_at">
                  <span class="text-[13px] text-ink-700" data-cy="recall-first-visit-deferred">{{ t('Cancelled first visit', 'Canceló su primera visita') }}</span>
                  <span class="text-[12px] text-ink-muted">{{ t(`Will book later · said on ${formatShortDate(r.first_visit_deferred_at)}`, `Reservará más adelante · lo dijo el ${formatShortDate(r.first_visit_deferred_at)}`) }}</span>
                </template>
                <span v-else class="text-[13px] tabular-nums text-ink-700">{{ longDate(r.last_appointment_at) }}</span>
                <span class="whitespace-nowrap text-[12px] text-ink-muted" data-cy="recall-overdue">{{ overdueLabel(r.days_since_last_appointment) }}</span>
                <span v-if="noShowNote(r)" class="text-[12px] text-ink-muted" data-cy="recall-no-show">{{ noShowNote(r) }}</span>
              </div>
              <label class="col-start-2 flex min-w-0 items-center gap-1.5 xl:col-start-auto">
                <span class="shrink-0 text-[12px] text-ink-muted xl:sr-only">{{ t('Assigned to', 'Asignado a') }}</span>
                <select
                  :value="r.assigned_to ?? ''"
                  :disabled="assigning"
                  data-cy="recall-assignee"
                  :aria-label="t(`Who follows up ${fullName(r)}`, `Quién hace el seguimiento de ${fullName(r)}`)"
                  class="h-8 min-w-0 max-w-full cursor-pointer appearance-none truncate rounded-ctl bg-transparent px-2 text-[13px] outline-none hover:bg-surface-subtle focus-visible:shadow-focus touch:h-11 xl:-ml-2 xl:w-full"
                  :class="r.assigned_to ? 'text-ink-900' : 'text-ink-faint'"
                  @change="onRowAssign(r, $event)"
                >
                  <option value="">{{ t('Unassigned', 'Sin asignar') }}</option>
                  <option v-for="m in assignableMembers" :key="m.id" :value="m.id">{{ m.full_name }}</option>
                </select>
              </label>
              <!-- Only money keeps colour; a zero balance is nothing at all. -->
              <div v-if="contextPending" class="col-start-2 hidden xl:col-start-auto xl:flex xl:justify-end"><UiSkeleton class="h-4 w-16 rounded" /></div>
              <div v-else class="col-start-2 xl:col-start-auto xl:text-right" :class="balanceText(r.patient_id!) ? '' : 'hidden xl:block'">
                <span v-if="balanceText(r.patient_id!)" class="inline-block whitespace-nowrap rounded-[6px] px-2 py-0.5 text-[12.5px] tabular-nums" :class="balanceText(r.patient_id!)!.cls">{{ balanceText(r.patient_id!)!.text }}</span>
              </div>
              <div class="col-start-2 min-w-0 xl:col-start-auto" data-cy="recall-last-contact">
                <UiSkeleton v-if="contextPending" class="h-4 w-28 rounded" />
                <button v-else-if="actionCountByPatient[r.patient_id!]" type="button" class="text-left text-[13px] text-ink-900 hover:underline" @click="historyFor = r">{{ lastContact(r).text }}</button>
                <span v-else class="text-[13px]" :class="lastContact(r).tone === 'warn' ? 'font-medium text-ink-900' : 'text-ink-faint'">{{ lastContact(r).text }}</span>
                <span v-if="!contextPending && lastContact(r).sub" class="block text-[12px] text-ink-muted">{{ lastContact(r).sub }}</span>
              </div>
              <!-- Row actions: icons, each named on hover -->
              <div class="relative col-start-2 -ml-2 flex items-center gap-0.5 xl:col-start-auto xl:ml-0 xl:justify-end" data-row-menu>
                <button
                  type="button"
                  data-cy="recall-whatsapp"
                  :class="ICON_BTN"
                  :disabled="!hasPhone(r.patient_id!)"
                  :aria-label="t('Send the recall on WhatsApp', 'Enviar el recordatorio por WhatsApp')"
                  :data-tip="hasPhone(r.patient_id!) ? t('Send the recall on WhatsApp', 'Enviar el recordatorio por WhatsApp') : t('No phone: add one on their chart', 'Sin teléfono: añádelo en su ficha')"
                  @click="sendingTo = r"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4"><path d="M2.5 3.5h11v7.5H6.5L3.5 13.5V11h-1z" /></svg>
                </button>
                <button
                  type="button"
                  data-cy="recall-log"
                  :class="ICON_BTN"
                  aria-haspopup="menu"
                  :aria-expanded="openMenu?.id === r.patient_id && openMenu?.kind === 'log'"
                  :aria-label="t('Log call', 'Registrar')"
                  :data-tip="t('Log a call', 'Registrar llamada')"
                  @click="toggleMenu(r.patient_id!, 'log')"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-4 w-4"><path d="M3 4.5l1.3 1.3L6.8 3.3M3 10.5l1.3 1.3 2.5-2.5M9 5h4.5M9 11h4.5" /></svg>
                </button>
                <button
                  type="button"
                  data-cy="recall-more"
                  :class="ICON_BTN"
                  :aria-label="t(`More for ${fullName(r)}`, `Más acciones para ${fullName(r)}`)"
                  :data-tip="t('Priority, snooze, dismiss', 'Prioridad, posponer, descartar')"
                  aria-haspopup="menu"
                  :aria-expanded="openMenu?.id === r.patient_id && openMenu?.kind === 'more'"
                  @click="toggleMenu(r.patient_id!, 'more')"
                >
                  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" class="h-4 w-4"><circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" /></svg>
                </button>
                <div v-if="openMenu?.id === r.patient_id && openMenu?.kind === 'log'" role="menu" class="absolute right-0 top-full z-20 mt-1 flex w-60 flex-col rounded-ctl border border-line bg-surface p-1.5 shadow-popover" data-cy="recall-log-menu">
                  <span class="px-2.5 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">{{ t('Log a call', 'Registrar llamada') }}</span>
                  <button type="button" role="menuitem" data-cy="recall-log-no-answer" :class="MENU_ITEM" @click="logCall(r, 'called_no_answer')">{{ t('No answer', 'Sin respuesta') }}</button>
                  <button type="button" role="menuitem" data-cy="recall-log-message" :class="MENU_ITEM" @click="logCall(r, 'called_left_message')">{{ t('Left a message', 'Dejé un mensaje') }}</button>
                  <button type="button" role="menuitem" data-cy="recall-log-booked" :class="MENU_ITEM" @click="logCall(r, 'booked')">{{ t('Booked an appointment', 'Reservó cita') }}</button>
                </div>
                <div v-if="openMenu?.id === r.patient_id && openMenu?.kind === 'more'" role="menu" class="absolute right-0 top-full z-20 mt-1 flex w-56 flex-col rounded-ctl border border-line bg-surface p-1.5 shadow-popover" data-cy="recall-more-menu">
                  <button type="button" role="menuitem" data-cy="recall-priority-toggle" :class="MENU_ITEM" @click="togglePriority(r)">{{ r.recall_priority ? t('Remove priority', 'Quitar prioridad') : t('Mark as priority', 'Marcar prioridad') }}</button>
                  <button type="button" role="menuitem" data-cy="recall-snooze" :class="MENU_ITEM" @click="openSnooze([r.patient_id!], fullName(r))">{{ t('Snooze…', 'Posponer…') }}</button>
                  <button type="button" role="menuitem" data-cy="recall-dismiss" :class="MENU_ITEM" @click="openDismiss([r.patient_id!], fullName(r))">{{ t('Dismiss…', 'Descartar…') }}</button>
                </div>
              </div>
            </div>
            <UiPaginationFooter
              v-if="!loading && isPaginated && (page > 1 || recalls.length > 0)"
              :page="page"
              :visible-pages="visiblePages"
              :has-prev="page > 1"
              :has-next="hasNextPage"
              :summary="t(`${recalls.length} shown`, `${recalls.length} mostrados`)"
              @go-to-page="goToPage"
            />
          </template>

          <!-- Snoozed / dismissed -->
          <template v-else>
            <div v-if="loading" class="space-y-3 py-4"><UiSkeleton v-for="i in 4" :key="i" class="h-10 rounded-ctl" /></div>
            <p v-else-if="parked.length === 0" class="py-6 text-[13px] text-ink-muted" data-cy="recalls-parked-empty">
              {{ tab === 'snoozed' ? t('Nobody is snoozed', 'No hay nadie pospuesto') : t('Nobody has been dismissed', 'No hay nadie descartado') }}
            </p>
            <div v-for="p in parked" v-else :key="p.patient_id!" data-cy="parked-row" class="flex flex-wrap items-center gap-3 border-b border-line-row px-1 py-3">
              <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-[11.5px] font-medium text-ink-600" aria-hidden="true">{{ initials(p) }}</span>
              <div class="min-w-0 flex-1">
                <NuxtLink :to="`/patients/${p.patient_id}`" class="block break-words text-[13.5px] leading-snug text-ink-900 hover:underline"><span class="pii">{{ fullName(p) }}</span></NuxtLink>
                <span class="text-[12px] text-ink-muted">{{ t('Last visit', 'Última visita') }} {{ longDate(p.last_appointment_at) }} · {{ practitionerName(p.default_practitioner_id) }}</span>
              </div>
              <span class="text-[13px] text-ink-700" data-cy="parked-when">
                <template v-if="p.parked_as === 'snoozed'">{{ t(`Back on ${formatShortDate(p.recall_snoozed_until!)}`, `Vuelve el ${formatShortDate(p.recall_snoozed_until!)}`) }}</template>
                <template v-else-if="p.recall_dismissed_at">{{ t(`Dismissed on ${formatShortDate(p.recall_dismissed_at)}`, `Descartado el ${formatShortDate(p.recall_dismissed_at)}`) }}</template>
                <template v-else>{{ t('Dismissed', 'Descartado') }}</template>
              </span>
              <button
                v-if="p.parked_as === 'dismissed'"
                type="button"
                data-cy="parked-stop-reason"
                class="h-9 rounded-ctl px-2 text-[13px] touch:h-11"
                :class="stopByPatient[p.patient_id!] ? 'bg-surface-subtle text-ink-900' : 'text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900'"
                :title="stopByPatient[p.patient_id!]?.note ?? undefined"
                @click="stopFor = p"
              >{{ stopByPatient[p.patient_id!] ? stopReasonName(stopByPatient[p.patient_id!]!.reason_id) : t('Add reason', 'Añadir motivo') }}</button>
              <button type="button" data-cy="parked-restore" :class="LINK_BTN" class="font-medium !text-ink-900" @click="restore(p)">
                {{ p.parked_as === 'snoozed' ? t('Bring back now', 'Reactivar ya') : t('Restore', 'Restaurar') }}
              </button>
            </div>
          </template>
        </div>
      </template>
    </div>

    <!-- After an unanswered call: the next step, offered -->
    <div v-if="followUp" role="status" data-cy="recall-follow-up" class="fixed inset-x-4 bottom-[calc(1rem+var(--bottom-nav-h,0px))] z-40 mx-auto flex max-w-[480px] flex-col gap-3 rounded-card bg-ink-900 p-4 text-surface-page shadow-popover">
      <span class="text-[14px] leading-snug">
        <strong>{{ followUp.action === 'called_no_answer' ? t('No answer', 'Llamada sin respuesta') : t('Message left', 'Mensaje dejado') }}</strong>
        {{ t(`logged for ${followUp.name}. Try again later?`, `registrado para ${followUp.name}. ¿Lo volvemos a intentar más adelante?`) }}
      </span>
      <div class="flex flex-wrap gap-2">
        <button type="button" data-cy="recall-follow-up-2d" class="h-9 touch:h-11 rounded-ctl bg-brand px-3 text-[13.5px] font-normal text-brand-on hover:bg-brand-hover" @click="followUpSnooze(2)">{{ t('In 2 days', 'En 2 días') }}</button>
        <button type="button" class="h-9 touch:h-11 rounded-ctl border border-surface-page/30 px-3 text-[13.5px] font-normal" @click="followUpSnooze(7)">{{ t('In 1 week', 'En 1 semana') }}</button>
        <button type="button" data-cy="recall-follow-up-keep" class="h-9 touch:h-11 px-3 text-[13.5px] font-normal opacity-80" @click="followUp = null">{{ t('Keep in the list', 'Dejarlo en la lista') }}</button>
      </div>
    </div>

    <UiConfirmDialog
      v-if="snoozeFor"
      :title="t(`Snooze ${snoozeFor.name}`, `Posponer a ${snoozeFor.name}`)"
      :confirm-label="t(`Snooze until ${snoozeUntil ? formatShortDate(snoozeUntil) : '…'}`, `Posponer hasta el ${snoozeUntil ? formatShortDate(snoozeUntil) : '…'}`)"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="snoozing || !snoozeUntil"
      @confirm="confirmSnooze"
      @cancel="snoozeFor = null"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t("Out of the list, and back on their own on the day you choose if they still haven't booked.", 'Sale de la lista y vuelve sola el día que elijas, si sigue sin cita.') }}</p>
      <div role="radiogroup" :aria-label="t('Until when', 'Hasta cuándo')" class="grid grid-cols-2 gap-2" data-cy="snooze-options">
        <button
          v-for="s in SNOOZE_SPANS"
          :key="s.days"
          type="button"
          role="radio"
          :aria-checked="snoozeUntil === isoDateIn(s.days)"
          class="flex min-h-14 flex-col items-start justify-center rounded-ctl border px-3 text-left"
          :class="snoozeUntil === isoDateIn(s.days) ? 'border-brand bg-brand-tint' : 'border-line-control bg-surface'"
          @click="snoozeUntil = isoDateIn(s.days)"
        >
          <span class="text-[14px] font-normal text-ink-900">{{ s.label }}</span>
          <span class="text-[12.5px] text-ink-muted">{{ t(`until ${formatShortDate(isoDateIn(s.days))}`, `hasta el ${formatShortDate(isoDateIn(s.days))}`) }}</span>
        </button>
      </div>
      <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
        {{ t('Or a date', 'O una fecha') }}
        <input v-model="snoozeUntil" type="date" data-cy="snooze-date" :min="isoDateIn(1)" class="h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] font-normal text-ink-900" />
      </label>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="dismissFor"
      :title="t(`Dismiss ${dismissFor.name}?`, `¿Descartar a ${dismissFor.name}?`)"
      :confirm-label="t('Dismiss', 'Descartar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="dismissing"
      @confirm="confirmDismiss"
      @cancel="dismissFor = null"
    >
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t('They stop appearing in recalls: nobody messages or calls them from here.', 'Deja de aparecer en recordatorios: no se le escribe ni se le llama desde aquí.') }}</p>
      <p class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] leading-snug text-ink-700">
        {{ t('If they come to an appointment and then lapse again, they come back on their own. You can also restore them any time from Dismissed.', 'Si vuelve a una cita y después pasa otra vez el plazo, reaparece sola. Y puedes restaurarlo cuando quieras desde Descartados.') }}
      </p>
      <PatientsCareStopFields v-model:reason-id="dismissReasonId" v-model:note="dismissNote" :reasons="stopReasons" optional />
    </UiConfirmDialog>

    <PatientsCareStopDialog
      v-if="stopFor"
      :patient-id="stopFor.patient_id!"
      :patient-name="fullName(stopFor)"
      :reasons="stopReasons"
      :current="stopByPatient[stopFor.patient_id!] ?? null"
      @close="stopFor = null"
      @saved="onStopSaved"
    />

    <ContactHistoryModal v-if="historyFor" :patient-id="historyFor.patient_id!" :patient-name="fullName(historyFor)" @close="historyFor = null" />
    <SendWhatsAppModal
      v-if="sendingTo"
      :patient-id="sendingTo.patient_id!"
      :patient-first-name="sendingTo.first_name ?? ''"
      :patient-preferred-language="sendingTo.preferred_language ?? undefined"
      :default-template-name="store.whatsappRecallTemplateName"
      @close="sendingTo = null"
      @sent="onSent"
    />
    <BulkSendWhatsAppModal
      v-if="bulkWhatsAppOpen"
      :targets="reachableSelected.map((r) => ({ patientId: r.patient_id!, firstName: r.first_name ?? '' }))"
      :default-template-name="store.whatsappRecallTemplateName"
      @close="closeBulkWhatsApp"
      @sent="onBulkSent"
    />
  </div>
</template>
