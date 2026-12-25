<script setup lang="ts">
import { inboxSnoozedNotice, readInboxSnoozes, setInboxSnooze, snoozeStateOf, type SnoozeRow } from '../../utils/inboxSnooze'
import { INBOX_MARKED_UNREAD_AT, readInboxReads, writeInboxReads } from '../../utils/inboxReads'
import { inboxMessageWindowPill, inboxPreviewText } from '../../utils/inboxListFormat'
import { reactableMessage, reactionEmoji } from '../../utils/whatsappInbound'
import { aiStateSettling, clearPatientHandover, latestHandoverReason, leadAiState, patientReplyDraftStore, type InboxAiState } from '../../utils/inboxAiState'
import { usePatientAiStates } from '../../utils/inboxPatientAi'
import type { InboxNote } from '../../utils/inboxNotes'
import { copyText } from '~/utils/copyText'
import { MESSAGE_ACTION_ICONS, type InboxMessageAction, type InboxQuote, type InboxThreadMessage as Message } from '~/utils/inboxThread'

const props = defineProps<{ accountId: string; teamMemberId: string; openConversationKey?: string | null }>()

interface Conversation {
  key: string
  patientId: string | null
  phoneNumber: string | null
  /** Set instead of phoneNumber on a channel that has no phone, e.g. Instagram. */
  externalContactId: string | null
  /** A lead's own thread (Growth accounts only), keyed lead:<id>. */
  leadId: string | null
  name: string
  channel: string
  lastMessage: Message
  unread: boolean
  /** Snoozed by me and still out of sight, until then (inbox_snoozes). */
  snoozedUntil?: string | null
  /** A snooze of mine come due and not opened since: back on top, unread. */
  followUp?: boolean
}

const supabase = useSupabaseClient()

const teamDir = useTeamDirectory()
const t = useT()
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const authedFetch = useAuthedFetch()
// The role's permissions and the account's entitlements. Read first: the
// receptionist's state below is loaded as soon as the list is.
const { can, restricted, context: staffContext } = usePractitionerContext()
// Whether this account has the AI receptionist (Growth, or bought on its
// own), as the web Inbox asks useGrowthTier: its banner, drafts and chips.
const hasReceptionist = computed(() => !!staffContext.value?.hasReceptionist)
const messagesEl = ref<HTMLElement>()
const messagesContent = ref<HTMLElement>()
// Follows the newest message while the reader is at the bottom -- through the
// keyboard opening and closing, the composer growing, media loading late --
// and stays put once they scroll up to read (useStickToBottom).
const { scrollToBottom, atBottom } = useStickToBottom(messagesEl, messagesContent)
function scrollThreadToBottom() {
  nextTick(scrollToBottom)
}
// The message box, and what is under it: nothing, the keyboard, or the +
// panel in the keyboard's place.
const composer = ref<{ insert: (words: string) => void; focus: () => void; blur: () => void }>()
const { panelOpen, panelDrawn, raised, dockStyle, panelHeight, togglePanel, closePanel, onBoxFocus } = useComposerDock(() => composer.value?.focus(), () => composer.value?.blur())

// Edge-swipe from the thread back to the conversation list, like the
// native iOS back gesture -- there's no real navigation stack here for iOS
// to hook its own gesture into, so this reimplements the recognizable part
// of it by hand, including live tracking (see useSwipeBack). Watches
// selected rather than attaching once on mount: threadEl only exists in the
// DOM while a conversation is open or the close animation is still
// settling, so the ref is null between opens and needs reattaching each time.
const threadEl = ref<HTMLElement>()
const swipeBack = useSwipeBack(() => {
  selectedKey.value = null
})
watch(threadEl, (el, prevEl) => {
  if (prevEl) swipeBack.detach(prevEl)
  if (el) swipeBack.attach(el)
})

// Messages this device has sent but the server hasn't confirmed into the
// real table yet -- rendered inline with a clock icon so the composer
// clears and the message appears immediately (WhatsApp-style) instead of
// waiting on the round trip. Once the real row shows up in `messages` --
// often from the realtime INSERT, before the send has even answered -- it is
// drawn in the bubble's place under the bubble's key, so the clock just turns
// into a tick; on failure it's kept and flipped to a failed status instead of
// vanishing.
// What has been sent and not yet seen back from the server (useInboxOutbox).
const { pendingMessages, keptKeys, retryPayloads, queuePending, markPendingSent, markPendingFailed, markPendingRetrying, discardPending, settlePending } = useInboxOutbox<Message>()

// The list is inbox_conversations (what the web Inbox lists) and, for a Growth
// account, its lead threads from /api/growth/conversations (what the web
// merges in). Messages are fetched only for a thread that is opened, into
// threadExtra, and a refresh brings only what is newer than it already has.
//
// It used to download the newest 500 WhatsApp and 500 in-app messages on
// every refresh -- every minute and after every message -- to draw previews
// the list already carries.
const summaries = ref<Conversation[]>([])
const threadExtra = ref<Message[]>([])
// Threads whose messages have been fetched: until then the thread shows a
// placeholder rather than an empty conversation, which would say "they have
// not written to you yet" about somebody who has.
const loadedThreads = ref<Set<string>>(new Set())
const MESSAGE_COLUMNS = 'id, patient_id, phone_number, external_contact_id, lead_id, direction, status, body_preview, template_name, media_type, media_storage_path, media_mime_type, media_filename, channel, created_at, sent_by_ai, contact_reaction, clinic_reaction, origin, wamid, reply_to_wamid'
const SUMMARY_LIMIT = 400
const patientNames = ref<Record<string, string>>({})
const loading = ref(true)
const readTimestamps = ref<Record<string, string>>({})
// Read status is each person's own (inbox_reads), the same as on the web:
// opening a conversation marks it read for me, not for the whole team.
async function loadReadTimestamps() {
  readTimestamps.value = await readInboxReads(supabase, props.teamMemberId)
}
onMounted(loadReadTimestamps)
// "Mark as unread" writes the epoch, and that holds whoever wrote last -- the
// same rule as inbox_conversations.unread_for_me and the badge. Parsed rather
// than compared as text: the database hands it back as +00:00, not as Z.
function markedUnread(key: string) {
  const at = readTimestamps.value[key]
  return !!at && Date.parse(at) === 0
}

interface LabelDef { id: string; name: string; color: string }
const archivedKeys = ref<Set<string>>(new Set())
const myLabelsByKey = ref<Record<string, string[]>>({})
const labels = ref<LabelDef[]>([])
// Snoozed by me (inbox_snoozes), with the web's rule (inbox_conversations
// my_snoozed_until / my_follow_up) applied here, since this list is built on
// the device: out of sight until due, then a follow-up until opened.
const snoozes = ref<Record<string, SnoozeRow>>({})
async function loadArchivesAndLabels() {
  const [{ data: archives }, { data: assigns }, { data: labelRows }, snoozeRows] = await Promise.all([
    supabase.from('whatsapp_conversation_archives').select('conversation_key').eq('team_member_id', props.teamMemberId),
    supabase.from('whatsapp_conversation_labels').select('conversation_key, label_id').eq('team_member_id', props.teamMemberId),
    supabase.from('whatsapp_labels').select('id, name, color').order('name'),
    readInboxSnoozes(supabase, props.teamMemberId),
  ])
  archivedKeys.value = new Set((archives ?? []).map((a) => a.conversation_key))
  snoozes.value = snoozeRows
  const byKey: Record<string, string[]> = {}
  for (const a of assigns ?? []) (byKey[a.conversation_key] ??= []).push(a.label_id)
  myLabelsByKey.value = byKey
  labels.value = labelRows ?? []
}
onMounted(loadArchivesAndLabels)

// Whether a lead's messages are a thread of their own, as the web Inbox draws
// them for an account with Growth, or a conversation with their number, as
// they are without it. Decided by the database's own answer
// (inbox_growth_account_ids, the SQL twin of requireGrowth), which is also
// what the web Inbox list and badge go by. The app used to file every lead's
// messages under their number regardless, so a Growth clinic saw them in two
// shapes on two devices -- read on one, unread on the other -- and a lead's
// push notification, which names lead:<id>, opened nothing.
const leadThreadsAreSeparate = ref(false)
const leadNames = ref<Record<string, string>>({})
async function loadGrowth() {
  const { data } = await supabase.rpc('inbox_growth_account_ids')
  leadThreadsAreSeparate.value = ((data ?? []) as string[]).includes(props.accountId)
}

// The poll, realtime and sending all call this; only the newest call's answer
// is kept, and a failed read keeps what is on screen. Replacing the list with
// an empty one whenever a 15-second poll lost signal emptied every
// conversation, the open thread included.
//
// The list (with its patients' names) and the leads come in one round trip;
// the open thread then takes whatever arrived in it since.
let loadRun = 0
async function load(opts: { silent?: boolean } = {}) {
  loadAssignments()
  const run = ++loadRun
  if (!opts.silent) loading.value = true
  const summaryData = await fetchSummaries()
  if (run !== loadRun) return
  applySummaries(summaryData)
  if (!opts.silent) loading.value = false
  // The receptionist's handovers and drafts for patients come with every
  // refresh, as the leads' do with the list: a handover that arrives while
  // the Inbox is open shows on its row without leaving the tab.
  loadPatientAi()
  if (selectedKey.value) await loadThreadFor(selectedKey.value)
}

interface LeadSummary { key: string; leadId: string; name: string; channel: string; unread: boolean; lastMessageAt: string; lastDirection?: string; lastMediaType?: string | null; preview: string; previewWasNotSent?: boolean; phone: string | null; patientId: string | null; aiState?: string | null; takenOverBy?: string | null; hasDraft?: boolean }
function summaryConversation(o: { key: string; patientId: string | null; phone: string | null; externalId: string | null; leadId: string | null; name: string; channel: string; direction: string; status: string; body: string | null; template: string | null; media: string | null; at: string }): Conversation {
  return {
    key: o.key,
    patientId: o.patientId,
    phoneNumber: o.phone,
    externalContactId: o.externalId,
    leadId: o.leadId,
    name: o.name,
    channel: o.channel,
    lastMessage: {
      id: `summary:${o.key}`,
      patient_id: o.patientId,
      phone_number: o.phone,
      external_contact_id: o.externalId,
      lead_id: o.leadId,
      direction: o.direction,
      status: o.status,
      body_preview: o.body,
      template_name: o.template,
      media_type: o.media,
      media_storage_path: null,
      media_mime_type: null,
      media_filename: null,
      channel: o.channel,
      created_at: o.at,
    },
    unread: false,
  }
}
const SUMMARY_COLUMNS = 'conversation_key, patient_id, phone_number, external_contact_id, first_name, last_name, last_channel, last_direction, last_status, last_body, last_template_name, last_media_type, last_at'
type SummaryRow = { conversation_key: string; patient_id: string | null; phone_number: string | null; external_contact_id: string | null; first_name: string | null; last_name: string | null; last_channel: string | null; last_direction: string | null; last_status: string | null; last_body: string | null; last_template_name: string | null; last_media_type: string | null; last_at: string }
function fromSummaryRow(row: SummaryRow): Conversation {
  const name = row.first_name ? fullNameOf(row) : row.phone_number || (row.external_contact_id ? t('Instagram user', 'Usuario de Instagram') : t('Unknown', 'Desconocido'))
  return summaryConversation({ key: row.conversation_key, patientId: row.patient_id, phone: row.phone_number, externalId: row.external_contact_id, leadId: null, name, channel: row.last_channel ?? 'whatsapp', direction: row.last_direction ?? 'inbound', status: row.last_status ?? 'sent', body: row.last_body, template: row.last_template_name, media: row.last_media_type, at: row.last_at })
}
/** Adds conversations to the summaries, keeping one per key. */
function mergeSummaries(more: Conversation[]) {
  const have = new Set(summaries.value.map((c) => c.key))
  summaries.value = [...summaries.value, ...more.filter((c) => !have.has(c.key))]
}
// How far down inbox_conversations the list has read, for "Load more".
const summaryCount = ref(0)
const hasMoreSummaries = ref(false)
const loadingMore = ref(false)

// Every conversation, newest first, whatever the message window above holds.
async function fetchSummaries() {
  const readAt = leadAiSettling.reading()
  const size = Math.max(SUMMARY_LIMIT, summaryCount.value)
  const [{ data: rows }, leads] = await Promise.all([
    supabase.from('inbox_conversations').select(SUMMARY_COLUMNS).eq('account_id', props.accountId).order('last_at', { ascending: false }).range(0, size),
    leadThreadsAreSeparate.value ? authedFetch<{ conversations: LeadSummary[] }>('/api/growth/conversations').catch(() => null) : Promise.resolve(null),
  ])
  return { size, rows: (rows ?? []) as SummaryRow[], leads, readAt }
}
// Whether the AI receptionist has each conversation, as the web Inbox shows
// it: a lead's own ai_state, and for a patient what happened in the thread
// (utils/inboxAiState.ts).
type LeadAiFullState = 'none' | 'handling' | 'paused' | 'needs_human' | 'blocked'
interface LeadAi { aiState: LeadAiFullState; takenOverBy: string | null; hasDraft: boolean }
// Each lead's state as the list reports it, kept whole: the banner on an open
// thread tells "paused" from "handling", and names who took over.
const leadAi = ref<Record<string, LeadAi>>({})
// A tap on "Tomar el control" stays on screen over reads already on their way.
const leadAiSettling = aiStateSettling<Pick<LeadAi, 'aiState' | 'takenOverBy'>>()
const settledLeadAi = (leadId: string, read: LeadAi, readAt: number) => leadAiSettling.over(leadId, read, readAt, (r, v) => ({ ...r, ...v }))
const leadAiStates = computed<Record<string, InboxAiState>>(() =>
  Object.fromEntries(Object.entries(leadAi.value).flatMap(([id, l]) => (leadAiState(l.aiState) ? [[id, leadAiState(l.aiState)!]] : []))),
)
// Also which have a draft waiting, and who took each paused one. The open
// patient is read even when the list does not hold them (a notification).
const myName = computed(() => teamNames.value.find((m) => m.id === props.teamMemberId)?.full_name ?? null)
const { states: patientAiStates, drafts: patientDrafts, pausedBy: patientPausedBy, load: loadPatientAi, setPaused: setPatientPaused } = usePatientAiStates(supabase, {
  enabled: () => hasReceptionist.value,
  ids: () => [...new Set([...summaries.value.map((c) => c.patientId), selected.value?.patientId].filter((id): id is string => Boolean(id)))],
  myName: () => myName.value,
})
watch(
  // The entitlement is read after the first list may have arrived.
  () => [hasReceptionist.value, [...new Set(summaries.value.map((c) => c.patientId).filter(Boolean))].join(',')] as const,
  () => loadPatientAi(),
)
function aiStateOf(c: Conversation): InboxAiState | null {
  if (c.leadId) return leadAiStates.value[c.leadId] ?? null
  return c.patientId ? patientAiStates.value[c.patientId] ?? null : null
}
/** A receptionist draft is waiting on a person in this conversation. */
function hasDraftOf(c: Conversation): boolean {
  if (c.leadId) return !!leadAi.value[c.leadId]?.hasDraft
  return !!c.patientId && patientDrafts.value.has(c.patientId)
}

function applySummaries({ size, rows: page, leads, readAt }: Awaited<ReturnType<typeof fetchSummaries>>) {
  // The list carries each patient's name, so the window's messages need no
  // lookup of their own for anyone in it.
  const names = { ...patientNames.value }
  for (const row of page) if (row.patient_id && row.first_name) names[row.patient_id] = fullNameOf(row)
  patientNames.value = names
  hasMoreSummaries.value = page.length > size
  summaryCount.value = Math.min(page.length, size)
  const list: Conversation[] = page.slice(0, size).map(fromSummaryRow)
  if (leads) leadAi.value = Object.fromEntries(leads.conversations.map((l) => [l.leadId, settledLeadAi(l.leadId, { aiState: (l.aiState ?? 'none') as LeadAiFullState, takenOverBy: l.takenOverBy ?? null, hasDraft: !!l.hasDraft }, readAt)]))
  for (const l of leads?.conversations ?? []) {
    if (l.leadId && !leadNames.value[l.leadId]) leadNames.value = { ...leadNames.value, [l.leadId]: l.name }
    list.push(summaryConversation({ key: l.key, patientId: null, phone: l.phone, externalId: null, leadId: l.leadId, name: l.name, channel: l.channel, direction: l.lastDirection ?? (l.unread ? 'inbound' : 'outbound'), status: l.previewWasNotSent ? 'would_send' : 'sent', body: l.preview, template: null, media: l.lastMediaType ?? null, at: l.lastMessageAt }))
  }
  // Kept: what a search or "Load more" found earlier stays in the list.
  const fresh = new Set(list.map((c) => c.key))
  summaries.value = [...list, ...summaries.value.filter((c) => !fresh.has(c.key))]
  if (leads) refileUnlistedLeads(leads.conversations.map((l) => l.leadId))
}

