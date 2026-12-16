<script setup lang="ts">
import { fetchPatientAiDetails, latestHandoverReason, setPatientAiPaused, type InboxAiState } from '~/utils/inboxAiState'
import { normalizeSearchTerm, searchNameFilter } from '~/utils/searchText'
import { notesBetween } from '~/utils/inboxNotes'
import { matchPendingToServer, mergePendingIntoThread, newestInConversation } from '~/utils/inboxPendingMessages'
import { CHANNEL_LABEL } from '~/composables/useGrowthConversations'
import { snoozeStateOf, type SnoozeRow } from '~/utils/inboxSnooze'
import { threadTailSince, mergeThreadTail } from '~/utils/inboxThreadTail'
import { replyWindowPill, REPLY_WINDOW_MS, REPLY_WINDOW_WARN_MS } from '~/utils/inboxReplyWindow'
import { reactableMessage, reactionEmoji } from '~/utils/whatsappInbound'

// The Inbox: one row per conversation from the inbox_conversations view
// (20260924190000), 50 at a time, filtered and searched by the database --
// rather than the latest 1,000 WhatsApp and 1,000 in-app messages grouped in
// the browser, which dropped every older conversation off the list and out
// of search, and re-downloaded all 2,000 every 15 seconds. The open thread
// loads its own messages.
//
// Read status, archive and labels are each person's own; who a conversation
// is assigned to is the team's. Conversations are archived, never deleted:
// messages are part of the patient's record.