// A lead the Growth list has stopped naming was converted (or deleted) since
// it was loaded here. Its row survives the "Kept" rule just above, and its
// cached messages survive because a refresh only brings what is newer -- so
// a conversion this app did not hear about in realtime (it was in the
// background, the socket had dropped) left the person as two chats until the
// app was killed. The database is asked only when such a lead exists, and a
// lead found unconverted (deleted, or only just created) is not asked again.
const leadsKnownUnconverted = new Set<string>()
async function refileUnlistedLeads(listed: string[]) {
  const held = [
    ...threadExtra.value.map((m) => (m.patient_id ? null : m.lead_id)),
    ...summaries.value.map((c) => c.leadId),
  ]
  const missing = leadsMissingFromList(held, listed).filter((id) => !leadsKnownUnconverted.has(id))
  if (!missing.length) return
  const { data, error } = await supabase.from('leads').select('id, patient_id').in('id', missing)
  if (error) return
  const patientByLead: Record<string, string> = {}
  for (const l of (data ?? []) as { id: string; patient_id: string | null }[]) {
    if (l.patient_id) patientByLead[l.id] = l.patient_id
    else leadsKnownUnconverted.add(l.id)
  }
  if (!Object.keys(patientByLead).length) return
  summaries.value = summaries.value.filter((c) => !(c.leadId && patientByLead[c.leadId]))
  threadExtra.value = foldConvertedLeadMessages(threadExtra.value, patientByLead)
  const openLead = selectedKey.value ? leadIdOfKey(selectedKey.value) : null
  if (openLead && patientByLead[openLead]) selectedKey.value = patientByLead[openLead]
}
async function loadMoreSummaries() {
  if (loadingMore.value) return
  loadingMore.value = true
  const from = summaryCount.value
  const { data } = await supabase.from('inbox_conversations').select(SUMMARY_COLUMNS).eq('account_id', props.accountId).order('last_at', { ascending: false }).range(from, from + SUMMARY_LIMIT)
  const page = (data ?? []) as SummaryRow[]
  hasMoreSummaries.value = page.length > SUMMARY_LIMIT
  summaryCount.value = from + Math.min(page.length, SUMMARY_LIMIT)
  mergeSummaries(page.slice(0, SUMMARY_LIMIT).map(fromSummaryRow))
  loadingMore.value = false
}
// A search reaches every conversation, not only the loaded ones: by name or
// number on inbox_conversations, and by anything said in a message -- as the
// web Inbox searches. What it finds joins the list.
async function searchServer(term: string) {
  const clean = term.replace(/[,()*%\\]/g, ' ').trim()
  if (clean.length < 2) return
  const [byName, wa, app] = await Promise.all([
    supabase.from('inbox_conversations').select(SUMMARY_COLUMNS).eq('account_id', props.accountId).or(`search_name.ilike.*${normalizeSearchTerm(clean)}*,phone_number.ilike.*${clean}*`).order('last_at', { ascending: false }).limit(50),
    supabase.from('whatsapp_messages').select('patient_id, phone_number, external_contact_id, lead_id').ilike('body_preview', `%${clean}%`).limit(200),
    supabase.from('patient_app_messages').select('patient_id').ilike('body', `%${clean}%`).limit(200),
  ])
  if (search.value.trim() !== term) return
  mergeSummaries(((byName.data ?? []) as SummaryRow[]).map(fromSummaryRow))
  const keys = new Set<string>()
  for (const m of (wa.data ?? []) as { patient_id: string | null; phone_number: string | null; external_contact_id: string | null; lead_id: string | null }[]) keys.add(keyOf(m))
  for (const m of (app.data ?? []) as { patient_id: string }[]) keys.add(m.patient_id)
  const missing = [...keys].filter((k) => !conversations.value.some((c) => c.key === k) && !k.startsWith('lead:'))
  if (missing.length) {
    const { data } = await supabase.from('inbox_conversations').select(SUMMARY_COLUMNS).eq('account_id', props.accountId).in('conversation_key', missing.slice(0, 100))
    mergeSummaries(((data ?? []) as SummaryRow[]).map(fromSummaryRow))
  }
  // Message text matches inside threads not loaded yet: fetched so the
  // filter below, which searches loaded messages, finds them.
  for (const k of [...keys].slice(0, 20)) if (!allMessages.value.some((m) => keyOf(m) === k)) loadThreadFor(k)
}

// A thread's own messages, newest 200, fetched when it is opened -- by the
// same identity inbox_conversations keys it by -- and after that only the
// ones newer than the newest it has.
async function loadThreadFor(key: string) {
  const c = conversations.value.find((x) => x.key === key)
  if (!c) {
    // Nothing to fetch for a conversation that does not exist yet (a patient
    // never written to) -- once the list has loaded and still lacks it.
    if (!loading.value) markThreadLoaded(key)
    return
  }
  const since = loadedThreads.value.has(key) ? newestInThread(key) : null
  const leadId = leadIdOfKey(key)
  // A lead's thread brings its draft and state with each refresh.
  if (leadId) loadLeadDraft(leadId)
  let q = supabase.from('whatsapp_messages').select(MESSAGE_COLUMNS).order('created_at', { ascending: false }).limit(200)
  if (since) q = q.gt('created_at', since)
  if (leadId) q = q.eq('lead_id', leadId).is('patient_id', null)
  else if (c.patientId) q = q.eq('patient_id', c.patientId)
  else if (c.phoneNumber) q = q.eq('phone_number', c.phoneNumber).is('patient_id', null)
  else if (c.externalContactId) q = q.eq('external_contact_id', c.externalContactId).is('patient_id', null)
  else return
  // Without the lead filter a number's thread would take a Growth lead's
  // messages too, which are their own conversation there.
  if (!leadId && !c.patientId && leadThreadsAreSeparate.value) q = q.is('lead_id', null)
  const [{ data: wa }, { data: app }] = await Promise.all([
    q,
    c.patientId
      ? (since
          ? supabase.from('patient_app_messages').select('id, patient_id, direction, body, created_at, sent_by_ai, sent_by_patient_id').eq('patient_id', c.patientId).gt('created_at', since).order('created_at', { ascending: false }).limit(200)
          : supabase.from('patient_app_messages').select('id, patient_id, direction, body, created_at, sent_by_ai, sent_by_patient_id').eq('patient_id', c.patientId).order('created_at', { ascending: false }).limit(200))
      : Promise.resolve({ data: [] as { id: string; patient_id: string; direction: string; body: string; created_at: string; sent_by_ai: boolean }[], error: null }),
  ])
  // A failed read keeps what is there, and is tried again on the next refresh.
  if (wa === null || app === null) return
  // Written by a family member for this patient: whose name to show on it.
  const appRows = (app ?? []) as { id: string; patient_id: string; direction: string; body: string; created_at: string; sent_by_ai: boolean; sent_by_patient_id?: string | null }[]
  const senderIds = [...new Set(appRows.map((m) => m.sent_by_patient_id).filter((id): id is string => !!id))]
  const senders = new Map<string, string>()
  if (senderIds.length) {
    const { data: people } = await supabase.from('patients').select('id, first_name, last_name').in('id', senderIds)
    for (const p of people ?? []) senders.set(p.id, fullNameOf(p))
  }
  const fetched: Message[] = [
    ...((wa ?? []) as Message[]),
    ...appRows.map((m) => ({
      sent_by_name: m.sent_by_patient_id ? (senders.get(m.sent_by_patient_id) ?? t('A family member', 'Un familiar')) : null,
      id: m.id, sent_by_ai: m.sent_by_ai, patient_id: m.patient_id, phone_number: null, external_contact_id: null, lead_id: null, direction: m.direction, status: 'sent', body_preview: m.body,
      template_name: null, media_type: null, media_storage_path: null, media_mime_type: null, media_filename: null, channel: 'in_app', created_at: m.created_at,
    })),
  ]
  const known = new Set(threadExtra.value.map((m) => m.id))
  const fresh = fetched.filter((m) => !known.has(m.id))
  if (fresh.length) threadExtra.value = [...threadExtra.value, ...fresh]
  markThreadLoaded(key)
}
function markThreadLoaded(key: string) {
  if (loadedThreads.value.has(key)) return
  loadedThreads.value = new Set(loadedThreads.value).add(key)
}
onMounted(async () => {
  await loadGrowth()
  await load()
})

const allMessages = computed(() =>
  mergePendingIntoThread(threadExtra.value, pendingMessages.value, keptKeys.value).sort((a, b) => b.created_at.localeCompare(a.created_at)),
)

// The conversation a message belongs to, keyed exactly as the web Inbox and
// inbox_conversations key it (a Growth account's lead, else patient, else
// phone, else Instagram id) -- the read, archive and label rows are shared
// with the web by this key, so it has to be the same one. Instagram has no
// phone, so keying on the phone alone put every DM from every Instagram
// account into a single "Unknown" thread, whose replies then had nobody to
// go to.
function keyOf(m: Pick<Message, 'patient_id' | 'phone_number' | 'external_contact_id' | 'lead_id'>) {
  return inboxConversationKey(m, leadThreadsAreSeparate.value)
}
/** The newest message a conversation already had, so a pending bubble is only matched to a row newer than it. */
function newestInThread(key: string): string | null {
  let newest: string | null = null
  for (const m of threadExtra.value) if (keyOf(m) === key && (!newest || m.created_at > newest)) newest = m.created_at
  return newest
}

const conversations = computed<Conversation[]>(() => {
  const byKey = new Map<string, Message[]>()
  for (const m of allMessages.value) {
    const key = keyOf(m)
    if (!byKey.has(key)) byKey.set(key, [])
    byKey.get(key)!.push(m)
  }
  const list: Conversation[] = []
  const summaryByKey = new Map(summaries.value.map((c) => [c.key, c]))
  const drawn = new Set<string>()
  for (const [key, msgs] of byKey) {
    const last = msgs[0]
    // A thread loaded earlier and not open since has not been brought up to
    // date; the list has, so when it knows of something newer it is drawn
    // from the list instead.
    const sum = summaryByKey.get(key)
    if (sum && sum.lastMessage.created_at > last.created_at) continue
    drawn.add(key)
    list.push({
      key,
      patientId: last.patient_id,
      phoneNumber: last.phone_number ?? msgs.find((m) => m.phone_number)?.phone_number ?? null,
      // The IGSID, which is who an Instagram reply is addressed to. It was
      // read when sending but never selected, so every Instagram thread
      // carried undefined and the reply could not be addressed at all. From
      // any message in the thread, not only the newest: that may be an
      // in-app message or this device's own pending bubble.
      externalContactId: msgs.find((m) => m.external_contact_id)?.external_contact_id ?? null,
      leadId: leadIdOfKey(key),
      name:
        (last.patient_id && patientNames.value[last.patient_id]) ||
        (leadIdOfKey(key) && leadNames.value[leadIdOfKey(key)!]) ||
        sum?.name ||
        msgs.find((m) => m.phone_number)?.phone_number ||
        (last.external_contact_id ? t('Instagram user', 'Usuario de Instagram') : t('Unknown', 'Desconocido')),
      channel: last.channel,
      lastMessage: last,
      unread: markedUnread(key) || (last.direction === 'inbound' && (!readTimestamps.value[key] || readTimestamps.value[key] < last.created_at)),
    })
  }
  // Every other conversation, from the list.
  for (const sum of summaries.value) {
    if (drawn.has(sum.key)) continue
    const at = sum.lastMessage.created_at
    list.push({ ...sum, unread: markedUnread(sum.key) || (sum.lastMessage.direction === 'inbound' && (!readTimestamps.value[sum.key] || readTimestamps.value[sum.key] < at)) })
    drawn.add(sum.key)
  }
  // Snoozes: what they last wrote is what brings one back early (the view
  // reads its last inbound message; the newest one, when it is theirs, is
  // the closest thing this list has).
  const sortAt = new Map<string, number>()
  for (const c of list) {
    const last = c.lastMessage
    const state = snoozeStateOf(snoozes.value[c.key], last.direction === 'inbound' ? last.created_at : null, readTimestamps.value[c.key])
    c.snoozedUntil = state === 'hidden' ? snoozes.value[c.key]!.snoozed_until : null
    c.followUp = state === 'follow_up'
    if (c.followUp) c.unread = true
    // A follow-up sits at the time it came due, as on the web.
    sortAt.set(c.key, c.followUp ? Math.max(Date.parse(last.created_at), Date.parse(snoozes.value[c.key]!.snoozed_until)) : Date.parse(last.created_at))
  }
  return list.sort((a, b) => sortAt.get(b.key)! - sortAt.get(a.key)!)
})

// "Caduca en 3 h", as on the web: the patient wrote last, the 24h window
// shuts soon, and what they wrote wants an answer (utils/inboxReplyWindow.ts).
// `now` ticks each minute so the pill appears, and counts down, on its own.
const now = ref(Date.now())
let nowTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => (nowTimer = setInterval(() => (now.value = Date.now()), 60000)))
onUnmounted(() => clearInterval(nowTimer))
function windowPill(c: Conversation) {
  return inboxMessageWindowPill(c.lastMessage, now.value)
}

// Search matches name, phone number, and anything said in the conversation
// -- not just the last message -- so finding "that time they mentioned X"
// works the same as finding a patient by name or number.
const search = ref('')
// The search field opens from the title row's magnifier (and stays open while
// it holds text, so a search survives switching views).
const searchOpen = ref(false)
const searchInput = ref<HTMLInputElement | null>(null)
const searchShown = computed(() => searchOpen.value || search.value.trim() !== '')
function toggleSearch() {
  if (searchShown.value) {
    searchOpen.value = false
    search.value = ''
    return
  }
  searchOpen.value = true
  nextTick(() => searchInput.value?.focus())
}
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, (term) => {
  clearTimeout(searchTimer)
  const q = term.trim()
  searchTimer = setTimeout(() => {
    if (search.value.trim() === q && q) searchServer(q)
  }, 350)
})
const conversationSearchText = computed(() => {
  const map: Record<string, string> = {}
  for (const m of allMessages.value) {
    const key = keyOf(m)
    map[key] = `${map[key] ?? ''} ${m.body_preview ?? ''}`
  }
  return map
})
// Who each conversation is assigned to (inbox_assignments, the web Inbox's
// "Mine / Unassigned"), and the team's names to show and pick from.
const assignments = ref<Record<string, string>>({})
const teamNames = ref<{ id: string; full_name: string }[]>([])
async function loadAssignments() {
  const [{ data: a }, { data: tm }] = await Promise.all([
    supabase.from('inbox_assignments').select('conversation_key, team_member_id').eq('account_id', props.accountId),
    teamNames.value.length ? Promise.resolve({ data: null }) : teamDir.read('active'),
  ])
  if (a) assignments.value = Object.fromEntries((a as { conversation_key: string; team_member_id: string }[]).map((r) => [r.conversation_key, r.team_member_id]))
  if (tm) teamNames.value = tm as { id: string; full_name: string }[]
}
const assigneeName = (key: string) => teamNames.value.find((m) => m.id === assignments.value[key])?.full_name ?? null
const assignFilter = ref<'all' | 'mine' | 'unassigned'>('all')

const view = ref<'active' | 'archived' | 'snoozed'>('active')
const unreadOnly = ref(false)
// "Por caducar", as on the web: only what carries the "Caduca en" pill.
const expiringOnly = ref(false)
// The Inbox opens on "Needs reply", as the web one does (20261030170019): they
// wrote last, or it is unread for me. Opened on everything, newest first, the
// top of the list was the clinic's own reminders -- "Tú: Recordatorio de su
// cita" -- with the patients' questions in between, and answering people is
// the job. A thread whose last message is our automatic send is awaiting
// them, so it folds out of this view by itself. One tap on "All" shows
// everything; a search always looks everywhere (replyApplied).
//
// "Who replies next" is deliberately not the same as unread: a conversation
// I've read but not answered is exactly what "unread" alone would miss, and
// one I marked unread on purpose belongs here whoever wrote last.
const replyFilter = ref<'all' | 'needs_reply' | 'awaiting_patient'>('needs_reply')
const labelFilter = ref<string | null>(null)
// Patients' conversations or leads' own threads (Growth): the web Inbox's
// Patients / Leads chips.
const sourceFilter = ref<'all' | 'patients' | 'leads'>('all')

// The filters: three views on top (segment, below) and the rest in a sheet,
// with whatever is narrowing the list still in sight as removable chips
// under the views (activeFilterChips).
const activeList = computed(() => conversations.value.filter((c) => !archivedKeys.value.has(c.key) && !c.snoozedUntil))
const unreadCount = computed(() => activeList.value.filter((c) => c.unread).length)
const expiringCount = computed(() => activeList.value.filter((c) => windowPill(c)).length)
// The receptionist's two queues, as chips on the web Inbox: threads where a
// reply is written and waiting on a decision (the work drafting was meant to
// remove is opening threads one at a time to find them), and threads it
// handed to a person. Each is shown only while there is one.
const draftReadyOnly = ref(false)
const needsHumanOnly = ref(false)
const draftReadyCount = computed(() => activeList.value.filter(hasDraftOf).length)
const needsHumanCount = computed(() => activeList.value.filter((c) => aiStateOf(c) === 'needs_human').length)
// The receptionist's work as one view (IA): a draft waiting on someone, or a
// thread it handed to a person.
const aiOnly = ref(false)
const aiCount = computed(() => activeList.value.filter((c) => hasDraftOf(c) || aiStateOf(c) === 'needs_human').length)
// A lead follows the same rule: its unread comes from the same inbox_reads.
const needsReply = (c: Conversation) => c.lastMessage.direction === 'inbound' || c.unread
const awaitingCount = computed(() => activeList.value.filter(needsReply).length)
// The reply filter as the list applies it. "Needs reply" is the active view's
// default, not a choice someone made, so it stays out of the archived and
// snoozed lists and out of a search: a name typed in is someone being looked
// for, wherever their thread stands.
const replyApplied = computed(() => (replyFilter.value === 'needs_reply' && (view.value !== 'active' || search.value.trim()) ? 'all' : replyFilter.value))
// Under "Needs reply" the conversation last opened stays in the list until
// another is opened. Opening one marks it read and answering it makes it
// theirs to reply to -- either takes it out of the view -- and a row gone
// from the list on the way back from the thread read as lost. Archiving or
// snoozing still takes it out: that is the view, not the reply filter.
const keptKey = ref<string | null>(null)
const filtersActive = computed(() => view.value !== 'active' || unreadOnly.value || expiringOnly.value || assignFilter.value !== 'all' || replyFilter.value !== 'all' || !!labelFilter.value || sourceFilter.value !== 'all' || draftReadyOnly.value || needsHumanOnly.value || aiOnly.value)

// Three views on top -- everything, what waits on us, the receptionist's --
// and the rest of the filters in a sheet behind one button. Twelve chips in
// a sideways-scrolling row were more than anyone could see at once, and the
// ones that mattered were off the edge of the screen.
type InboxSegment = 'all' | 'awaiting' | 'ai'
const segment = computed<InboxSegment>(() => (aiOnly.value ? 'ai' : replyFilter.value === 'needs_reply' ? 'awaiting' : 'all'))
function setSegment(s: InboxSegment) {
  aiOnly.value = s === 'ai'
  replyFilter.value = s === 'awaiting' ? 'needs_reply' : 'all'
}
const filtersOpen = ref(false)
// What the sheet narrows, each removable on its own from the strip under the
// views; the badge on the Filters button counts them.
const activeFilterChips = computed(() => {
  const chips: { key: string; label: string; clear: () => void }[] = []
  if (assignFilter.value === 'mine') chips.push({ key: 'mine', label: t('Mine', 'Mías'), clear: () => (assignFilter.value = 'all') })
  if (assignFilter.value === 'unassigned') chips.push({ key: 'unassigned', label: t('Unassigned', 'Sin asignar'), clear: () => (assignFilter.value = 'all') })
  if (sourceFilter.value === 'patients') chips.push({ key: 'patients', label: t('Patients', 'Pacientes'), clear: () => (sourceFilter.value = 'all') })
  if (sourceFilter.value === 'leads') chips.push({ key: 'leads', label: t('Leads', 'Leads'), clear: () => (sourceFilter.value = 'all') })
  if (unreadOnly.value) chips.push({ key: 'unread', label: t('Unread', 'No leídas'), clear: () => (unreadOnly.value = false) })
  if (expiringOnly.value) chips.push({ key: 'expiring', label: t('Expiring', 'Por caducar'), clear: () => (expiringOnly.value = false) })
  if (draftReadyOnly.value) chips.push({ key: 'draft', label: t('Draft ready', 'Borrador listo'), clear: () => (draftReadyOnly.value = false) })
  if (needsHumanOnly.value) chips.push({ key: 'human', label: t('Needs human', 'Requiere persona'), clear: () => (needsHumanOnly.value = false) })
  if (labelFilter.value) {
    const l = labels.value.find((x) => x.id === labelFilter.value)
    chips.push({ key: 'label', label: l?.name ?? t('Label', 'Etiqueta'), clear: () => (labelFilter.value = null) })
  }
  if (view.value === 'snoozed') chips.push({ key: 'snoozed', label: t('Snoozed', 'Pospuestas'), clear: () => (view.value = 'active') })
  if (view.value === 'archived') chips.push({ key: 'archived', label: t('Archived', 'Archivadas'), clear: () => (view.value = 'active') })
  return chips
})
// The sheet's own filters. The view on top is not one of them: clearing
// used to drop "Por responder" back to "All", which now is not how the
// Inbox opens.
function clearFilters() {
  view.value = 'active'
  unreadOnly.value = false
  expiringOnly.value = false
  assignFilter.value = 'all'
  labelFilter.value = null
  sourceFilter.value = 'all'
  draftReadyOnly.value = false
  needsHumanOnly.value = false
}
const chipBase = 'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-ctl border px-3 text-[13px] font-normal'
const chipClass = (on: boolean) => `${chipBase} ${on ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-700'}`

// "AG" for Ana García; a number or an Instagram account has no initials,
// and showing "+3" for every phone said nothing, so those get an icon.
function initialsOf(name: string) {
  const letters = name.split(/\s+/).filter((w) => /^\p{L}/u.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase())
  return letters.join('')
}
const memberInitials = (id: string | undefined) => {
  const name = teamNames.value.find((m) => m.id === id)?.full_name ?? ''
  return nameInitials(name)
}

const filteredConversations = computed(() => {
  let list = conversations.value.filter((c) => archivedKeys.value.has(c.key) === (view.value === 'archived') && (view.value === 'archived' || !!c.snoozedUntil === (view.value === 'snoozed')))
  if (view.value === 'snoozed') list = [...list].sort((a, b) => Date.parse(a.snoozedUntil!) - Date.parse(b.snoozedUntil!))
  if (search.value.trim()) {
    const q = normalizeSearchTerm(search.value.trim())
    list = list.filter((c) => normalizeSearchTerm(`${c.name} ${c.phoneNumber ?? ''} ${conversationSearchText.value[c.key] ?? ''}`).includes(q))
  }
  if (assignFilter.value === 'mine') list = list.filter((c) => assignments.value[c.key] === props.teamMemberId)
  else if (assignFilter.value === 'unassigned') list = list.filter((c) => !assignments.value[c.key])
  if (unreadOnly.value) list = list.filter((c) => c.unread)
  // The least time left first.
  if (expiringOnly.value) list = list.filter((c) => windowPill(c)).sort((a, b) => Date.parse(a.lastMessage.created_at) - Date.parse(b.lastMessage.created_at))
  if (replyApplied.value === 'needs_reply') list = list.filter((c) => needsReply(c) || c.key === keptKey.value)
  else if (replyApplied.value === 'awaiting_patient') list = list.filter((c) => c.lastMessage.direction === 'outbound')
  if (labelFilter.value) list = list.filter((c) => myLabelsByKey.value[c.key]?.includes(labelFilter.value!))
  if (sourceFilter.value === 'leads') list = list.filter((c) => !!c.leadId)
  else if (sourceFilter.value === 'patients') list = list.filter((c) => !c.leadId)
  if (draftReadyOnly.value) list = list.filter(hasDraftOf)
  if (needsHumanOnly.value) list = list.filter((c) => aiStateOf(c) === 'needs_human')
  if (aiOnly.value) list = list.filter((c) => hasDraftOf(c) || aiStateOf(c) === 'needs_human')
  return list
})

// One line under the preview saying the one thing about a conversation that
// matters most, instead of a row of up to six pills: whether someone has to
// act for the receptionist first, then a follow-up, then how long WhatsApp
// leaves to answer, then when a snoozed one comes back. The window's time is
// added to an AI line when both apply, since it is what makes either urgent.
function rowStatus(c: Conversation): { key: string; tone: 'brand' | 'warning' | 'danger' | 'muted'; text: string; icon: 'ai' | 'dot' | 'clock' } | null {
  const win = windowPill(c)
  if (aiStateOf(c) === 'needs_human') return { key: 'needs-human', tone: 'warning', icon: 'dot', text: t('The AI handed this to a person', 'La IA lo ha pasado a una persona') }
  if (hasDraftOf(c)) return { key: 'draft-ready', tone: 'brand', icon: 'ai', text: t('AI draft ready', 'Borrador de la IA listo') }
  if (aiStateOf(c) === 'handling') return { key: 'ai-handling', tone: 'muted', icon: 'ai', text: t('The AI is on it', 'La IA lo lleva') }
  if (c.followUp) return { key: 'follow-up', tone: 'warning', icon: 'dot', text: t('Follow up', 'Seguimiento') }
  if (win) return { key: 'window', tone: win.urgent ? 'danger' : 'warning', icon: 'clock', text: t(`WhatsApp closes in ${win.left}`, `WhatsApp cierra en ${win.left}`) }
  if (c.snoozedUntil) return { key: 'snoozed', tone: 'muted', icon: 'clock', text: `${t('Back', 'Vuelve')} ${snoozeWhen(c.snoozedUntil)}` }
  return null
}
const STATUS_TONE: Record<'brand' | 'warning' | 'danger' | 'muted', string> = { brand: 'text-brand-text', warning: 'text-warning-text', danger: 'text-danger-text', muted: 'text-ink-muted2' }

// Bulk select: tap "Select" to enter the mode, tap rows to check them, then
// mark them all unread or delete them together instead of one swipe at a
// time.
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

const selectedKey = ref<string | null>(null)
// Opening a thread fetches its own messages (loadThreadFor), so one the
// newest-500 window never reached still shows its history.
watch(selectedKey, (key) => {
  if (key) loadThreadFor(key)
  if (key) keptKey.value = key
})
// A patient opened from their record (WhatsApp on the patient screen) who has
// never exchanged a message has no conversation to find, and the thread view
// rendered nothing at all. This stands in for it until a message exists: the
// patient's name and an empty thread, under the same 24-hour rule as any
// other -- with no inbound message there is no window, so the composer
// explains that rather than offering a send WhatsApp would refuse.
const draftConversation = ref<Conversation | null>(null)
const selected = computed(
  () => conversations.value.find((c) => c.key === selectedKey.value) ??
    // Not while the messages are still loading: a real thread would flash up as an empty one first.
    (!loading.value && draftConversation.value?.key === selectedKey.value ? draftConversation.value : null),
)
async function prepareDraftConversation(patientId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(patientId)) return
  const { data } = await supabase.from('patients').select('id, first_name, last_name').eq('id', patientId).maybeSingle()
  if (!data) return
  const now = new Date().toISOString()
  draftConversation.value = {
    key: patientId,
    patientId,
    phoneNumber: null,
    externalContactId: null,
    leadId: null,
    name: fullNameOf(data),
    channel: 'whatsapp',
    // Never listed, so never read as a preview; present only because a
    // conversation always has one.
    lastMessage: {
      id: `draft-${patientId}`,
      patient_id: patientId,
      phone_number: null,
      external_contact_id: null,
      lead_id: null,
      direction: 'outbound',
      status: 'sent',
      body_preview: null,
      template_name: null,
      media_type: null,
      media_storage_path: null,
      media_mime_type: null,
      media_filename: null,
      channel: 'whatsapp',
      created_at: now,
    },
    unread: false,
  }
}
const thread = computed(() =>
  selectedKey.value ? allMessages.value.filter((m) => keyOf(m) === selectedKey.value).slice().reverse() : [],
)
// Whether the open thread's messages have arrived. The composer's 24-hour
// rule and "they have not written yet" are read from them, so they wait.
const threadReady = computed(() => !selectedKey.value || loadedThreads.value.has(selectedKey.value) || thread.value.length > 0)
// A message that arrives while the reader is at the bottom is followed by
// useStickToBottom; one that arrives while they have scrolled up to read
// leaves them where they are. This used to scroll to the bottom on every
// recompute of `thread` -- the minute poll, a realtime refresh, a sent bubble
// settling, another chat being prefetched -- which yanked a reader back down
// mid-sentence. What the practitioner sends themself always shows.
watch(
  () => thread.value.at(-1)?.renderKey,
  (last, prev) => {
    const m = thread.value.at(-1)
    if (last && last !== prev && m?.direction === 'outbound' && m.pending) scrollThreadToBottom()
  },
)
watch(selectedKey, (key) => {
  if (key) scrollThreadToBottom()
})

// The patient's next visit, in the thread header (useNextVisit). A tap opens
// InboxVisitSheet over the chat -- move it, cancel it, their other visits --
// instead of the visit screen, which had neither (9 Dec 2026, canvas A).
const { next: nextVisit, loaded: nextVisitLoaded, reload: reloadNextVisit } = useNextVisit(() => selected.value?.patientId)
const visitSheetOpen = ref(false)
watch(() => selected.value?.patientId, () => (visitSheetOpen.value = false))
function onVisitCancelled(message: string) {
  showNotice(message)
  void reloadNextVisit()
}
// Whether our WhatsApps reach them at all, as on web (pages/inbox.vue):
// asked again when a status or a message lands on this thread.
const { unreachableSince, reload: reloadReach } = useWhatsappReach(() => ({
  accountId: props.accountId,
  patientId: selected.value?.patientId ?? null,
  phone: selected.value?.patientId ? null : selected.value?.phoneNumber ?? null,
}))
watch(
  () => (thread.value.length ? `${thread.value.length}|${thread.value.slice(-5).map((m) => m.status).join(',')}` : ''),
  (now, before) => {
    if (before) reloadReach().catch(() => {})
  },
)
const nextVisitWhen = (iso: string) => new Date(iso).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'short', day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit', timeZone: staffContext.value?.timeZone ?? undefined })

// Internal notes (inbox_notes), as in the web Inbox: the team's, in the
// thread between the messages, never sent; a mention reaches the colleague
// as an unread conversation and a push. On a lead's thread too, keyed
// lead:<id>; converting the lead moves them to the patient's thread with the
// messages (20261012055054). Not on a conversation with no messages yet.
const { notes: threadNotes, saving: noteSaving, error: noteError, add: addNote, remove: removeNote } = useInboxNotes({
  accountId: () => props.accountId,
  conversationKey: () => (selected.value && thread.value.length > 0 ? selected.value.key : null),
  authorId: () => props.teamMemberId,
  notifyMentions: (noteId) => authedFetch('/api/inbox/note-mentions', { method: 'POST', body: { noteId } }),
})
// Written in the message box itself, turned amber; never sent.
const noteMode = ref(false)
const noteText = ref('')
function startNote() {
  noteMode.value = true
  quoted.value = null
  // At once when the box is there already (iOS opens the keyboard for nothing
  // but the tap itself), and again once it is, where the note brings it.
  composer.value?.focus()
  nextTick(() => composer.value?.focus())
}
function cancelNote() {
  noteMode.value = false
  noteText.value = ''
}
watch(selectedKey, cancelNote)
async function saveNote(body: string, mentions: string[]) {
  if (await addNote(body, mentions)) {
    cancelNote()
    scrollThreadToBottom()
  }
}
const notesBefore = (i: number) => notesBetween(threadNotes.value, i === 0 ? null : thread.value[i - 1]!.created_at, thread.value[i]!.created_at)
const notesAfterLast = computed(() => notesBetween(threadNotes.value, thread.value.length ? thread.value[thread.value.length - 1]!.created_at : null, null))

// -- The AI receptionist on the open thread ----------------------------------
// Who is answering, on the line under the name: a lead's own ai_state, and
// for a patient what happened in the thread (patientAiStates). It does what the web Inbox's do
// (pages/inbox.vue, components/growth/InboxLeadThread.vue), through the same
// routes, so a thread taken over on a phone reads as taken over at the desk.
const selectedLeadId = computed(() => selected.value?.leadId ?? null)
const selectedLeadAi = computed(() => (selectedLeadId.value ? leadAi.value[selectedLeadId.value] ?? null : null))
const leadChannelBlocked = computed(() => selectedLeadAi.value?.aiState === 'blocked')
// Why the receptionist handed this over, from the note it left in the thread.
const handoverReason = computed(() => latestHandoverReason(threadNotes.value))
// The receptionist is off or at its monthly limit: said in the thread,
// because the only other sign is drafts quietly not arriving.
const { quiet: receptionistQuiet } = useReceptionistQuiet(hasReceptionist, () => props.accountId)

// The open lead's own row: the draft the receptionist left (ai_draft_body,
// which the list only flags) and its state, read with the member's own
// client as the web reads the thread (utils/leadThread.ts). The list route's
// Growth check is what let the lead be opened at all.
const leadDraft = ref<{ leadId: string; body: string; at: string | null } | null>(null)
// The lead whose row has been read: until then, "no draft" is not known.
const leadDraftRead = ref<string | null>(null)
watch(selectedKey, () => {
  leadDraft.value = null
  leadDraftRead.value = null
  // Another conversation: the last one's failed send is not this one's.
  sendError.value = ''
})
async function loadLeadDraft(leadId: string) {
  const readAt = leadAiSettling.reading()
  const { data } = await supabase
    .from('leads')
    .select('ai_state, ai_draft_body, ai_draft_created_at, team_members:ai_taken_over_by(full_name)')
    .eq('id', leadId)
    .maybeSingle()
  if (!data) return
  const row = data as { ai_state: string | null; ai_draft_body: string | null; ai_draft_created_at: string | null; team_members: { full_name: string } | null }
  leadAi.value = { ...leadAi.value, [leadId]: settledLeadAi(leadId, { aiState: (row.ai_state ?? 'none') as LeadAiFullState, takenOverBy: row.team_members?.full_name ?? null, hasDraft: !!row.ai_draft_body }, readAt) }
  if (selectedLeadId.value !== leadId) return
  leadDraft.value = row.ai_draft_body ? { leadId, body: row.ai_draft_body, at: row.ai_draft_created_at } : null
  leadDraftRead.value = leadId
}

// Hands a lead between the AI and a person: shown at once, said once saved.
// `done` empty: nothing is said (sending a message says it in the thread).
async function setLeadAiState(leadId: string, state: LeadAiFullState, done: string): Promise<boolean> {
  const before = leadAi.value[leadId]
  const shown = leadAiSettling.saving(leadId, { aiState: state, takenOverBy: state === 'paused' ? myName.value : null })
  leadAi.value = { ...leadAi.value, [leadId]: { ...shown, hasDraft: before?.hasDraft ?? false } }
  try {
    const result = await authedFetch<{ aiState: LeadAiFullState; takenOverBy: string | null }>(`/api/growth/leads/${leadId}/ai-state`, { method: 'POST', body: { state } })
    leadAi.value = { ...leadAi.value, [leadId]: { ...leadAi.value[leadId]!, ...leadAiSettling.saved(leadId, { aiState: result.aiState, takenOverBy: result.takenOverBy }) } }
    if (done) showNotice(done)
    return true
  } catch {
    leadAiSettling.failed(leadId)
    if (before) leadAi.value = { ...leadAi.value, [leadId]: before }
    showNotice(t('Could not change who is answering.', 'No se ha podido cambiar quién responde.'))
    return false
  }
}
const onLeadTakeOver = () => selectedLeadId.value && setLeadAiState(selectedLeadId.value, 'paused', t("You have taken over. The AI won't reply here until someone hands it back.", 'Has tomado el control. La IA no responderá aquí hasta que alguien se la devuelva.'))
const onLeadHandBack = () => selectedLeadId.value && setLeadAiState(selectedLeadId.value, 'handling', t('Handed back to the AI.', 'Devuelta a la IA.'))
// A handover a person has dealt with: nobody's now, neither the AI's nor
// flagged. Without it a lead handed over stayed "Needs human" for ever.
const onLeadMarkHandled = () => selectedLeadId.value && setLeadAiState(selectedLeadId.value, 'none', t('Marked as handled.', 'Marcada como atendida.'))
// A patient's handover lives on inbox_reply_drafts.handed_over_at
// (patientReplyDraft.ts): cleared, the receptionist may answer them again
// and the row stops saying "Needs human".
async function onPatientMarkHandled() {
  const patientId = selected.value?.patientId
  if (!patientId) return
  const error = await clearPatientHandover(supabase, patientId)
  if (error) {
    showNotice(t('Could not mark it as handled.', 'No se ha podido marcar como atendida.'))
    return
  }
  await loadPatientAi()
}
// "Tomar el control" on a patient's conversation (inbox_ai_pauses), as the
// web Inbox does it: the receptionist writes nothing there until somebody
// hands it back. Shown on the tap, and said once saved.
async function setSelectedPatientPaused(paused: boolean) {
  const patientId = selected.value?.patientId
  if (!patientId) return
  const error = await setPatientPaused(props.accountId, patientId, paused, props.teamMemberId)
  showNotice(error ? t('Could not change who is answering.', 'No se ha podido cambiar quién responde.') : paused ? t("You have taken over. The AI won't reply here until someone hands it back.", 'Has tomado el control. La IA no responderá aquí hasta que alguien se la devuelva.') : t('Handed back to the AI.', 'Devuelta a la IA.'))
}
watch(() => selected.value?.patientId, (id) => id && !summaries.value.some((c) => c.patientId === id) && loadPatientAi())
const onPatientTakeOver = () => setSelectedPatientPaused(true)
const onPatientHandBack = () => setSelectedPatientPaused(false)