interface Message {
  id: string
  patient_id: string | null
  phone_number: string | null
  direction: string
  status: string
  body_preview: string | null
  /** Sent by the AI receptionist on its own, not a person (receptionistSend.ts). */
  sent_by_ai?: boolean
  /** 'business_app': written outside QuiroFlow, in the channel's own app -- the WhatsApp Business app on the phone (Coexistence) or the Instagram app; 'history': imported from the WhatsApp Business app. */
  origin?: string | null
  /** In-app message a family member wrote for this patient (family accounts): their name. */
  sent_by_name?: string | null
  template_name: string | null
  media_type: string | null
  media_storage_path: string | null
  media_mime_type: string | null
  media_filename: string | null
  channel: string
  /** Who the conversation is with when there is no phone -- an Instagram IGSID. */
  external_contact_id: string | null
  created_at: string
  /** The patient's WhatsApp reaction to this message, drawn on it (ReactionBadge). */
  contact_reaction?: string | null
  /** The clinic's own reaction, from here or from the WhatsApp Business app. */
  clinic_reaction?: string | null
  pending?: boolean
}
interface Conversation {
  key: string
  patientId: string | null
  phoneNumber: string | null
  /** Set instead of phoneNumber on a channel that has no phone, e.g. Instagram. */
  externalContactId?: string | null
  name: string
  channel: string
  lastMessage: Message | null
  unread: boolean
  assignedTo?: string | null
  labelIds?: string[]
  archived?: boolean
  /** Snoozed by me and still out of sight, until then (inbox_snoozes). */
  snoozedUntil?: string | null
  /** A snooze of mine that has come due and not been opened since. */
  followUp?: boolean
  /** Where it sits in my list: a follow-up at the time it came due. */
  sortAt?: string
}
interface InboxRow {
  conversation_key: string
  patient_id: string | null
  phone_number: string | null
  external_contact_id: string | null
  first_name: string | null
  last_name: string | null
  last_channel: string
  last_direction: string
  last_status: string
  last_body: string | null
  last_template_name: string | null
  last_media_type: string | null
  last_at: string
  last_inbound_at: string | null
  assigned_to: string | null
  unread_for_me: boolean
  my_archived: boolean
  my_label_ids: string[]
  my_snoozed_until: string | null
  my_follow_up: boolean
  my_sort_at: string
}
interface PatientOption {
  id: string
  first_name: string
  last_name: string | null
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const webPush = useWebPush()
const t = useT()
// "Not now" lasts a month in this browser. It used to be a plain ref, so the
// banner came back on every visit -- 50px of the list, every time.
const pushBannerDismissed = useCookie<boolean>('qf_push_banner_dismissed', { maxAge: 60 * 60 * 24 * 30, default: () => false })
const { refresh: refreshNavBadges } = useNavBadges()

// Messages this tab has sent but the server hasn't confirmed into the real
// table yet -- rendered inline with a clock icon so the composer clears and
// the message appears immediately (WhatsApp-style) instead of waiting on
// the round trip. Once the real row shows up -- often from the realtime
// INSERT, before the send has even answered -- it is drawn in the bubble's
// place under the bubble's key, so the clock just turns into a tick; on
// failure it's kept and flipped to a failed status instead of vanishing.
const pendingMessages = ref<(Message & { notBefore: string | null })[]>([])

// The bubble's key passes to the row it became, for good -- dropping the
// bubble must not change the key the row is drawn under, or it remounts
// (utils/inboxPendingMessages.ts).
const keptKeys = ref<Record<string, string>>({})
function settlePending(tempId: string, server: Message[]) {
  const rowId = matchPendingToServer(server, pendingMessages.value).get(tempId)
  if (rowId) keptKeys.value = { ...keptKeys.value, [rowId]: tempId }
  pendingMessages.value = pendingMessages.value.filter((m) => m.id !== tempId)
}

const rows = ref<InboxRow[]>([])
const hasMore = ref(false)
const loadingMore = ref(false)
// The list could not be read. Without this a failed first load fell through
// to the empty state -- "Nobody is waiting for a reply" -- which is the one
// sentence the front desk acts on by doing nothing. A failed "load older" is
// said under the list instead, with the rows already shown left alone.
const listFailed = ref(false)
const loadMoreFailed = ref(false)
const { showToast } = useToast()
const patients = ref<PatientOption[]>([])
const loading = ref(true)
const ready = ref(false)
const search = ref('')

function keyOf(m: { patient_id: string | null; phone_number: string | null; external_contact_id: string | null }) {
  return m.patient_id ?? m.phone_number ?? m.external_contact_id ?? 'unknown'
}

const CHANNEL_NAMES: Record<string, [string, string]> = {
  whatsapp: ['WhatsApp', 'WhatsApp'],
  instagram: ['Instagram', 'Instagram'],
  messenger: ['Messenger', 'Messenger'],
  webchat: ['Website chat', 'Chat de la web'],
  in_app: ['App', 'App'],
}
// Channels where the person is an id rather than a phone number: no
// templates, no files, and "no patient linked" says nothing useful.
const ID_CHANNELS = new Set(['instagram', 'messenger', 'webchat'])
function channelName(channel: string) {
  const pair = CHANNEL_NAMES[channel]
  return pair ? t(pair[0], pair[1]) : (CHANNEL_LABEL[channel] ?? channel)
}

function toConversation(r: InboxRow): Conversation {
  return {
    key: r.conversation_key,
    patientId: r.patient_id,
    phoneNumber: r.phone_number,
    externalContactId: r.external_contact_id,
    name:
      (r.patient_id && `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim()) ||
      r.phone_number ||
      // An Instagram account with no patient: there is no number to show, and
      // "Unknown" read as if the message had come from nowhere.
      (r.external_contact_id ? t('Instagram user', 'Usuario de Instagram') : t('Unknown', 'Desconocido')),
    channel: r.last_channel,
    lastMessage: {
      id: `head-${r.conversation_key}`,
      patient_id: r.patient_id,
      phone_number: r.phone_number,
      external_contact_id: r.external_contact_id,
      direction: r.last_direction,
      status: r.last_status,
      body_preview: r.last_body,
      template_name: r.last_template_name,
      media_type: r.last_media_type,
      media_storage_path: null,
      media_mime_type: null,
      media_filename: null,
      channel: r.last_channel,
      created_at: r.last_at,
    },
    unread: r.unread_for_me,
    assignedTo: r.assigned_to,
    labelIds: r.my_label_ids ?? [],
    archived: r.my_archived,
    snoozedUntil: r.my_snoozed_until,
    followUp: r.my_follow_up,
    sortAt: r.my_sort_at ?? r.last_at,
  }
}
const conversations = computed<Conversation[]>(() => rows.value.map(toConversation))
const myLabelsByKey = computed<Record<string, string[]>>(() => Object.fromEntries(rows.value.map((r) => [r.conversation_key, r.my_label_ids ?? []])))

// The shared label catalogue; which labels sit on which conversation is each
// person's own and arrives with the rows.
interface LabelDef {
  id: string
  name: string
  color: string
}
const labels = ref<LabelDef[]>([])
async function loadLabels() {
  const { data, error } = await supabase.from('whatsapp_labels').select('id, name, color').order('name')
  if (error) throw error
  labels.value = data ?? []
}
onMounted(loadLabels)

// Who a conversation can be assigned to.
const team = ref<{ id: string; full_name: string }[]>([])
const teamDirectory = useTeamDirectory()
onMounted(async () => {
  await teamDirectory.ensureLoaded()
  team.value = teamDirectory.active.value
})
const myId = computed(() => store.teamMember?.id ?? null)
function memberName(id: string | null | undefined) {
  if (!id) return null
  if (id === myId.value) return t('You', 'Tú')
  return team.value.find((m) => m.id === id)?.full_name ?? t('Someone', 'Alguien')
}
function memberInitials(id: string | null | undefined) {
  if (!id) return ''
  if (id === myId.value) return t('Me', 'Tú')
  const name = team.value.find((m) => m.id === id)?.full_name ?? '?'
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('')
}

// --- The list -----------------------------------------------------------------
const PAGE = 50
// Archived view: toggled by a single icon button rather than a filter chip,
// since it's a whole different list (not a narrowing of the active one) --
// compose doesn't make sense there either, see the template.
// Snoozed: what I have put off, until it comes back by itself (or I take it
// back). Like archived, a list of its own rather than a filter.
const view = ref<'active' | 'archived' | 'snoozed'>('active')
// "Sin asignar" is one of the filters under the funnel. There was a "Mías"
// tab beside it; it went with the «lujo y simplicidad» Bandeja (7 Dec 2026),
// and who has a conversation is set from its ··· menu.
const tab = ref<'all' | 'unassigned'>('all')
const unreadOnly = ref(false)
// "Por caducar": only what carries the "Caduca en" pill -- they wrote last,
// the 24h window shuts within the warning period, and it wants an answer.
// The database narrows to the period; the closings ("gracias", Confirmar)
// are dropped here, by the same rule as the pill (utils/inboxReplyWindow.ts).
const expiringOnly = ref(false)
// "Who replies next" is deliberately not the same as unread: unread means
// "I haven't opened this", while "the last message is theirs" holds whether
// or not I have read it -- a conversation I've read but not answered is
// exactly what "unread" alone would miss. Needs reply takes both.
//
// The Inbox opens on "Needs reply": they wrote last, or it is unread for me
// (needs_reply, 20261030170019). Opened on everything, newest
// first, the top of the list was the clinic's own reminders -- "You:
// Recordatorio de su cita" -- with the patients' questions in between, and
// answering people is the job. A thread whose last message is our automatic
// send is awaiting them, so it folds out of this view by itself. One click
// shows everything; a search always looks everywhere (replyParam).
const replyFilter = ref<'all' | 'needs_reply' | 'awaiting_patient'>('needs_reply')
const labelFilter = ref<string | null>(null)
// needs_reply is null against a database from before
// 20261207120309_inbox_page_needs_reply_count.sql: the pill then shows no number.
const counts = ref<{ all: number; mine: number; unassigned: number; unread: number; needs_reply: number | null }>({ all: 0, mine: 0, unassigned: 0, unread: 0, needs_reply: null })
// Until the first counts arrive the tabs show no number: "All 0" while the
// list was still loading read as an empty inbox.
const countsLoaded = ref(false)

// Text search covers what was said, not only names and numbers: the keys of
// conversations with a matching message join the name/number match.
function cleanTerm(q: string) {
  return q.replace(/[,()*"\\%]/g, ' ').trim()
}
async function keysMatchingText(q: string): Promise<string[]> {
  const [wa, app] = await Promise.all([
    withoutLeadThreads(
      supabase
        .from('whatsapp_messages')
        .select('patient_id, phone_number, external_contact_id')
        .ilike('body_preview', `%${q}%`),
    ).limit(200),
    supabase.from('patient_app_messages').select('patient_id').ilike('body', `%${q}%`).limit(200),
  ])
  const keys = new Set<string>()
  for (const m of wa.data ?? []) keys.add(keyOf(m as any))
  for (const m of app.data ?? []) keys.add(m.patient_id)
  return [...keys]
}

// A lead's messages (lead_id set, no patient) are Growth's to draw: with the
// tier they appear as the lead's own row, from /api/growth/conversations, and
// are kept out of the plain threads so nobody sees them twice. Without it
// nothing else shows them, so they stay in, under the number (or Instagram
// account) they came from -- which is how inbox_conversations keys them for an
// account without Growth (20260930142159). Applied to every direct read of
// whatsapp_messages here, so a thread and a search match what the list shows.
function withoutLeadThreads<Q extends { or: (filters: string) => Q }>(q: Q): Q {
  return hasGrowth.value ? q.or('lead_id.is.null,patient_id.not.is.null') : q
}


// The counts are not reloaded here for a tab, filter, search or "load more":
// they describe the whole view whatever narrows the list, and were four exact
// counts over inbox_conversations queued behind every chip click. A silent
// load is a refresh after something changed, which can move them, so it asks
// for them alongside the list rather than after it.
// The list, the tab counts and the reply-window rows come from one request
// (inbox_page): the view is scanned once and the three answers are taken
// from that scan. They used to be three requests fired together, and on
// production's two-core database requests fired together queue behind each
// other -- the view answered in 44 ms alone and 92 ms with four in flight.
interface InboxPageResult {
  rows: InboxRow[]
  counts: { all: number; mine: number; unassigned: number; unread: number; needs_reply?: number } | null
  expiring: InboxRow[] | null
}
// The reply filter as the list applies it. "Needs reply" is the active view's
// default, not a choice someone made, so it stays out of the archived and
// snoozed lists and out of a search: a name typed in is someone being looked
// for, wherever their thread stands.
function replyParam(): 'needs_reply' | 'awaiting_patient' | null {
  if (replyFilter.value === 'all') return null
  if (replyFilter.value === 'needs_reply' && (view.value !== 'active' || search.value.trim())) return null
  return replyFilter.value
}
async function fetchInboxPage(opts: { limit: number; offset: number; withCounts: boolean; withExpiring: boolean; searchKeys?: string[]; term?: string }): Promise<InboxPageResult | null> {
  const at = Date.now()
  const { data, error } = await supabase.rpc('inbox_page' as never, {
    p_view: view.value,
    p_team_member_id: myId.value ?? '00000000-0000-0000-0000-000000000000',
    p_tab: tab.value,
    p_unread_only: unreadOnly.value,
    p_expiring: expiringOnly.value,
    p_reply: replyParam(),
    p_label_id: labelFilter.value,
    p_search_name: opts.term ? normalizeSearchTerm(opts.term) : null,
    p_search_phone: opts.term ?? null,
    p_search_keys: opts.searchKeys?.length ? opts.searchKeys : null,
    p_window_from: new Date(at - REPLY_WINDOW_MS).toISOString(),
    p_window_to: new Date(at - REPLY_WINDOW_MS + REPLY_WINDOW_WARN_MS).toISOString(),
    p_limit: opts.limit,
    p_offset: opts.offset,
    p_with_counts: opts.withCounts,
    p_with_expiring: opts.withExpiring && view.value === 'active',
  } as never)
  if (error) return null
  return data as unknown as InboxPageResult
}

function applyInboxCounts(result: InboxPageResult) {
  if (result.counts) {
    counts.value = { all: result.counts.all ?? 0, mine: result.counts.mine ?? 0, unassigned: result.counts.unassigned ?? 0, unread: result.counts.unread ?? 0, needs_reply: result.counts.needs_reply ?? null }
    countsLoaded.value = true
  }
  if (result.expiring) expiringRows.value = result.expiring
  else if (view.value !== 'active') expiringRows.value = []
}

let listToken = 0
async function loadList(opts: { silent?: boolean; append?: boolean } = {}) {
  const token = ++listToken
  if (!opts.silent && !opts.append) loading.value = true
  if (opts.append) loadingMore.value = true
  const from = opts.append ? rows.value.length : 0
  // A silent refresh keeps however many rows are already showing, so new
  // messages arriving never collapse a list someone has scrolled through.
  const size = opts.silent ? Math.max(PAGE, rows.value.length) : PAGE

  const term = cleanTerm(search.value)
  const searchKeys = term ? await keysMatchingText(term) : []
  // Counts and the reply-window rows describe the whole view, so a page
  // appended to the list does not ask for them again; everything else does,
  // since whatever changed the list may have moved them too.
  const result = await fetchInboxPage({ limit: size + 1, offset: from, withCounts: !opts.append, withExpiring: !opts.append, searchKeys, term: term || undefined })
  if (token !== listToken) return
  if (!result) {
    // A silent refresh that fails keeps what is on screen; the layout's toast
    // has already said a request failed.
    if (opts.append) loadMoreFailed.value = true
    else if (!opts.silent) listFailed.value = true
    loading.value = false
    loadingMore.value = false
    return
  }
  if (!opts.append) listFailed.value = false
  loadMoreFailed.value = false
  applyInboxCounts(result)
  const page = result.rows ?? []
  hasMore.value = page.length > size
  const trimmed = page.slice(0, size)
  rows.value = opts.append ? [...rows.value, ...trimmed] : trimmed
  loading.value = false
  loadingMore.value = false
}

const expiringRows = ref<InboxRow[]>([])

// The counts and the reply-window rows on their own, after something that
// moved them without changing the list (a read, an assignment): one request,
// no page of rows.
let countsToken = 0
async function loadCounts() {
  const token = ++countsToken
  const result = await fetchInboxPage({ limit: 0, offset: 0, withCounts: true, withExpiring: true })
  if (token !== countsToken || !result) return
  applyInboxCounts(result)
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => loadList(), 300)
})
watch(view, () => {
  // Only the active list has a window to lose; its chip is not shown elsewhere.
  if (view.value !== 'active') expiringOnly.value = false
  loadList()
  loadCounts()
})
watch([tab, unreadOnly, expiringOnly, replyFilter, labelFilter], () => loadList())

function accountLoaded(): Promise<void> {
  if (store.teamMember) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const stop = watch(() => store.teamMember, (v) => {
      if (v) {
        stop()
        resolve()
      }
    })
  })
}

onMounted(async () => {
  await accountLoaded()
  loadCounts()
  await loadList()
  ready.value = true
})
// Bounded on purpose -- this only backs the "New" picker's empty-query
// browse list; searchComposePatients below queries the DB directly.
onMounted(async () => {
  const { data, error } = await supabase.from('patients').select('id, first_name, last_name').order('first_name').limit(20)
  if (error) throw error
  patients.value = data ?? []
})


// --- Growth tier -------------------------------------------------------
// Lead conversations live in their own list and are merged in only at the
// display layer, never into `conversations` above. That keeps every real
// whatsapp_messages code path -- thread grouping, unread, delete, ticks,
// sending -- untouched, and guarantees a real patient thread can never be
// decorated with AI state that does not exist for it. Without the tier
// nothing below loads and this page is exactly what it was.
// The receptionist answers patients with or without Growth (it is also sold
// on its own); the lead threads, which are Growth's, still ask hasGrowth.
const { hasGrowth, hasReceptionist } = useGrowthTier()
const { conversations: leadConversations, reload: reloadLeadConversations, takeOver, handBack, markHandled: markLeadHandled } = useGrowthConversations(hasGrowth)
const {
  thread: leadThread,
  failed: leadThreadFailed,
  prefetch: prefetchLeadThreadNow,
  sending: leadSending,
  drafting: leadDrafting,
  load: loadLeadThread,
  patchStatus: patchLeadMessageStatus,
  patchReaction: patchLeadMessageReaction,
  react: reactInLeadThread,
  reply: replyToLead,
  sendMedia: sendLeadMedia,
  draftReply: draftLeadReply,
  discardDraft: discardLeadDraft,
  approveDraft: approveLeadDraft,
  close: closeLeadThread,
} = useGrowthLeadThread()

// Only "AI handling" and "Needs human" are here. The design also draws
// Unassigned and Mine, which need a per-conversation owner -- leads could
// carry one but the real patient threads beside them cannot, so the filter
// would mean two different things in one list. They arrive with the leads
// endpoint, which is what gives both sides an owner.
const aiFilter = ref<'all' | 'ai_handling' | 'needs_human' | 'draft_ready'>('all')

// Leads and patient threads share one list, newest message first -- one
// person, one thread, and a lead who becomes a patient does not move. When
// the front desk's question is "has a PATIENT written to us", this narrows
// the list to one side or the other; the badge on each lead row is what
// answers the same question without touching a filter.
const sourceFilter = ref<'all' | 'leads' | 'patients'>('all')

// --- The filter row ---------------------------------------------------------
// Two pills over the list, "Por responder N · Todas N"; everything else that
// narrows it -- unread, expiring, a label, unassigned, the AI's states, leads
// or patients, and the archived and snoozed lists -- sits under the funnel
// beside the search, which turns grey and counts what is on when any of it
// is (the «lujo y simplicidad» rules: one pill group visible, the rest behind
// a funnel). Picking one closes the menu, so the list it narrowed is in
// sight at once and nothing sits over its first rows.
const pill = 'flex h-7 touch:h-11 items-center gap-1.5 rounded-pill px-3 text-[13px]'
const pillOn = 'bg-chip-bg font-medium text-ink-900'
const pillOff = 'font-normal text-ink-500 hover:text-ink-900'
const menuRow = 'flex min-h-9 touch:min-h-11 w-full items-center gap-2 rounded-ctlSm px-2.5 text-left text-[13.5px] text-ink-700 hover:bg-surface-subtle'
const menuHeading = 'px-2.5 pb-1 pt-2 text-[11.5px] text-ink-muted'
const filtersMenuOpen = ref(false)
const filtersMenuEl = ref<HTMLElement>()
const activeFilterNames = computed(() => {
  const on: string[] = []
  if (view.value === 'archived') on.push(t('Archived', 'Archivadas'))
  if (view.value === 'snoozed') on.push(t('Snoozed', 'Pospuestas'))
  if (view.value === 'active' && tab.value === 'unassigned') on.push(t('Unassigned', 'Sin asignar'))
  if (replyFilter.value === 'awaiting_patient') on.push(t('Awaiting patient', 'Esperan al paciente'))
  if (hasGrowth.value && view.value !== 'archived' && sourceFilter.value === 'patients') on.push(t('Patients', 'Pacientes'))
  if (hasGrowth.value && view.value !== 'archived' && sourceFilter.value === 'leads') on.push(t('Leads', 'Leads'))
  if (unreadOnly.value) on.push(t('Unread', 'No leídas'))
  if (view.value === 'active' && expiringOnly.value) on.push(t('Expiring', 'Por caducar'))
  if (labelFilter.value) on.push(labels.value.find((l) => l.id === labelFilter.value)?.name ?? t('Label', 'Etiqueta'))
  if (aiFilter.value === 'ai_handling') on.push(t('AI handling', 'IA gestionando'))
  if (aiFilter.value === 'needs_human') on.push(t('Needs a person', 'Necesita una persona'))
  if (aiFilter.value === 'draft_ready') on.push(t('Draft ready', 'Borrador listo'))
  return on
})
const filtersLabel = computed(() => {
  const on = activeFilterNames.value
  return on.length ? `${t('Filters, archived and snoozed', 'Filtros, archivadas y pospuestas')}: ${on.join(', ')}` : t('Filters, archived and snoozed', 'Filtros, archivadas y pospuestas')
})
function toggleOnly(key: string) {
  if (key === 'unread') unreadOnly.value = !unreadOnly.value
  else if (key === 'expiring') expiringOnly.value = !expiringOnly.value
  else if (key === 'awaiting') replyFilter.value = replyFilter.value === 'awaiting_patient' ? 'all' : 'awaiting_patient'
  else if (key === 'unassigned') tab.value = tab.value === 'unassigned' ? 'all' : 'unassigned'
}
function clearFilters() {
  view.value = 'active'
  tab.value = 'all'
  if (replyFilter.value === 'awaiting_patient') replyFilter.value = 'all'
  sourceFilter.value = 'all'
  unreadOnly.value = false
  expiringOnly.value = false
  labelFilter.value = null
  aiFilter.value = 'all'
}
// What the empty list says, in the same order of precedence it always had.
const emptyList = computed<{ title: string; description?: string; showAll?: boolean }>(() => {
  const searching = Boolean(search.value.trim())
  if (view.value === 'archived') return { title: t('No archived conversations', 'No hay conversaciones archivadas') }
  if (view.value === 'snoozed') return { title: t('Nothing snoozed', 'Nada pospuesto'), description: t('Snooze a conversation from its header to have it come back later.', 'Pospón una conversación desde su cabecera para que vuelva más tarde.') }
  if (counts.value.all + leadConversations.value.length === 0 && !searching) return { title: t('No conversations yet', 'Aún no hay conversaciones') }
  if (replyFilter.value === 'needs_reply' && !searching && tab.value === 'all' && !unreadOnly.value && !expiringOnly.value && !labelFilter.value) {
    return { title: t('Nobody is waiting for a reply', 'Nadie espera respuesta'), showAll: true }
  }
  if (searching || tab.value !== 'all' || unreadOnly.value || expiringOnly.value || replyFilter.value !== 'all' || labelFilter.value) return { title: t('Nothing matches these filters', 'Nada coincide con estos filtros') }
  return { title: t('No conversations yet', 'Aún no hay conversaciones') }
})
function closeFiltersOnPick(e: MouseEvent) {
  if ((e.target as HTMLElement | null)?.closest('[role^="menuitem"]')) filtersMenuOpen.value = false
}
function onFiltersDocClick(e: MouseEvent) {
  if (filtersMenuOpen.value && filtersMenuEl.value && !filtersMenuEl.value.contains(e.target as Node)) filtersMenuOpen.value = false
}
function onFiltersKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') filtersMenuOpen.value = false
}
onMounted(() => {
  document.addEventListener('click', onFiltersDocClick)
  document.addEventListener('keydown', onFiltersKeydown)
})
onUnmounted(() => {
  document.removeEventListener('click', onFiltersDocClick)
  document.removeEventListener('keydown', onFiltersKeydown)
})

// Growth > Conversations in the sidebar is a saved view into this inbox, not
// a screen of its own -- it deep-links here with the filter already applied.
// Read once on mount rather than watched: after landing, the chips are the
// user's to change, and re-applying the query on every navigation would
// fight them.
onMounted(() => {
  const q = useRoute().query.ai
  if (q === 'handling') aiFilter.value = 'ai_handling'
  else if (q === 'needs_human') aiFilter.value = 'needs_human'
  // From the receptionist's Overview: "N drafts waiting for approval".
  else if (q === 'draft_ready') aiFilter.value = 'draft_ready'
})

// Everything except the leads/patients split, so the chip counts can be
// read off this. Counting the visible list instead would make "Leads · 3"
// become "Leads · 0" the moment you clicked "Patients", which reads as the
// leads having gone somewhere.
const leadConversationsInView = computed(() => {
  if (!hasGrowth.value || view.value === 'archived') return []
  // Snoozed leads follow the view's rule, applied here (their list is not
  // inbox_conversations): out of sight until due, then a follow-up.
  let list = leadConversations.value.filter((c) => (leadSnoozeState(c) === 'hidden') === (view.value === 'snoozed'))
  if (search.value.trim()) {
    const q = normalizeSearchTerm(search.value.trim())
    list = list.filter((c) => normalizeSearchTerm(`${c.name} ${c.preview}`).includes(q))
  }
  if (unreadOnly.value) list = list.filter((c) => c.unread)
  // The same rule as the patient threads (replyParam), which leads never
  // followed. A lead nobody has written to yet is waiting on us too.
  const reply = replyParam()
  if (reply === 'needs_reply') list = list.filter((c) => c.lastDirection !== 'outbound' || c.unread)
  else if (reply === 'awaiting_patient') list = list.filter((c) => c.lastDirection === 'outbound')
  if (aiFilter.value === 'ai_handling') list = list.filter((c) => c.aiState === 'handling')
  else if (aiFilter.value === 'needs_human') list = list.filter((c) => c.aiState === 'needs_human' || c.aiState === 'blocked')
  else if (aiFilter.value === 'draft_ready') list = list.filter((c) => c.hasDraft)
  return list
})

const visibleLeadConversations = computed(() => {
  if (sourceFilter.value === 'patients') return []
  let list = leadConversationsInView.value
  if (expiringOnly.value) list = list.filter((c) => leadWindowPill(c))
  if (tab.value === 'unassigned') return list.filter((c) => !leadOwners.value[c.key])
  return list
})
// The pills and the funnel count leads too, so "Todas 12" means twelve rows
// under it. Counted over the view alone, as the database counts it: a filter
// that narrows the list does not move the numbers beside it.
const tabCounts = computed(() => {
  const leads = !hasGrowth.value || view.value === 'archived' ? [] : leadConversations.value.filter((c) => (leadSnoozeState(c) === 'hidden') === (view.value === 'snoozed'))
  const leadsNeedingReply = leads.filter((c) => c.lastDirection !== 'outbound' || c.unread).length
  return {
    all: counts.value.all + leads.length,
    unassigned: counts.value.unassigned + leads.filter((c) => !leadOwners.value[c.key]).length,
    needsReply: counts.value.needs_reply === null ? null : counts.value.needs_reply + leadsNeedingReply,
  }
})

// The same two states for a patient's conversation, which has no ai_state
// column: only leads carried one, so the receptionist answering a patient
// left no sign on the row. Read from what it did instead -- it wrote last for
// the clinic (handling), or it handed the conversation over and no person has
// written since (needs a person). Only for the rows loaded.
const patientAiStates = ref<Record<string, InboxAiState>>({})
// Patients with a receptionist draft waiting (inbox_reply_drafts), so the
// "Draft ready" chip and badge count them as they count leads.
const patientDrafts = ref<Set<string>>(new Set())
// Who took each paused conversation off the receptionist, for the banner.
const patientPausedBy = ref<Record<string, string | null>>({})
let patientAiToken = 0
async function loadPatientAiStates(ids: string[]) {
  const token = ++patientAiToken
  const details = hasReceptionist.value ? await fetchPatientAiDetails(supabase, ids) : { states: {}, drafts: new Set<string>(), pausedBy: {} }
  if (token !== patientAiToken) return
  patientAiStates.value = details.states
  patientDrafts.value = details.drafts
  patientPausedBy.value = details.pausedBy
}
const reloadPatientAiStates = () => loadPatientAiStates(rows.value.map((r) => r.patient_id).filter((id): id is string => Boolean(id)))
watch(() => rows.value.map((r) => r.patient_id).filter(Boolean).join(','), (ids) => loadPatientAiStates(ids ? ids.split(',') : []), { immediate: true })
watch(hasReceptionist, () => loadPatientAiStates(rows.value.map((r) => r.patient_id).filter((id): id is string => Boolean(id))))

const aiHandlingCount = computed(() => leadConversations.value.filter((c) => c.aiState === 'handling').length + Object.values(patientAiStates.value).filter((s) => s === 'handling').length)
const needsHumanCount = computed(() => leadConversations.value.filter((c) => c.aiState === 'needs_human' || c.aiState === 'blocked').length + Object.values(patientAiStates.value).filter((s) => s === 'needs_human').length)
// Threads where a reply is written and waiting on a decision. This is the
// queue the receptionist actually creates -- without it the drafts it writes
// unprompted are only found by opening threads one at a time, which is the
// work drafting was meant to remove.
const draftReadyCount = computed(() => leadConversations.value.filter((c) => c.hasDraft).length + patientDrafts.value.size)

// Unread rather than total. The split itself is visible in the list; what
// the front desk is actually asking is "is anyone waiting on me", and
// "Patients · 14" answers that with the fourteen threads nobody has to touch.
const leadUnreadCount = computed(() => leadConversationsInView.value.filter((c) => c.unread).length)
const patientUnreadCount = computed(() => counts.value.unread)

// Resolved against the full list, never the filtered one -- exactly as
// `selected` is for real conversations above. Reading it from
// visibleLeadConversations meant taking a thread off the AI filtered it out
// from under the person who had just opened it: the panel emptied and the
// inbox fell back to "Select a conversation", mid-reply.
const selectedLead = computed(() => {
  if (!hasGrowth.value) return null
  return leadConversations.value.find((c) => c.key === selectedKey.value) ?? null
})

// Leads join the same per-person read status and team assignment as patient
// threads, keyed lead:<id> in inbox_reads and inbox_assignments. Their list
// comes from the Growth endpoint, so both are read here and applied to it.
const leadReads = ref<Record<string, string>>({})
const leadOwners = ref<Record<string, string>>({})
const leadSnoozes = ref<Record<string, SnoozeRow>>({})
function leadSnoozeState(c: { key: string; lastMessageAt: string }) {
  return snoozeStateOf(leadSnoozes.value[c.key], c.lastMessageAt, leadReads.value[c.key])
}
async function loadLeadState() {
  if (!hasGrowth.value || !store.accountId || !myId.value) return
  const [reads, owners, snoozes] = await Promise.all([
    supabase.from('inbox_reads').select('conversation_key, last_read_at').eq('team_member_id', myId.value).like('conversation_key', 'lead:%'),
    supabase.from('inbox_assignments').select('conversation_key, team_member_id').eq('account_id', store.accountId).like('conversation_key', 'lead:%'),
    supabase.from('inbox_snoozes').select('conversation_key, snoozed_until, created_at').eq('team_member_id', myId.value).like('conversation_key', 'lead:%'),
  ])
  leadReads.value = Object.fromEntries((reads.data ?? []).map((r) => [r.conversation_key, r.last_read_at]))
  leadOwners.value = Object.fromEntries((owners.data ?? []).map((r) => [r.conversation_key, r.team_member_id]))
  leadSnoozes.value = Object.fromEntries(((snoozes.data ?? []) as (SnoozeRow & { conversation_key: string })[]).map((r) => [r.conversation_key, r]))
}
watch([hasGrowth, () => store.teamMember], () => loadLeadState(), { immediate: true })
// The endpoint calls a lead unread whenever they wrote last; read since then
// (by me) it is not -- unless I marked it unread (a read time of the epoch),
// which holds whoever wrote last, as it does in inbox_conversations.
watch([leadConversations, leadReads, leadSnoozes], () => {
  for (const c of leadConversations.value) {
    const readAt = leadReads.value[c.key]
    if (readAt && Date.parse(readAt) === 0) c.unread = true
    else if (leadSnoozeState(c) === 'follow_up') c.unread = true
    else if (c.unread && readAt && readAt >= c.lastMessageAt) c.unread = false
  }
})

// As a patient row does: resting the pointer on a lead's row starts loading
// its thread, so the click usually finds it there.
let leadPrefetchTimer: ReturnType<typeof setTimeout> | undefined
function prefetchLeadThread(c: { leadId: string }) {
  clearTimeout(leadPrefetchTimer)
  leadPrefetchTimer = setTimeout(() => prefetchLeadThreadNow(c.leadId), 120)
}
function cancelLeadPrefetch() {
  clearTimeout(leadPrefetchTimer)
}

function selectLeadConversation(c: { key: string; leadId: string }) {
  cancelLeadPrefetch()
  draftConversation.value = null
  selectedKey.value = c.key
  const match = leadConversations.value.find((l) => l.key === c.key)
  if (match?.unread) {
    match.unread = false
    leadReads.value = { ...leadReads.value, [c.key]: new Date().toISOString() }
    setReadAt([c.key], new Date().toISOString())
  }
  loadLeadThread(c.leadId)
}

async function onLeadTakeOver() {
  if (!selectedLead.value) return
  await takeOver(selectedLead.value.leadId)
  await loadLeadThread(selectedLead.value.leadId, { silent: true })
}
async function onLeadHandBack() {
  if (!selectedLead.value) return
  await handBack(selectedLead.value.leadId)
  await loadLeadThread(selectedLead.value.leadId, { silent: true })
}
async function onLeadMarkHandled() {
  if (!selectedLead.value) return
  await markLeadHandled(selectedLead.value.leadId)
  await loadLeadThread(selectedLead.value.leadId, { silent: true })
}
// A patient's handover lives on inbox_reply_drafts.handed_over_at
// (patientReplyDraft.ts): cleared, the receptionist may answer them again
// and the row stops saying "Needs human".
async function onPatientMarkHandled() {
  const patientId = selected.value?.patientId
  if (!patientId) return
  const { error } = await supabase.from('inbox_reply_drafts').update({ handed_over_at: null }).eq('conversation_key', patientId)
  if (error) {
    useToast().showToast(t('Could not mark it as handled.', 'No se ha podido marcar como atendida.'), 'error')
    return
  }
  await reloadPatientAiStates()
}
// "Tomar el control" on a patient's conversation (inbox_ai_pauses): the
// receptionist writes nothing there until somebody hands it back, as for a
// lead. The reload after it is what the banner and the row then show, so a
// refused change reads as unchanged.
async function setSelectedPatientPaused(paused: boolean) {
  const patientId = selected.value?.patientId
  if (!patientId || !store.accountId) return
  const error = await setPatientAiPaused(supabase, store.accountId, patientId, paused, myId.value)
  if (error) useToast().showToast(t('Could not change who is answering.', 'No se ha podido cambiar quién responde.'), 'error')
  await reloadPatientAiStates()
}
const onPatientTakeOver = () => setSelectedPatientPaused(true)
const onPatientHandBack = () => setSelectedPatientPaused(false)
// The receptionist is off or at its monthly limit: said in the open thread
// (InboxAiBanner), because the only other sign is drafts not arriving.
const { quiet: receptionistQuiet } = useReceptionistQuiet(hasReceptionist, () => store.accountId)
// Why the receptionist handed the open patient's conversation over, from the
// note it left; the lead thread reads its own.
const patientHandoverReason = computed(() => latestHandoverReason(threadNotes.value))
async function onLeadMedia(media: Parameters<typeof sendLeadMedia>[1]) {
  if (!selectedLead.value) return
  if (await sendLeadMedia(selectedLead.value.leadId, media)) await reloadLeadConversations({ silent: true })
}
// A template to a lead, past the 24h window: the same modal a patient
// thread opens, addressed by lead so the message lands in their thread.
const leadTemplateOpen = ref(false)
async function onLeadTemplateSent() {
  leadTemplateOpen.value = false
  if (!leadThread.value) return
  await Promise.all([loadLeadThread(leadThread.value.id, { silent: true }), reloadLeadConversations({ silent: true })])
}
async function onLeadReply(text: string) {
  if (!selectedLead.value) return
  // The list's preview and unread flag come from the same rows the thread
  // does, so both are refreshed rather than patched in two places.
  if (await replyToLead(selectedLead.value.leadId, text)) await reloadLeadConversations({ silent: true })
}

// "Caduca en 3 h": the patient wrote last, WhatsApp's 24h window shuts soon,
// and what they wrote wants an answer (utils/inboxReplyWindow.ts). `now`
// ticks each minute so the pill appears, and counts down, on its own.
const now = ref(Date.now())
let nowTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => (nowTimer = setInterval(() => (now.value = Date.now()), 60000)))
onUnmounted(() => clearInterval(nowTimer))
function patientWindowPill(c: Conversation) {
  const m = c.lastMessage
  return m ? replyWindowPill({ direction: m.direction, channel: m.channel, at: m.created_at, body: m.body_preview, mediaType: m.media_type }, now.value) : null
}
function leadWindowPill(c: (typeof leadConversations.value)[number]) {
  if (!c.lastDirection) return null
  return replyWindowPill({ direction: c.lastDirection, channel: c.channel, at: c.lastMessageAt, body: c.preview, mediaType: c.lastMediaType }, now.value)
}


// Archived is a view of its own with no leads in it, so "Leads" there would
// blank the list and show nothing in its place. The filter only bites where
// there are two kinds of row to tell apart.
const filteredConversations = computed(() => {
  if (sourceFilter.value === 'leads' && hasGrowth.value && view.value !== 'archived') return []
  // The query brought the warning period; what is left is the closings.
  let list = expiringOnly.value ? conversations.value.filter((c) => patientWindowPill(c)) : conversations.value
  if (aiFilter.value === 'ai_handling') list = list.filter((c) => c.patientId && patientAiStates.value[c.patientId] === 'handling')
  else if (aiFilter.value === 'needs_human') list = list.filter((c) => c.patientId && patientAiStates.value[c.patientId] === 'needs_human')
  else if (aiFilter.value === 'draft_ready') list = list.filter((c) => c.patientId && patientDrafts.value.has(c.patientId))
  return list
})
// The chip's count: patients' and leads' alike, in this view.
const expiringCount = computed(() => {
  if (view.value !== 'active') return 0
  const patients = expiringRows.value.filter((r) => replyWindowPill({ direction: r.last_direction, channel: r.last_channel, at: r.last_at, body: r.last_body, mediaType: r.last_media_type }, now.value)).length
  return patients + leadConversationsInView.value.filter((c) => leadWindowPill(c)).length
})
// A follow-up sits at the time it came due, as the list query orders it.
function leadSortAt(c: { key: string; lastMessageAt: string }) {
  const s = leadSnoozes.value[c.key]
  return leadSnoozeState(c) === 'follow_up' && s ? Math.max(Date.parse(c.lastMessageAt), Date.parse(s.snoozed_until)) : Date.parse(c.lastMessageAt)
}

// Leads and patient threads in one list, ordered by their last message.
// Leads used to sit above every patient thread, so a lead from last week
// outranked a patient who wrote five minutes ago. Patient threads arrive a
// page at a time and leads all at once, so while there are older threads
// still to load, a lead older than the oldest one showing is held back --
// placed now, it would sit at the bottom of page one, above patients who
// wrote after it. "Load older conversations" brings it in at its place.
type ListRow = { kind: 'lead'; c: (typeof leadConversations.value)[number]; at: number } | { kind: 'patient'; c: Conversation; at: number }
const listRows = computed<ListRow[]>(() => {
  let patients = filteredConversations.value
  // Expiring runs oldest first, and is a handful: nothing to hold back.
  const oldest = hasMore.value && patients.length && !expiringOnly.value ? Date.parse(patients[patients.length - 1]!.lastMessage!.created_at) : null
  let leads = visibleLeadConversations.value.filter((c) => oldest === null || Date.parse(c.lastMessageAt) >= oldest)
  // Under Needs reply the conversation that is open stays in the list until
  // another is opened. Opening one marks it read and answering it makes it
  // theirs to reply to -- either takes it out of the view -- and a row that
  // vanished on the very click that opened it read as a glitch.
  const keep = replyParam() === 'needs_reply' && selectedKey.value && !notKept.value.has(selectedKey.value) ? selectedKey.value : null
  if (keep && selectedLead.value && sourceFilter.value !== 'patients' && !leads.some((c) => c.key === keep)) leads = [...leads, selectedLead.value]
  else if (keep && !selectedLead.value && selected.value?.lastMessage && sourceFilter.value !== 'leads' && !patients.some((c) => c.key === keep)) patients = [...patients, selected.value]
  return [
    ...leads.map((c): ListRow => ({ kind: 'lead', c, at: expiringOnly.value ? -Date.parse(c.lastMessageAt) : view.value === 'snoozed' ? -Date.parse(leadSnoozes.value[c.key]?.snoozed_until ?? c.lastMessageAt) : leadSortAt(c) })),
    ...patients.map((c): ListRow => ({ kind: 'patient', c, at: expiringOnly.value ? -Date.parse(c.lastMessage!.created_at) : view.value === 'snoozed' ? -Date.parse(c.snoozedUntil ?? c.lastMessage!.created_at) : Date.parse(c.sortAt ?? c.lastMessage!.created_at) })),
  ].sort((a, b) => b.at - a.at)
})

// Bulk select: "Select" enters the mode, clicking rows checks them, then
// mark-unread or delete applies to everything checked at once.
const selectionMode = ref(false)
const selectedKeys = ref<Set<string>>(new Set())
function toggleSelectKey(key: string) {
  const next = new Set(selectedKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  selectedKeys.value = next
}
function exitSelectionMode() {
  selectionMode.value = false
  selectedKeys.value = new Set()
}
function onRowClick(c: Conversation) {
  cancelPrefetch()
  if (selectionMode.value) {
    toggleSelectKey(c.key)
    return
  }
  selectConversation(c)
}


const selectedKey = ref<string | null>(null)
// A brand-new conversation started via "New" has no rows yet, so it can't
// come from the list -- it lives here until the first template send lands it
// in the real table. A conversation opened from a push notification that is
// not on the loaded page is fetched on its own into `openedRow`.
const draftConversation = ref<Conversation | null>(null)
const openedRow = ref<InboxRow | null>(null)
// The last version of the open conversation the list held. Under "Needs
// reply", answering someone moves their thread out of the list -- it is
// awaiting them now -- and without this the conversation being written in
// closed the moment the reply went.
const keptSelected = ref<Conversation | null>(null)
// Archived on purpose: it leaves the list, and the thread closes, as before.
const notKept = ref(new Set<string>())
watch(
  () => conversations.value.find((c) => c.key === selectedKey.value) ?? null,
  (c) => {
    if (c) keptSelected.value = c
  },
)
const selected = computed<Conversation | null>(() => {
  const inList = conversations.value.find((c) => c.key === selectedKey.value)
  if (inList) return inList
  if (openedRow.value?.conversation_key === selectedKey.value) return toConversation(openedRow.value)
  if (draftConversation.value?.key === selectedKey.value) return draftConversation.value
  return keptSelected.value?.key === selectedKey.value && !notKept.value.has(keptSelected.value.key) ? keptSelected.value : null
})

// The open conversation's own messages, oldest first, with this tab's
// unconfirmed sends at the end.
//
// `threadKey` is the conversation `threadMessages` belongs to. Switching used
// to leave the previous conversation's messages on screen, under the new
// person's name, until the new ones arrived -- which read as the Inbox being
// slow to change conversation, and meanwhile worked out the reply channel and
// the 24-hour window from someone else's thread. Now a switch shows that
// conversation's own last-known messages at once (threadCache), or nothing
// and a loading state, and refreshes behind it.
const threadMessages = ref<Message[]>([])
const threadKey = ref<string | null>(null)
const threadLoading = ref(false)
const threadError = ref(false)
const THREAD_COLUMNS = 'id, patient_id, phone_number, external_contact_id, direction, status, body_preview, template_name, media_type, media_storage_path, media_mime_type, media_filename, channel, created_at, sent_by_ai, contact_reaction, clinic_reaction, origin'

// Each conversation's last-loaded messages, newest-used last, so going back
// to one is instant. Always refreshed on open; only ever a head start.
const THREAD_CACHE_SIZE = 40
const threadCache = new Map<string, Message[]>()
function cacheThread(key: string, messages: Message[]) {
  threadCache.delete(key)
  threadCache.set(key, messages)
  if (threadCache.size > THREAD_CACHE_SIZE) threadCache.delete(threadCache.keys().next().value!)
}
// One request per conversation at a time: a hover that started loading it and
// the click that follows share the same request instead of sending two.
const threadInflight = new Map<string, Promise<Message[] | null>>()

function fetchThread(c: Conversation): Promise<Message[] | null> {
  const running = threadInflight.get(c.key)
  if (running) return running
  const request = fetchThreadUncached(c).finally(() => threadInflight.delete(c.key))
  threadInflight.set(c.key, request)
  return request
}

let threadToken = 0
async function loadThread(c: Conversation | null, opts: { silent?: boolean } = {}) {
  const token = ++threadToken
  if (!c) {
    threadMessages.value = []
    threadKey.value = null
    return
  }
  if (!opts.silent) threadLoading.value = true
  threadError.value = false
  // A refresh of the thread already on screen asks only for what can have
  // changed -- what is newer, and the last day's, whose ticks can still move --
  // instead of its newest 300 again, every minute and after every message.
  const onScreen = opts.silent && threadKey.value === c.key && threadMessages.value.length > 0
  const messages = onScreen ? await refreshThreadTail(c, threadMessages.value) : await fetchThread(c)
  if (token !== threadToken) return
  threadLoading.value = false
  if (!messages) {
    // Only worth saying when there is nothing of theirs on screen to fall
    // back on; a failed background refresh keeps what is already shown.
    threadError.value = threadKey.value !== c.key
    return
  }
  cacheThread(c.key, messages)
  threadMessages.value = messages
  threadKey.value = c.key
}

// Started when the pointer rests on a row, so the click usually finds the
// conversation already loaded. Skipped for anything cached or already loading.
let prefetchTimer: ReturnType<typeof setTimeout> | undefined
function prefetchThread(c: Conversation) {
  clearTimeout(prefetchTimer)
  if (threadCache.has(c.key) || threadInflight.has(c.key)) return
  prefetchTimer = setTimeout(() => {
    if (threadCache.has(c.key) || threadInflight.has(c.key)) return
    fetchThread(c).then((messages) => {
      if (messages && !threadCache.has(c.key)) cacheThread(c.key, messages)
    })
  }, 120)
}
function cancelPrefetch() {
  clearTimeout(prefetchTimer)
}

/** The thread on screen with its last day read again (utils/inboxThreadTail.ts). */
async function refreshThreadTail(c: Conversation, current: Message[]): Promise<Message[] | null> {
  const sinceMs = threadTailSince(current)
  const tail = await fetchThreadUncached(c, new Date(sinceMs).toISOString())
  return tail ? mergeThreadTail(current, tail, sinceMs) : null
}

async function fetchThreadUncached(c: Conversation, since?: string): Promise<Message[] | null> {
  let wa = withoutLeadThreads(supabase.from('whatsapp_messages').select(THREAD_COLUMNS))
  if (since) wa = wa.gt('created_at', since)
  if (c.patientId) wa = wa.eq('patient_id', c.patientId)
  else if (c.phoneNumber) wa = wa.eq('phone_number', c.phoneNumber).is('patient_id', null)
  else if (c.externalContactId) wa = wa.eq('external_contact_id', c.externalContactId).is('patient_id', null)
  else return []
  const [{ data: waData, error }, app] = await Promise.all([
    wa.order('created_at', { ascending: false }).limit(300),
    c.patientId
      ? (since
          ? supabase.from('patient_app_messages').select('id, patient_id, direction, body, created_at, sent_by_ai, sent_by_patient_id').eq('patient_id', c.patientId).gt('created_at', since).order('created_at', { ascending: false }).limit(300)
          : supabase.from('patient_app_messages').select('id, patient_id, direction, body, created_at, sent_by_ai, sent_by_patient_id').eq('patient_id', c.patientId).order('created_at', { ascending: false }).limit(300))
      : Promise.resolve({ data: [] as { id: string; patient_id: string; direction: string; body: string; created_at: string; sent_by_ai: boolean; sent_by_patient_id: string | null }[], error: null }),
  ])
  // A failed read keeps whatever is on screen rather than emptying the
  // conversation -- an empty thread is what offers to start it with a template.
  if (error || app.error) return null
  // Written by a family member for this patient: whose name to show on it.
  const senderIds = [...new Set((app.data ?? []).map((m) => m.sent_by_patient_id).filter((id): id is string => !!id))]
  const senders = new Map<string, string>()
  if (senderIds.length) {
    const { data: people } = await supabase.from('patients').select('id, first_name, last_name').in('id', senderIds)
    for (const p of people ?? []) senders.set(p.id, `${p.first_name} ${p.last_name ?? ''}`.trim())
  }
  // In-app messages are normalized into the same Message shape so the thread
  // (ticks, media, retry) doesn't need to know two tables exist.
  const appMessages: Message[] = (app.data ?? []).map((m) => ({
    id: m.id,
    patient_id: m.patient_id,
    phone_number: null,
    external_contact_id: null,
    direction: m.direction,
    status: 'sent',
    body_preview: m.body,
    template_name: null,
    media_type: null,
    media_storage_path: null,
    media_mime_type: null,
    media_filename: null,
    channel: 'in_app',
    created_at: m.created_at,
    sent_by_ai: m.sent_by_ai,
    sent_by_name: m.sent_by_patient_id ? (senders.get(m.sent_by_patient_id) ?? t('A family member', 'Un familiar')) : null,
  }))
  return [...((waData ?? []) as Message[]), ...appMessages].sort((a, b) => a.created_at.localeCompare(b.created_at))
}
const thread = computed(() => {
  if (!selectedKey.value) return []
  const pending = pendingMessages.value.filter((m) => keyOf(m) === selectedKey.value)
  const own = threadKey.value === selectedKey.value ? threadMessages.value : []
  return mergePendingIntoThread(own, pending, keptKeys.value)
})
// Whether the thread on screen is the selected conversation's, rather than
// still on its way. The composer's channel, 24-hour window and "new
// conversation" prompt are all read from the thread, so they wait for it.
const threadReady = computed(() => !!selectedKey.value && threadKey.value === selectedKey.value)
// Receipts patch threadMessages in place (onMessageUpdate); the cache follows.
watch(threadMessages, (messages) => {
  if (threadKey.value) cacheThread(threadKey.value, messages)
})
watch(selectedKey, (key) => {
  const cached = key ? threadCache.get(key) : undefined
  threadMessages.value = cached ?? []
  threadKey.value = cached ? key : null
  loadThread(selected.value, { silent: !!cached })
})

// Auto-scroll, WhatsApp-style: snap to the bottom when a conversation is
// opened, and keep following new messages only while already at the bottom
// -- scrolling up to read history shouldn't get yanked back down by an
// incoming message. That case (and any message sent/received while
// scrolled up) surfaces the floating "jump to latest" button instead.
const threadScrollEl = ref<HTMLElement | null>(null)
const showJumpToLatest = ref(false)

function isThreadNearBottom(threshold = 120) {
  const el = threadScrollEl.value
  if (!el) return true
  return el.scrollHeight - el.scrollTop - el.clientHeight < threshold
}
function scrollThreadToBottom(smooth = false) {
  const el = threadScrollEl.value
  if (!el) return
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? smoothScroll() : 'auto' })
}
// nextTick alone lands a few pixels short -- it resolves once Vue has
// patched the DOM, but the browser hasn't necessarily run layout yet, so
// el.scrollHeight can still reflect the pre-update height. Waiting a frame
// after nextTick gives layout a chance to catch up first.
function scrollThreadToBottomNextFrame(smooth = false) {
  nextTick(() => requestAnimationFrame(() => scrollThreadToBottom(smooth)))
}
function onThreadScroll() {
  showJumpToLatest.value = !isThreadNearBottom()
}
function jumpToLatest() {
  scrollThreadToBottomNextFrame(true)
  showJumpToLatest.value = false
}

// The first messages to arrive for a conversation just opened land at the
// bottom at once. They used to arrive while the scroll position still belonged
// to the previous conversation and were then smooth-scrolled into place, an
// animation that read as the switch itself being slow.
let snapOnArrival = false
watch(selectedKey, () => {
  showJumpToLatest.value = false
  snapOnArrival = true
  scrollThreadToBottomNextFrame(false)
})
watch(thread, () => {
  if (snapOnArrival) {
    if (!threadReady.value) return
    snapOnArrival = false
    scrollThreadToBottomNextFrame(false)
    return
  }
  const wasNearBottom = isThreadNearBottom()
  const isOwnSend = thread.value.at(-1)?.direction === 'outbound'
  if (wasNearBottom || isOwnSend) {
    scrollThreadToBottomNextFrame(true)
  } else {
    showJumpToLatest.value = true
  }
})

const composeOpen = ref(false)
const composeQuery = ref('')
const composeEl = ref<HTMLElement | null>(null)
const composeSearchResults = ref<PatientOption[]>([])
let composeSearchTimer: ReturnType<typeof setTimeout>
watch(composeQuery, (q) => {
  clearTimeout(composeSearchTimer)
  if (!q.trim()) {
    composeSearchResults.value = []
    return
  }
  composeSearchTimer = setTimeout(async () => {
    const { data, error } = await supabase
      .from('patients')
      .select('id, first_name, last_name')
      .or(searchNameFilter(q.trim()))
      .order('first_name')
      .limit(20)
    if (error) throw error
    composeSearchResults.value = data ?? []
  }, 250)
})
const filteredComposePatients = computed(() => (composeQuery.value.trim() ? composeSearchResults.value : patients.value))
function onClickOutsideCompose(e: MouseEvent) {
  if (composeEl.value && !composeEl.value.contains(e.target as Node)) composeOpen.value = false
}
onMounted(() => document.addEventListener('click', onClickOutsideCompose))
onUnmounted(() => document.removeEventListener('click', onClickOutsideCompose))
function startConversationWith(p: PatientOption) {
  composeOpen.value = false
  composeQuery.value = ''
  const existing = conversations.value.find((c) => c.patientId === p.id)
  if (existing) {
    selectedKey.value = existing.key
    return
  }
  const name = `${p.first_name} ${p.last_name ?? ''}`.trim()
  draftConversation.value = { key: p.id, patientId: p.id, phoneNumber: null, name, channel: 'whatsapp', lastMessage: null, unread: false }
  selectedKey.value = p.id
}


// Read status is each person's own (inbox_reads): opening a conversation
// marks it read for me, not for the rest of the team.
async function setReadAt(keys: string[], at: string) {
  if (!store.accountId || !myId.value || keys.length === 0) return
  const unread = at === new Date(0).toISOString()
  // Marked unread holds whoever wrote last (inbox_conversations.unread_for_me).
  // Read now, a follow-up has been seen; marked unread, it stays one.
  rows.value = rows.value.map((r) => (keys.includes(r.conversation_key) ? { ...r, unread_for_me: unread, my_follow_up: unread && r.my_follow_up } : r))
  const leadKeys = keys.filter((k) => k.startsWith('lead:'))
  if (leadKeys.length) leadReads.value = { ...leadReads.value, ...Object.fromEntries(leadKeys.map((k) => [k, at])) }
  await supabase
    .from('inbox_reads')
    .upsert(keys.map((k) => ({ account_id: store.accountId!, team_member_id: myId.value!, conversation_key: k, last_read_at: at })) as never)
  loadCounts()
  refreshNavBadges(['inbox'])
}
async function markRead(key: string) {
  await setReadAt([key], new Date().toISOString())
}

function selectConversation(c: Conversation) {
  draftConversation.value = null
  selectedKey.value = c.key
  if (c.unread) markRead(c.key)
}

// Clicking a push notification lands here with ?open=<conversation key>. The
// conversation may not be on the first page of the list, so it is fetched on
// its own and opened the same way a click on its row would.
const route = useRoute()
onMounted(async () => {
  const key = route.query.open
  if (typeof key !== 'string') return
  if (key.startsWith('lead:')) {
    // Without Growth there is no lead row to open: the lead's messages are a
    // conversation with their number instead (see withoutLeadThreads), so the
    // notification -- which names the lead -- opens that. The tier is only
    // known once the account has loaded.
    await accountLoaded()
    // useGrowthTier re-decides from the store in a watcher of its own.
    await nextTick()
    if (!hasGrowth.value) {
      const leadKey = await conversationKeyForLead(key.slice('lead:'.length))
      if (leadKey) openConversationByKey(leadKey)
      return
    }
    // A converted lead has no row of its own: its thread is the patient's
    // now (20261012055054). The lead's page in Growth still links here by
    // lead, and so does a push sent before the conversion.
    const { data: lead } = await supabase.from('leads').select('patient_id').eq('id', key.slice('lead:'.length)).maybeSingle()
    if (lead?.patient_id) {
      openConversationByKey(lead.patient_id)
      return
    }
    // Lead rows arrive from the Growth endpoint, after mount.
    const stop = watch(leadConversations, (list) => {
      const lead = list.find((c) => c.key === key)
      if (lead) {
        stop()
        selectLeadConversation(lead)
      }
    }, { immediate: true })
    return
  }
  openConversationByKey(key)
})

async function openConversationByKey(key: string) {
  const { data, error } = await supabase.from('inbox_conversations').select('*').eq('conversation_key', key).maybeSingle()
  if (error) throw error
  if (!data) return
  openedRow.value = data as unknown as InboxRow
  selectConversation(toConversation(openedRow.value))
}

/** The key a lead's messages go by in an account without Growth. */
async function conversationKeyForLead(leadId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('whatsapp_messages')
    .select('patient_id, phone_number, external_contact_id')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data ? keyOf(data) : null
}

// --- Archive, unread, assign (single and bulk) ------------------------------------
async function setArchived(keys: string[], archive: boolean) {
  if (keys.length === 0 || !store.teamMember || !store.accountId) return
  const before = notKept.value
  const next = new Set(notKept.value)
  for (const k of keys) archive ? next.add(k) : next.delete(k)
  notKept.value = next
  const { error } = archive
    ? await supabase
        .from('whatsapp_conversation_archives')
        .upsert(keys.map((k) => ({ account_id: store.accountId!, team_member_id: store.teamMember!.id, conversation_key: k })) as never)
    : await supabase.from('whatsapp_conversation_archives').delete().eq('team_member_id', store.teamMember.id).in('conversation_key', keys)
  // Shown as done before the write, so a refused one is put back and said.
  if (error) {
    notKept.value = before
    showToast(archive ? t("Couldn't archive it. Try again.", 'No se ha podido archivar. Inténtalo de nuevo.') : t("Couldn't bring it back. Try again.", 'No se ha podido recuperar. Inténtalo de nuevo.'), 'error')
  }
  // It leaves the view it was in, so the list is re-read rather than patched.
  await loadList({ silent: true })
  refreshNavBadges(['inbox'])
}
async function bulkArchiveSelected(archive: boolean) {
  await setArchived([...selectedKeys.value], archive)
  exitSelectionMode()
}
async function bulkMarkUnreadSelected() {
  await setReadAt([...selectedKeys.value], new Date(0).toISOString())
  exitSelectionMode()
}
function toggleArchiveSelected(key: string) {
  const isArchived = !!selected.value?.archived
  setArchived([key], !isArchived)
}

// Snooze (just for me): out of my list until then, back as a follow-up. A
// snoozed conversation leaves the list it was open in, so it is closed.
const snoozeWhen = (iso: string) => new Date(iso).toLocaleString(t('en-GB', 'es-ES'), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const snoozeNotice = ref('')
let snoozeNoticeTimer: ReturnType<typeof setTimeout> | undefined
async function snoozeKey(key: string, at: string | null) {
  if (!store.teamMember || !store.accountId) return
  const { error } = at
    ? await supabase.from('inbox_snoozes').upsert({ account_id: store.accountId, team_member_id: store.teamMember.id, conversation_key: key, snoozed_until: at, created_at: new Date().toISOString() } as never)
    : await supabase.from('inbox_snoozes').delete().eq('team_member_id', store.teamMember.id).eq('conversation_key', key)
  if (error) {
    snoozeNotice.value = t("Couldn't snooze it. Try again.", 'No se ha podido posponer. Inténtalo de nuevo.')
  } else {
    snoozeNotice.value = at
      ? t(`Snoozed until ${new Date(at).toLocaleString(t('en-GB', 'es-ES'), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.`, `Pospuesta hasta el ${new Date(at).toLocaleString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.`)
      : t('Back in your Inbox.', 'De vuelta en tu bandeja.')
    if (at && selectedKey.value === key) selectedKey.value = null
  }
  clearTimeout(snoozeNoticeTimer)
  snoozeNoticeTimer = setTimeout(() => (snoozeNotice.value = ''), 4000)
  if (key.startsWith('lead:')) await loadLeadState()
  await loadList({ silent: true })
  refreshNavBadges(['inbox'])
}
async function snoozeLead(at: string | null) {
  const lead = selectedLead.value
  if (!lead) return
  if (at) closeLeadThread()
  await snoozeKey(lead.key, at)
}

// Who is looking after a conversation. Shared by the whole team, unlike the
// three above; null takes it off whoever had it.
const assignMenuFor = ref<'thread' | 'bulk' | 'lead' | null>(null)
// Below 1280px there is no room for the patient panel beside the thread, so
// it opens over it from the header instead.
const panelOpen = ref(false)
// Beside the thread from xl up, the patient's column can be put away from the
// header to give the conversation the room; remembered, like the
// notifications line, so it stays the way each person left it.
const panelHidden = useCookie<boolean>('qf_inbox_panel_hidden', { maxAge: 60 * 60 * 24 * 365, default: () => false })
// One button for both: below xl it opens the column as a drawer, from xl it
// shows or hides it in place.
// xl, where the column sits beside the thread rather than over it.
const wide = ref(false)
let wideQuery: MediaQueryList | null = null
function onWideChange() {
  wide.value = !!wideQuery?.matches
}
onMounted(() => {
  wideQuery = window.matchMedia('(min-width: 1280px)')
  onWideChange()
  wideQuery.addEventListener('change', onWideChange)
})
onUnmounted(() => wideQuery?.removeEventListener('change', onWideChange))
function togglePanel() {
  if (wide.value) panelHidden.value = !panelHidden.value
  else panelOpen.value = true
}
const panelToggleLabel = computed(() => {
  if (wide.value && !panelHidden.value) return t('Hide the patient column', 'Ocultar la columna del paciente')
  if (!selected.value?.patientId) return t('Link to a patient', 'Vincular a un paciente')
  return t('Show the patient column', 'Mostrar la columna del paciente')
})
// The header's icon buttons: no border or fill until hovered, named by the
// app's tooltip (data-tip) and for a screen reader by aria-label.
const iconBtn = 'flex h-9 touch:h-11 w-9 touch:w-11 shrink-0 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus'
watch(selectedKey, () => (panelOpen.value = false))
async function assign(keys: string[], memberId: string | null) {
  assignMenuFor.value = null
  if (keys.length === 0 || !store.accountId) return
  const rowsBefore = rows.value
  const ownersBefore = leadOwners.value
  const openedBefore = openedRow.value
  rows.value = rows.value.map((r) => (keys.includes(r.conversation_key) ? { ...r, assigned_to: memberId } : r))
  const owners = { ...leadOwners.value }
  for (const k of keys.filter((k) => k.startsWith('lead:'))) {
    if (memberId) owners[k] = memberId
    else delete owners[k]
  }
  leadOwners.value = owners
  if (openedRow.value && keys.includes(openedRow.value.conversation_key)) openedRow.value = { ...openedRow.value, assigned_to: memberId }
  const { error } = memberId
    ? await supabase
        .from('inbox_assignments')
        .upsert(keys.map((k) => ({ account_id: store.accountId!, conversation_key: k, team_member_id: memberId, assigned_by: myId.value, assigned_at: new Date().toISOString() })) as never)
    : await supabase.from('inbox_assignments').delete().eq('account_id', store.accountId).in('conversation_key', keys)
  // Drawn as assigned before the write. Left that way after a refusal, a
  // conversation looked like someone's while nobody had it -- the one way a
  // patient's message goes unanswered with the screen saying it is in hand.
  if (error) {
    rows.value = rowsBefore
    leadOwners.value = ownersBefore
    openedRow.value = openedBefore
    showToast(memberId ? t("Couldn't assign it. Nobody has it yet.", 'No se ha podido asignar. Todavía no la tiene nadie.') : t("Couldn't unassign it.", 'No se ha podido quitar la asignación.'), 'error')
    return
  }
  // "Mine" and "Unassigned" are lists of exactly this, so re-read them; a
  // silent load brings the counts with it.
  if (tab.value !== 'all') loadList({ silent: true })
  else loadCounts()
}
function onAssignDocClick(e: MouseEvent) {
  if (assignMenuFor.value && !(e.target as HTMLElement).closest('[data-assign-menu]')) assignMenuFor.value = null
}
onMounted(() => document.addEventListener('click', onAssignDocClick))
onUnmounted(() => document.removeEventListener('click', onAssignDocClick))

// An unknown number linked to a patient (InboxUnknownPanel) becomes that
// patient's thread: the list is re-read and the patient's key opened.
async function onLinked(patientId: string) {
  selectedKey.value = null
  await loadList({ silent: true })
  const { data } = await supabase.from('inbox_conversations').select('*').eq('conversation_key', patientId).maybeSingle()
  if (data) openedRow.value = data as unknown as InboxRow
  selectedKey.value = patientId
}


// Shared by the thread-header LabelPicker (one conversation) and the bulk
// bar's LabelPicker (a whole selection) -- both just need "toggle this
// label for these keys," they differ only in how many keys that is.
function applyLabels(byKey: Record<string, string[]>) {
  rows.value = rows.value.map((r) => (byKey[r.conversation_key] ? { ...r, my_label_ids: byKey[r.conversation_key] } : r))
}
async function toggleLabelForKeys(labelId: string, keys: string[]) {
  if (!store.teamMember || !store.accountId || keys.length === 0) return
  // "Applied to all" toggles off for all; anything less than that (none, or
  // a mixed bulk selection) toggles on for whichever don't have it yet --
  // matches the checkbox convention used elsewhere (e.g. patient tag lists)
  // where a partially-applied state fills in rather than clearing first.
  const allApplied = keys.every((k) => myLabelsByKey.value[k]?.includes(labelId))
  const before: Record<string, string[]> = Object.fromEntries(keys.map((k) => [k, myLabelsByKey.value[k] ?? []]))
  const nextByKey: Record<string, string[]> = { ...myLabelsByKey.value }
  let error: { message: string } | null
  if (allApplied) {
    for (const k of keys) nextByKey[k] = (nextByKey[k] ?? []).filter((id) => id !== labelId)
    applyLabels(nextByKey)
    ;({ error } = await supabase.from('whatsapp_conversation_labels').delete().eq('team_member_id', store.teamMember.id).eq('label_id', labelId).in('conversation_key', keys))
  } else {
    const toAdd = keys.filter((k) => !myLabelsByKey.value[k]?.includes(labelId))
    for (const k of toAdd) nextByKey[k] = [...(nextByKey[k] ?? []), labelId]
    applyLabels(nextByKey)
    ;({ error } = await supabase
      .from('whatsapp_conversation_labels')
      .upsert(toAdd.map((k) => ({ account_id: store.accountId!, team_member_id: store.teamMember!.id, conversation_key: k, label_id: labelId })) as never))
  }
  if (error) {
    applyLabels(before)
    showToast(t("Couldn't change the label. Try again.", 'No se ha podido cambiar la etiqueta. Inténtalo de nuevo.'), 'error')
  }
}

async function createLabel(name: string, color: string, applyToKeys: string[]) {
  if (!store.accountId) return
  const { data, error } = await supabase.from('whatsapp_labels').insert({ account_id: store.accountId, name, color, created_by: store.teamMember?.id ?? null }).select('id, name, color').single()
  if (error || !data) {
    // 23505: a label of that name already exists (the picker filters, but
    // two people can create the same one at once).
    showToast(error?.code === '23505' ? t(`There is already a label called "${name}".`, `Ya hay una etiqueta llamada «${name}».`) : t("Couldn't create the label.", 'No se ha podido crear la etiqueta.'), 'error')
    return
  }
  labels.value = [...labels.value, data].sort((a, b) => a.name.localeCompare(b.name))
  if (applyToKeys.length > 0) await toggleLabelForKeys(data.id, applyToKeys)
}


// Signed URLs for media, resolved on demand and cached per storage path --
// the bucket is private, so every view needs its own short-lived URL.
const mediaUrls = ref<Record<string, string>>({})
watch(thread, async (msgs) => {
  const paths = [...new Set(msgs.map((m) => m.media_storage_path).filter((p): p is string => !!p && !mediaUrls.value[p]))]
  if (paths.length === 0) return
  // One request for the lot: a thread of photos was one round trip each.
  const { data } = await supabase.storage.from('whatsapp-media').createSignedUrls(paths, 60 * 30)
  const next = { ...mediaUrls.value }
  for (const r of data ?? []) {
    if (r.path && r.signedUrl) next[r.path] = r.signedUrl
  }
  mediaUrls.value = next
})

// Which channel a reply goes out on: whatever the most recent message in
// the thread used. In-app has no 24h session-window restriction (that's a
// WhatsApp-specific rule) and staff can't cold-start one -- a patient has
// to have sent at least one in-app message first -- so an empty thread
// (a brand-new conversation from "+ New") always defaults to whatsapp.
const replyChannel = computed(() => (thread.value.length === 0 ? 'whatsapp' : thread.value[thread.value.length - 1].channel))
const within24h = computed(() => {
  // Unknown until the thread has loaded -- no "more than 24h" warning, no
  // template prompt, for a conversation that has not arrived yet.
  if (!threadReady.value) return true
  // Neither has a window: the app's thread is ours, and a website visitor
  // reads the answer whenever they next open the chat.
  if (replyChannel.value === 'in_app' || replyChannel.value === 'webchat') return true
  // Whichever channel the reply goes out on -- not always WhatsApp. An
  // Instagram thread's inbound messages carry channel 'instagram', so looking
  // only at WhatsApp ones found nothing and every Instagram conversation read
  // as "more than 24 hours since they last wrote", however recent it was. The
  // composer was shut before the first DM had finished arriving.
  const lastInbound = thread.value.filter((m) => m.direction === 'inbound' && m.channel === replyChannel.value).at(-1)
  if (!lastInbound) return false
  return Date.now() - new Date(lastInbound.created_at).getTime() < 24 * 60 * 60 * 1000
})
const isNewConversation = computed(() => threadReady.value && thread.value.length === 0)

// Internal notes (inbox_notes): the team's, in the thread between the
// messages, never sent. Mentions reach a colleague as an unread conversation
// and a push. Not on a conversation that has no messages yet.
const { notes: threadNotes, saving: noteSaving, error: noteError, add: addNote, remove: removeNote } = useInboxNotes({
  accountId: () => store.accountId,
  // A lead's thread is keyed lead:<id>, as its reads and assignment are;
  // converting the lead moves its notes to the patient's thread.
  conversationKey: () => (selectedLead.value ? selectedLead.value.key : selected.value && !isNewConversation.value ? selected.value.key : null),
  authorId: () => myId.value,
  notifyMentions: (noteId) => useStaffFetch('/api/inbox/note-mentions', { method: 'POST', body: { noteId } }),
})
const noteMode = ref(false)
watch(selectedKey, () => (noteMode.value = false))
async function saveNote(body: string, mentions: string[]) {
  if (await addNote(body, mentions)) {
    noteMode.value = false
    scrollThreadToBottomNextFrame(true)
  }
}
const notesBefore = (i: number) => notesBetween(threadNotes.value, i === 0 ? null : thread.value[i - 1]!.created_at, thread.value[i]!.created_at)
const notesAfterLast = computed(() => notesBetween(threadNotes.value, thread.value.length ? thread.value[thread.value.length - 1]!.created_at : null, null))


const composerText = ref('')
const sending = ref(false)
const sendError = ref('')

// Reacting to a WhatsApp message (ReactionPicker): only inside the window, as
// any reply. Drawn at once and put back if WhatsApp refuses it.
const reactingId = ref<string | null>(null)
const canReact = computed(() => replyChannel.value === 'whatsapp' && within24h.value)
async function reactTo(m: Message, emoji: string) {
  const before = m.clinic_reaction ?? null
  const set = (value: string | null) => {
    const i = threadMessages.value.findIndex((x) => x.id === m.id)
    if (i === -1) return
    const msgs = threadMessages.value.slice()
    msgs[i] = { ...msgs[i]!, clinic_reaction: value }
    threadMessages.value = msgs
  }
  set(emoji || null)
  sendError.value = ''
  try {
    await useStaffFetch('/api/whatsapp/react', { method: 'POST', body: { messageId: m.id, emoji } })
  } catch (err: any) {
    set(before)
    sendError.value = err?.data?.statusMessage ?? err?.statusMessage ?? t('The reaction could not be sent.', 'No se ha podido enviar la reacción.')
  }
}
const templateModalOpen = ref(false)

// The patient's next visit, in the thread header (useNextVisit).
const { next: nextVisit, loaded: nextVisitLoaded } = useNextVisit(() => selected.value?.patientId)
// Whether our WhatsApps reach them at all (terms not accepted, no WhatsApp on
// the number...). Asked again whenever a status or a message lands on this
// thread, so the warning goes the moment one is delivered or they write.
const { unreachableSince, reload: reloadReach } = useWhatsappReach(() => ({
  accountId: store.accountId,
  patientId: selected.value?.patientId ?? null,
  phone: selected.value?.patientId ? null : selected.value?.phoneNumber ?? null,
}))
watch(
  () => (thread.value.length ? `${thread.value.length}|${thread.value.slice(-5).map((m) => m.status).join(',')}` : ''),
  (now, before) => {
    if (before) reloadReach().catch(() => {})
  },
)
const nextVisitWhen = (iso: string) => new Date(iso).toLocaleString(t('en-GB', 'es-ES'), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// "Acciones" in the header (InboxChatActions): book them, open their record,
// or put the booking or a payment link in the reply -- at the cursor of the
// message bar (InboxComposer), which owns the box.
const requestOrigin = useRequestURL().origin
const canBookFromChat = computed(() => isRouteAllowed(store, '/calendar'))
const canPayFromChat = computed(() => store.isOwner || store.permissions.billing_access === true)
// Someone who is not a patient yet -- a Growth lead, or a WhatsApp number no
// record has -- signed up from the conversation's header (InboxSignupSheet):
// "Crear paciente", or "Reservar", which books them straight after.
const { can: canDo, scope: permScope } = usePermission()
const canSignUp = computed(() => canDo('patients_edit'))
const canSignUpNumber = computed(() => !!selected.value && !selected.value.patientId && !!selected.value.phoneNumber && !ID_CHANNELS.has(replyChannel.value) && !isNewConversation.value && canSignUp.value)
const signup = ref<{ intent: 'book' | 'create'; leadId: string | null; phoneNumber: string | null; name: string } | null>(null)
const leadThreadRef = ref<{ insert: (text: string) => void } | null>(null)
async function onSignedUp(patientId: string, book: boolean) {
  const wasLead = !!signup.value?.leadId
  signup.value = null
  if (book) {
    await navigateTo({ path: '/calendar', query: { patient: patientId } })
    return
  }
  // The lead's messages now belong to the patient: their thread, not the lead's.
  if (wasLead) {
    closeLeadThread()
    await reloadLeadConversations({ silent: true })
  }
  await onLinked(patientId)
}
const composerBar = ref<{ insertReply: (text: string) => void; focus: () => void } | null>(null)

// j/k move through the list, u jumps to the next unread one, r goes to the
// reply (useShortcuts; listed under "?"). Off while selecting several.
function openRow(row: ListRow) {
  if (row.kind === 'lead') selectLeadConversation(row.c)
  else onRowClick(row.c)
  nextTick(() => document.querySelector(`[data-key="${CSS.escape(row.c.key)}"]`)?.scrollIntoView({ block: 'nearest' }))
}
function stepConversation(dir: 1 | -1) {
  const rows = listRows.value
  if (selectionMode.value || rows.length === 0) return
  const at = rows.findIndex((r) => r.c.key === selectedKey.value)
  const to = at < 0 ? (dir > 0 ? 0 : rows.length - 1) : at + dir
  if (to >= 0 && to < rows.length) openRow(rows[to]!)
}
function nextUnread() {
  const rows = listRows.value
  if (selectionMode.value || rows.length === 0) return
  const at = rows.findIndex((r) => r.c.key === selectedKey.value)
  for (let i = 1; i <= rows.length; i++) {
    const row = rows[(at + i + rows.length) % rows.length]!
    if (row.c.unread && row.c.key !== selectedKey.value) return openRow(row)
  }
}
useShortcuts({
  j: () => stepConversation(1),
  k: () => stepConversation(-1),
  u: () => nextUnread(),
  r: () => composerBar.value?.focus(),
})

// "Redactar respuesta" (InboxReplyDraft) is offered when the patient wrote
// last -- there is something to answer -- and its one-tap Send goes the way
// a typed reply does.
const theyWroteLast = computed(() => thread.value.at(-1)?.direction === 'inbound')
// A reply the receptionist wrote without being asked (receptionist-draft-cron,
// inbox_reply_drafts), keyed by the conversation -- the patient's id.
function storedReplyDraft(patientId: string) {
  return {
    load: async () => {
      const { data } = await supabase
        .from('inbox_reply_drafts')
        .select('body')
        .eq('conversation_key', patientId)
        .is('dismissed_at', null)
        .maybeSingle()
      return data?.body ?? null
    },
    dismiss: async () => {
      await supabase.from('inbox_reply_drafts').update({ dismissed_at: new Date().toISOString() }).eq('conversation_key', patientId).is('dismissed_at', null)
    },
  }
}

// The receptionist's "Draft a reply", for a patient who wrote last inside
// WhatsApp's window. Computed here so the composer row knows whether to show.
const showReplyDraft = computed(() => !noteMode.value && within24h.value && threadReady.value && unref(hasReceptionist) && !!selected.value?.patientId && theyWroteLast.value)
function sendDraft(text: string) {
  composerText.value = text
  sendText()
}
function insertReply(text: string) {
  if (composerBar.value) composerBar.value.insertReply(text)
  else composerText.value += text
}

// What it takes to redo a send: kept per pending/failed message id so a
// failed bubble can be retried in place (same id, same position in the
// thread) rather than the user having to retype or reattach anything.
// Cleared once a send actually succeeds.
type RetryPayload =
  | { kind: 'text'; text: string; channel: string }
  | { kind: 'media'; mediaBase64: string; mediaMimeType: string; mediaFilename: string; mediaKind: 'image' | 'video' | 'audio' | 'document' }
const retryPayloads = ref<Record<string, RetryPayload>>({})

async function performTextSend(tempId: string, text: string, channel: string, target: Conversation) {
  sending.value = true
  try {
    if (channel === 'in_app') {
      if (!target.patientId) throw new Error('In-app messages require a linked patient')
      await useStaffFetch('/api/patient-messages/send', { method: 'POST', body: { patientId: target.patientId, text } })
    } else if (channel === 'instagram') {
      // Its own route: a recipient here is an IGSID, not a phone number, so
      // whatsapp/inbox-send has nothing to send to. Everything that was not
      // in-app used to go there, which meant /api/instagram/send existed and
      // shipped and was never once called -- an Instagram reply was posted to
      // WhatsApp with no number and failed.
      if (!target.externalContactId) throw new Error('This Instagram conversation has no sender id')
      await useStaffFetch('/api/instagram/send', { method: 'POST', body: { recipientId: target.externalContactId, text } })
    } else if (channel === 'messenger' || channel === 'webchat') {
      // The same reasoning: addressed by the id they wrote from, which the
      // route turns back into their lead.
      if (!target.externalContactId) throw new Error('This conversation has no sender id')
      await useStaffFetch(channel === 'messenger' ? '/api/messenger/send' : '/api/webchat/send', { method: 'POST', body: { recipientId: target.externalContactId, text } })
    } else {
      await useStaffFetch('/api/whatsapp/inbox-send', {
        method: 'POST',
        body: {
          patientId: target.patientId ?? undefined,
          phoneNumber: target.patientId ? undefined : target.phoneNumber,
          text,
        },
      })
    }
    // Flip the pending bubble to "sent" in place, same array entry and same
    // v-for key, before the reconcile below -- Vue can patch the icon alone
    // with no layout shift. Swapping straight to the real server row here
    // instead would change the element's key mid-transition (tempId -> real
    // id), forcing a full remount at the exact moment the icon changes,
    // which is what read as a visible "jump" on the sent tick appearing.
    pendingMessages.value = pendingMessages.value.map((m) => (m.id === tempId ? { ...m, status: 'sent' } : m))
    await Promise.all([loadThread(target, { silent: true }), loadList({ silent: true })])
    settlePending(tempId, threadMessages.value)
    delete retryPayloads.value[tempId]
  } catch (err: any) {
    sendError.value = withServerDetail(t("Couldn't send the message.", 'No se ha podido enviar el mensaje.'), err, t('Details:', 'Detalle:'))
    pendingMessages.value = pendingMessages.value.map((m) => (m.id === tempId ? { ...m, pending: false, status: 'failed' } : m))
  } finally {
    sending.value = false
  }
}

async function sendText() {
  // The reply channel is read from the thread, so a send waits for it: a
  // message typed into a conversation still loading would otherwise go out
  // as WhatsApp whatever channel the person actually uses.
  if (!composerText.value.trim() || !selected.value || !threadReady.value) return
  sendError.value = ''
  const text = composerText.value.trim()
  const channel = replyChannel.value
  const target = selected.value
  composerText.value = ''

  const tempId = `pending-${Date.now()}`
  retryPayloads.value[tempId] = { kind: 'text', text, channel }
  pendingMessages.value = [
    ...pendingMessages.value,
    {
      id: tempId,
      patient_id: target.patientId,
      phone_number: target.phoneNumber,
      external_contact_id: target.externalContactId ?? null,
      direction: 'outbound',
      status: 'pending',
      body_preview: text,
      template_name: null,
      media_type: null,
      media_storage_path: null,
      media_mime_type: null,
      media_filename: null,
      channel,
      created_at: new Date().toISOString(),
      pending: true,
      notBefore: newestInConversation(threadMessages.value, target.key),
    },
  ]
  await performTextSend(tempId, text, channel, target)
}

async function performMediaSend(
  tempId: string,
  mediaBase64: string,
  mediaMimeType: string,
  mediaFilename: string,
  mediaKind: 'image' | 'video' | 'audio' | 'document',
  target: Conversation,
) {
  sending.value = true
  try {
    await useStaffFetch('/api/whatsapp/inbox-send', {
      method: 'POST',
      body: {
        patientId: target.patientId ?? undefined,
        phoneNumber: target.patientId ? undefined : target.phoneNumber,
        mediaBase64,
        mediaMimeType,
        mediaFilename,
        mediaKind,
      },
    })
    pendingMessages.value = pendingMessages.value.map((m) => (m.id === tempId ? { ...m, status: 'sent' } : m))
    await Promise.all([loadThread(target, { silent: true }), loadList({ silent: true })])
    settlePending(tempId, threadMessages.value)
    delete retryPayloads.value[tempId]
  } catch (err: any) {
    sendError.value = withServerDetail(t("Couldn't send the message.", 'No se ha podido enviar el mensaje.'), err, t('Details:', 'Detalle:'))
    pendingMessages.value = pendingMessages.value.map((m) => (m.id === tempId ? { ...m, pending: false, status: 'failed' } : m))
  } finally {
    sending.value = false
  }
}

async function sendMedia(mediaBase64: string, mediaMimeType: string, mediaFilename: string, mediaKind: 'image' | 'video' | 'audio' | 'document') {
  if (!selected.value || !threadReady.value) return
  sendError.value = ''
  const target = selected.value
  const tempId = `pending-${Date.now()}`
  retryPayloads.value[tempId] = { kind: 'media', mediaBase64, mediaMimeType, mediaFilename, mediaKind }
  pendingMessages.value = [
    ...pendingMessages.value,
    {
      id: tempId,
      patient_id: target.patientId,
      phone_number: target.phoneNumber,
      external_contact_id: target.externalContactId ?? null,
      direction: 'outbound',
      status: 'pending',
      body_preview: null,
      template_name: null,
      media_type: mediaKind,
      media_storage_path: null,
      media_mime_type: mediaMimeType,
      media_filename: mediaFilename,
      channel: replyChannel.value,
      created_at: new Date().toISOString(),
      pending: true,
      notBefore: newestInConversation(threadMessages.value, target.key),
    },
  ]
  await performMediaSend(tempId, mediaBase64, mediaMimeType, mediaFilename, mediaKind, target)
}

// Tapping a failed bubble (text or media) retries with the exact same
// payload, in place -- same id, same spot in the thread, just flips back
// to the pending clock icon while it's in flight.
async function retryMessage(m: Message) {
  const payload = retryPayloads.value[m.id]
  if (!payload || !selected.value) return
  sendError.value = ''
  pendingMessages.value = pendingMessages.value.map((p) => (p.id === m.id ? { ...p, pending: true, status: 'pending' } : p))
  if (payload.kind === 'text') {
    await performTextSend(m.id, payload.text, payload.channel, selected.value)
  } else {
    await performMediaSend(m.id, payload.mediaBase64, payload.mediaMimeType, payload.mediaFilename, payload.mediaKind, selected.value)
  }
}



// Fullscreen viewer for tapping any image in the thread (mine or theirs) --
// mediaUrls' signed URL already works as a direct download link.
const lightboxUrl = ref<string | null>(null)
// The image viewer is a modal: Escape closes it and focus comes back to the
// attachment that opened it.
const lightboxPanel = ref<HTMLElement | null>(null)
useFocusTrap(lightboxPanel, () => (lightboxUrl.value = null), () => !!lightboxUrl.value)

async function onTemplateSent() {
  templateModalOpen.value = false
  const key = selectedKey.value
  draftConversation.value = null
  await loadList({ silent: true })
  if (key && !rows.value.some((r) => r.conversation_key === key)) {
    const { data } = await supabase.from('inbox_conversations').select('*').eq('conversation_key', key).maybeSingle()
    if (data) openedRow.value = data as unknown as InboxRow
  }
  loadThread(selected.value, { silent: true })
}

function shortTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
// The conversation list's timestamp, WhatsApp-style: a bare hour today loses
// meaning for anything older, so it steps down in precision the further back
// it goes -- hour today, "Yesterday", the weekday name within the last week,
// then a full date beyond that.
function listTime(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86400000)
  if (diffDays === 0) return shortTime(iso)
  if (diffDays === 1) return t('Yesterday', 'Ayer')
  if (diffDays > 1 && diffDays < 7) return d.toLocaleDateString([], { weekday: 'long' })
  const dayMonth = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`
  // The year only when it is not this one: in a 390px column "/2026" on
  // every row was noise, and its absence is what marks last year's threads.
  return d.getFullYear() === now.getFullYear() ? dayMonth : `${dayMonth}/${d.getFullYear()}`
}
function relativeDay(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const diffDays = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000)
  if (diffDays === 0) return t('Today', 'Hoy')
  if (diffDays === 1) return t('Yesterday', 'Ayer')
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}
const MEDIA_TYPE_LABELS: Record<string, [string, string]> = {
  image: ['Image', 'Imagen'],
  video: ['Video', 'Vídeo'],
  audio: ['Audio', 'Audio'],
  document: ['Document', 'Documento'],
  sticker: ['Sticker', 'Sticker'],
}
function mediaTypeLabel(mediaType: string): string {
  const pair = MEDIA_TYPE_LABELS[mediaType]
  if (pair) return t(pair[0], pair[1])
  return `${mediaType[0].toUpperCase()}${mediaType.slice(1)}`
}
function previewText(m: Message) {
  if (m.media_type) return `${mediaTypeLabel(m.media_type)}${m.body_preview ? ` — ${m.body_preview}` : ''}`
  if (m.template_name) return m.body_preview ?? `${t('Template', 'Plantilla')}: ${m.template_name}`
  return m.body_preview ?? '—'
}
// What actually renders as the bubble's text, distinct from previewText
// (used only for the conversation-list row) -- empty for media with no
// caption, since there's nothing to attach the inline time+status to.
function bubbleText(m: Message): string {
  if (m.media_type) return m.body_preview ?? ''
  if (m.template_name) return m.body_preview ?? `${t('Template', 'Plantilla')}: ${m.template_name}`
  return m.body_preview ?? ''
}


// Live updates: new inbound/outbound messages land without a manual refresh,
// silently -- re-showing the skeleton on each one was a layout jump. Only the
// list's head and the open thread are re-read, not every message.
//
// A tab nobody is looking at does none of it, and catches up the moment it is
// shown again. Inbox tabs left open
// overnight were re-reading the list, the counts, the badge, the leads and the
// open thread every minute, with nobody there to see it.
let refreshTimer: ReturnType<typeof setTimeout> | undefined
function refreshSoon() {
  if (document.visibilityState === 'hidden') return
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    loadList({ silent: true })
    if (selected.value) loadThread(selected.value, { silent: true })
    // The open lead thread too: it is not a patient thread, and without this
    // a lead's new message only appeared once the thread was opened again.
    // Also when it never arrived: this used to need a thread on screen, so a
    // first load that failed was never tried again and the panel held its
    // skeleton until the page was reloaded.
    if (selectedLead.value) loadLeadThread(selectedLead.value.leadId, { silent: true })
    if (hasGrowth.value) reloadLeadConversations({ silent: true })
    refreshNavBadges(['inbox'])
  }, 400)
}
// Delivery receipts arrive as UPDATEs, three or four per message sent (sent,
// delivered, read), and each one re-read the list, the counts, the thread and
// the badge. The list shows no ticks, so a receipt only changes the open
// thread: its status is patched in place. A message that moved conversation
// (linked to a patient, merged) is not a receipt, and refreshes as a new
// message would. One outside the open thread changes nothing on screen.
function onMessageUpdate(payload: { new: Record<string, unknown> }) {
  const next = payload.new as Partial<Message>
  // A receipt for a message in the open lead thread: its ticks move in
  // place, as a patient thread's do.
  const leadId = payload.new.lead_id
  if (typeof leadId === 'string' && next.id && next.status && leadThread.value?.id === leadId) {
    patchLeadMessageStatus(leadId, next.id, next.status)
  }
  if (typeof leadId === 'string' && next.id && 'contact_reaction' in next && leadThread.value?.id === leadId) {
    patchLeadMessageReaction(leadId, next.id, next.contact_reaction ?? null)
  }
  if (typeof leadId === 'string' && next.id && 'clinic_reaction' in next && leadThread.value?.id === leadId) {
    patchLeadMessageReaction(leadId, next.id, next.clinic_reaction ?? null, 'clinic')
  }
  // The list shows the last message's ticks too -- including the failed
  // warning, which is the one that matters -- so when this update is for a
  // conversation's newest message, its row takes the new status in place.
  // Matched on conversation and send time: a row carries no message id.
  if (next.status && next.created_at) {
    const key = keyOf({ patient_id: next.patient_id ?? null, phone_number: next.phone_number ?? null, external_contact_id: next.external_contact_id ?? null })
    const sentAt = Date.parse(next.created_at)
    const r = rows.value.findIndex((row) => row.conversation_key === key && Date.parse(row.last_at) === sentAt)
    if (r !== -1 && rows.value[r]!.last_status !== next.status) {
      const list = rows.value.slice()
      list[r] = { ...list[r]!, last_status: next.status }
      rows.value = list
    }
  }
  const i = threadMessages.value.findIndex((m) => m.id === next.id)
  if (i === -1) return
  const current = threadMessages.value[i]!
  if (keyOf({ patient_id: next.patient_id ?? null, phone_number: next.phone_number ?? null, external_contact_id: next.external_contact_id ?? null }) !== keyOf(current)) {
    refreshSoon()
    return
  }
  // A receipt moves the ticks; a reaction (or one taken back) changes the
  // chip on the bubble. Both in place.
  const status = next.status ?? current.status
  const reaction = 'contact_reaction' in next ? (next.contact_reaction ?? null) : (current.contact_reaction ?? null)
  const ours = 'clinic_reaction' in next ? (next.clinic_reaction ?? null) : (current.clinic_reaction ?? null)
  if (status === current.status && reaction === (current.contact_reaction ?? null) && ours === (current.clinic_reaction ?? null)) return
  const msgs = threadMessages.value.slice()
  msgs[i] = { ...current, status, contact_reaction: reaction, clinic_reaction: ours }
  threadMessages.value = msgs
}
let channel: ReturnType<typeof supabase.channel> | null = null
onMounted(() => {
  channel = supabase
    .channel('inbox-whatsapp-messages')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'whatsapp_messages', filter: `account_id=eq.${store.accountId}` }, refreshSoon)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'whatsapp_messages', filter: `account_id=eq.${store.accountId}` }, onMessageUpdate)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'patient_app_messages', filter: `account_id=eq.${store.accountId}` }, refreshSoon)
    .subscribe()
})
onUnmounted(() => {
  if (channel) supabase.removeChannel(channel)
})