// The open conversation's side of it: whose it is, in the words of the line
// under the name (canvas «Inbox como WhatsApp», option A). Null where there is
// no receptionist, nothing has been said yet, or the channel is down.
const answering = computed(() => {
  const c = selected.value
  if (!c || (!c.leadId && !c.patientId) || thread.value.length === 0) return null
  const state = c.leadId ? selectedLeadAi.value?.aiState ?? 'none' : patientAiStates.value[c.patientId!] ?? 'none'
  if (state === 'blocked' || (state === 'none' && !hasReceptionist.value) || (!c.leadId && !hasReceptionist.value)) return null
  const by = state !== 'paused' ? null : c.leadId ? selectedLeadAi.value?.takenOverBy ?? null : patientPausedBy.value[c.patientId!] ?? null
  return { state, person: state === 'paused' || state === 'needs_human', by, colleague: by && by !== myName.value ? by : null }
})
const answeringLabel = computed(() => {
  const a = answering.value
  if (!a) return ''
  if (draftBox.state.value) return t('Draft ready', 'Borrador listo')
  if (a.state === 'needs_human') return t('Your turn', 'Te toca a ti')
  if (a.colleague) return t(`${a.colleague.split(' ')[0]} answers`, `Responde ${a.colleague.split(' ')[0]}`)
  if (a.state === 'paused') return a.by ? t('You answer', 'Respondes tú') : t('The team answers', 'Responde el equipo')
  if (receptionistQuiet.value) return t('AI stopped', 'IA parada')
  return t('AI answers', 'Responde la IA')
})
const whoOpen = ref(false)
watch(selectedKey, () => (whoOpen.value = false))
function letReceptionist() {
  whoOpen.value = false
  if (selected.value?.leadId) return onLeadHandBack()
  // Handed over rather than taken: lifting that is what lets it answer again.
  return answering.value?.state === 'needs_human' ? onPatientMarkHandled() : onPatientHandBack()
}
function takeOver() {
  whoOpen.value = false
  return selected.value?.leadId ? onLeadTakeOver() : onPatientTakeOver()
}
const markHandled = () => (selected.value?.leadId ? onLeadMarkHandled() : onPatientMarkHandled())

// Writing is taking over: a message sent here makes the conversation a
// person's until somebody hands it back, and the thread says so above that
// message. Before the message goes, so the receptionist cannot answer over it.
// A receptionist that is off or out of replies has nothing to be taken from.
const tookOverAt = ref<Record<string, string>>({})
async function takeOverBySending(target: Conversation, bubbleId: string) {
  if (!answering.value || answering.value.state === 'paused' || receptionistQuiet.value) return
  tookOverAt.value = { ...tookOverAt.value, [target.key]: bubbleId }
  const done = target.leadId
    ? await setLeadAiState(target.leadId, 'paused', '')
    : !(await setPatientPaused(props.accountId, target.patientId!, true, props.teamMemberId))
  if (done) return
  const { [target.key]: _undone, ...rest } = tookOverAt.value
  tookOverAt.value = rest
}

async function discardLeadDraft(leadId: string) {
  try {
    await authedFetch(`/api/growth/leads/${leadId}/draft-reply`, { method: 'DELETE' })
    if (leadDraft.value?.leadId === leadId) leadDraft.value = null
    if (leadAi.value[leadId]) leadAi.value = { ...leadAi.value, [leadId]: { ...leadAi.value[leadId]!, hasDraft: false } }
  } catch {
    showNotice(t('Could not discard that draft.', 'No se ha podido descartar el borrador.'))
  }
}

// Opens straight to the conversation a push notification tap wants -- fires
// on mount (app was closed/backgrounded, tap launched/foregrounded it) and
// again on change (tap arrives while already sitting on this tab, where
// there's no navigation to remount from). Cleared right after consuming it
// so it doesn't re-open on the next unrelated visit to this tab.
watch(
  () => props.openConversationKey,
  async (key) => {
    if (!key) return
    pendingConversationKey.value = null
    // A lead's notification names lead:<id>. That is the thread itself for a
    // Growth account; without Growth the lead's messages are a conversation
    // with their number, and once the lead is converted they are the
    // patient's (20261012055054) -- so the key is read off their newest
    // message, which knows all three. A lead nobody has written to yet has
    // none, and is its own thread. Which applies needs the first load.
    const leadId = leadIdOfKey(key)
    if (leadId) {
      await whenLoaded()
      const resolved = (await conversationKeyForLead(leadId)) ?? (leadThreadsAreSeparate.value ? key : null)
      if (!resolved) return
      selectedKey.value = resolved
      markRead(resolved)
      return
    }
    selectedKey.value = key
    markRead(key)
    prepareDraftConversation(key)
  },
  { immediate: true },
)

function whenLoaded(): Promise<void> {
  if (!loading.value) return Promise.resolve()
  return new Promise((resolve) => {
    const stop = watch(loading, (l) => {
      if (l) return
      stop()
      resolve()
    })
  })
}

async function conversationKeyForLead(leadId: string): Promise<string | null> {
  const loaded = threadExtra.value.find((m) => m.lead_id === leadId)
  if (loaded) return keyOf(loaded)
  const { data } = await supabase
    .from('whatsapp_messages')
    .select('patient_id, phone_number, external_contact_id, lead_id')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return data ? keyOf(data) : null
}

// Assigning, as the web Inbox does: one row per conversation, removed for
// "nobody". Shown at once; the next load confirms it.
const assignOpen = ref(false)
async function assign(key: string, memberId: string | null) {
  assignOpen.value = false
  const before = assignments.value[key]
  const next = { ...assignments.value }
  if (memberId) next[key] = memberId
  else delete next[key]
  assignments.value = next
  const { error } = memberId
    ? await supabase.from('inbox_assignments').upsert({ account_id: props.accountId, conversation_key: key, team_member_id: memberId, assigned_by: props.teamMemberId, assigned_at: new Date().toISOString() } as never)
    : await supabase.from('inbox_assignments').delete().eq('account_id', props.accountId).eq('conversation_key', key)
  if (error) {
    const back = { ...assignments.value }
    if (before) back[key] = before
    else delete back[key]
    assignments.value = back
  }
}

// A WhatsApp thread from a number with no patient (and not a Growth lead's
// own thread): attach it to one (InboxLinkSheet, the web's UnknownPanel).
const linkOpen = ref(false)
const canLinkSelected = computed(() => {
  const c = selected.value
  return !!c && !c.patientId && !c.leadId && !!c.phoneNumber && c.channel === 'whatsapp' && can('patients_edit')
})
// Someone who is not a patient yet -- a Growth lead, or a WhatsApp number no
// record has -- signed up from the header (InboxSignupSheet): "Crear
// paciente", or "Reservar", which books them right after.
const canSignUpSelected = computed(() => {
  const c = selected.value
  if (!c || c.patientId || !can('patients_edit')) return false
  return !!c.leadId || (!!c.phoneNumber && c.channel === 'whatsapp')
})
const signupIntent = ref<'book' | 'create' | null>(null)
async function onSignedUp(patientId: string, book: boolean) {
  signupIntent.value = null
  await onLinked(patientId)
  if (book) await navigateTo(`/patients/${patientId}?book=1`)
}
const headIcon = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle'
const moreItem = 'flex min-h-[46px] w-full items-center gap-2.5 rounded-ctlSm px-2.5 text-left text-[15px] text-ink-900 hover:bg-surface-subtle'
async function onLinked(patientId: string) {
  linkOpen.value = false
  await load({ silent: true })
  selectedKey.value = patientId
}

// The tab's badge counts the same reads and archives: told after each change.
const { refresh: refreshBadge } = useInboxUnread()
async function markRead(key: string) {
  const now = new Date().toISOString()
  readTimestamps.value = { ...readTimestamps.value, [key]: now }
  await writeInboxReads(supabase, props.accountId, props.teamMemberId, [key], now)
  refreshBadge()
}
function openConversation(c: Conversation) {
  selectedKey.value = c.key
  if (c.unread) markRead(c.key)
}

// Conversations are archived, never deleted: messages are part of the
// patient's record. (Same as the web Inbox.)
async function bulkMarkUnreadSelected() {
  const keys = [...selectedKeys.value]
  readTimestamps.value = { ...readTimestamps.value, ...Object.fromEntries(keys.map((k) => [k, INBOX_MARKED_UNREAD_AT])) }
  await writeInboxReads(supabase, props.accountId, props.teamMemberId, keys, INBOX_MARKED_UNREAD_AT)
  exitSelectionMode()
  refreshBadge()
}

async function bulkArchiveSelected(archive: boolean) {
  const keys = [...selectedKeys.value]
  if (keys.length === 0) return
  if (archive) {
    const next = new Set(archivedKeys.value)
    for (const k of keys) next.add(k)
    archivedKeys.value = next
    await supabase.from('whatsapp_conversation_archives').upsert(keys.map((k) => ({ account_id: props.accountId, team_member_id: props.teamMemberId, conversation_key: k })) as never)
  } else {
    const next = new Set(archivedKeys.value)
    for (const k of keys) next.delete(k)
    archivedKeys.value = next
    await supabase.from('whatsapp_conversation_archives').delete().eq('team_member_id', props.teamMemberId).in('conversation_key', keys)
  }
  exitSelectionMode()
  refreshBadge()
}

// A line at the bottom for a moment: what a snooze did, or what quietly
// failed (the app has no toast of its own).
const notice = ref('')
let noticeTimer: ReturnType<typeof setTimeout> | undefined
function showNotice(text: string) {
  notice.value = text
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = ''), 3500)
}

// Single-conversation archive toggle, used from the row swipe action.
// Snooze (just for me): out of my list until then, back as a follow-up --
// the same row the web Inbox writes. Snoozing closes the thread, which has
// just left the list it was opened from.
async function snoozeKey(key: string, at: string | null) {
  const created = new Date().toISOString()
  const error = await setInboxSnooze(supabase, { accountId: props.accountId, teamMemberId: props.teamMemberId, key, at, createdAt: created })
  if (!error) {
    const next = { ...snoozes.value }
    if (at) next[key] = { snoozed_until: at, created_at: created }
    else delete next[key]
    snoozes.value = next
    if (at && selectedKey.value === key) selectedKey.value = null
  }
  showNotice(inboxSnoozedNotice(at, !!error, t))
  refreshBadge()
}
const snoozeWhen = (iso: string) => new Date(iso).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'short', day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' })

async function toggleArchive(c: Conversation) {
  swipedKey.value = null
  const isArchived = archivedKeys.value.has(c.key)
  const next = new Set(archivedKeys.value)
  if (isArchived) next.delete(c.key)
  else next.add(c.key)
  archivedKeys.value = next
  if (isArchived) {
    await supabase.from('whatsapp_conversation_archives').delete().eq('team_member_id', props.teamMemberId).eq('conversation_key', c.key)
  } else {
    await supabase.from('whatsapp_conversation_archives').upsert({ account_id: props.accountId, team_member_id: props.teamMemberId, conversation_key: c.key } as never)
  }
  refreshBadge()
}

// Mixed-selection rule matches the checkbox convention used elsewhere: if
// every key already has the label, remove it from all; otherwise add it to
// whichever are missing it, rather than clearing first.
async function toggleLabelForKeys(labelId: string, keys: string[]) {
  if (keys.length === 0) return
  const allApplied = keys.every((k) => myLabelsByKey.value[k]?.includes(labelId))
  const nextByKey = { ...myLabelsByKey.value }
  if (allApplied) {
    for (const k of keys) nextByKey[k] = (nextByKey[k] ?? []).filter((id) => id !== labelId)
    myLabelsByKey.value = nextByKey
    await supabase.from('whatsapp_conversation_labels').delete().eq('team_member_id', props.teamMemberId).eq('label_id', labelId).in('conversation_key', keys)
  } else {
    const toAdd = keys.filter((k) => !myLabelsByKey.value[k]?.includes(labelId))
    for (const k of toAdd) nextByKey[k] = [...(nextByKey[k] ?? []), labelId]
    myLabelsByKey.value = nextByKey
    await supabase.from('whatsapp_conversation_labels').upsert(toAdd.map((k) => ({ account_id: props.accountId, team_member_id: props.teamMemberId, conversation_key: k, label_id: labelId })) as never)
  }
}

async function createLabel(name: string, color: string, applyToKeys: string[]) {
  const { data } = await supabase.from('whatsapp_labels').insert({ account_id: props.accountId, name, color, created_by: props.teamMemberId }).select('id, name, color').single()
  if (!data) return
  labels.value = [...labels.value, data].sort((a, b) => a.name.localeCompare(b.name))
  if (applyToKeys.length > 0) await toggleLabelForKeys(data.id, applyToKeys)
}

// Marking unread is the mirror of markRead: back-date the read timestamp
// instead of clearing it, since a conversation with no read record at all
// is already "unread" by definition (see the `unread` computed above) --
// backdating just re-triggers that same rule on demand.
async function toggleUnread(c: Conversation) {
  swipedKey.value = null
  if (c.unread) {
    await markRead(c.key)
    return
  }
  readTimestamps.value = { ...readTimestamps.value, [c.key]: INBOX_MARKED_UNREAD_AT }
  await writeInboxReads(supabase, props.accountId, props.teamMemberId, [c.key], INBOX_MARKED_UNREAD_AT)
  refreshBadge()
}

// Swipe-to-reveal on each conversation row, live-following the finger like
// the native iOS gesture rather than only snapping at the end -- dragX
// tracks the actual touch position during the gesture (with resistance past
// either end, since there's nothing further to reveal beyond the buttons or
// left of closed), and only touchend decides open/closed, by final distance
// OR flick velocity so a fast short swipe commits the same as a slow long
// one. justSwiped exists because a touchend that opens/closes the row is
// immediately followed by a synthesized click on the same element; without
// it, that click's own handler (see the template) would see swipedKey
// already set and instantly close what touchend just opened.
const ROW_ACTIONS_WIDTH = 152 // Unread + Archive, 76px each
const swipedKey = ref<string | null>(null)
const draggingKey = ref<string | null>(null)
const rowDragX = ref(0)
let rowTouchStartX = 0
let rowTouchStartY = 0
let rowSwiping = false
let justSwiped = false
let rowSamples: { x: number; t: number }[] = []
function rowBaseOffset(key: string) {
  return swipedKey.value === key ? -ROW_ACTIONS_WIDTH : 0
}
function onRowTouchStart(e: TouchEvent, c: Conversation) {
  if (selectionMode.value) return
  rowTouchStartX = e.touches[0]?.clientX ?? 0
  rowTouchStartY = e.touches[0]?.clientY ?? 0
  rowSwiping = false
  draggingKey.value = c.key
  rowDragX.value = rowBaseOffset(c.key)
  rowSamples = [{ x: rowTouchStartX, t: performance.now() }]
}
function onRowTouchMove(e: TouchEvent, c: Conversation) {
  if (selectionMode.value) return
  const t = e.touches[0]
  if (!t) return
  const dx = t.clientX - rowTouchStartX
  const dy = Math.abs(t.clientY - rowTouchStartY)
  if (!rowSwiping) {
    if (dy > 20 && dy > Math.abs(dx)) {
      draggingKey.value = null
      return
    }
    if (Math.abs(dx) > 10) {
      rowSwiping = true
      draggingKey.value = c.key
    }
  }
  if (!rowSwiping) return
  let next = rowBaseOffset(c.key) + dx
  if (next > 0) next *= 0.3
  else if (next < -ROW_ACTIONS_WIDTH) next = -ROW_ACTIONS_WIDTH + (next + ROW_ACTIONS_WIDTH) * 0.3
  rowDragX.value = next
  rowSamples.push({ x: t.clientX, t: performance.now() })
  if (rowSamples.length > 6) rowSamples.shift()
}
function onRowTouchEnd(e: TouchEvent, c: Conversation) {
  if (selectionMode.value || !rowSwiping) {
    draggingKey.value = null
    return
  }
  justSwiped = true
  const first = rowSamples[0]
  const last = rowSamples[rowSamples.length - 1]
  const dt = Math.max(1, last.t - first.t)
  const velocity = (last.x - first.x) / dt // px/ms, negative = moving left (opening)
  let willOpen: boolean
  if (velocity < -0.5) willOpen = true
  else if (velocity > 0.5) willOpen = false
  else willOpen = rowDragX.value < -ROW_ACTIONS_WIDTH / 2
  swipedKey.value = willOpen ? c.key : null
  draggingKey.value = null
}
function onRowClick(c: Conversation) {
  if (selectionMode.value) {
    toggleSelectKey(c.key)
    return
  }
  if (justSwiped) {
    justSwiped = false
    return
  }
  if (swipedKey.value) {
    swipedKey.value = null
    return
  }
  openConversation(c)
}

const mediaUrls = ref<Record<string, string>>({})
watch(thread, async (msgs) => {
  const paths = [...new Set(msgs.map((m) => m.media_storage_path).filter((p): p is string => !!p && !mediaUrls.value[p]))]
  if (paths.length === 0) return
  const results = await Promise.all(paths.map((p) => supabase.storage.from('whatsapp-media').createSignedUrl(p, 60 * 30)))
  const next = { ...mediaUrls.value }
  paths.forEach((p, i) => {
    const url = results[i].data?.signedUrl
    if (url) next[p] = url
  })
  mediaUrls.value = next
})

// A file just sent is drawn from the phone's own copy for as long as the thread is open.
const mediaUrlOf = (m: Message & { renderKey?: string }) => (m.renderKey && mediaUrls.value[m.renderKey]) || (m.media_storage_path && mediaUrls.value[m.media_storage_path]) || null

const replyChannel = computed(() => (thread.value.length === 0 ? 'whatsapp' : thread.value[thread.value.length - 1].channel))
const within24h = computed(() => {
  // The website chat has no window: a visitor reads the answer whenever
  // they next open the chat.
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

// Whether a reply can be written here at all: the box is there.
const canWrite = computed(() => threadReady.value && thread.value.length > 0 && within24h.value && !(selected.value?.leadId && leadChannelBlocked.value))
// A draft can be asked for when they wrote last and a free-form reply is
// still allowed.
const canDraftReply = computed(() => {
  const sel = selected.value
  return !!(sel?.patientId || sel?.leadId) && within24h.value && hasReceptionist.value && thread.value.at(-1)?.direction === 'inbound'
})

// -- Send a template -----------------------------------------------------------
// Outside the 24-hour window (or before the first message) a template is the
// only thing WhatsApp accepts. The same two routes as the web Inbox's "Send
// template": listing them needs communication_config, sending one recalls_access
// for a patient or inbox_access for a bare number -- so the option is offered
// only when both would succeed. A minor or a do-not-contact patient is never
// offered it (the send route refuses them too).
// From a patient's thread: their record, and booking them (the record's own
// sheet, via ?book=1), as the record's Book button allows it.
// The deployed site, where the clinic's booking page lives (the app itself is
// served from capacitor://, which no patient can open).
const apiBase = useRuntimeConfig().public.apiBase as string
const canPay = computed(() => !!staffContext.value && (staffContext.value.isOwner || can('billing_access')))
const payLink = (invoiceId: string) => authedFetch<{ url: string; remainingCents: number }>(`/api/invoices/${invoiceId}/pay-link`, { method: 'POST' })
const canBookFromThread = computed(() => !!staffContext.value && !restricted('calendar_read_only') && (staffContext.value.isOwner || staffContext.value.permissions.calendar_scope !== 'none'))
const templateSheetOpen = ref(false)
const contactBlocked = ref(false)
watch(
  () => selected.value?.patientId ?? null,
  async (patientId) => {
    contactBlocked.value = false
    if (!patientId) return
    // Only a minor: "do not contact" stops automatic messages and campaigns,
    // not a person writing to them from their own thread.
    const { data } = await supabase.from('patients').select('is_minor').eq('id', patientId).maybeSingle()
    if (selected.value?.patientId === patientId) contactBlocked.value = !!data?.is_minor
  },
  { immediate: true },
)
// A Growth lead's own thread sends with leadId, as the web's lead thread
// does: to their number, filed in their thread (whatsapp/send). A lead from
// an ad form has often never written, so this is the only way to reach them
// at all -- the app used to offer nothing there.
const templateTarget = computed(() => {
  const c = selected.value
  if (!c || replyChannel.value !== 'whatsapp') return false
  return !!(c.patientId || c.leadId || c.phoneNumber)
})
const templateAllowed = computed(() => {
  const c = selected.value
  if (!c) return false
  // The routes' own rule: listing templates and sending one to a lead both
  // take "See leads" or communication_config, which includes it.
  if (c.leadId && !c.patientId) return can('leads_access') || can('communication_config')
  return can('communication_config') && can(c.patientId ? 'recalls_access' : 'inbox_access')
})
// Whether they have ever written on this channel: "more than 24 hours since
// they last wrote" is only true of someone who did. A lead reached first by
// our own messages has not, and was told the opposite.
const everWrote = computed(() => thread.value.some((m) => m.direction === 'inbound' && m.channel === replyChannel.value))
const canSendTemplate = computed(() => templateTarget.value && templateAllowed.value && !contactBlocked.value)
async function onTemplateSent() {
  templateSheetOpen.value = false
  sendError.value = ''
  await load({ silent: true })
}

// What is written and not sent stays with its own conversation: it used to be
// one text for the whole Inbox, and a reply half written to one person was
// waiting in the next one's box.
const unsent = ref<Record<string, string>>({})
const composerText = computed({
  get: () => (selectedKey.value ? unsent.value[selectedKey.value] ?? '' : ''),
  set: (text) => {
    if (selectedKey.value) unsent.value = { ...unsent.value, [selectedKey.value]: text }
  },
})
const boxText = computed({
  get: () => (noteMode.value ? noteText.value : composerText.value),
  set: (text) => {
    if (noteMode.value) noteText.value = text
    else composerText.value = text
  },
})
const draftBox = useInboxDraftBox({ key: () => selectedKey.value, draft: () => openDraft.value, text: composerText })
const sendError = ref('')

// A reply the receptionist wrote for a patient without being asked
// (receptionist-draft-cron, inbox_reply_drafts), keyed by the conversation --
// the patient's id -- or one just asked for from the + panel.
const patientDraft = ref<{ patientId: string; body: string | null } | null>(null)
watch(
  () => [selected.value?.patientId ?? null, canDraftReply.value, selected.value ? hasDraftOf(selected.value) : false, thread.value.at(-1)?.id] as const,
  async ([patientId, wanted]) => {
    if (!patientId || !wanted || selected.value?.leadId) return
    const body = await patientReplyDraftStore(supabase, patientId).load().catch(() => null)
    if (selected.value?.patientId === patientId) patientDraft.value = { patientId, body: body && body !== '-' ? body : null }
  },
)
const openDraft = computed<string | null | undefined>(() => {
  const c = selected.value
  if (!c || !threadReady.value) return undefined
  if (!canWrite.value) return null
  if (c.leadId) return leadDraftRead.value === c.leadId ? leadDraft.value?.body ?? null : undefined
  if (!c.patientId || !canDraftReply.value) return null
  return patientDraft.value?.patientId === c.patientId ? patientDraft.value.body : undefined
})
/** Dealt with -- sent, answered some other way, or thrown away: never shown again. */
async function dismissDraft(target: Conversation) {
  if (target.leadId) return discardLeadDraft(target.leadId)
  if (!target.patientId) return
  patientDraft.value = { patientId: target.patientId, body: null }
  await patientReplyDraftStore(supabase, target.patientId).dismiss().catch(() => {})
  await loadPatientAi()
}
function discardDraft() {
  if (!selected.value) return
  if (draftBox.state.value === 'placed') composerText.value = ''
  void dismissDraft(selected.value)
}
// Asked for from the + panel. It lands in the box, as one nobody asked for does.
const drafting = ref(false)
async function askDraft() {
  const target = selected.value
  if (!target || drafting.value) return
  drafting.value = true
  sendError.value = ''
  try {
    const url = target.leadId ? `/api/growth/leads/${target.leadId}/draft-reply` : `/api/inbox/patients/${target.patientId}/draft-reply`
    const r = await authedFetch<{ available: boolean; draft: string; refused?: boolean }>(url, { method: 'POST' })
    if (selectedKey.value !== target.key) return
    if (!r.available) sendError.value = t("Reply drafts aren't available right now. Reply yourself.", 'Los borradores de respuesta no están disponibles ahora mismo. Responde tú.')
    else if (r.refused || !r.draft) sendError.value = t("The receptionist didn't write a draft for this message. Reply yourself.", 'La recepcionista no ha redactado nada para este mensaje. Responde tú.')
    else {
      draftBox.askedAgain()
      if (target.leadId) leadDraft.value = { leadId: target.leadId, body: r.draft, at: new Date().toISOString() }
      else patientDraft.value = { patientId: target.patientId!, body: r.draft }
    }
  } catch (e) {
    const msg = (e as { data?: { statusMessage?: string } })?.data?.statusMessage ?? ''
    sendError.value = /nothing new/i.test(msg)
      ? t('Nothing new from them to reply to.', 'No hay nada nuevo suyo que responder.')
      : /Growth/i.test(msg)
        ? t('Reply drafts are part of Growth.', 'Los borradores de respuesta son parte de Growth.')
        : t("Couldn't draft a reply. Try again.", 'No se ha podido redactar una respuesta. Inténtalo de nuevo.')
  } finally {
    drafting.value = false
    closePanel()
  }
}

// A message (or a note) held down: InboxMessageFocus, with what can be done
// with it. Reactions and quotes are WhatsApp's own, inside the window; copying
// works on anything that has words.
const canReact = computed(() => replyChannel.value === 'whatsapp' && within24h.value)
const reactable = (m: Message) => canReact.value && reactableMessage(m)
type Held = { kind: 'message'; message: (typeof thread.value)[number] } | { kind: 'note'; note: InboxNote }
const held = ref<{ item: Held; rect: DOMRect } | null>(null)
watch(selectedKey, () => (held.value = null))
const press = useLongPress<Held>((item, el) => {
  held.value = { item, rect: el.getBoundingClientRect() }
  composer.value?.blur()
  closePanel()
})
const heldActions = computed<InboxMessageAction[]>(() => {
  const item = held.value?.item
  if (!item) return []
  const copy = (text: string) => ({ key: 'copy', label: t('Copy', 'Copiar'), icon: MESSAGE_ACTION_ICONS.copy, run: () => copyToClipboard(text) })
  if (item.kind === 'note') {
    const mine = item.note.author_id === props.teamMemberId
    return [copy(item.note.body), ...(mine ? [{ key: 'delete-note', label: t('Delete note', 'Borrar nota'), icon: MESSAGE_ACTION_ICONS.trash, danger: true, run: () => void removeNote(item.note.id) }] : [])]
  }
  const m = item.message
  const words = bubbleText(m)
  const out: InboxMessageAction[] = []
  if (retryPayloads.value[m.id] && m.status === 'failed') out.push({ key: 'retry', label: t('Try again', 'Reintentar'), icon: MESSAGE_ACTION_ICONS.retry, run: () => void retryMessage(m) })
  if (reactable(m) && m.wamid && canWrite.value) out.push({ key: 'reply', label: t('Reply', 'Responder'), icon: MESSAGE_ACTION_ICONS.reply, run: () => quote(m) })
  if (words) out.push(copy(words))
  if (m.status === 'failed' && retryPayloads.value[m.id]) out.push({ key: 'delete', label: t('Delete', 'Eliminar'), icon: MESSAGE_ACTION_ICONS.trash, danger: true, run: () => { discardPending(m.id); sendError.value = '' } })
  else if (m.status !== 'failed') out.push({ key: 'note', label: t('Internal note', 'Nota interna'), icon: MESSAGE_ACTION_ICONS.note, run: startNote })
  return out
})
async function copyToClipboard(text: string) {
  showNotice((await copyText(text)) ? t('Copied', 'Copiado') : t('Could not copy.', 'No se ha podido copiar.'))
}

// Answering one message in particular: quoted above the reply, here and on
// their phone.
const quoted = ref<Message | null>(null)
watch(selectedKey, () => (quoted.value = null))
function quote(m: Message) {
  cancelNote()
  quoted.value = m
  composer.value?.focus()
}
const firstName = computed(() => selected.value?.name.split(' ')[0] ?? '')
const authorOf = (m: Message) => (m.direction === 'inbound' ? firstName.value : m.sent_by_ai ? t('Receptionist', 'Recepcionista') : t('The clinic', 'La clínica'))
const byWamid = computed(() => new Map(thread.value.filter((m) => m.wamid).map((m) => [m.wamid!, m])))
function quoteOf(m: Message): InboxQuote | null {
  if (!m.reply_to_wamid) return null
  const q = byWamid.value.get(m.reply_to_wamid)
  return q ? { author: authorOf(q), text: previewText(q) } : { author: t('In reply to', 'En respuesta a'), text: t('an earlier message', 'un mensaje anterior') }
}
// A tap on the quote goes to what it quotes.
const flashed = ref<string | null>(null)
let flashTimer: ReturnType<typeof setTimeout> | undefined
function goToQuoted(m: Message) {
  const q = m.reply_to_wamid ? byWamid.value.get(m.reply_to_wamid) : null
  const box = messagesEl.value
  const el = q && box?.querySelector<HTMLElement>(`[data-message="${q.id}"]`)
  if (!box || !el) return
  const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
  box.scrollTo({ top: Math.max(0, top - box.clientHeight / 3), behavior: 'smooth' })
  flashed.value = q!.id
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => (flashed.value = null), 1400)
}
function setClinicReaction(id: string, value: string | null) {
  const i = threadExtra.value.findIndex((x) => x.id === id)
  if (i === -1) return
  const copy = threadExtra.value.slice()
  copy[i] = { ...copy[i]!, clinic_reaction: value }
  threadExtra.value = copy
}
async function reactTo(m: Message, emoji: string) {
  const before = m.clinic_reaction ?? null
  setClinicReaction(m.id, emoji || null)
  sendError.value = ''
  try {
    await authedFetch('/api/whatsapp/react', { method: 'POST', body: { messageId: m.id, emoji } })
  } catch (err: any) {
    setClinicReaction(m.id, before)
    sendError.value = err?.data?.statusMessage ?? err?.statusMessage ?? t('The reaction could not be sent.', 'No se ha podido enviar la reacción.')
  }
}
const fileInput = ref<HTMLInputElement>()
const cameraInput = ref<HTMLInputElement>()

// Files, camera and voice notes go through whatsapp/inbox-send; Instagram,
// Messenger and the web chat take text alone.
const mediaChannel = computed(() => !['instagram', 'messenger', 'webchat'].includes(replyChannel.value))

function chooseComposerFile(accept: string) {
  const el = fileInput.value
  if (!el) return
  // Narrowed for this pick; the next one sets its own.
  el.accept = accept
  el.click()
}
// From the + panel: in the box, and back to the keyboard to go on writing.
function insertReply(text: string) {
  composer.value?.insert(text)
  onBoxFocus()
}

// The one line above the box, for the one thing that matters about what is
// about to be written: a note, a quote, a draft, or that it is our turn.
const aside = computed<{ cy: string; title: string; text: string; button: string; run: () => void } | null>(() => {
  if (audioRecording.value) return null
  if (noteMode.value) return { cy: 'note-mode', title: t('Internal note', 'Nota interna'), text: t('Only the team sees it. Type @ to mention someone.', 'Solo la ve el equipo. Escribe @ para mencionar a alguien.'), button: t('Cancel', 'Cancelar'), run: cancelNote }
  if (quoted.value) return { cy: 'quoting', title: quoted.value.direction === 'inbound' ? t(`Replying to ${firstName.value}`, `Respondes a ${firstName.value}`) : t('Replying to this message', 'Respondes a este mensaje'), text: previewText(quoted.value), button: t('Remove', 'Quitar'), run: () => (quoted.value = null) }
  if (draftBox.state.value === 'placed') return { cy: 'draft-placed', title: t("The receptionist's draft", 'Borrador de la recepcionista'), text: t('Change it if you like, or send it as it is', 'Cámbialo si quieres, o envíalo tal cual'), button: t('Discard', 'Descartar'), run: discardDraft }
  if (draftBox.state.value === 'offered') return { cy: 'draft-offered', title: t("The receptionist's draft", 'Borrador de la recepcionista'), text: openDraft.value ?? '', button: t('Use it', 'Usar'), run: draftBox.use }
  if (answering.value?.state === 'needs_human') return { cy: 'your-turn', title: t('Your turn', 'Te toca a ti'), text: handoverReason.value ?? t('The receptionist handed this to a person', 'La recepcionista ha pasado esta conversación a una persona'), button: t('Done', 'Ya está'), run: markHandled }
  return null
})

// "Typing…" on their phone while somebody answers. WhatsApp marks their
// message as read with it, and forgets it after 25 seconds.
let typingSaidAt = 0
watch(selectedKey, () => (typingSaidAt = 0))
function onTyping() {
  if (replyChannel.value !== 'whatsapp' || Date.now() - typingSaidAt < 20_000) return
  const last = thread.value.filter((m) => m.direction === 'inbound' && m.wamid).at(-1)
  if (!last) return
  typingSaidAt = Date.now()
  authedFetch('/api/whatsapp/typing', { method: 'POST', body: { messageId: last.id } }).catch(() => {})
}

async function performTextSend(tempId: string, text: string, channel: string, target: Conversation, replyTo?: string) {
  try {
    // Which route, addressed how: utils/inboxSendRequest.
    const request = inboxTextSendRequest(channel, target, text, replyTo)
    await authedFetch(request.url, { method: 'POST', body: request.body })
    // The tick first, in place, then the re-read (useInboxOutbox says why).
    markPendingSent(tempId)
    // Quietly: a loud reload sets `loading`, which drops a thread that is
    // only a draft so far and skeletons the list behind it -- the sent
    // message blinked, and the list showed placeholders over real rows.
    await load({ silent: true })
    settlePending(tempId, threadExtra.value)
    // Answered: a draft still waiting on this conversation is not needed.
    if (hasDraftOf(target) || draftWaitingOn(target)) void dismissDraft(target)
  } catch (err: any) {
    sendError.value = err?.data?.statusMessage ?? t('Failed to send', 'Error al enviar')
    markPendingFailed(tempId)
  }
}
const draftWaitingOn = (c: Conversation) => (c.leadId ? leadDraft.value?.leadId === c.leadId : !!c.patientId && patientDraft.value?.patientId === c.patientId && !!patientDraft.value.body)

async function sendText() {
  const text = composerText.value.trim()
  if (!text) return
  draftBox.sent()
  composerText.value = ''
  typingSaidAt = 0
  await sendTextMessage(text)
}

/** Sends a text to the open conversation, as a pending bubble first. */
async function sendTextMessage(text: string) {
  if (!selected.value) return
  sendError.value = ''
  const channel = replyChannel.value
  const target = selected.value
  const answered = quoted.value
  quoted.value = null
  const tempId = `pending-${Date.now()}`
  queuePending(
    {
      id: tempId,
      patient_id: target.patientId,
      phone_number: target.phoneNumber,
      external_contact_id: target.externalContactId,
      lead_id: target.leadId,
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
      reply_to_wamid: answered?.wamid ?? null,
      pending: true,
      notBefore: newestInThread(target.key),
    },
    { kind: 'text', text, channel, replyToMessageId: answered?.id },
  )
  await takeOverBySending(target, tempId)
  await performTextSend(tempId, text, channel, target, answered?.id)
}

const MAX_MEDIA_BYTES = 16 * 1024 * 1024
function mediaKindForFile(file: File): 'image' | 'video' | 'audio' | 'document' {
  if (file.type.startsWith('image/')) return 'image'
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  return 'document'
}
type MediaPayload = Extract<(typeof retryPayloads.value)[string], { kind: 'media' }>
async function performMediaSend(tempId: string, media: MediaPayload, target: Conversation) {
  try {
    const { kind: _kind, replyToMessageId, ...file } = media
    const request = inboxMediaSendRequest(target, file, replyToMessageId)
    await authedFetch(request.url, { method: 'POST', body: request.body })
    markPendingSent(tempId)
    // Quietly, as a text's.
    await load({ silent: true })
    settlePending(tempId, threadExtra.value)
  } catch (err: any) {
    sendError.value = err?.data?.statusMessage ?? t('Failed to send', 'Error al enviar')
    markPendingFailed(tempId)
  }
}

async function sendMedia(blob: Blob, mediaMimeType: string, mediaFilename: string, mediaKind: MediaPayload['mediaKind'], caption = '') {
  if (!selected.value) return
  sendError.value = ''
  const target = selected.value
  const answered = quoted.value
  quoted.value = null
  const tempId = `pending-${Date.now()}`
  const media: MediaPayload = { kind: 'media', mediaBase64: await blobToBase64(blob), mediaMimeType, mediaFilename, mediaKind, caption: caption || undefined, replyToMessageId: answered?.id }
  // Seen at once from the phone's own copy, before and after it is uploaded.
  mediaUrls.value = { ...mediaUrls.value, [tempId]: URL.createObjectURL(blob) }
  queuePending(
    {
      id: tempId,
      patient_id: target.patientId,
      phone_number: target.phoneNumber,
      external_contact_id: target.externalContactId,
      lead_id: target.leadId,
      direction: 'outbound',
      status: 'pending',
      body_preview: caption || null,
      template_name: null,
      media_type: mediaKind,
      media_storage_path: null,
      media_mime_type: mediaMimeType,
      media_filename: mediaFilename,
      channel: replyChannel.value,
      created_at: new Date().toISOString(),
      reply_to_wamid: answered?.wamid ?? null,
      pending: true,
      notBefore: newestInThread(target.key),
    },
    media,
  )
  await takeOverBySending(target, tempId)
  await performMediaSend(tempId, media, target)
}

// "Try again" on a failed bubble (text or media) sends the exact same
// payload, in place -- same id, same spot in the thread, just flips back
// to the pending clock icon while it's in flight.
async function retryMessage(m: Message) {
  const payload = retryPayloads.value[m.id]
  if (!payload || !selected.value) return
  sendError.value = ''
  markPendingRetrying(m.id)
  if (payload.kind === 'text') {
    await performTextSend(m.id, payload.text, payload.channel, selected.value, payload.replyToMessageId)
  } else {
    await performMediaSend(m.id, payload, selected.value)
  }
}

// A picked file is looked at before it goes (InboxMediaPreview); a sound has
// nothing to look at.
const previewFile = ref<File | null>(null)
watch(selectedKey, () => (previewFile.value = null))
async function onFileChosen(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !selected.value) return
  closePanel()
  if (file.size > MAX_MEDIA_BYTES) {
    sendError.value = t('File is too large (max 16 MB).', 'El archivo es demasiado grande (máx. 16 MB).')
    return
  }
  if (mediaKindForFile(file) === 'audio') await sendMedia(file, file.type, file.name, 'audio')
  else previewFile.value = file
}
async function sendPreviewed(caption: string) {
  const file = previewFile.value
  previewFile.value = null
  if (!file) return
  const kind = mediaKindForFile(file)
  if (kind !== 'image') return sendMedia(file, file.type, file.name, kind, caption)
  try {
    const { blob, mimeType } = await normalizeImageForWhatsApp(file)
    await sendMedia(blob, mimeType, file.name.replace(/\.\w+$/, '.jpg'), 'image', caption)
  } catch (err: any) {
    sendError.value = err?.message ?? t('Could not process this image.', 'No se pudo procesar esta imagen.')
  }
}