// Belt-and-suspenders alongside the realtime subscription -- a websocket that
// silently drops (backgrounded tab, network blip) would otherwise leave the
// inbox stale. A minute is enough now that each refresh reads the list's
// head rather than 2,000 messages.
let pollTimer: ReturnType<typeof setInterval> | null = null
// Shown again: whatever changed meanwhile, at once -- and the websocket may
// have dropped while the tab was in the background, so once either way.
function onInboxVisible() {
  if (document.visibilityState === 'visible') refreshSoon()
}
onMounted(() => {
  pollTimer = setInterval(() => refreshSoon(), 60000)
  document.addEventListener('visibilitychange', onInboxVisible)
})
onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer)
  document.removeEventListener('visibilitychange', onInboxVisible)
})

const listEl = ref<HTMLElement | null>(null)
const { pulling, refreshing: pullRefreshing, pullDistance, onTouchStart, onTouchMove, onTouchEnd } = usePullToRefresh(listEl, () => loadList({ silent: true }))

function avatarInitials(name: string) {
  const parts = name.replace(/^\+/, '').split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (/^\d/.test(parts[0])) return '#'
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase()).join('')
}
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Inbox', 'Bandeja de entrada')">
      <!-- The page's one action, as an icon named on hover like every page
      action in the «lujo y simplicidad» screens. -->
      <div v-if="view === 'active'" ref="composeEl" class="relative shrink-0">
        <button
          type="button"
          data-cy="inbox-new"
          class="flex h-9 touch:h-11 w-9 touch:w-11 items-center justify-center rounded-ctl text-ink-600 outline-none hover:bg-surface-subtle hover:text-ink-900 focus-visible:shadow-focus"
          :aria-label="t('New conversation', 'Nueva conversación')"
          :data-tip="composeOpen ? undefined : t('New conversation', 'Nueva conversación')"
          :aria-expanded="composeOpen"
          aria-haspopup="dialog"
          @click="composeOpen = !composeOpen"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V16h0A1.5 1.5 0 0 1 4 14.5z" /><path d="M12 7.5v5M9.5 10h5" /></svg>
        </button>
        <div v-if="composeOpen" class="absolute right-0 top-[calc(100%+4px)] z-30 w-72 rounded-card border border-line bg-surface p-2 shadow-popover">
          <input
            v-model="composeQuery"
            type="search"
            autocomplete="off"
            name="search"
            data-1p-ignore
            data-lpignore="true"
            autofocus
            :aria-label="t('Search patients', 'Buscar pacientes')"
            :placeholder="t('Search patients…', 'Buscar pacientes…')"
            class="h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-700 placeholder:text-ink-faint focus:border-ink-500 focus:outline-none"
          />
          <ul class="mt-1 max-h-64 overflow-y-auto">
            <li v-for="p in filteredComposePatients" :key="p.id">
              <button type="button" class="flex min-h-9 touch:min-h-11 w-full items-center rounded-ctlSm px-2.5 text-left text-[14px] text-ink-700 hover:bg-surface-subtle" @click="startConversationWith(p)">
                {{ p.first_name }} {{ p.last_name ?? '' }}
              </button>
            </li>
            <li v-if="filteredComposePatients.length === 0" class="px-2.5 py-2 text-[13px] text-ink-faint">{{ t('No matches', 'Sin coincidencias') }}</li>
          </ul>
        </div>
      </div>
    </UiPageHeader>
    <div class="flex flex-1 overflow-hidden bg-surface">
      <!-- Conversation list. Full-width on mobile (there's no room for a
      list alongside a thread), swapped for the thread panel once a
      conversation is selected instead of splitting the screen between them.
      From xl the patient panel takes 280-320px on the right as well, so the
      list grows with the window rather than in fixed steps. -->
      <div
        class="w-full flex-col border-r border-line bg-surface md:flex md:w-[340px] md:shrink-0 lg:w-[360px] xl:w-[clamp(340px,25vw,420px)]"
        :class="selected || selectedLead ? 'hidden md:flex' : 'flex'"
        data-cy="inbox-list"
        :data-ready="ready ? 'true' : undefined"
      >
        <InboxTeamSwitch current="patients" variant="tabs" class="px-4" />
        <div class="flex flex-col gap-2 px-3 pb-2 pt-3">
          <template v-if="!selectionMode">
            <div class="flex items-center gap-1">
              <label class="flex h-9 touch:h-11 min-w-0 flex-1 items-center gap-1.5 rounded-ctl border border-line-control bg-surface px-2.5 text-ink-faint focus-within:border-ink-500">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
                <input
                  v-model="search"
                  type="search"
                  autocomplete="off"
                  name="search"
                  data-1p-ignore
                  data-lpignore="true"
                  data-cy="inbox-search"
                  :aria-label="t('Search conversations', 'Buscar conversaciones')"
                  :placeholder="t('Name, number or message', 'Nombre, número o mensaje')"
                  class="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink-900 placeholder:text-ink-faint focus:outline-none"
                />
              </label>
              <!-- Everything that narrows the list besides the two pills,
              and the archived and snoozed lists: grey, with how many are on,
              whenever any of it is. -->
              <div ref="filtersMenuEl" class="relative shrink-0">
                <button
                  type="button"
                  data-cy="inbox-filters"
                  aria-haspopup="menu"
                  :aria-expanded="filtersMenuOpen"
                  :aria-label="filtersLabel"
                  :data-tip="filtersMenuOpen ? undefined : filtersLabel"
                  class="flex h-9 touch:h-11 min-w-9 touch:min-w-11 items-center justify-center gap-1 rounded-ctl px-2 text-[12.5px] outline-none focus-visible:shadow-focus"
                  :class="activeFilterNames.length ? 'bg-chip-bg text-ink-900' : 'text-ink-600 hover:bg-surface-subtle hover:text-ink-900'"
                  @click="filtersMenuOpen = !filtersMenuOpen"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3h11L9.2 8.2v4.3l-2.4 1V8.2z" /></svg>
                  <span v-if="activeFilterNames.length" class="tabular-nums" data-cy="inbox-filters-count">{{ activeFilterNames.length }}</span>
                </button>
                <div v-if="filtersMenuOpen" role="menu" :aria-label="t('Filters', 'Filtros')" class="absolute right-0 top-[calc(100%+4px)] z-30 max-h-[70vh] w-72 overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-popover" data-cy="inbox-filters-menu" @click="closeFiltersOnPick">
                  <p :class="menuHeading">{{ t('Show', 'Mostrar') }}</p>
                  <button
                    v-for="v in [
                      { key: 'active', label: t('Active conversations', 'Conversaciones activas'), cy: 'inbox-view-active' },
                      { key: 'archived', label: t('My archived conversations', 'Mis archivadas'), cy: 'inbox-archived-toggle' },
                      { key: 'snoozed', label: t('What I snoozed', 'Mis pospuestas'), cy: 'inbox-snoozed-toggle' },
                    ]"
                    :key="v.key"
                    type="button"
                    role="menuitemradio"
                    :aria-checked="view === v.key"
                    :data-cy="v.cy"
                    :class="menuRow"
                    @click="view = v.key as 'active' | 'archived' | 'snoozed'"
                  >
                    <span class="flex-1">{{ v.label }}</span>
                    <svg v-if="view === v.key" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
                  </button>
                  <p :class="menuHeading" class="mt-1 border-t border-line-divider pt-2.5">{{ t('Only', 'Solo') }}</p>
                  <button
                    v-for="f in [
                      { key: 'unread', label: t('Unread', 'No leídas'), on: unreadOnly, count: counts.unread, cy: 'inbox-filter-unread', show: true, title: undefined },
                      { key: 'expiring', label: t('Expiring', 'Por caducar'), on: expiringOnly, count: expiringCount, cy: 'inbox-filter-expiring', show: view === 'active', title: t('They wrote last, and the 24-hour window for a free reply closes within 6 hours. Thank-yous and confirmations are left out.', 'Escribió el último y las 24 horas para responder libremente se cierran en menos de 6 horas. No cuenta agradecimientos ni confirmaciones.') },
                      { key: 'awaiting', label: t('Awaiting patient', 'Esperan al paciente'), on: replyFilter === 'awaiting_patient', count: null, cy: 'inbox-filter-awaiting', show: true, title: undefined },
                      { key: 'unassigned', label: t('Unassigned', 'Sin asignar'), on: tab === 'unassigned', count: tabCounts.unassigned, cy: 'inbox-filter-unassigned', show: view === 'active', title: undefined },
                    ].filter((f) => f.show)"
                    :key="f.key"
                    type="button"
                    role="menuitemcheckbox"
                    :aria-checked="f.on"
                    :data-cy="f.cy"
                    :title="f.title"
                    :class="menuRow"
                    @click="toggleOnly(f.key)"
                  >
                    <span class="flex-1">{{ f.label }}</span>
                    <span v-if="f.count" class="tabular-nums text-[12px] text-ink-muted">{{ f.count }}</span>
                    <svg v-if="f.on" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
                  </button>
                  <!-- Only where both kinds exist: leads are Growth's. -->
                  <template v-if="hasGrowth && view !== 'archived'">
                    <button
                      v-for="f in [
                        { key: 'patients', label: t('Patients', 'Pacientes'), count: patientUnreadCount, test: 'filter-patients-only' },
                        { key: 'leads', label: t('Leads', 'Leads'), count: leadUnreadCount, test: 'filter-leads-only' },
                      ]"
                      :key="f.key"
                      type="button"
                      role="menuitemcheckbox"
                      :aria-checked="sourceFilter === f.key"
                      :data-test="f.test"
                      :class="menuRow"
                      @click="sourceFilter = sourceFilter === f.key ? 'all' : (f.key as 'patients' | 'leads')"
                    >
                      <span class="flex-1">{{ f.label }}</span>
                      <span v-if="f.count > 0" class="tabular-nums text-[12px] text-ink-muted">{{ f.count }}</span>
                      <svg v-if="sourceFilter === f.key" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
                    </button>
                  </template>
                  <!-- Growth only. Without the tier there are no AI-handled
                  conversations, so these would filter a list of nothing. -->
                  <template v-if="hasGrowth">
                    <p :class="menuHeading" class="mt-1 border-t border-line-divider pt-2.5">{{ t('AI receptionist', 'Recepcionista IA') }}</p>
                    <button
                      v-for="f in [
                        { key: 'draft_ready', label: t('Draft ready', 'Borrador listo'), count: draftReadyCount, test: 'filter-draft-ready' },
                        { key: 'needs_human', label: t('Needs a person', 'Necesita una persona'), count: needsHumanCount, test: 'filter-needs-human' },
                        { key: 'ai_handling', label: t('AI handling', 'IA gestionando'), count: aiHandlingCount, test: 'filter-ai-handling' },
                      ]"
                      :key="f.key"
                      type="button"
                      role="menuitemcheckbox"
                      :aria-checked="aiFilter === f.key"
                      :data-test="f.test"
                      :class="menuRow"
                      @click="aiFilter = aiFilter === f.key ? 'all' : (f.key as 'ai_handling' | 'needs_human' | 'draft_ready')"
                    >
                      <span class="flex-1">{{ f.label }}</span>
                      <span v-if="f.count > 0" class="tabular-nums text-[12px] text-ink-muted">{{ f.count }}</span>
                      <svg v-if="aiFilter === f.key" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
                    </button>
                  </template>
                  <template v-if="labels.length">
                    <p :class="menuHeading" class="mt-1 border-t border-line-divider pt-2.5">{{ t('Label', 'Etiqueta') }}</p>
                    <button
                      v-for="l in labels"
                      :key="l.id"
                      type="button"
                      role="menuitemradio"
                      :aria-checked="labelFilter === l.id"
                      data-cy="inbox-filter-label"
                      :class="menuRow"
                      @click="labelFilter = labelFilter === l.id ? null : l.id"
                    >
                      <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: l.color }" aria-hidden="true" />
                      <span class="min-w-0 flex-1 truncate">{{ l.name }}</span>
                      <svg v-if="labelFilter === l.id" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
                    </button>
                  </template>
                  <div class="mt-1 flex items-center gap-2 border-t border-line-divider px-1 pt-1.5">
                    <button type="button" data-cy="inbox-select" class="flex min-h-9 touch:min-h-11 flex-1 items-center rounded-ctlSm px-1.5 text-left text-[13px] text-ink-700 hover:bg-surface-subtle" @click="filtersMenuOpen = false; selectionMode = true">
                      {{ t('Select several', 'Seleccionar varias') }}
                    </button>
                    <button v-if="activeFilterNames.length" type="button" data-cy="inbox-filters-clear" class="min-h-9 touch:min-h-11 shrink-0 px-1.5 text-[13px] text-ink-900 underline decoration-line-controlHover underline-offset-[3px]" @click="clearFilters">
                      {{ t('Clear filters', 'Quitar filtros') }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <!-- The one pill group: who is waiting on us, or everything. -->
            <div v-if="view === 'active'" class="flex items-center gap-0.5" data-cy="inbox-pills">
              <button
                type="button"
                data-cy="inbox-filter-needs-reply"
                :aria-pressed="replyFilter === 'needs_reply'"
                :class="[pill, replyFilter === 'needs_reply' ? pillOn : pillOff]"
                :title="t('Conversations where they wrote last, or that are unread for you.', 'Conversaciones donde escribieron los últimos, o que tienes sin leer.')"
                @click="replyFilter = 'needs_reply'"
              >
                {{ t('Needs reply', 'Por responder') }} <span v-if="countsLoaded && tabCounts.needsReply !== null" class="tabular-nums text-[12px] font-normal text-ink-muted">{{ tabCounts.needsReply }}</span>
              </button>
              <button
                type="button"
                data-cy="inbox-filter-all"
                :aria-pressed="replyFilter === 'all'"
                :class="[pill, replyFilter === 'all' ? pillOn : pillOff]"
                @click="replyFilter = 'all'"
              >
                {{ t('All', 'Todas') }} <span v-if="countsLoaded" class="tabular-nums text-[12px] font-normal text-ink-muted">{{ tabCounts.all }}</span>
              </button>
            </div>
            <!-- Archived and snoozed are lists of their own: named, with the
            way back, so nobody takes them for the inbox. -->
            <p v-else class="flex h-7 items-center gap-2 px-1 text-[13px] text-ink-900" data-cy="inbox-view-name">
              <span class="flex-1 font-medium">{{ view === 'archived' ? t('My archived conversations', 'Mis archivadas') : t('What I snoozed', 'Mis pospuestas') }}</span>
              <button type="button" class="text-[12.5px] text-ink-500 underline decoration-line-controlHover underline-offset-[3px] hover:text-ink-900" data-cy="inbox-view-back" @click="view = 'active'">{{ t('Back to the inbox', 'Volver a la bandeja') }}</button>
            </p>
          </template>
          <div v-else role="region" :aria-label="t('Selection', 'Selección')" class="flex flex-col gap-2 border-b border-line-divider pb-2.5" data-cy="inbox-bulk">
            <div class="flex items-center gap-2">
              <strong class="flex-1 text-[13.5px] font-medium text-ink-900">{{ selectedKeys.size === 1 ? t('1 selected', '1 seleccionada') : t(`${selectedKeys.size} selected`, `${selectedKeys.size} seleccionadas`) }}</strong>
              <button type="button" class="h-9 rounded-ctlSm px-2.5 text-[13px] font-normal text-ink-500 hover:text-ink-900" @click="exitSelectionMode">{{ t('Cancel', 'Cancelar') }}</button>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              <div class="relative" data-assign-menu>
                <button
                  type="button"
                  data-cy="inbox-bulk-assign"
                  aria-haspopup="menu"
                  :aria-expanded="assignMenuFor === 'bulk'"
                  :disabled="selectedKeys.size === 0"
                  class="h-8 touch:h-11 rounded-ctl px-2.5 text-[13px] text-ink-700 hover:bg-surface-subtle disabled:opacity-50"
                  @click.stop="assignMenuFor = assignMenuFor === 'bulk' ? null : 'bulk'"
                >
                  {{ t('Assign to…', 'Asignar a…') }}
                </button>
                <div v-if="assignMenuFor === 'bulk'" role="menu" class="absolute left-0 top-[calc(100%+4px)] z-20 w-64 rounded-card border border-line bg-surface p-1.5 shadow-popover">
                  <button v-for="m in team" :key="m.id" type="button" role="menuitem" class="flex min-h-9 touch:min-h-11 w-full items-center rounded-ctlSm px-2.5 text-left text-[14px] text-ink-900 hover:bg-surface-subtle" @click="assign([...selectedKeys], m.id); exitSelectionMode()">
                    {{ m.id === myId ? t(`${m.full_name} (you)`, `${m.full_name} (tú)`) : m.full_name }}
                  </button>
                  <button type="button" role="menuitem" class="flex min-h-9 touch:min-h-11 w-full items-center rounded-ctlSm px-2.5 text-left text-[14px] text-ink-500 hover:bg-surface-subtle" @click="assign([...selectedKeys], null); exitSelectionMode()">
                    {{ t('Unassigned', 'Sin asignar') }}
                  </button>
                </div>
              </div>
              <InboxLabelPicker
                :labels="labels"
                :applied-ids="[]"
                @toggle-label="(id: string) => toggleLabelForKeys(id, [...selectedKeys])"
                @create-label="(name: string, color: string) => createLabel(name, color, [...selectedKeys])"
              />
              <button type="button" data-cy="inbox-bulk-unread" class="h-8 touch:h-11 rounded-ctl px-2.5 text-[13px] text-ink-700 hover:bg-surface-subtle disabled:opacity-50" :disabled="selectedKeys.size === 0" @click="bulkMarkUnreadSelected">
                {{ t('Mark unread', 'Marcar no leídas') }}
              </button>
              <button type="button" data-cy="inbox-bulk-archive" class="h-8 touch:h-11 rounded-ctl px-2.5 text-[13px] text-ink-700 hover:bg-surface-subtle disabled:opacity-50" :disabled="selectedKeys.size === 0" @click="bulkArchiveSelected(view !== 'archived')">
                {{ view === 'archived' ? t('Unarchive', 'Desarchivar') : t('Archive', 'Archivar') }}
              </button>
            </div>
            <span class="text-[12px] text-ink-muted">{{ t('Archive, labels and read status are yours alone. Assigning is seen by the whole team.', 'Archivar, etiquetas y leídas son solo tuyas. Asignar lo ve todo el equipo.') }}</span>
          </div>
        </div>
        <div
          ref="listEl"
          class="flex-1 overflow-y-auto"
          @touchstart="onTouchStart"
          @touchmove="onTouchMove"
          @touchend="onTouchEnd"
        >
          <div
            v-if="pulling || pullRefreshing || pullDistance > 0"
            class="flex items-center justify-center overflow-hidden transition-[height]"
            :style="{ height: pullRefreshing ? '40px' : `${pullDistance}px` }"
          >
            <svg viewBox="0 0 24 24" class="h-4 w-4 text-brand" :class="{ 'animate-spin': pullRefreshing }" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
              <path d="M4 12a8 8 0 0 1 14.5-4.6M20 12a8 8 0 0 1-14.5 4.6" />
              <path d="M17.5 3v5h-5M6.5 21v-5h5" />
            </svg>
          </div>
          <!-- Failed, with rows still on screen: leads from their own
          endpoint, or the rows of the filter before this one. Said above
          them, or they read as this view's answer. -->
          <p
            v-if="!loading && listFailed && (filteredConversations.length > 0 || visibleLeadConversations.length > 0)"
            role="alert"
            class="flex items-start gap-2 border-b border-line-row px-4 py-2.5 text-[12.5px] text-ink-700"
            data-cy="inbox-list-stale"
          >
            <svg width="15" height="15" viewBox="0 0 16 16" class="mt-px shrink-0 text-ink-900" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
            <span class="min-w-0 flex-1">{{ t(`Couldn't refresh this list, so some conversations may be missing or out of date.`, 'No se ha podido actualizar la lista: puede que falten conversaciones o que no estén al día.') }}</span>
            <button type="button" class="shrink-0 text-ink-900 underline decoration-line-controlHover underline-offset-[3px]" @click="loadList()">{{ t('Try again', 'Reintentar') }}</button>
          </p>
          <div v-if="loading">
            <div v-for="i in 5" :key="i" class="flex items-center gap-3 px-4 py-3">
              <UiSkeleton class="h-9 w-9 shrink-0 rounded-full" />
              <div class="min-w-0 flex-1 space-y-1.5">
                <UiSkeleton class="h-3.5 w-32 rounded-ctlSm" />
                <UiSkeleton class="h-3 w-48 rounded-ctlSm" />
              </div>
            </div>
          </div>
          <div
            v-else-if="listFailed && filteredConversations.length === 0 && visibleLeadConversations.length === 0"
            role="alert"
            class="flex flex-col items-start gap-1.5 px-4 py-6 text-[13px] text-ink-muted"
            data-cy="inbox-list-failed"
          >
            <p class="text-ink-900">{{ t(`Couldn't load your conversations`, 'No se han podido cargar tus conversaciones') }}</p>
            <p class="leading-snug">{{ t(`This doesn't mean nobody is waiting: the list couldn't be read. Messages still arrive and nothing has been lost.`, 'No significa que nadie esté esperando: la lista no se ha podido leer. Los mensajes siguen llegando y no se ha perdido nada.') }}</p>
            <button type="button" data-cy="inbox-list-retry" class="mt-1 text-ink-900 underline decoration-line-controlHover underline-offset-[3px]" @click="loadList()">{{ t('Try again', 'Reintentar') }}</button>
          </div>
          <!-- An empty list is one grey sentence, never one that reads as
          failed to load. "Nobody is waiting" is most days' end state, and
          carries the way to everything else. -->
          <div
            v-else-if="filteredConversations.length === 0 && visibleLeadConversations.length === 0"
            class="flex flex-col items-start gap-1 px-4 py-6 text-[13px] text-ink-muted"
            data-cy="inbox-empty"
          >
            <p>{{ emptyList.title }}</p>
            <p v-if="emptyList.description" class="leading-snug">{{ emptyList.description }}</p>
            <button v-if="emptyList.showAll" type="button" data-cy="inbox-show-all" class="mt-1 text-ink-900 underline decoration-line-controlHover underline-offset-[3px]" @click="replyFilter = 'all'">{{ t('Show all conversations', 'Ver todas las conversaciones') }}</button>
          </div>
          <!-- Lead conversations share the patient threads' list, in date
          order, not a section of their own: one person, one thread is the
          whole argument for merging these inboxes rather than shipping a
          second one. Each row: name and time, the last message, then one
          grey line of what it is (channel, deadline, the AI's state). -->
          <template v-for="row in listRows" :key="row.c.key">
            <button
              v-if="row.kind === 'lead'"
              type="button"
              class="flex w-full items-start gap-3 px-4 pt-3 text-left"
              :class="selectedKey === row.c.key && !selectionMode ? 'bg-chip-bg' : 'hover:bg-surface-subtle'"
              data-test="lead-row"
              :data-key="row.c.key"
              :aria-current="selectedKey === row.c.key && !selectionMode ? 'true' : undefined"
              @click="selectLeadConversation(row.c)"
              @mouseenter="prefetchLeadThread(row.c)"
              @mouseleave="cancelLeadPrefetch"
            >
              <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-chip-bg text-[12px] font-medium text-ink-600">
                {{ row.c.initials }}
              </span>
              <div class="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-line-row pb-3">
                <div class="flex items-baseline justify-between gap-2">
                  <span class="truncate text-[13.5px] text-ink-900" :class="row.c.unread ? 'font-semibold' : 'font-normal'">{{ row.c.name }}</span>
                  <span class="shrink-0 text-[11.5px] tabular-nums text-ink-faint">{{ listTime(row.c.lastMessageAt) }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <p class="min-w-0 flex-1 truncate text-[13px]" :class="row.c.unread ? 'text-ink-900' : 'text-ink-muted'">
                    <!-- Said before the message, not after: the row is truncated,
                    and a marker at the end is the part that gets cut off. -->
                    <span v-if="row.c.previewWasNotSent" class="text-ink-900">{{ t('Not sent ·', 'No enviado ·') }} </span>{{ row.c.preview }}
                  </p>
                  <span v-if="row.c.unread" role="img" class="h-[7px] w-[7px] shrink-0 rounded-full bg-brand" :aria-label="t('Unread', 'No leída')" />
                </div>
                <p class="flex min-w-0 items-center gap-1.5 text-[11.5px] text-ink-faint">
                  <span class="min-w-0 flex-1 truncate">
                    <!-- First, because the line truncates from the right and
                    this is what kind of row it is. -->
                    <span data-test="lead-badge">{{ t('Lead', 'Lead') }}</span>
                    <span
                      v-if="leadWindowPill(row.c)"
                      :class="leadWindowPill(row.c)!.urgent ? 'font-medium text-ink-900' : ''"
                      :title="t('They wrote last. A free reply is only possible within 24 hours of their message.', 'Escribió el último. Solo se puede responder libremente durante las 24 horas siguientes a su mensaje.')"
                      data-cy="inbox-row-window"
                    > · {{ t(`Expires in ${leadWindowPill(row.c)!.left}`, `Caduca en ${leadWindowPill(row.c)!.left}`) }}</span>
                    <span v-if="leadSnoozeState(row.c) === 'follow_up'" class="font-medium text-ink-900"> · {{ t('Follow up', 'Seguimiento') }}</span>
                    <span v-else-if="view === 'snoozed' && leadSnoozes[row.c.key]"> · {{ t('Back', 'Vuelve') }} {{ snoozeWhen(leadSnoozes[row.c.key]!.snoozed_until) }}</span>
                    <span> · {{ channelName(row.c.channel) }}</span>
                    <span v-if="row.c.hasDraft" data-test="draft-ready-badge"> · {{ t('Draft ready', 'Borrador listo') }}</span>
                    <span v-if="row.c.aiState === 'handling'"> · {{ t('AI handling', 'IA gestionando') }}</span>
                    <span v-else-if="row.c.aiState === 'paused'"> · {{ t('AI paused', 'IA en pausa') }}</span>
                    <span v-else-if="row.c.aiState === 'needs_human'" class="font-medium text-ink-900"> · {{ t('Needs a person', 'Necesita una persona') }}</span>
                    <span v-else-if="row.c.aiState === 'blocked'" class="font-medium text-ink-900"> · {{ t('Blocked', 'Bloqueado') }}</span>
                  </span>
                  <span
                    v-if="leadOwners[row.c.key]"
                    class="shrink-0 tabular-nums text-ink-muted"
                    :title="t(`Assigned to ${memberName(leadOwners[row.c.key])}`, `Asignada a ${memberName(leadOwners[row.c.key])}`)"
                    data-cy="lead-row-owner"
                  >{{ memberInitials(leadOwners[row.c.key]) }}</span>
                </p>
              </div>
            </button>
            <button
              v-else
              type="button"
              data-cy="inbox-row"
              :data-key="row.c.key"
              :aria-current="selectedKey === row.c.key && !selectionMode ? 'true' : undefined"
              class="flex w-full items-start gap-3 px-4 pt-3 text-left"
              :class="(selectedKey === row.c.key && !selectionMode) || selectedKeys.has(row.c.key) ? 'bg-chip-bg' : 'hover:bg-surface-subtle'"
              @click="onRowClick(row.c)"
              @mouseenter="prefetchThread(row.c)"
              @mouseleave="cancelPrefetch"
            >
              <span
                v-if="selectionMode"
                class="mt-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border"
                :class="selectedKeys.has(row.c.key) ? 'border-ink-900 bg-ink-900 text-surface' : 'border-line-control bg-surface'"
                aria-hidden="true"
              >
                <svg v-if="selectedKeys.has(row.c.key)" viewBox="0 0 16 16" class="h-3 w-3" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M3 8l3.5 3.5L13 5" />
                </svg>
              </span>
              <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-chip-bg text-[12px] font-medium text-ink-600">
                {{ avatarInitials(row.c.name) }}
              </span>
              <div class="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-line-row pb-3">
                <div class="flex items-baseline justify-between gap-2">
                  <p class="truncate text-[13.5px] text-ink-900" :class="row.c.unread ? 'font-semibold' : 'font-normal'">{{ row.c.name }}</p>
                  <span class="shrink-0 text-[11.5px] tabular-nums text-ink-faint">{{ listTime(row.c.lastMessage!.created_at) }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <p class="min-w-0 flex-1 truncate text-[13px]" :class="row.c.unread ? 'text-ink-900' : 'text-ink-muted'">
                    {{ row.c.lastMessage!.direction === 'outbound' ? t('You: ', 'Tú: ') : '' }}{{ previewText(row.c.lastMessage!) }}
                  </p>
                  <span v-if="row.c.unread" role="img" class="h-[7px] w-[7px] shrink-0 rounded-full bg-brand" :aria-label="t('Unread', 'No leída')" data-cy="inbox-row-unread" />
                </div>
                <p class="flex min-w-0 items-center gap-1.5 text-[11.5px] text-ink-faint">
                  <span class="min-w-0 flex-1 truncate">
                    <!-- The deadline first, as the line truncates from the
                    right. In ink when it is close, not in a colour: only
                    money keeps one on these screens. -->
                    <span
                      v-if="patientWindowPill(row.c)"
                      :class="patientWindowPill(row.c)!.urgent ? 'font-medium text-ink-900' : 'text-ink-700'"
                      :title="t('They wrote last. A free reply is only possible within 24 hours of their message.', 'Escribió el último. Solo se puede responder libremente durante las 24 horas siguientes a su mensaje.')"
                      data-cy="inbox-row-window"
                    >{{ t(`Expires in ${patientWindowPill(row.c)!.left}`, `Caduca en ${patientWindowPill(row.c)!.left}`) }} · </span>
                    <span v-if="row.c.followUp" class="font-medium text-ink-900" data-cy="inbox-row-follow-up">{{ t('Follow up', 'Seguimiento') }} · </span>
                    <span v-else-if="row.c.snoozedUntil" data-cy="inbox-row-snoozed">{{ t('Back', 'Vuelve') }} {{ snoozeWhen(row.c.snoozedUntil) }} · </span>
                    <span :title="channelName(row.c.channel)">{{ channelName(row.c.channel) }}</span>
                    <span v-if="row.c.patientId && patientDrafts.has(row.c.patientId)" data-test="draft-ready-badge"> · {{ t('Draft ready', 'Borrador listo') }}</span>
                    <span v-if="row.c.patientId && patientAiStates[row.c.patientId] === 'handling'" data-cy="inbox-row-ai-handling"> · {{ t('AI handling', 'IA gestionando') }}</span>
                    <span v-else-if="row.c.patientId && patientAiStates[row.c.patientId] === 'needs_human'" class="font-medium text-ink-900" data-cy="inbox-row-needs-human"> · {{ t('Needs a person', 'Necesita una persona') }}</span>
                    <span v-else-if="row.c.patientId && patientAiStates[row.c.patientId] === 'paused'" data-cy="inbox-row-ai-paused"> · {{ t('AI paused', 'IA en pausa') }}</span>
                    <template v-for="lid in row.c.labelIds" :key="lid">
                      <span class="ml-1.5 inline-flex items-center gap-1 text-ink-muted"><span class="h-1.5 w-1.5 rounded-full" :style="{ backgroundColor: labels.find((l) => l.id === lid)?.color }" aria-hidden="true" />{{ labels.find((l) => l.id === lid)?.name }}</span>
                    </template>
                  </span>
                  <span
                    v-if="row.c.assignedTo"
                    class="shrink-0 tabular-nums text-ink-muted"
                    :title="t(`Assigned to ${memberName(row.c.assignedTo)}`, `Asignada a ${memberName(row.c.assignedTo)}`)"
                    data-cy="inbox-row-owner"
                  >{{ memberInitials(row.c.assignedTo) }}</span>
                </p>
              </div>
            </button>
          </template>
          <div v-if="hasMore && !loading" class="px-4 py-3">
            <button type="button" data-cy="inbox-load-more" class="text-[13px] text-ink-700 underline decoration-line-controlHover underline-offset-[3px] hover:text-ink-900 disabled:opacity-60" :disabled="loadingMore" @click="loadList({ append: true })">
              {{ loadingMore ? t('Loading…', 'Cargando…') : loadMoreFailed ? t(`Couldn't load them. Try again`, 'No se han podido cargar. Reintentar') : t('Load older conversations', 'Cargar conversaciones anteriores') }}
            </button>
          </div>
        </div>
        <!-- The browser's notifications, while it has not been asked: one
        grey line at the foot of the list, put away for a month with ×. -->
        <p
          v-if="webPush.supported.value && webPush.permission.value === 'default' && !pushBannerDismissed"
          data-cy="push-banner"
          class="flex shrink-0 items-center gap-2 border-t border-line px-4 py-2.5 text-[12.5px] text-ink-muted"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" class="shrink-0" aria-hidden="true"><path d="M4 11V7.5a4 4 0 0 1 8 0V11l1 1.5H3zM6.5 13.5a1.5 1.5 0 0 0 3 0" /></svg>
          <span class="min-w-0 flex-1">{{ t('Browser notifications off', 'Avisos del navegador apagados') }}</span>
          <button type="button" data-cy="push-enable" class="shrink-0 text-ink-900 underline decoration-line-controlHover underline-offset-[3px]" :title="t('Get notified here when a patient messages you, even with the tab in the background.', 'Recibe avisos aquí cuando un paciente te escriba, incluso con la pestaña en segundo plano.')" @click="webPush.register()">{{ t('Turn on', 'Activar') }}</button>
          <button type="button" data-cy="push-not-now" class="-mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-faint hover:bg-surface-subtle hover:text-ink-900" :aria-label="t('Not now', 'Ahora no')" :data-tip="t('Not now', 'Ahora no')" @click="pushBannerDismissed = true">
            <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 3l10 10M13 3 3 13" /></svg>
          </button>
        </p>
      </div>

      <!-- Thread -->
      <div v-if="!selected && !selectedLead" class="hidden flex-1 items-center justify-center text-[13px] text-ink-faint md:flex">
        {{ t('Select a conversation to view messages.', 'Selecciona una conversación para ver los mensajes.') }}
      </div>
      <!-- A lead thread renders its own panel and rail. It shares nothing
      with the block below on purpose: that one sends through the WhatsApp
      API against a real patient row, and a lead has neither. -->
      <template v-else-if="selectedLead">
        <!-- Leads are assigned like any other conversation, from the thread's own header. -->
        <GrowthInboxLeadThread
          v-if="leadThread"
          ref="leadThreadRef"
          v-model:note-mode="noteMode"
          :thread="leadThread"
          :notes="threadNotes"
          :team="team"
          :my-id="myId"
          :note-saving="noteSaving"
          :note-error="noteError"
          @save-note="saveNote"
          @delete-note="removeNote"
          @react="(messageId: string, emoji: string) => leadThread && reactInLeadThread(leadThread.id, messageId, emoji)"
          :sending="leadSending"
          :drafting="leadDrafting"
          @back="selectedKey = null; closeLeadThread()"
          :quiet="receptionistQuiet"
          @take-over="onLeadTakeOver"
          @hand-back="onLeadHandBack"
          @mark-handled="onLeadMarkHandled"
          @send="onLeadReply"
          @send-media="onLeadMedia"
          @send-template="leadTemplateOpen = true"
          @draft-reply="leadThread && draftLeadReply(leadThread.id)"
          @approve-draft="(text) => leadThread && approveLeadDraft(leadThread.id, text)"
          @discard-draft="leadThread && discardLeadDraft(leadThread.id)"
        >
          <template #actions>
            <!-- As on a patient's thread (8 Dec 2026): book them, their
            record -- or, while they are not a patient, signing them up, from
            this conversation and without the lead's drawer -- and ··· for
            the rest. -->
            <NuxtLink
              v-if="leadThread.patientId && canBookFromChat"
              :to="{ path: '/calendar', query: { patient: leadThread.patientId } }"
              :class="iconBtn"
              :aria-label="t('Book a visit', 'Reservar cita')"
              :data-tip="t('Book a visit', 'Reservar cita')"
              data-test="lead-thread-book"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3M8 8.5v3M6.5 10h3" /></svg>
            </NuxtLink>
            <button
              v-else-if="canSignUp && canBookFromChat"
              type="button"
              :class="iconBtn"
              :aria-label="t('Book a visit', 'Reservar cita')"
              :data-tip="t('Book a visit', 'Reservar cita')"
              data-test="lead-thread-book"
              @click="signup = { intent: 'book', leadId: leadThread.id, phoneNumber: null, name: leadThread.name }"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3M8 8.5v3M6.5 10h3" /></svg>
            </button>
            <NuxtLink
              v-if="leadThread.patientId"
              :to="`/patients/${leadThread.patientId}`"
              :class="iconBtn"
              :aria-label="t('Open their record', 'Abrir su ficha')"
              :data-tip="t('Open their record', 'Abrir su ficha')"
              data-test="lead-thread-record"
            >
              <PatientsLedgerIcon name="open" class="h-4 w-4" />
            </NuxtLink>
            <button
              v-else-if="canSignUp"
              type="button"
              :class="iconBtn"
              :aria-label="t('Sign up as a patient', 'Dar de alta como paciente')"
              :data-tip="t('Sign up as a patient', 'Dar de alta como paciente')"
              data-test="lead-thread-convert"
              @click="signup = { intent: 'create', leadId: leadThread.id, phoneNumber: null, name: leadThread.name }"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="6.5" cy="5.5" r="2.5" /><path d="M2 13.5c0-2.4 2-3.8 4.5-3.8 1 0 1.9.2 2.6.6M12 9v5M9.5 11.5h5" /></svg>
            </button>
            <InboxChatActions
              flat
              dots
              cy="lead-more"
              :account-id="store.accountId!"
              :patient-id="leadThread.patientId"
              :base-url="requestOrigin"
              :can-book="canBookFromChat"
              :can-pay="canPayFromChat"
              :pay-link="(invoiceId: string) => useStaffFetch<{ url: string; remainingCents: number }>(`/api/invoices/${invoiceId}/pay-link`, { method: 'POST' })"
              @insert="(text: string) => leadThreadRef?.insert(text)"
            >
              <template #default="{ go }">
                <button type="button" role="menuitem" :class="menuRow" data-cy="lead-assign" @click="go('assign')">
                  <span class="flex-1">{{ t('Assign to…', 'Asignar a…') }}</span>
                  <span class="text-ink-muted">{{ leadOwners[selectedLead.key] ? memberName(leadOwners[selectedLead.key]!) : t('Unassigned', 'Sin asignar') }}</span>
                </button>
                <button type="button" role="menuitem" :class="menuRow" data-cy="thread-snooze" @click="go('snooze')">
                  <span class="flex-1">{{ t('Snooze…', 'Posponer…') }}</span>
                  <span v-if="leadSnoozeState(selectedLead) === 'hidden'" class="text-ink-muted">{{ t('Snoozed', 'Pospuesta') }}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-cy="lead-mark-unread"
                  :class="menuRow"
                  @click="setReadAt([selectedLead!.key], new Date(0).toISOString()); selectedKey = null; closeLeadThread()"
                >
                  {{ t('Mark as unread (just for you)', 'Marcar como no leída (solo para ti)') }}
                </button>
              </template>
              <template #view="{ view, close }">
                <div v-if="view === 'assign'" role="group" :aria-label="t('Assign to', 'Asignar a')" data-cy="lead-assign-menu">
                  <button v-for="m in team" :key="m.id" type="button" role="menuitemradio" :aria-checked="leadOwners[selectedLead.key] === m.id" :class="menuRow" @click="close(); assign([selectedLead!.key], m.id)">
                    <span class="flex-1">{{ m.id === myId ? t(`${m.full_name} (you)`, `${m.full_name} (tú)`) : m.full_name }}</span>
                    <svg v-if="leadOwners[selectedLead.key] === m.id" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
                  </button>
                  <button type="button" role="menuitemradio" :aria-checked="!leadOwners[selectedLead.key]" :class="menuRow" @click="close(); assign([selectedLead!.key], null)">
                    <span class="flex-1 text-ink-500">{{ t('Unassigned', 'Sin asignar') }}</span>
                    <svg v-if="!leadOwners[selectedLead.key]" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
                  </button>
                </div>
                <InboxSnoozeOptions
                  v-else-if="view === 'snooze'"
                  :snoozed-until="leadSnoozeState(selectedLead) === 'hidden' ? leadSnoozes[selectedLead.key]?.snoozed_until : null"
                  @snooze="(at: string) => { close(); snoozeLead(at) }"
                  @unsnooze="close(); snoozeLead(null)"
                />
              </template>
            </InboxChatActions>
          </template>
        </GrowthInboxLeadThread>
        <div v-else-if="leadThreadFailed" role="alert" class="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 bg-surface p-4 text-center text-[13.5px] text-ink-muted" data-test="lead-thread-failed">
          {{ t('This conversation could not be loaded.', 'No se ha podido cargar la conversación.') }}
          <UiBtn variant="secondary" size="sm" @click="loadLeadThread(selectedLead.leadId)">{{ t('Try again', 'Reintentar') }}</UiBtn>
        </div>
        <div v-else class="flex min-w-0 flex-1 flex-col gap-3 bg-surface p-4" data-test="lead-thread-loading">
          <UiSkeleton class="h-9 touch:h-11 w-56 rounded-ctl" />
          <UiSkeleton class="h-16 w-3/4 rounded-card" />
          <UiSkeleton class="ml-auto h-16 w-2/3 rounded-card" />
        </div>
        <GrowthInboxLeadRail v-if="leadThread" :thread="leadThread" />
      </template>
      <!-- v-else-if rather than v-else so the compiler can still narrow
      `selected` to non-null through the branch, which the whole block below
      depends on. -->
      <div v-else-if="selected" class="flex min-w-0 flex-1 flex-col bg-surface">
        <!-- Name and one grey line of who and how; then the actions as
        icons, each named on hover. Assigning and marking unread are in ···,
        and the last icon puts the patient's column away (or, below xl,
        opens it over the thread). -->
        <div class="flex min-h-16 shrink-0 items-center gap-1 border-b border-line px-3 py-2.5 sm:pl-6 sm:pr-4">
          <button
            type="button"
            :class="iconBtn"
            class="-ml-1 md:hidden"
            :aria-label="t('Back to conversations', 'Volver a conversaciones')"
            @click="selectedKey = null"
          >
            <svg width="8" height="13" viewBox="0 0 8 13" fill="none" aria-hidden="true"><path d="M7 1L1 6.5L7 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
          <div class="mr-2 flex min-w-0 flex-1 flex-col gap-0.5">
            <p class="truncate text-[15px] font-semibold text-ink-900" data-cy="thread-name">{{ selected.name }}</p>
            <p class="truncate text-[12.5px] tabular-nums text-ink-muted">
              <!-- Named from the channel itself: anything that was not
              WhatsApp used to be labelled "In-app", Instagram included. -->
              <span data-cy="thread-channel">{{ channelName(replyChannel) }}</span>
              <template v-if="selected.phoneNumber"> · {{ selected.phoneNumber }}</template>
              <template v-else-if="!selected.patientId && !ID_CHANNELS.has(replyChannel)"> · {{ t('No patient linked', 'Sin paciente vinculado') }}</template>
              <!-- What a reply is usually about: their next visit, or none. -->
              <span v-if="selected.patientId && nextVisitLoaded" :class="nextVisit ? '' : 'text-ink-900'" data-cy="thread-next-visit"> · {{ nextVisit ? `${t('Next', 'Próxima')}: ${nextVisitWhen(nextVisit.starts_at)}` : t('Nothing booked', 'Sin cita') }}</span>
              <span v-if="selected.assignedTo && !isNewConversation" data-cy="thread-assignee"> · {{ selected.assignedTo === myId ? t('Assigned to you', 'Asignada a ti') : `${t('Assigned to', 'Asignada a')} ${memberName(selected.assignedTo)}` }}</span>
            </p>
          </div>
          <!-- Three icons (8 Dec 2026): book them, their record -- or, for a
          number no patient has, signing them up -- and ··· for the rest:
          the booking and payment links, labels, assigning, snoozing,
          archiving, marking unread. -->
          <NuxtLink
            v-if="selected.patientId && canBookFromChat"
            :to="`/calendar?patient=${selected.patientId}`"
            :class="iconBtn"
            :aria-label="t('Book a visit', 'Reservar cita')"
            :data-tip="t('Book a visit', 'Reservar cita')"
            data-cy="thread-book"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3M8 8.5v3M6.5 10h3" /></svg>
          </NuxtLink>
          <button
            v-else-if="canSignUpNumber && canBookFromChat"
            type="button"
            :class="iconBtn"
            :aria-label="t('Book a visit', 'Reservar cita')"
            :data-tip="t('Book a visit', 'Reservar cita')"
            data-cy="thread-book"
            @click="signup = { intent: 'book', leadId: null, phoneNumber: selected.phoneNumber, name: selected.name }"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3M8 8.5v3M6.5 10h3" /></svg>
          </button>
          <NuxtLink
            v-if="selected.patientId"
            :to="`/patients/${selected.patientId}`"
            :class="iconBtn"
            :aria-label="t('Open their record', 'Abrir su ficha')"
            :data-tip="t('Open their record', 'Abrir su ficha')"
            data-cy="thread-record"
          >
            <PatientsLedgerIcon name="open" class="h-4 w-4" />
          </NuxtLink>
          <button
            v-else-if="canSignUpNumber"
            type="button"
            :class="iconBtn"
            :aria-label="t('Sign up as a patient', 'Dar de alta como paciente')"
            :data-tip="t('Sign up as a patient', 'Dar de alta como paciente')"
            data-cy="thread-signup"
            @click="signup = { intent: 'create', leadId: null, phoneNumber: selected.phoneNumber, name: selected.name }"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="6.5" cy="5.5" r="2.5" /><path d="M2 13.5c0-2.4 2-3.8 4.5-3.8 1 0 1.9.2 2.6.6M12 9v5M9.5 11.5h5" /></svg>
          </button>
          <InboxChatActions
            flat
            dots
            cy="thread-more"
            :account-id="store.accountId!"
            :patient-id="selected.patientId"
            :base-url="requestOrigin"
            :can-book="canBookFromChat"
            :can-pay="canPayFromChat"
            :pay-link="(invoiceId: string) => useStaffFetch<{ url: string; remainingCents: number }>(`/api/invoices/${invoiceId}/pay-link`, { method: 'POST' })"
            @insert="insertReply"
          >
            <template v-if="!isNewConversation" #default="{ close, go }">
              <button type="button" role="menuitem" :class="menuRow" data-cy="thread-labels" @click="go('labels')">
                <span class="flex-1">{{ t('Labels…', 'Etiquetas…') }}</span>
                <span v-if="myLabelsByKey[selected.key]?.length" class="tabular-nums text-ink-muted">{{ myLabelsByKey[selected.key]!.length }}</span>
              </button>
              <button type="button" role="menuitem" :class="menuRow" data-cy="thread-assign" @click="go('assign')">
                <span class="flex-1">{{ t('Assign to…', 'Asignar a…') }}</span>
                <span class="text-ink-muted">{{ selected.assignedTo ? memberName(selected.assignedTo) : t('Unassigned', 'Sin asignar') }}</span>
              </button>
              <button type="button" role="menuitem" :class="menuRow" data-cy="thread-snooze" @click="go('snooze')">
                <span class="flex-1">{{ t('Snooze…', 'Posponer…') }}</span>
                <span v-if="selected.snoozedUntil && Date.parse(selected.snoozedUntil) > Date.now()" class="text-ink-muted">{{ t('Snoozed', 'Pospuesta') }}</span>
              </button>
              <button type="button" role="menuitem" :class="menuRow" data-cy="thread-archive" @click="close(); toggleArchiveSelected(selected!.key)">
                {{ selected.archived ? t('Unarchive (just for you)', 'Desarchivar (solo para ti)') : t('Archive (just for you)', 'Archivar (solo para ti)') }}
              </button>
              <button
                type="button"
                role="menuitem"
                data-cy="thread-mark-unread"
                :class="menuRow"
                @click="close(); setReadAt([selected!.key], new Date(0).toISOString()); selectedKey = null"
              >
                {{ t('Mark as unread (just for you)', 'Marcar como no leída (solo para ti)') }}
              </button>
            </template>
            <template #view="{ view, close }">
              <InboxLabelPicker
                v-if="view === 'labels'"
                inline
                :labels="labels"
                :applied-ids="myLabelsByKey[selected.key] ?? []"
                @toggle-label="(id: string) => toggleLabelForKeys(id, [selected!.key])"
                @create-label="(name: string, color: string) => createLabel(name, color, [selected!.key])"
              />
              <div v-else-if="view === 'assign'" role="group" :aria-label="t('Assign to', 'Asignar a')" data-cy="thread-assign-menu">
                <button
                  v-for="m in team"
                  :key="m.id"
                  type="button"
                  role="menuitemradio"
                  :aria-checked="selected.assignedTo === m.id"
                  :class="menuRow"
                  @click="close(); assign([selected!.key], m.id)"
                >
                  <span class="flex-1">{{ m.id === myId ? t(`${m.full_name} (you)`, `${m.full_name} (tú)`) : m.full_name }}</span>
                  <svg v-if="selected.assignedTo === m.id" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
                </button>
                <button type="button" role="menuitemradio" :aria-checked="!selected.assignedTo" :class="menuRow" @click="close(); assign([selected!.key], null)">
                  <span class="flex-1 text-ink-500">{{ t('Unassigned', 'Sin asignar') }}</span>
                  <svg v-if="!selected.assignedTo" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="text-ink-900" aria-hidden="true"><path d="M3 8.5l3 3 7-7" stroke-linecap="round" stroke-linejoin="round" /></svg>
                </button>
                <p class="px-2.5 pb-1.5 pt-1 text-[12px] leading-snug text-ink-muted">
                  {{ t('The whole team sees who it is assigned to. If the patient writes again it stays with the same person.', 'Todo el equipo ve a quién está asignada. Si el paciente vuelve a escribir, sigue con la misma persona.') }}
                </p>
              </div>
              <InboxSnoozeOptions
                v-else-if="view === 'snooze'"
                :snoozed-until="selected.snoozedUntil"
                @snooze="(at: string) => { close(); snoozeKey(selected!.key, at) }"
                @unsnooze="close(); snoozeKey(selected!.key, null)"
              />
            </template>
          </InboxChatActions>
          <button
            v-if="selected.patientId || selected.phoneNumber"
            type="button"
            data-cy="thread-open-panel"
            :class="iconBtn"
            :aria-label="panelToggleLabel"
            :data-tip="panelToggleLabel"
            @click="togglePanel"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M10 3v10" /></svg>
          </button>
        </div>

        <!-- Who is answering, as a lead's thread says it: the receptionist
        wrote last, or handed this over and is waiting for one of you. -->
        <InboxAiBanner
          v-if="selected.patientId && hasReceptionist && !isNewConversation"
          line
          :state="patientAiStates[selected.patientId] ?? 'none'"
          kind="patient"
          :taken-over-by="patientPausedBy[selected.patientId]"
          :reason="patientHandoverReason"
          :quiet="receptionistQuiet"
          @take-over="onPatientTakeOver"
          @hand-back="onPatientHandBack"
          @mark-handled="onPatientMarkHandled"
        />

        <div class="relative min-h-0 flex-1">
          <div ref="threadScrollEl" class="h-full space-y-2.5 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6" @scroll="onThreadScroll">
          <!-- Nothing of this conversation's to show yet: a placeholder, never
               the previous conversation's messages. -->
          <div v-if="!threadReady && thread.length === 0 && !threadError" data-cy="thread-loading" class="flex flex-col gap-3" aria-busy="true">
            <UiSkeleton class="h-10 w-2/5 self-start rounded-card" />
            <UiSkeleton class="h-14 w-3/5 self-start rounded-card" />
            <UiSkeleton class="h-10 w-1/3 self-end rounded-card" />
          </div>
          <div v-else-if="threadError && !threadReady" role="alert" class="flex flex-col items-center gap-2 py-10 text-center text-[13.5px] text-ink-muted">
            {{ t('This conversation could not be loaded.', 'No se ha podido cargar la conversación.') }}
            <UiBtn variant="secondary" size="sm" @click="loadThread(selected)">{{ t('Try again', 'Reintentar') }}</UiBtn>
          </div>
          <template v-for="(m, i) in thread" :key="m.renderKey">
            <div
              v-if="i === 0 || relativeDay(m.created_at) !== relativeDay(thread[i - 1].created_at)"
              class="sticky top-0 z-10 flex justify-center py-1.5"
            >
              <span class="rounded-pill bg-surface px-2 text-[11.5px] font-normal text-ink-faint">{{ relativeDay(m.created_at) }}</span>
            </div>
            <InboxNoteBubble v-for="n in notesBefore(i)" :key="n.id" :note="n" :team="team" :mine="n.author_id === myId" @delete="removeNote(n.id)" />
            <!-- A reaction stored as its own line (before reactions went on
            the message, or to one QuiroFlow does not have): small and
            centred, not a bubble. -->
            <p v-if="reactionEmoji(m.body_preview) && !m.media_type" class="flex justify-center text-[12px] text-ink-muted" data-cy="thread-reaction-line">
              {{ t(`Reacted with ${reactionEmoji(m.body_preview)} · ${shortTime(m.created_at)}`, `Ha reaccionado con ${reactionEmoji(m.body_preview)} · ${shortTime(m.created_at)}`) }}
            </p>
            <div v-else class="group flex" :class="[m.direction === 'outbound' ? 'justify-end' : 'justify-start', (m.contact_reaction || m.clinic_reaction) && 'pb-3.5']">
              <div
                data-cy="thread-message"
                class="relative min-w-0 max-w-[70%] px-3 py-2 leading-[1.45] [overflow-wrap:anywhere]"
                :class="[
                  // Ours in ink with white text, theirs in light grey: the
                  // «lujo y simplicidad» rule, colour kept for money alone.
                  m.direction === 'outbound' ? 'rounded-[14px] rounded-br-[4px] bg-ink-900 text-surface' : 'rounded-[14px] rounded-bl-[4px] bg-chip-bg text-ink-900',
                  m.status === 'failed' && 'cursor-pointer outline-none focus-visible:shadow-focus',
                ]"
                :role="m.status === 'failed' ? 'button' : undefined"
                :tabindex="m.status === 'failed' ? 0 : undefined"
                :aria-label="m.status === 'failed' ? t('Not sent. Send it again', 'No enviado. Volver a enviarlo') : undefined"
                @click="m.status === 'failed' && retryMessage(m)"
                @keydown.enter.prevent="m.status === 'failed' && retryMessage(m)"
                @keydown.space.prevent="m.status === 'failed' && retryMessage(m)"
              >
                <!-- The receptionist answered on its own: said, so nobody
                reads it as a colleague's reply. -->
                <p v-if="m.sent_by_ai" class="mb-0.5 text-[11px] font-medium uppercase tracking-[.04em] opacity-75" data-cy="thread-message-ai">{{ t('AI receptionist', 'Recepcionista IA') }}</p>
                <!-- A parent writing for their child from the app. -->
                <p v-else-if="m.sent_by_name" class="mb-0.5 text-[11px] font-normal opacity-75" data-cy="thread-message-family">{{ t(`Sent by ${m.sent_by_name}`, `Enviado por ${m.sent_by_name}`) }}</p>
                <!-- Written in the channel's own app -- the WhatsApp Business
                app the number is shared with, or Instagram: not from here,
                so nobody looks for who on the team sent it. -->
                <p v-else-if="m.origin === 'business_app'" class="mb-0.5 text-[11px] font-normal opacity-75" data-cy="thread-message-business-app">{{ m.channel === 'instagram' ? t('From Instagram', 'Desde Instagram') : t('From the phone', 'Desde el móvil') }}</p>
                <img
                  v-if="m.media_type === 'image' && m.media_storage_path && mediaUrls[m.media_storage_path]"
                  :src="mediaUrls[m.media_storage_path]"
                  :alt="m.direction === 'outbound' ? t('Image sent', 'Imagen enviada') : t('Image received', 'Imagen recibida')"
                  class="max-w-full cursor-pointer rounded-ctl"
                  @click.stop="lightboxUrl = mediaUrls[m.media_storage_path]"
                />
                <video v-else-if="m.media_type === 'video' && m.media_storage_path && mediaUrls[m.media_storage_path]" :src="mediaUrls[m.media_storage_path]" controls class="max-w-full rounded-ctl" />
                <audio v-else-if="m.media_type === 'audio' && m.media_storage_path && mediaUrls[m.media_storage_path]" :src="mediaUrls[m.media_storage_path]" controls class="max-w-full" />
                <a
                  v-else-if="m.media_type === 'document' && m.media_storage_path && mediaUrls[m.media_storage_path]"
                  :href="mediaUrls[m.media_storage_path]"
                  target="_blank"
                  class="flex items-center gap-2 text-[13px] underline"
                  :class="m.direction === 'outbound' ? 'text-surface decoration-surface/60' : 'text-ink-900 decoration-ink-faint3'"
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" class="shrink-0" aria-hidden="true">
                    <path d="M4 1.5h5.5L12.5 4.5V14.5H4z" stroke-linejoin="round" />
                    <path d="M9.5 1.5V4.5H12.5" stroke-linejoin="round" />
                  </svg>
                  <span class="min-w-0">{{ m.media_filename ?? t('Document', 'Documento') }}</span>
                </a>
                <img
                  v-else-if="m.media_type === 'sticker' && m.media_storage_path && mediaUrls[m.media_storage_path]"
                  :src="mediaUrls[m.media_storage_path]"
                  class="h-24 w-24"
                />
                <p v-else-if="m.media_type" class="text-[12.5px] italic opacity-70">{{ m.pending ? t('Uploading…', 'Subiendo…') : t('Media unavailable', 'Contenido no disponible') }}</p>

                <!-- Text (or a caption/template fallback) carries its own trailing
                     time+status inline, WhatsApp-style: it sits on the same line
                     as the last word whenever there's room, wrapping below only
                     if there isn't. Media with no text/caption has nothing to
                     attach that to, so it falls back to its own line under it. -->
                <p v-if="bubbleText(m)" class="whitespace-pre-wrap text-[13.5px]" :class="m.media_type && 'mt-1'">
                  {{ bubbleText(m) }}
                  <span
                    class="ml-1.5 inline-flex translate-y-[2px] items-center gap-1 whitespace-nowrap text-[11px]"
                    :class="m.direction === 'outbound' ? 'text-surface/70' : 'text-ink-faint'"
                  >
                    <span v-if="m.status === 'failed'" class="underline">{{ t('Not sent · Retry', 'No enviado · Reintentar') }}</span>
                    <span v-else>{{ shortTime(m.created_at) }}</span>
                    <InboxMessageStatus v-if="m.direction === 'outbound'" :status="m.status" ink />
                  </span>
                </p>
                <p v-else class="mt-1 flex items-center justify-end gap-1.5 text-right text-[11px]" :class="m.direction === 'outbound' ? 'text-surface/70' : 'text-ink-faint'">
                  <span v-if="m.status === 'failed'" class="underline">{{ t('Not sent · Retry', 'No enviado · Reintentar') }}</span>
                  <span v-else>{{ shortTime(m.created_at) }}</span>
                  <InboxMessageStatus v-if="m.direction === 'outbound'" :status="m.status" ink />
                </p>
                <InboxReactionBadge :contact="m.contact_reaction" :clinic="m.clinic_reaction" :side="m.direction === 'outbound' ? 'right' : 'left'" />
                <InboxReactionPicker
                  v-if="canReact && reactableMessage(m)"
                  :open="reactingId === m.id"
                  :current="m.clinic_reaction"
                  :side="m.direction === 'outbound' ? 'right' : 'left'"
                  @update:open="reactingId = $event ? m.id : reactingId === m.id ? null : reactingId"
                  @pick="reactTo(m, $event)"
                />
              </div>
            </div>
          </template>
          <InboxNoteBubble v-for="n in notesAfterLast" :key="n.id" :note="n" :team="team" :mine="n.author_id === myId" @delete="removeNote(n.id)" />
          </div>

          <button
            v-if="showJumpToLatest"
            type="button"
            class="absolute bottom-4 right-4 flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-ink-600 shadow-popover hover:bg-surface-subtle"
            :aria-label="t('Jump to the latest message', 'Ir al último mensaje')"
            :title="t('Jump to the latest message', 'Ir al último mensaje')"
            @click="jumpToLatest"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
              <path d="M3.5 6.5L8 11l4.5-4.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
        </div>

        <div class="shrink-0 bg-surface px-3 pb-4 pt-1 sm:px-6">
          <InboxUnreachableBanner v-if="unreachableSince && !noteMode && replyChannel === 'whatsapp'" line :since="unreachableSince" :phone="selected.phoneNumber" />
          <!-- One row for the two things beside the composer: a note for the
          team, always possible whatever WhatsApp's window says (it is never
          sent), and the receptionist's suggested reply when the patient wrote
          last. A drafted reply takes the row's full width (ReplyDraft). -->
          <div v-if="!noteMode && (!isNewConversation || showReplyDraft)" class="mb-2 flex flex-wrap items-center gap-2">
            <button v-if="!isNewConversation" type="button" class="flex h-8 items-center gap-1.5 rounded-ctl px-2 text-[12.5px] font-normal text-ink-600 hover:bg-surface-subtle hover:text-ink-900" :title="t('Only the team sees it', 'Solo la ve el equipo')" data-cy="thread-note-open" @click="noteMode = true">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M10.5 2.5l3 3-7.5 7.5H3v-3z" /></svg>
              {{ t('Internal note', 'Nota interna') }}
            </button>
            <InboxReplyDraft
              v-if="showReplyDraft && selected?.patientId"
              :patient-id="selected.patientId"
              :draft-for="(id: string) => useStaffFetch<{ available: boolean; draft: string; refused?: boolean }>(`/api/inbox/patients/${id}/draft-reply`, { method: 'POST' })"
              :sending="sending"
              :stored="storedReplyDraft(selected.patientId)"
              @send="sendDraft"
              @edit="(text: string) => (composerText = text)"
            />
          </div>
          <InboxNoteComposer v-if="noteMode" :team="team" :my-id="myId" :saving="noteSaving" :error="noteError" @save="saveNote" @cancel="noteMode = false" />
          <p v-if="sendError && !noteMode" class="mb-2 text-[12.5px] text-danger-text">{{ sendError }}</p>
          <template v-if="noteMode" />
          <!-- Outside the 24-hour window: one line with the ink (!) saying
          why, and the way to write anyway (a template) where there is one. -->
          <div v-else-if="!within24h" class="flex flex-col gap-2.5" data-cy="thread-window-closed">
            <p class="flex items-start gap-2 text-[12.5px] leading-snug text-ink-500">
              <svg width="15" height="15" viewBox="0 0 16 16" class="mt-px shrink-0 text-ink-900" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
              <span>
              <template v-if="isNewConversation">{{ t(`${selected.name} hasn't written to you on WhatsApp yet, so the first message has to be an approved template.`, `${selected.name} aún no te ha escrito por WhatsApp, así que el primer mensaje tiene que ser una plantilla aprobada.`) }}</template>
              <!-- Instagram has no template escape hatch: outside the window
              there is nothing to send, only a wait. Saying "send a template
              instead" and showing the button sends staff looking for one that
              cannot exist. -->
              <template v-else-if="replyChannel === 'instagram' || replyChannel === 'messenger'">{{ t(`${selected.name} hasn't written on ${channelName(replyChannel)} in the last 24 hours. ${channelName(replyChannel)} doesn't allow a reply until they write again.`, `${selected.name} no ha escrito por ${channelName(replyChannel)} en las últimas 24 horas. ${channelName(replyChannel)} no permite responder hasta que vuelva a escribir.`) }}</template>
              <template v-else>{{ t(`${selected.name} hasn't written on WhatsApp in the last 24 hours, so WhatsApp only accepts an approved template.`, `${selected.name} no ha escrito por WhatsApp en las últimas 24 horas, así que WhatsApp solo admite una plantilla aprobada.`) }}</template>
              </span>
            </p>
            <div v-if="(selected.patientId || selected.phoneNumber) && !ID_CHANNELS.has(replyChannel)" class="flex items-center gap-2 rounded-[12px] border border-line-control py-2 pl-3.5 pr-2">
              <span class="min-w-0 flex-1 text-[13.5px] text-ink-faint">{{ t('Choose a template to pick the conversation up again', 'Elige una plantilla para retomar la conversación') }}</span>
              <UiBtn variant="primary" size="sm" data-cy="thread-send-template" @click="templateModalOpen = true">{{ t('Send template', 'Enviar plantilla') }}</UiBtn>
            </div>
          </div>
          <InboxComposer
            v-else
            ref="composerBar"
            v-model="composerText"
            :sending="sending"
            :disabled="!threadReady"
            :media="!ID_CHANNELS.has(replyChannel)"
            :channel="replyChannel"
            @send="sendText"
            @media="(m) => sendMedia(m.base64, m.mimeType, m.filename, m.kind)"
            @error="(message) => (sendError = message)"
          />
        </div>
      </div>
      <!-- Beside the thread on a wide screen: who this is, without leaving
      the Inbox -- the patient's next visit, balance and recall, or, for a
      number no patient has, a way to attach it to one. -->
      <div v-if="panelOpen" class="fixed inset-0 z-30 bg-scrim/40 xl:hidden" data-cy="panel-backdrop" @click="panelOpen = false" />
      <InboxPatientPanel
        v-if="selected?.patientId && !selectedLead"
        :key="selected.patientId"
        :patient-id="selected.patientId"
        :class="panelOpen ? 'fixed inset-y-0 right-0 z-40 flex max-w-[90vw] shadow-drawer xl:static xl:z-auto xl:shadow-none' : panelHidden ? 'hidden' : 'hidden xl:flex'"
      />
      <InboxUnknownPanel
        v-else-if="selected && !selected.patientId && selected.phoneNumber && !selectedLead"
        :key="selected.phoneNumber"
        :phone-number="selected.phoneNumber"
        :class="panelOpen ? 'fixed inset-y-0 right-0 z-40 flex max-w-[90vw] shadow-drawer xl:static xl:z-auto xl:shadow-none' : panelHidden ? 'hidden' : 'hidden xl:flex'"
        @linked="(id: string) => { panelOpen = false; onLinked(id) }"
      />
      <InboxSignupSheet
        v-if="signup && store.accountId"
        :lead-id="signup.leadId"
        :phone-number="signup.phoneNumber"
        :name="signup.name"
        :intent="signup.intent"
        :account-id="store.accountId"
        :clinic-id="store.currentClinicId"
        :team-member-id="store.teamMember?.id ?? null"
        :own-scope="permScope('patients_scope') === 'own'"
        @done="onSignedUp"
        @close="signup = null"
      />
    </div>

    <SendWhatsAppModal
      v-if="leadTemplateOpen && leadThread"
      :lead-id="leadThread.id"
      :patient-first-name="leadThread.name.split(' ')[0]"
      @close="leadTemplateOpen = false"
      @sent="onLeadTemplateSent"
    />
    <SendWhatsAppModal
      v-if="templateModalOpen && (selected?.patientId || selected?.phoneNumber)"
      :patient-id="selected.patientId ?? undefined"
      :phone-number="selected.patientId ? undefined : (selected.phoneNumber ?? undefined)"
      :patient-first-name="selected.patientId ? selected.name.split(' ')[0] : undefined"
      personal
      @close="templateModalOpen = false"
      @sent="onTemplateSent"
    />

    <div v-if="snoozeNotice" class="pointer-events-none fixed inset-x-0 bottom-[calc(1.5rem+var(--bottom-nav-h,0px))] z-40 flex justify-center px-4" role="status" data-cy="inbox-snooze-notice">
      <p class="rounded-card bg-ink-900 px-4 py-2 text-[13.5px] font-normal text-surface shadow-popover">{{ snoozeNotice }}</p>
    </div>

    <div v-if="lightboxUrl" ref="lightboxPanel" role="dialog" aria-modal="true" :aria-label="t('Image', 'Imagen')" class="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6" @click="lightboxUrl = null">
      <img :src="lightboxUrl" :alt="t('Image sent in the conversation', 'Imagen enviada en la conversación')" class="max-h-full max-w-full rounded-ctl object-contain" @click.stop />
      <div class="absolute right-4 top-4 flex gap-2">
        <a :href="lightboxUrl" download target="_blank" class="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20" :aria-label="t('Download image', 'Descargar imagen')" :title="t('Download image', 'Descargar imagen')" @click.stop>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
            <path d="M8 1.5v9M4.5 7 8 10.5 11.5 7M2 12.5v1a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-1" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </a>
        <button type="button" class="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20" :aria-label="t('Close image', 'Cerrar imagen')" :title="t('Close image', 'Cerrar imagen')" @click="lightboxUrl = null">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
            <path d="M3 3l10 10M13 3 3 13" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </div>
  </div>
</template>