const { recording: audioRecording, seconds: audioSeconds, levels: audioLevels, start: startAudioRecording, stop: stopAudioRecording, cancel: cancelAudioRecording } =
  useAudioRecorder({ levels: true })
// Left for another conversation: it was being said to this one.
watch(selectedKey, () => audioRecording.value && cancelAudioRecording())

async function recordVoice() {
  closePanel()
  try {
    await startAudioRecording()
  } catch {
    sendError.value = t('Could not access the microphone — check permissions.', 'No se pudo acceder al micrófono; comprueba los permisos.')
  }
}
async function sendVoice() {
  const result = await stopAudioRecording()
  if (!result) return showNotice(t('That voice note was too short.', 'La nota de voz era demasiado corta.'))
  await sendMedia(result.blob, result.mimeType, `voice-note.${extensionForAudioMimeType(result.mimeType)}`, 'audio')
}

// Fullscreen viewer for tapping any image in the thread (mine or theirs) --
// mediaUrls' signed URL already works as a direct download link.
const lightboxUrl = ref<string | null>(null)
// Teleported, it no longer goes away with the thread it was opened from.
watch(selectedKey, () => (lightboxUrl.value = null))

function shortTime(iso: string) {
  return new Date(iso).toLocaleTimeString(locale.value, { ...clockHourOptions(), minute: '2-digit' })
}
// Same day-divider label as the web inbox (pages/inbox.vue) -- kept as its
// own copy rather than a shared util since mobile already duplicates the
// rest of this Message/Conversation logic rather than importing from web.
function relativeDay(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const diffDays = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000)
  if (diffDays === 0) return t('Today', 'Hoy')
  if (diffDays === 1) return t('Yesterday', 'Ayer')
  return d.toLocaleDateString(locale.value, { day: 'numeric', month: 'short' })
}
// The conversation list's timestamp, WhatsApp-style: a bare hour today loses
// meaning for anything older, so it steps down in precision the further back
// it goes -- hour today, "Yesterday", the weekday name within the last week,
// then a full date beyond that.
function listTime(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  const diffDays = Math.round((startOfDay(now).getTime() - startOfDay(d).getTime()) / 86400000)
  if (diffDays === 0) return shortTime(iso)
  if (diffDays === 1) return t('Yesterday', 'Ayer')
  if (diffDays > 1 && diffDays < 7) return d.toLocaleDateString(locale.value, { weekday: 'long' })
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}
// The row's last message, in the web Inbox's words (utils/inboxListFormat).
function previewText(m: Message) {
  return inboxPreviewText(m, t)
}
// What actually renders as the bubble's text, distinct from previewText
// (used only for the conversation-list row) -- empty for media with no
// caption, since there's nothing to attach the inline time+status to.
function bubbleText(m: Message): string {
  if (m.media_type) return m.body_preview ?? ''
  if (m.template_name) return m.body_preview ?? `${t('Template', 'Plantilla')}: ${m.template_name}`
  return m.body_preview ?? ''
}

// Silent -- these can fire on every incoming message, and re-showing the
// full "Loading…" list on each one was the same layout-jump the poll timer
// below also caused; load() already merges into the same arrays either way.
// A delivery receipt -- sent, delivered, read: three or four for every
// message -- changes one message's ticks, and each used to reload the whole
// Inbox: 1,000 messages, the list and the leads, from a phone. It is patched
// in place instead, as the web Inbox does. A message that changed
// conversation (linked to a patient, a lead converted) is not a receipt and
// still reloads; one that is not loaded here changes nothing on screen.
//
// A moved message is re-filed here as well, not only reloaded. The reload
// fetches what is NEWER than a thread already has and never re-reads what it
// holds, so a converted lead's cached messages used to keep patient_id null
// and stay keyed lead:<id>: the person showed as two chats, the lead's with
// everything from before and the patient's with everything after, until the
// app was killed.
function onMessageUpdate(payload: { new: Record<string, unknown> }) {
  const next = payload.new as Partial<Message>
  if (!next.id) return
  const i = threadExtra.value.findIndex((m) => m.id === next.id)
  if (i === -1) return
  const current = threadExtra.value[i]!
  // A receipt moves the ticks; a reaction (or one taken back) changes the
  // chip on the bubble. Both in place.
  const status = next.status ?? current.status
  const reaction = 'contact_reaction' in next ? (next.contact_reaction ?? null) : (current.contact_reaction ?? null)
  const ours = 'clinic_reaction' in next ? (next.clinic_reaction ?? null) : (current.clinic_reaction ?? null)
  const updated: Message = { ...withConversationOf(current, next), status, contact_reaction: reaction, clinic_reaction: ours }
  const from = keyOf(current)
  const to = keyOf(updated)
  if (from === to && status === current.status && reaction === (current.contact_reaction ?? null) && ours === (current.clinic_reaction ?? null)) return
  const copy = threadExtra.value.slice()
  copy[i] = updated
  threadExtra.value = copy
  if (from === to) return
  // The chat open on the lead follows them once the last of its messages
  // has moved, rather than emptying under the person reading it.
  if (selectedKey.value === from && !threadExtra.value.some((m) => keyOf(m) === from)) selectedKey.value = to
  scheduleLoad()
}

let channel: ReturnType<typeof supabase.channel> | null = null
onMounted(() => {
  channel = supabase
    .channel('mobile-inbox-whatsapp-messages')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'whatsapp_messages', filter: `account_id=eq.${props.accountId}` }, () => scheduleLoad())
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'whatsapp_messages', filter: `account_id=eq.${props.accountId}` }, onMessageUpdate)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'patient_app_messages', filter: `account_id=eq.${props.accountId}` }, () => scheduleLoad())
    .subscribe()
})
onUnmounted(() => {
  if (channel) supabase.removeChannel(channel)
})

let orgChannel: ReturnType<typeof supabase.channel> | null = null
onMounted(() => {
  orgChannel = supabase
    .channel('mobile-inbox-labels-archives')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_labels', filter: `account_id=eq.${props.accountId}` }, () => loadArchivesAndLabels())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_conversation_labels', filter: `account_id=eq.${props.accountId}` }, () => loadArchivesAndLabels())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_conversation_archives', filter: `account_id=eq.${props.accountId}` }, () => loadArchivesAndLabels())
    .subscribe()
})
onUnmounted(() => {
  if (orgChannel) supabase.removeChannel(orgChannel)
})

// Belt-and-suspenders alongside the realtime subscription above -- a
// websocket that silently drops (backgrounded app, network blip) leaves the
// thread stuck until something else forces a reload, which reads as "I have
// to leave and come back to see a new message." A cheap periodic refetch
// bounds how stale the inbox can get even if realtime isn't delivering.
// Realtime fires once per change, and every WhatsApp delivered/read receipt
// is a change: a busy hour reloaded the whole Inbox many times a minute.
// Changes arriving together now cause one reload.
let reloadTimer: ReturnType<typeof setTimeout> | undefined
function scheduleLoad() {
  clearTimeout(reloadTimer)
  reloadTimer = setTimeout(() => load({ silent: true }), 600)
}
// The poll is only a safety net for a dropped realtime connection, so it
// rests while the app is in the background and catches up on return.
function onInboxVisible() {
  if (document.visibilityState === 'visible') scheduleLoad()
}
onMounted(() => document.addEventListener('visibilitychange', onInboxVisible))
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onInboxVisible)
  clearTimeout(reloadTimer)
})
let pollTimer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  // A minute, as on the web: realtime is what brings a new message in, and
  // every poll re-reads the message window and the list.
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && active.value) load({ silent: true })
  }, 60000)
})
onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer)
})

const listEl = ref<HTMLElement | null>(null)
// The Inbox page is kept alive between tabs, so an open chat is still open on
// the way back. The poll rests meanwhile; coming back catches up, and a chat
// that was left open is read again, so what arrived is marked read as seen.
const { active } = useKeptAlive({
  scrollers: [listEl, messagesEl],
  onReturn: () => {
    scheduleLoad()
    if (selectedKey.value) markRead(selectedKey.value)
    // Back from the Calendar, where the sheet's Mover put the visit down.
    void reloadNextVisit()
  },
})
// An open conversation covers the tab bar as well (useThreadFullScreen).
const { threadOpen } = useThreadFullScreen()
watchEffect(() => (threadOpen.value = active.value && !!selectedKey.value))
onBeforeUnmount(() => (threadOpen.value = false))
const { pulling, refreshing: pullRefreshing, pullDistance, onTouchStart, onTouchMove, onTouchEnd } = usePullToRefresh(listEl, () => load({ silent: true }))
</script>

<template>
  <div class="relative flex min-h-0 flex-1 overflow-hidden">
    <!-- Conversation list: always mounted underneath the thread overlay. On a
         wide iPad (lg) it keeps a 340px column and the thread opens beside it. -->
    <div class="absolute inset-0 flex min-h-0 flex-col bg-surface lg:right-auto lg:w-[340px] lg:border-r lg:border-line">
      <!-- The head (assets/css/main.css): a title like every other
           screen, with search, select and filters as icons; under it the
           Conversations | Team tabs (pages/inbox.vue fills list-top); the
           search field only while open; then the views as separate chips.
           Above the list only, so an open conversation still covers the
           whole screen on a phone. -->
      <div v-if="!selectionMode" class="qf-plane qf-lip qf-lip-surface qf-fade shrink-0 px-4 pt-2" data-cy="inbox-chips">
        <div class="flex min-h-[52px] items-center gap-2">
          <!-- No big title on a tab's own screen (8 Dec 2026). -->
          <h1 class="sr-only">{{ t('Inbox', 'Bandeja') }}</h1>
          <span class="flex-1" />
          <button
            type="button"
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
            :class="searchShown ? 'bg-surface-subtle text-ink-900' : 'text-ink-700 active:bg-surface-subtle'"
            :aria-pressed="searchShown"
            :aria-label="t('Search', 'Buscar')"
            data-cy="inbox-search-toggle"
            @click="toggleSearch"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></svg>
          </button>
          <button
            type="button"
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle"
            :aria-label="t('Select', 'Seleccionar')"
            data-cy="inbox-select"
            @click="selectionMode = true"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="5" /><path d="M8.5 12.2l2.4 2.4 4.6-5" /></svg>
          </button>
          <button
            type="button"
            class="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-700 active:bg-surface-subtle"
            :aria-label="activeFilterChips.length ? t(`Filters, ${activeFilterChips.length} on`, `Filtros, ${activeFilterChips.length} activos`) : t('Filters', 'Filtros')"
            data-cy="inbox-filters-open"
            @click="filtersOpen = true"
          >
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M3 5.5h14M5.5 10h9M8 14.5h4" /></svg>
            <span v-if="activeFilterChips.length" class="absolute right-0.5 top-0.5 text-[11px] font-semibold tabular-nums text-brand-text">{{ activeFilterChips.length }}</span>
          </button>
        </div>
        <slot name="list-top" />
        <Transition name="qf-search">
          <input
            v-if="searchShown" ref="searchInput" v-model="search"
            type="search"
            autocomplete="off"
            name="search"
            data-1p-ignore
            data-lpignore="true"
            :placeholder="t('Search name, number, messages…', 'Nombre, nº o mensaje')"
            class="mt-2 h-10 w-full rounded-[10px] border-0 bg-surface-subtle px-3 text-[16px] text-ink-900 placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-brand/30"
            data-cy="inbox-search"
          />
        </Transition>
        <div v-glide role="tablist" :aria-label="t('View', 'Vista')" class="mt-2 flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            v-for="s in ([['all', t('All', 'Todas'), 0], ['awaiting', t('Needs reply', 'Por responder'), awaitingCount], ['ai', t('AI', 'IA'), aiCount]] as const)"
            :key="s[0]"
            type="button"
            role="tab"
            :aria-selected="segment === s[0]"
            class="flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill px-3.5 text-[14px]"
            :class="segment === s[0] ? 'bg-chip-bg font-medium text-ink-900' : 'font-normal text-ink-700'"
            :data-cy="`inbox-view-${s[0]}`"
            @click="setSegment(s[0])"
          >
            {{ s[1] }}
            <span v-if="s[2]" class="text-[12.5px] font-semibold" :class="'text-ink-muted'">{{ s[2] }}</span>
          </button>
        </div>
        <!-- Only what is narrowing the list, each with its own way out -->
        <div v-if="activeFilterChips.length" class="mt-2 flex flex-wrap gap-1.5" data-cy="inbox-active-filters">
          <button
            v-for="c in activeFilterChips"
            :key="c.key"
            type="button"
            class="flex h-8 items-center gap-1 rounded-ctl border border-brand-tintBorder bg-brand-tint pl-3 pr-2 text-[12.5px] font-normal text-brand-text"
            :aria-label="t(`Remove the ${c.label} filter`, `Quitar el filtro ${c.label}`)"
            @click="c.clear()"
          >
            {{ c.label }}
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
      </div>
      <div v-else class="qf-plane qf-lip qf-lip-surface flex shrink-0 items-center justify-between gap-2 px-3 pt-2">
        <button type="button" class="shrink-0 px-1 text-[13px] text-ink-muted2" @click="exitSelectionMode">{{ t('Cancel', 'Cancelar') }}</button>
        <p class="truncate text-[13px] text-ink-700">{{ t(`${selectedKeys.size} selected`, `${selectedKeys.size} seleccionadas`) }}</p>
        <div class="flex shrink-0 items-center gap-3">
          <button
            type="button"
            class="text-[13px] font-normal text-brand-text disabled:opacity-40"
            :disabled="selectedKeys.size === 0"
            @click="bulkArchiveSelected(view !== 'archived')"
          >
            {{ view === 'archived' ? t('Unarchive', 'Desarchivar') : t('Archive', 'Archivar') }}
          </button>
          <button type="button" class="text-[13px] font-normal text-brand-text disabled:opacity-40" :disabled="selectedKeys.size === 0" @click="bulkMarkUnreadSelected">{{ t('Unread', 'No leídas') }}</button>
          <!-- Last, at the right edge: its menu is 256px wide and opens leftwards
               from the button, so anything after it pushed the menu off the
               left of a phone screen -- by ~17px in Spanish, where "Archivar"
               and "No leídas" are wider than "Archive" and "Unread". -->
          <InboxLabelPicker
            :labels="labels"
            :applied-ids="[]"
            @toggle-label="(id: string) => toggleLabelForKeys(id, [...selectedKeys])"
            @create-label="(name: string, color: string) => createLabel(name, color, [...selectedKeys])"
          />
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
          class="flex items-center justify-center overflow-hidden"
          :class="pullDistance > 0 && !pullRefreshing ? '' : 'transition-[height] duration-300 ease-out'"
          :style="{ height: pullRefreshing ? '56px' : `${pullDistance}px` }"
          :aria-hidden="!pullRefreshing"
        >
          <!-- The iOS spinner, as under WhatsApp's list: its spokes appear as
               it is pulled (64px is usePullToRefresh's threshold), then turn. -->
          <IosActivityIndicator :progress="pullDistance / 64" :spinning="pullRefreshing" />
        </div>
        <!-- Only while there is nothing to show yet. The rows below render
             whatever `loading` says, so a skeleton drawn over a list that is
             already there read as placeholders mixed in with conversations. -->
        <AppSkeletonList v-if="loading && filteredConversations.length === 0" avatar :rows="7" />
        <p v-else-if="!loading && filteredConversations.length === 0" class="p-6 text-center text-[13px] text-ink-faint" data-cy="inbox-empty">
          <template v-if="view === 'archived'">{{ t('No archived conversations.', 'No hay conversaciones archivadas.') }}</template>
          <template v-else-if="view === 'snoozed'">{{ t('Nothing snoozed.', 'Nada pospuesto.') }}</template>
          <template v-else-if="conversations.length === 0">{{ t('No conversations yet.', 'Aún no hay conversaciones.') }}</template>
          <template v-else-if="segment === 'awaiting' && !search.trim() && !activeFilterChips.length">
            {{ t('Nobody is waiting for a reply.', 'Nadie espera respuesta.') }}
            <button type="button" class="mt-1 block w-full py-2 font-normal text-brand-text" data-cy="inbox-show-all" @click="setSegment('all')">{{ t('Show all conversations', 'Ver todas las conversaciones') }}</button>
          </template>
          <template v-else-if="search.trim() || activeFilterChips.length || segment !== 'all'">{{ t('Nothing matches these filters.', 'Nada coincide con estos filtros.') }}</template>
          <template v-else>{{ t('No conversations yet.', 'Aún no hay conversaciones.') }}</template>
        </p>
        <div v-for="c in filteredConversations" :key="c.key" class="relative overflow-hidden border-b border-line-row">
          <!-- Only there while the row is swiped: left drawn underneath, a
               sliver of it showed below every row as a coloured line. -->
          <div class="absolute inset-y-0 right-0 flex" :class="swipedKey === c.key || draggingKey === c.key ? '' : 'invisible'">
            <button type="button" class="flex w-[76px] items-center justify-center bg-brand text-[12px] font-normal text-brand-on" @click="toggleUnread(c)">
              {{ c.unread ? t('Read', 'Leída') : t('Unread', 'No leída') }}
            </button>
            <button type="button" class="flex w-[76px] items-center justify-center bg-ink-muted text-[12px] font-normal text-surface" @click="toggleArchive(c)">
              {{ archivedKeys.has(c.key) ? t('Unarchive', 'Desarchivar') : t('Archive', 'Archivar') }}
            </button>
          </div>
          <button
            type="button"
            class="flex w-full items-start gap-3 bg-surface px-4 py-3 text-left active:bg-surface-subtle"
            :style="{
              transform: `translateX(${draggingKey === c.key ? rowDragX : swipedKey === c.key ? -ROW_ACTIONS_WIDTH : 0}px)`,
              transition: draggingKey === c.key ? 'none' : 'transform 200ms ease-out',
            }"
            @touchstart="onRowTouchStart($event, c)"
            @touchmove="onRowTouchMove($event, c)"
            @touchend="onRowTouchEnd($event, c)"
            @click="onRowClick(c)"
          >
          <span
            v-if="selectionMode"
            class="mt-1.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border"
            :class="selectedKeys.has(c.key) ? 'border-brand bg-brand' : 'border-line-control bg-surface'"
          >
            <svg v-if="selectedKeys.has(c.key)" viewBox="0 0 16 16" class="h-3 w-3 text-brand-on" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 8l3.5 3.5L13 5" />
            </svg>
          </span>
          <span class="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-[13px] font-medium text-ink-700">
            <template v-if="initialsOf(c.name)">{{ initialsOf(c.name) }}</template>
            <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c0-3.6 3.1-5.5 7-5.5s7 1.9 7 5.5" /></svg>
            <span v-if="c.channel === 'whatsapp'" class="absolute -bottom-0.5 -right-0.5 flex h-[15px] w-[15px] items-center justify-center rounded-full border border-surface bg-[#25D366]" title="WhatsApp">
              <svg viewBox="0 0 24 24" class="h-[9px] w-[9px] fill-white"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.6 14.2c-.2.6-1.2 1.1-1.7 1.2-.4.1-1 .1-1.6-.1-.4-.1-.9-.3-1.5-.6-2.6-1.1-4.3-3.8-4.4-4-.1-.2-1-1.4-1-2.6 0-1.2.6-1.8.9-2.1.2-.2.5-.3.7-.3h.5c.2 0 .4 0 .5.4.2.5.7 1.7.7 1.8.1.1.1.3 0 .4-.1.2-.1.3-.3.4-.1.2-.3.4-.4.5-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.4 2.5 1.5.3.1.5.1.6-.1.2-.2.7-.8.9-1.1.2-.3.4-.2.6-.1.2.1 1.5.7 1.8.8.3.1.4.2.5.3.1.2.1.7-.1 1.3z" /></svg>
            </span>
            <span v-else class="absolute -bottom-0.5 -right-0.5 flex h-[15px] w-[15px] items-center justify-center rounded-full border border-surface bg-brand" :title="t('In-app message', 'Mensaje en la app')">
              <svg viewBox="0 0 24 24" class="h-[9px] w-[9px] fill-white"><path d="M4 4h16v12H7l-3 3z" /></svg>
            </span>
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2">
              <p class="truncate text-[14px] font-normal" :class="c.unread ? 'text-ink-900' : 'text-ink-700'">
                {{ c.name }}
                <span v-if="c.leadId" class="font-normal text-ink-muted2">· {{ t('lead', 'lead') }}</span>
                <span v-if="c.phoneNumber && c.patientId" class="font-normal text-ink-faint">{{ c.phoneNumber }}</span>
              </p>
              <span class="shrink-0 text-[12px] text-ink-faint">{{ listTime(c.lastMessage.created_at) }}</span>
            </div>
            <p class="truncate text-[13px]" :class="c.unread ? 'font-normal text-ink-800' : 'text-ink-muted2'">
              {{ c.lastMessage.direction === 'outbound' ? t('You: ', 'Tú: ') : '' }}{{ previewText(c.lastMessage) }}
            </p>
            <!-- One status line, the label dots and who has it -->
            <div v-if="rowStatus(c) || myLabelsByKey[c.key]?.length || assignments[c.key]" class="mt-1 flex items-center gap-2">
              <span v-if="rowStatus(c)" class="flex min-w-0 items-center gap-1.5 text-[12.5px] font-normal" :class="STATUS_TONE[rowStatus(c)!.tone]" :data-cy="`inbox-row-${rowStatus(c)!.key}`">
                <svg v-if="rowStatus(c)!.icon === 'ai'" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M8 1.5l1.6 4.2 4.4.3-3.4 2.8 1.1 4.3L8 10.8l-3.7 2.3 1.1-4.3L2 6l4.4-.3z" /></svg>
                <svg v-else-if="rowStatus(c)!.icon === 'clock'" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" class="shrink-0" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.2 1.6" /></svg>
                <span v-else class="h-[7px] w-[7px] shrink-0 rounded-full bg-current" aria-hidden="true" />
                <span class="truncate">{{ rowStatus(c)!.text }}</span>
                <span v-if="rowStatus(c)!.key !== 'window' && windowPill(c)" class="shrink-0" :class="windowPill(c)!.urgent ? 'text-danger-text' : 'text-warning-text'" data-cy="inbox-row-window">· {{ windowPill(c)!.left }}</span>
              </span>
              <span v-if="myLabelsByKey[c.key]?.length" class="flex shrink-0 items-center gap-1" :aria-label="myLabelsByKey[c.key]!.map((lid) => labels.find((l) => l.id === lid)?.name).filter(Boolean).join(', ')">
                <span
                  v-for="lid in myLabelsByKey[c.key]"
                  :key="lid"
                  class="h-2 w-2 rounded-full"
                  :style="{ backgroundColor: labels.find((l) => l.id === lid)?.color }"
                  :title="labels.find((l) => l.id === lid)?.name"
                />
              </span>
              <!-- Who has it, as initials: the web list shows the same. -->
              <span
                v-if="assignments[c.key]"
                class="ml-auto flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full border border-chip-border bg-chip-bg px-1 text-[9.5px] font-semibold text-ink-700"
                :aria-label="t(`Assigned to ${assigneeName(c.key)}`, `Asignada a ${assigneeName(c.key)}`)"
                data-cy="inbox-row-owner"
              >{{ memberInitials(assignments[c.key]) }}</span>
            </div>
          </div>
          <span v-if="c.unread" class="mt-2 h-[9px] w-[9px] shrink-0 rounded-full bg-brand" />
          </button>
        </div>
        <button
          v-if="!loading && hasMoreSummaries && !search.trim()"
          type="button"
          class="block w-full py-4 text-center text-[13.5px] font-normal text-brand-text disabled:text-ink-muted"
          :disabled="loadingMore"
          data-cy="inbox-load-more"
          @click="loadMoreSummaries"
        >
          {{ loadingMore ? t('Loading…', 'Cargando…') : t('Load older conversations', 'Cargar conversaciones anteriores') }}
        </button>
      </div>
    </div>

    <!-- Nothing open yet, beside the list on a wide iPad. -->
    <div v-if="!selectedKey" class="absolute inset-y-0 left-[340px] right-0 hidden items-center justify-center bg-surface-page px-6 text-center text-[14px] text-ink-muted lg:flex">
      {{ t('Choose a conversation.', 'Elige una conversación.') }}
    </div>

    <!-- Thread: overlay shown while open or animating closed via the back gesture -->
    <div
      v-if="selectedKey || swipeBack.active.value"
      ref="threadEl"
      class="absolute inset-0 z-30 flex min-h-0 flex-col bg-surface-page shadow-[-2px_0_12px_rgba(0,0,0,0.12)] lg:left-[340px] lg:shadow-none"
      :style="{
        transform: `translateX(${swipeBack.dragX.value}px)`,
        transition: swipeBack.dragging.value ? 'none' : 'transform 200ms ease-out',
      }"
    >
      <template v-if="selected">
      <!-- The bar and the strip under it spaced alike: 8px between the
           buttons and the strip's pills, and 8px under them. -->
      <div class="shrink-0 border-b border-line bg-surface">
      <div class="flex h-[52px] items-center gap-2 px-3">
        <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center text-brand-text lg:hidden" :aria-label="t('Back to conversations', 'Volver a las conversaciones')" @click="selectedKey = null">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <p class="min-w-0 flex-1 truncate text-[15px] font-normal text-ink-900" data-cy="thread-name">{{ selected.name }}</p>
        <!-- Three things only (8 Dec 2026): book them, their record -- or,
             for someone who is not a patient yet, signing them up -- and ···
             for the rest: a note for the team, assigning, snoozing, linking
             a number to a record that already exists. The booking and payment
             links are in the + panel, beside the box they are put in. -->
        <NuxtLink v-if="selected.patientId && canBookFromThread" :to="`/patients/${selected.patientId}?book=1`" :class="headIcon" :aria-label="t('Book a visit', 'Reservar cita')" data-cy="inbox-book">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3M8 8.5v3M6.5 10h3" /></svg>
        </NuxtLink>
        <button v-else-if="canSignUpSelected && canBookFromThread" type="button" :class="headIcon" :aria-label="t('Book a visit', 'Reservar cita')" data-cy="inbox-book" @click="signupIntent = 'book'">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3M8 8.5v3M6.5 10h3" /></svg>
        </button>
        <NuxtLink v-if="selected.patientId" :to="`/patients/${selected.patientId}`" :class="headIcon" :aria-label="t('Open their record', 'Abrir su ficha')" data-cy="inbox-record">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><rect x="3" y="2" width="10" height="12" rx="1.5" /><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3" /></svg>
        </NuxtLink>
        <button v-else-if="canSignUpSelected" type="button" :class="headIcon" :aria-label="t('Sign up as a patient', 'Dar de alta como paciente')" data-cy="inbox-signup-open" @click="signupIntent = 'create'">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="6.5" cy="5.5" r="2.5" /><path d="M2 13.5c0-2.4 2-3.8 4.5-3.8 1 0 1.9.2 2.6.6M12 9v5M9.5 11.5h5" /></svg>
        </button>
        <!-- flat: no border at rest, a grey fill only while pressed, like
             every other icon in this bar (8 Dec 2026). -->
        <InboxChatActions
          dots
          flat
          size="lg"
          :links="false"
          cy="inbox-more"
          :account-id="accountId"
          :patient-id="selected.patientId"
          :base-url="apiBase"
          :can-book="canBookFromThread"
          :can-pay="canPay"
          :pay-link="payLink"
        >
          <template #default="{ close, go }">
            <button v-if="thread.length > 0" type="button" role="menuitem" :class="moreItem" data-cy="thread-note-open" @click="close(); startNote()">{{ t('Internal note', 'Nota interna') }}</button>
            <button type="button" role="menuitem" :class="moreItem" data-cy="inbox-assign" @click="close(); assignOpen = true">
              <span class="flex-1">{{ t('Assign to…', 'Asignar a…') }}</span>
              <span class="text-[13px] text-ink-muted">{{ assigneeName(selected.key) ?? t('Unassigned', 'Sin asignar') }}</span>
            </button>
            <button type="button" role="menuitem" :class="moreItem" data-cy="thread-snooze" @click="go('snooze')">
              <span class="flex-1">{{ t('Snooze…', 'Posponer…') }}</span>
              <span v-if="selected.snoozedUntil && Date.parse(selected.snoozedUntil) > Date.now()" class="text-[13px] text-ink-muted">{{ t('Snoozed', 'Pospuesta') }}</span>
            </button>
            <button v-if="canLinkSelected" type="button" role="menuitem" :class="moreItem" data-cy="inbox-link" @click="close(); linkOpen = true">
              {{ t('Link to a record that already exists', 'Vincular a una ficha que ya existe') }}
            </button>
          </template>
          <template #view="{ view, close }">
            <InboxSnoozeOptions
              v-if="view === 'snooze'"
              :snoozed-until="selected.snoozedUntil"
              :time-zone="staffContext?.timeZone"
              @snooze="(at: string) => { close(); snoozeKey(selected!.key, at) }"
              @unsnooze="close(); snoozeKey(selected!.key, null)"
            />
          </template>
        </InboxChatActions>
      </div>
      <!-- Who this is, under the bar and the full width of it: the channel,
           their next visit (what most replies are about; tap to open it), or
           the number when there is no patient, and who has it. Squeezed in
           beside the name it was cut to "WhatsApp…" on a phone. -->
      <!-- As one line of text, not three pills: the channel, then the next
           visit (a link) or that nothing is booked, then who has it. -->
      <div class="flex min-h-9 items-center gap-1 pb-1 pl-4 pr-2">
      <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto whitespace-nowrap text-[12.5px] text-ink-muted [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <span class="inline-flex shrink-0 items-center gap-1.5">
          <span class="h-2 w-2 rounded-full" :class="selected.channel === 'whatsapp' ? 'bg-[#25D366]' : selected.channel === 'instagram' ? 'bg-[#D6249F]' : selected.channel === 'messenger' ? 'bg-[#0866FF]' : 'bg-brand'" aria-hidden="true" />
          {{ selected.channel === 'whatsapp' ? 'WhatsApp' : selected.channel === 'instagram' ? 'Instagram' : selected.channel === 'messenger' ? 'Messenger' : selected.channel === 'webchat' ? t('Website chat', 'Chat de la web') : t('In-app', 'App') }}
        </span>
        <template v-if="selected.patientId && nextVisitLoaded">
          <span aria-hidden="true">·</span>
          <button v-if="nextVisit" type="button" class="shrink-0 font-normal text-brand-text" aria-haspopup="dialog" data-cy="thread-next-visit" @click="visitSheetOpen = true">{{ t('Visit', 'Cita') }}: {{ nextVisitWhen(nextVisit.starts_at) }}</button>
          <span v-else class="shrink-0 font-normal text-warning-text" data-cy="thread-next-visit">{{ t('Nothing booked', 'Sin cita') }}</span>
        </template>
        <template v-else-if="selected.phoneNumber"><span aria-hidden="true">·</span><span class="shrink-0">{{ selected.phoneNumber }}</span></template>
        <span v-if="assigneeName(selected.key)" class="shrink-0" data-cy="inbox-assignee">· {{ assigneeName(selected.key) }}</span>
      </div>
      <!-- Who answers here, always said and changed from the same place. -->
      <button v-if="answering" type="button" class="flex h-9 shrink-0 items-center gap-[5px] rounded-lg px-2 text-[12.5px] font-medium text-ink-700 active:bg-surface-subtle" aria-haspopup="dialog" data-cy="inbox-who" :data-state="answering.state" @click="whoOpen = true">
        <svg v-if="answering.person && !draftBox.state.value" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="5.2" r="2.7" /><path d="M2.8 13.8c.4-2.6 2.4-4 5.2-4s4.8 1.4 5.2 4" /></svg>
        <svg v-else width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M8 2l1.4 4.6L14 8l-4.6 1.4L8 14l-1.4-4.6L2 8l4.6-1.4z" /></svg>
        {{ answeringLabel }}
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="text-ink-500" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
      </button>
      </div>
      </div>

      <!-- The inner box is what grows as messages, notes and late-loading
           media arrive; useStickToBottom watches it and the scroller both. -->
      <div class="relative min-h-0 flex-1 bg-surface-subtle">
      <div ref="messagesEl" class="h-full overflow-y-auto overflow-x-hidden px-3 pb-3.5 pt-3" @click="closePanel">
        <div ref="messagesContent" class="flex flex-col gap-[3px]">
        <div v-if="!threadReady" class="flex flex-col gap-2.5" data-cy="thread-loading">
          <div class="h-10 w-2/5 animate-pulse self-start rounded-card bg-surface-subtle" />
          <div class="h-14 w-3/5 animate-pulse self-start rounded-card bg-surface-subtle" />
          <div class="h-10 w-1/3 animate-pulse self-end rounded-card bg-surface-subtle" />
        </div>
        <template v-for="(m, i) in thread" :key="m.renderKey">
          <p v-if="i === 0 || relativeDay(m.created_at) !== relativeDay(thread[i - 1].created_at)" class="py-2 text-center text-[12px] text-ink-500">{{ relativeDay(m.created_at) }}</p>
          <div v-for="n in notesBefore(i)" :key="n.id" class="my-1 flex max-w-[80%] select-none self-end [-webkit-touch-callout:none]" @touchstart.passive="press.start($event, { kind: 'note', note: n })" @touchmove.passive="press.move" @touchend="press.end" @touchcancel="press.end" @contextmenu="press.menu($event, { kind: 'note', note: n })">
            <InboxThreadNote :note="n" :team="teamNames" />
          </div>
          <p v-if="tookOverAt[selected.key] === m.renderKey" class="py-2 text-center text-[12px] text-ink-500" data-cy="took-over-line">{{ t('You answer now', 'Ahora respondes tú') }}</p>
          <!-- A reaction stored as its own line (before reactions went on the
               message, or to one QuiroFlow does not have): small, not a bubble. -->
          <p v-if="reactionEmoji(m.body_preview) && !m.media_type" class="flex justify-center text-[12px] text-ink-500" data-testid="reaction-line">
            {{ t(`Reacted with ${reactionEmoji(m.body_preview)} · ${shortTime(m.created_at)}`, `Ha reaccionado con ${reactionEmoji(m.body_preview)} · ${shortTime(m.created_at)}`) }}
          </p>
          <div
            v-else
            class="relative flex min-w-0 max-w-[80%] select-none rounded-[14px] transition-shadow duration-300 [-webkit-touch-callout:none]"
            :class="[
              m.direction === 'outbound' ? 'self-end' : 'self-start',
              i > 0 && thread[i - 1].direction !== m.direction && 'mt-[7px]',
              (m.contact_reaction || m.clinic_reaction) && 'mb-3.5',
              flashed === m.id && 'ring-2 ring-brand/40',
            ]"
            :data-message="m.id"
            data-cy="inbox-message"
            @touchstart.passive="press.start($event, { kind: 'message', message: m })"
            @touchmove.passive="press.move"
            @touchend="press.end"
            @touchcancel="press.end"
            @contextmenu="press.menu($event, { kind: 'message', message: m })"
          >
            <InboxBubble :message="m" :media-url="mediaUrlOf(m)" :quote="quoteOf(m)" @open-image="lightboxUrl = $event" @open-quote="goToQuoted(m)" />
            <InboxReactionBadge :contact="m.contact_reaction" :clinic="m.clinic_reaction" :side="m.direction === 'outbound' ? 'right' : 'left'" />
          </div>
        </template>
        <div v-for="n in notesAfterLast" :key="n.id" class="my-1 flex max-w-[80%] select-none self-end [-webkit-touch-callout:none]" @touchstart.passive="press.start($event, { kind: 'note', note: n })" @touchmove.passive="press.move" @touchend="press.end" @touchcancel="press.end" @contextmenu="press.menu($event, { kind: 'note', note: n })">
          <InboxThreadNote :note="n" :team="teamNames" />
        </div>
        </div>
      </div>
      <Transition enter-active-class="transition-opacity duration-150" enter-from-class="opacity-0" leave-active-class="transition-opacity duration-150" leave-to-class="opacity-0">
        <button v-if="!atBottom && threadReady" type="button" class="absolute bottom-3 right-3 flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-ink-700 shadow-popover active:bg-surface-subtle" :aria-label="t('Go to the latest message', 'Ir al último mensaje')" data-cy="inbox-to-bottom" @click="scrollToBottom">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9l7 7 7-7" /></svg>
        </button>
      </Transition>
      </div>

      <div class="shrink-0 border-t border-line transition-colors duration-200" :class="noteMode ? 'bg-warning-bg' : 'bg-surface'" data-cy="inbox-dock">
        <InboxUnreachableBanner v-if="unreachableSince && !noteMode && replyChannel === 'whatsapp'" :since="unreachableSince" :phone="selected?.phoneNumber" class="mx-3 mt-3" />
        <div v-if="aside" class="flex items-center gap-2.5 pl-4 pr-2 pt-1.5 text-[13px] leading-[18px]" :data-cy="`inbox-aside-${aside.cy}`">
          <span class="min-w-0 flex-1"><span class="block font-medium text-ink-900">{{ aside.title }}</span><span class="line-clamp-2 text-ink-500">{{ aside.text }}</span></span>
          <button type="button" class="h-11 shrink-0 rounded-lg px-2.5 text-[13px] font-medium text-ink-700 active:bg-surface-subtle" data-cy="inbox-aside-action" @pointerdown.prevent @click="aside.run()">{{ aside.button }}</button>
        </div>
        <p v-if="sendError || (noteMode && noteError)" class="px-4 pt-2 text-[13px] leading-[18px] text-danger-text" role="alert">{{ noteMode && noteError ? noteError : sendError }}</p>
        <div class="p-2 transition-[padding] duration-300" :style="{ paddingBottom: raised ? '8px' : 'max(env(safe-area-inset-bottom), 8px)' }">
        <template v-if="!threadReady" />
        <InboxVoiceBar v-else-if="audioRecording" :seconds="audioSeconds" :levels="audioLevels" @cancel="cancelAudioRecording" @send="sendVoice" />
        <InboxComposerBar
          v-else-if="canWrite || noteMode"
          ref="composer"
          v-model="boxText"
          :note="noteMode"
          :media="mediaChannel"
          :panel-open="panelOpen"
          :saving="noteSaving"
          :team="teamNames"
          :my-id="teamMemberId"
          @send="sendText"
          @note="saveNote"
          @plus="togglePanel"
          @camera="cameraInput?.click()"
          @mic="recordVoice"
          @typing="onTyping"
          @focus="onBoxFocus"
        />
        <div v-else-if="selected.leadId && leadChannelBlocked" class="px-2 py-1.5 text-[13.5px] leading-[19px] text-danger-text" data-cy="inbox-channel-blocked">
          {{ t('Nothing can be sent until the number is reconnected.', 'No se puede enviar nada hasta reconectar el número.') }}
        </div>
        <div v-else class="px-2 py-1.5 text-[13.5px] leading-[19px] text-ink-500" data-cy="inbox-window-closed">
          <p>
            {{
              thread.length === 0
                ? t(
                    `No messages with ${selected.name} yet. WhatsApp only lets a clinic start a conversation with an approved template.`,
                    `Aún no hay mensajes con ${selected.name}. WhatsApp solo permite a una clínica iniciar una conversación con una plantilla aprobada.`,
                  )
                : !everWrote
                  ? t(
                      `${selected.name} hasn't written to you yet. Until they reply, WhatsApp only lets the clinic send an approved template.`,
                      `${selected.name} aún no te ha escrito. Hasta que responda, WhatsApp solo permite enviarle una plantilla aprobada.`,
                    )
                : replyChannel === 'instagram' || replyChannel === 'messenger'
                  ? t(
                      `More than 24h since ${selected.name} last messaged — free-form replies are blocked by ${replyChannel === 'messenger' ? 'Messenger' : 'Instagram'}.`,
                      `Han pasado más de 24h desde que ${selected.name} escribió por última vez — ${replyChannel === 'messenger' ? 'Messenger' : 'Instagram'} bloquea las respuestas libres.`,
                    )
                  : t(
                      `More than 24h since ${selected.name} last messaged — free-form replies are blocked by WhatsApp; only an approved template can be sent.`,
                      `Han pasado más de 24h desde que ${selected.name} escribió por última vez — WhatsApp bloquea las respuestas libres; solo se puede enviar una plantilla aprobada.`,
                    )
            }}
            <template v-if="templateTarget && contactBlocked">
              {{ t('This patient is under age: write to their tutor.', 'Este paciente es menor de edad: escribe a su tutor.') }}
            </template>
            <template v-else-if="templateTarget && !templateAllowed">
              {{ t("Your role can't send templates.", 'Tu rol no puede enviar plantillas.') }}
            </template>
          </p>
          <AppButton v-if="canSendTemplate" variant="primary" class="mt-3 w-full" data-cy="inbox-send-template" @click="templateSheetOpen = true">
            {{ t('Choose a template', 'Elegir plantilla') }}
          </AppButton>
        </div>
        </div>
      </div>
      <!-- The keyboard's room, or the + panel in it. -->
      <div class="qf-dock shrink-0 overflow-hidden bg-surface" :style="dockStyle">
        <InboxAttachPanel
          v-if="panelDrawn"
          :style="{ height: `${panelHeight}px` }"
          :account-id="accountId"
          :patient-id="selected.patientId"
          :base-url="apiBase"
          :media="mediaChannel"
          :can-pay="canPay"
          :can-draft="canDraftReply"
          :drafting="drafting"
          :pay-link="payLink"
          @pick="chooseComposerFile"
          @camera="cameraInput?.click()"
          @insert="insertReply"
          @draft="askDraft"
        />
      </div>
      <input ref="fileInput" type="file" accept="image/*,video/*,audio/*,.pdf,.doc,.docx" class="hidden" @change="onFileChosen" />
      <input ref="cameraInput" type="file" accept="image/*" capture="environment" class="hidden" @change="onFileChosen" />
      </template>
    </div>

    <InboxMessageFocus
      v-if="held"
      :rect="held.rect"
      :side="held.item.kind === 'note' || held.item.message.direction === 'outbound' ? 'right' : 'left'"
      :react="held.item.kind === 'message' && reactable(held.item.message)"
      :current="held.item.kind === 'message' ? held.item.message.clinic_reaction : null"
      :actions="heldActions"
      @react="held?.item.kind === 'message' && reactTo(held.item.message, $event)"
      @close="held = null"
    >
      <InboxThreadNote v-if="held.item.kind === 'note'" :note="held.item.note" :team="teamNames" />
      <InboxBubble v-else :message="held.item.message" :media-url="mediaUrlOf(held.item.message)" :quote="quoteOf(held.item.message)" />
    </InboxMessageFocus>
    <InboxWhoSheet v-if="whoOpen && answering && selected" :name="firstName" :person="answering.person" :colleague="answering.colleague" :stopped="receptionistQuietText(receptionistQuiet, t)" @receptionist="letReceptionist" @me="takeOver" @close="whoOpen = false" />
    <InboxMediaPreview v-if="previewFile && selected" :file="previewFile" :name="selected.name" @send="sendPreviewed" @close="previewFile = null" />

    <!-- The filters behind the Filters button: who it is assigned to, who is
         writing, the narrower ones, labels, and the snoozed and archived. -->
    <!-- app-sheet-ok: drawn inside the inbox pane (absolute), not over the whole app -->
    <div v-if="filtersOpen" class="absolute inset-0 z-40 flex flex-col justify-end bg-black/30 md:items-center md:justify-center" data-cy="inbox-filters-sheet" v-backdrop-close="() => { filtersOpen = false }">
      <div v-sheet-drag="() => (filtersOpen = false)" role="dialog" aria-modal="true" :aria-label="t('Filters', 'Filtros')" class="flex max-h-[88%] w-full flex-col gap-4 overflow-y-auto rounded-t-[22px] bg-surface px-4 pt-2.5 shadow-popover md:max-w-[440px] md:rounded-[18px] md:pt-5" style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)">
        <div class="mx-auto h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
        <div class="flex items-center justify-between">
          <p class="text-[17px] font-semibold text-ink-900">{{ t('Filters', 'Filtros') }}</p>
          <button type="button" class="-my-2 h-10 px-1 text-[14px] font-normal text-brand-text disabled:opacity-40" :disabled="!activeFilterChips.length" @click="clearFilters(); filtersOpen = false">{{ t('Clear', 'Limpiar') }}</button>
        </div>

        <fieldset class="flex flex-col gap-1.5">
          <legend class="mb-1.5 text-[11.5px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ t('Assigned to', 'De quién') }}</legend>
          <div class="grid grid-cols-3 gap-[3px] rounded-ctl bg-chip-bg p-[3px]">
            <button v-for="o in ([['all', t('Anyone', 'Todas')], ['mine', t('Me', 'Mías')], ['unassigned', t('Nobody', 'Sin asignar')]] as const)" :key="o[0]" type="button" :aria-pressed="assignFilter === o[0]" class="h-9 rounded-[7px] text-[13px]" :class="assignFilter === o[0] ? 'bg-surface font-semibold text-ink-900 shadow-card' : 'font-normal text-ink-muted'" :data-cy="o[0] === 'all' ? undefined : `inbox-filter-${o[0]}`" @click="assignFilter = o[0]">{{ o[1] }}</button>
          </div>
        </fieldset>

        <fieldset v-if="leadThreadsAreSeparate" class="flex flex-col gap-1.5">
          <legend class="mb-1.5 text-[11.5px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ t('Who is writing', 'Quién escribe') }}</legend>
          <div class="grid grid-cols-3 gap-[3px] rounded-ctl bg-chip-bg p-[3px]">
            <button v-for="o in ([['all', t('Everyone', 'Todos')], ['patients', t('Patients', 'Pacientes')], ['leads', t('Leads', 'Leads')]] as const)" :key="o[0]" type="button" :aria-pressed="sourceFilter === o[0]" class="h-9 rounded-[7px] text-[13px]" :class="sourceFilter === o[0] ? 'bg-surface font-semibold text-ink-900 shadow-card' : 'font-normal text-ink-muted'" :data-cy="o[0] === 'all' ? undefined : `inbox-chip-${o[0]}`" @click="sourceFilter = o[0]">{{ o[1] }}</button>
          </div>
        </fieldset>

        <fieldset class="flex flex-col">
          <legend class="mb-1 text-[11.5px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ t('Only', 'Solo') }}</legend>
          <label class="flex min-h-12 items-center justify-between gap-3 border-b border-line-row text-[15px] text-ink-900">
            <span>{{ t('Unread', 'No leídas') }} <span v-if="unreadCount" class="text-[13px] text-ink-muted2">· {{ unreadCount }}</span></span>
            <input v-model="unreadOnly" type="checkbox" class="h-5 w-5 accent-brand" data-cy="inbox-chip-unread" />
          </label>
          <label class="flex min-h-12 items-center justify-between gap-3 border-b border-line-row text-[15px] text-ink-900">
            <span>{{ t('WhatsApp about to close', 'WhatsApp a punto de cerrar') }} <span v-if="expiringCount" class="text-[13px] text-ink-muted2">· {{ expiringCount }}</span></span>
            <input v-model="expiringOnly" type="checkbox" class="h-5 w-5 accent-brand" data-cy="inbox-chip-expiring" />
          </label>
          <label class="flex min-h-12 items-center justify-between gap-3 border-b border-line-row text-[15px] text-ink-900">
            <span>{{ t('AI draft ready', 'Borrador de la IA listo') }} <span v-if="draftReadyCount" class="text-[13px] text-ink-muted2">· {{ draftReadyCount }}</span></span>
            <input v-model="draftReadyOnly" type="checkbox" class="h-5 w-5 accent-brand" data-cy="inbox-chip-draft-ready" />
          </label>
          <label class="flex min-h-12 items-center justify-between gap-3 text-[15px] text-ink-900">
            <span>{{ t('Handed to a person', 'Pasadas a una persona') }} <span v-if="needsHumanCount" class="text-[13px] text-ink-muted2">· {{ needsHumanCount }}</span></span>
            <input v-model="needsHumanOnly" type="checkbox" class="h-5 w-5 accent-brand" data-cy="inbox-chip-needs-human" />
          </label>
        </fieldset>

        <fieldset v-if="labels.length" class="flex flex-col gap-1.5">
          <legend class="mb-1.5 text-[11.5px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ t('Label', 'Etiqueta') }}</legend>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="l in labels"
              :key="l.id"
              type="button"
              :class="chipClass(labelFilter === l.id)"
              :aria-pressed="labelFilter === l.id"
              @click="labelFilter = labelFilter === l.id ? null : l.id"
            >
              <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: l.color }" />{{ l.name }}
            </button>
          </div>
        </fieldset>

        <fieldset class="flex flex-col gap-1.5">
          <legend class="mb-1.5 text-[11.5px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ t('Show', 'Ver') }}</legend>
          <div class="grid grid-cols-3 gap-[3px] rounded-ctl bg-chip-bg p-[3px]">
            <button v-for="o in ([['active', t('Active', 'Activas')], ['snoozed', t('Snoozed', 'Pospuestas')], ['archived', t('Archived', 'Archivadas')]] as const)" :key="o[0]" type="button" :aria-pressed="view === o[0]" class="h-9 rounded-[7px] text-[13px]" :class="view === o[0] ? 'bg-surface font-semibold text-ink-900 shadow-card' : 'font-normal text-ink-muted'" :data-cy="o[0] === 'snoozed' ? 'inbox-snoozed-toggle' : o[0] === 'archived' ? 'inbox-archived-toggle' : undefined" @click="view = o[0]">{{ o[1] }}</button>
          </div>
        </fieldset>

        <AppButton variant="primary" data-cy="inbox-filters-done" @click="filtersOpen = false">
          {{ t(`Show ${filteredConversations.length} ${filteredConversations.length === 1 ? 'conversation' : 'conversations'}`, `Ver ${filteredConversations.length} ${filteredConversations.length === 1 ? 'conversación' : 'conversaciones'}`) }}
        </AppButton>
      </div>
    </div>

    <!-- Assign the open conversation -->
    <!-- app-sheet-ok: drawn inside the inbox pane (absolute), not over the whole app -->
    <div v-if="assignOpen && selected" class="absolute inset-0 z-40 flex flex-col justify-end bg-black/30 md:items-center md:justify-center" data-cy="inbox-assign-sheet" v-backdrop-close="() => { assignOpen = false }">
      <div v-sheet-drag="() => (assignOpen = false)" class="flex max-h-[80%] w-full flex-col gap-1 overflow-y-auto rounded-t-[22px] bg-surface px-4 pt-3 shadow-popover md:max-w-[380px] md:rounded-[18px] md:pt-4" style="padding-bottom: max(env(safe-area-inset-bottom), 1rem)" role="dialog" aria-modal="true" :aria-label="t('Assign', 'Asignar')">
        <p class="px-1 pb-1 text-[16px] font-semibold text-ink-900">{{ t('Assign to', 'Asignar a') }}</p>
        <button
          v-for="m in [{ id: '', full_name: t('Nobody (unassigned)', 'Nadie (sin asignar)') }, ...teamNames]"
          :key="m.id || 'none'"
          type="button"
          class="flex min-h-11 items-center justify-between rounded-ctl px-3 text-left text-[14.5px]"
          :class="(assignments[selected.key] ?? '') === m.id ? 'bg-brand-tint font-semibold text-brand-text' : 'text-ink-900'"
          data-cy="inbox-assign-option"
          @click="assign(selected.key, m.id || null)"
        >
          {{ m.id === teamMemberId ? t(`${m.full_name} (me)`, `${m.full_name} (yo)`) : m.full_name }}
        </button>
      </div>
    </div>
    <InboxSignupSheet
      v-if="signupIntent && selected && staffContext"
      :lead-id="selected.leadId"
      :phone-number="selected.phoneNumber"
      :name="selected.name"
      :intent="signupIntent"
      :account-id="accountId"
      :clinic-id="staffContext.clinicId"
      :team-member-id="teamMemberId"
      :own-scope="staffContext.permissions.patients_scope === 'own'"
      @done="onSignedUp"
      @close="signupIntent = null"
    />
    <InboxVisitSheet v-if="visitSheetOpen && selected?.patientId" :patient-id="selected.patientId" :patient-name="selected.name" @cancelled="onVisitCancelled" @close="visitSheetOpen = false" />
    <InboxLinkSheet v-if="linkOpen && selected?.phoneNumber" :phone-number="selected.phoneNumber" @linked="onLinked" @close="linkOpen = false" />

    <WhatsAppTemplateSheet
      v-if="templateSheetOpen && selected && canSendTemplate"
      :patient-id="selected.patientId"
      :phone-number="selected.patientId ? null : selected.phoneNumber"
      :lead-id="selected.patientId ? null : selected.leadId"
      :patient-first-name="selected.patientId || selected.leadId ? selected.name.split(' ')[0] : undefined"
      personal
      @close="templateSheetOpen = false"
      @sent="onTemplateSent"
    />

    <!-- Teleported to <body>, like the patient-files viewer
         (StaffPatientFiles.vue): rendered in place, it lived inside the
         inbox's own layout, where the screen's header and tab bar could sit
         over its close button and leave the photo with no way out. -->
    <Teleport to="body">
    <div v-if="lightboxUrl" class="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-6" data-cy="inbox-lightbox" @click="lightboxUrl = null">
      <img :src="lightboxUrl" class="max-h-full max-w-full rounded-ctl object-contain" @click.stop />
      <div class="absolute right-4 flex gap-2" style="top: calc(env(safe-area-inset-top) + 12px)">
        <a :href="lightboxUrl" download target="_blank" class="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white" :title="t('Download', 'Descargar')" :aria-label="t('Download', 'Descargar')" @click.stop>
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
            <path d="M8 1.5v9M4.5 7 8 10.5 11.5 7M2 12.5v1a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-1" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </a>
        <button type="button" class="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white" :title="t('Close', 'Cerrar')" :aria-label="t('Close', 'Cerrar')" data-cy="inbox-lightbox-close" @click.stop="lightboxUrl = null">
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
            <path d="M3 3l10 10M13 3 3 13" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </div>
    </Teleport>
    <div v-if="notice" class="pointer-events-none absolute inset-x-0 bottom-20 z-50 flex justify-center px-4" role="status" data-cy="inbox-snooze-notice">
      <p class="rounded-card bg-ink-900 px-4 py-2 text-[13px] font-normal text-surface shadow-popover">{{ notice }}</p>
    </div>
  </div>
</template>
