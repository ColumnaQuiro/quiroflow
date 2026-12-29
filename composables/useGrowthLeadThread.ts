import { readLeadThread } from '~/utils/leadThread'
import type { InboxOutgoingFile } from '~/utils/inboxMessageActions'

// Where a reply to a lead goes when it is not WhatsApp. All but SMS address
// the person by the id the lead carries, not by a phone number.
const LEAD_REPLY_ROUTES: Record<string, string> = {
  instagram: '/api/instagram/send',
  messenger: '/api/messenger/send',
  webchat: '/api/webchat/send',
  sms: '/api/sms/send',
}

// One lead conversation: its messages, and the context beside them.

export interface LeadThreadMessage {
  id: string
  /** `lead` is them; `clinic` is us. */
  from: 'lead' | 'clinic'
  /** Ours, sent by the AI receptionist on its own -- labelled for the team only. */
  sentByAi?: boolean
  text: string
  channel: string
  status: string
  at: string
  templateName: string | null
  /** image | video | audio | document | sticker, when the message carries a file. */
  mediaType: string | null
  /** Signed for 30 minutes; null when the file is missing from storage. */
  mediaUrl: string | null
  mediaFilename: string | null
  /** The lead's WhatsApp reaction to this message, drawn on it (ReactionBadge). */
  reaction?: string | null
  /** The clinic's own reaction, from here or from the WhatsApp Business app. */
  clinicReaction?: string | null
  /** Meta's id for it, and of the message it answers: what quoting goes by. */
  wamid?: string | null
  replyTo?: string | null
  /** It never left, and this tab holds what a second try needs. */
  retryable?: boolean
}

/** The message a reply quotes, when it does. */
export type LeadReplyTo = { id: string; wamid?: string | null } | null

export interface LeadThread {
  id: string
  name: string
  phone: string | null
  email: string | null
  /** Which way a reply goes out: 'whatsapp', 'instagram', and so on. */
  channel: string
  source: string | null
  stage: string
  value: string | null
  aiState: import('~/composables/useGrowthConversations').AiState
  takenOverBy: string | null
  takenOverAt: string | null
  clinic: string | null
  patientId: string | null
  patientBalance: string | null
  /**
   * WhatsApp refuses free-form replies more than 24h after the last inbound
   * message. Known before the composer opens, so nobody types a message that
   * is going to be rejected on send.
   */
  canReplyFreeText: boolean
  /** A reply the receptionist wrote, waiting on a person. Never sent. */
  draft: string | null
  draftAt: string | null
  /** The switch on Growth > Receptionist. Off means it drafts nothing. */
  receptionistEnabled: boolean
  messages: LeadThreadMessage[]
}



// A thread that has not answered in this long is treated as failed, so the
// panel offers to try again instead of holding a skeleton until the page is
// reloaded. A browser session stuck refreshing its token could leave the
// read pending for as long as the tab stayed open.
const THREAD_TIMEOUT_MS = 15000

// Each lead's last-loaded thread, newest-used last, so going back to one is
// instant, as the patient threads beside them are. Always refreshed on open;
// only ever a head start. Media links are signed for 30 minutes, and the
// refresh brings fresh ones.
const THREAD_CACHE_SIZE = 40

export function useGrowthLeadThread() {
  const thread = ref<LeadThread | null>(null)
  const loading = ref(false)
  /** The open lead's thread failed to load and there is nothing of it to show. */
  const failed = ref(false)
  const sending = ref(false)
  const drafting = ref(false)
  const { showToast } = useToast()
  const t = useT()
  const supabase = useSupabaseClient()
  const store = useAccountStore()

  const cache = new Map<string, LeadThread>()
  function remember(next: LeadThread) {
    cache.delete(next.id)
    cache.set(next.id, next)
    if (cache.size > THREAD_CACHE_SIZE) cache.delete(cache.keys().next().value!)
  }
  // One request per lead at a time: a hover that started loading it and the
  // click that follows share the same request instead of sending two. A
  // re-read after a change (`fresh`) does not share one that began before it,
  // which would not have the change in it.
  const inflight = new Map<string, Promise<LeadThread>>()
  // The newest request per lead. An older answer arriving after a newer one
  // gives back what the newer one cached rather than its own, older copy.
  const newest = new Map<string, number>()
  let requests = 0
  function fetchThread(leadId: string, fresh = false): Promise<LeadThread> {
    const running = inflight.get(leadId)
    if (running && !fresh) return running
    const n = ++requests
    newest.set(leadId, n)
    let timer: ReturnType<typeof setTimeout> | undefined
    // Straight from the database, as a patient thread is (utils/leadThread.ts):
    // through the server it was a Netlify function, and a cold one, per open.
    const read = readLeadThread(supabase, leadId, store.accountId ?? '').then((next) => {
      if (!next) throw new Error('Lead not found')
      return next
    })
    const request: Promise<LeadThread> = Promise.race([
      read,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), THREAD_TIMEOUT_MS)
      }),
    ])
      .then((next) => {
        if (newest.get(leadId) !== n) return cache.get(leadId) ?? next
        remember(next)
        return next
      })
      .finally(() => {
        clearTimeout(timer)
        if (inflight.get(leadId) === request) inflight.delete(leadId)
      })
    inflight.set(leadId, request)
    return request
  }

  // The lead whose thread is on screen, or on its way there. An answer for any
  // other lead is not this panel's: opening A and then B used to let A's
  // slower answer land under B's name.
  let wanted: string | null = null

  // Leads whose draft has been approved and is on its way. The server still
  // holds the draft until the send is through (approveDraft), so any read in
  // between would bring the card back over the message it already became.
  const approving = new Set<string>()
  function withoutApproved(t: LeadThread): LeadThread
  function withoutApproved(t: LeadThread | null): LeadThread | null
  function withoutApproved(t: LeadThread | null) {
    const ai = t ? aiShown.get(t.id) : undefined
    const shown = t && ai ? { ...t, ...ai } : t
    return shown && approving.has(shown.id) && shown.draft ? { ...shown, draft: null, draftAt: null } : shown
  }

  // Replies on their way, per lead. A read that lands before the send is
  // through (another message arriving, the AI being paused) does not have the
  // reply yet, and used to take its bubble off the screen until it was sent.
  const outgoing = new Map<string, { message: LeadThreadMessage; seen: Set<string> }[]>()
  // The ones that never left stay under the thread, with their words and what
  // a second try needs, until they are sent or thrown away.
  type Payload = { kind: 'text'; text: string; to: LeadReplyTo } | { kind: 'media'; media: InboxOutgoingFile; to: LeadReplyTo }
  const failures = new Map<string, { message: LeadThreadMessage; payload: Payload }[]>()
  function withOutgoing(t: LeadThread): LeadThread
  function withOutgoing(t: LeadThread | null): LeadThread | null
  function withOutgoing(t: LeadThread | null) {
    if (!t) return t
    // The send routes write the row before they answer: once it is in the
    // read, it is the reply, and the bubble would be a second copy of it.
    const taken = new Set<string>()
    const missing = (outgoing.get(t.id) ?? []).filter(({ message, seen }) => {
      if (t.messages.some((m) => m.id === message.id)) return false
      const row = t.messages.find((m) => m.from === 'clinic' && !seen.has(m.id) && !taken.has(m.id) &&
        (message.mediaType ? m.mediaType === message.mediaType && m.mediaFilename === message.mediaFilename : !m.mediaType && !!m.text && message.text.startsWith(m.text)))
      if (row) taken.add(row.id)
      return !row
    })
    const extra = [...(failures.get(t.id) ?? []), ...missing].map((o) => o.message).filter((m) => !t.messages.some((x) => x.id === m.id))
    return extra.length ? { ...t, messages: [...t.messages, ...extra] } : t
  }
  function forgetFailure(leadId: string, id: string) {
    failures.set(leadId, (failures.get(leadId) ?? []).filter((f) => f.message.id !== id))
    const current = thread.value
    if (current?.id === leadId) thread.value = { ...current, messages: current.messages.filter((m) => m.id !== id) }
  }
  function sendFailed(leadId: string, id: string, payload: Payload) {
    const sent = (outgoing.get(leadId) ?? []).find((o) => o.message.id === id)?.message
    sendEnded(leadId, id)
    if (!sent) return
    const message: LeadThreadMessage = { ...sent, status: 'failed', retryable: true }
    failures.set(leadId, [...(failures.get(leadId) ?? []), { message, payload }])
    const current = thread.value
    if (current?.id === leadId) thread.value = { ...current, messages: current.messages.map((m) => (m.id === id ? message : m)) }
  }
  function sendEnded(leadId: string, id: string | null) {
    const left = (outgoing.get(leadId) ?? []).filter((o) => o.message.id !== id)
    if (left.length) outgoing.set(leadId, left)
    else outgoing.delete(leadId)
  }

  // Who is answering a lead, as the person who just changed it sees it,
  // over whatever a read brings, until \`showAiState(id, null)\` lifts it.
  // "Tomar el control" used to change nothing on screen until the route
  // answered AND the whole thread was read again, and a re-read that failed
  // left the banner saying the AI had it.
  const aiShown = new Map<string, Pick<LeadThread, 'aiState' | 'takenOverBy'>>()
  function showAiState(leadId: string, ai: Pick<LeadThread, 'aiState' | 'takenOverBy'> | null) {
    if (!ai) {
      aiShown.delete(leadId)
      return
    }
    aiShown.set(leadId, ai)
    if (thread.value?.id === leadId) thread.value = { ...thread.value, ...ai }
    const cached = cache.get(leadId)
    if (cached) cache.set(leadId, { ...cached, ...ai })
  }

  /**
   * Hands a lead between the AI and a person through `save` (the list's
   * setAiState, which says so itself when it is refused): shown on the click,
   * `done` said once saved, kept on screen if the re-read after it fails, and
   * what was there put back on a refusal. With nothing to say (`done` empty:
   * it was taken over by writing in it) the reply on its way is what re-reads
   * the thread.
   */
  async function changeAiState(leadId: string, state: LeadThread['aiState'], myName: string | null, done: string, save: () => Promise<Pick<LeadThread, 'aiState' | 'takenOverBy'> | null>) {
    const before = thread.value?.id === leadId ? { aiState: thread.value.aiState, takenOverBy: thread.value.takenOverBy } : null
    showAiState(leadId, { aiState: state, takenOverBy: state === 'paused' ? myName : null })
    const saved = await save()
    if (saved && done) showToast(done, 'success')
    showAiState(leadId, saved ?? before)
    if (done) await load(leadId, { silent: true })
    showAiState(leadId, null)
    return !!saved
  }

  /**
   * Opens a lead's thread, or with `silent` re-reads the one already open.
   *
   * Silent keeps what is on screen until the answer lands. Every re-read used
   * to clear the thread first, which unmounted it: after each reply the whole
   * panel blinked to a skeleton and came back scrolled to the top.
   *
   * Opening a lead seen recently shows its last-known thread at once and
   * refreshes it behind, rather than a skeleton.
   */
  async function load(leadId: string, opts: { silent?: boolean } = {}) {
    // A silent re-read for a lead no longer open (a reply that finished after
    // someone moved on) refreshes its cache and leaves the screen alone.
    if (opts.silent && wanted !== leadId) {
      await fetchThread(leadId, true).catch(() => {})
      return
    }
    wanted = leadId
    failed.value = false
    if (thread.value?.id !== leadId) thread.value = withOutgoing(withoutApproved(cache.get(leadId) ?? null))
    if (!thread.value) loading.value = true
    try {
      const next = await fetchThread(leadId, !!opts.silent)
      if (wanted !== leadId) return
      thread.value = withOutgoing(withoutApproved(next))
    } catch {
      if (wanted !== leadId) return
      // A failed background refresh keeps what is on screen; only with
      // nothing of theirs to show is it worth saying.
      if (!thread.value) {
        failed.value = true
        showToast(t('Could not open that conversation.', 'No se ha podido abrir la conversación.'), 'error')
      }
    } finally {
      if (wanted === leadId) loading.value = false
    }
  }

  /** Started when the pointer rests on a lead's row, so the click finds it loaded. */
  function prefetch(leadId: string) {
    if (cache.has(leadId) || inflight.has(leadId)) return
    fetchThread(leadId).catch(() => {})
  }

  /** A delivery receipt for one message of the open thread, patched in place. */
  function patchStatus(leadId: string, messageId: string, status: string) {
    const current = thread.value
    if (!current || current.id !== leadId) return
    const i = current.messages.findIndex((m) => m.id === messageId)
    if (i === -1 || current.messages[i]!.status === status) return
    const messages = current.messages.slice()
    messages[i] = { ...messages[i]!, status }
    thread.value = { ...current, messages }
  }

  /** The lead -- or the clinic -- reacting to (or taking back a reaction on) a message of the open thread, patched in place. */
  function patchReaction(leadId: string, messageId: string, reaction: string | null, by: 'contact' | 'clinic' = 'contact') {
    const current = thread.value
    if (!current || current.id !== leadId) return
    const field = by === 'clinic' ? 'clinicReaction' : 'reaction'
    const i = current.messages.findIndex((m) => m.id === messageId)
    if (i === -1 || (current.messages[i]![field] ?? null) === reaction) return
    const messages = current.messages.slice()
    messages[i] = { ...messages[i]!, [field]: reaction }
    thread.value = { ...current, messages }
  }

  /** The clinic reacting to a message on WhatsApp (an empty emoji takes it back): drawn at once, put back if refused. */
  async function react(leadId: string, messageId: string, emoji: string) {
    const before = thread.value?.messages.find((m) => m.id === messageId)?.clinicReaction ?? null
    patchReaction(leadId, messageId, emoji || null, 'clinic')
    try {
      await useStaffFetch('/api/whatsapp/react', { method: 'POST', body: { messageId, emoji } })
    } catch (e) {
      patchReaction(leadId, messageId, before, 'clinic')
      showToast(withServerDetail(t("Couldn't send the reaction.", 'No se ha podido enviar la reacción.'), e, t('Details:', 'Detalle:')), 'error')
    }
  }

  function appendPending(leadId: string, id: string, text: string, to: LeadReplyTo, media?: InboxOutgoingFile) {
    const current = thread.value
    if (!current || current.id !== leadId) return
    const message: LeadThreadMessage = {
      id, from: 'clinic', text, channel: current.channel, status: 'pending', at: new Date().toISOString(),
      templateName: null, mediaType: media?.kind ?? null, mediaUrl: media?.url ?? null, mediaFilename: media?.filename ?? null,
      replyTo: to?.wamid ?? null,
    }
    outgoing.set(leadId, [...(outgoing.get(leadId) ?? []), { message, seen: new Set(current.messages.map((m) => m.id)) }])
    thread.value = { ...current, messages: [...current.messages, message] }
  }

  /** `before` runs once the bubble is drawn and before it goes: taking the lead off the receptionist. */
  async function reply(leadId: string, text: string, to: LeadReplyTo = null, before?: () => Promise<unknown>) {
    if (!text.trim()) return false
    sending.value = true
    let pendingId: string | null = null
    try {
      // Instagram has its own route: whatsapp/inbox-send addresses a reply by
      // phone number and an Instagram lead has none, so every answer to a DM
      // came back 400. The lead carries the IGSID, which is what that route
      // resolves it by.
      // The website chat and Messenger the same way: a lead with no phone.
      const path = LEAD_REPLY_ROUTES[thread.value?.channel ?? ''] ?? '/api/whatsapp/inbox-send'
      // Shown at once with a clock, as a patient thread does -- 'pending'
      // claims nothing about delivery. The row the server wrote replaces it
      // on the re-read below, with its real id and status, so a message
      // WhatsApp refused is never left looking sent.
      pendingId = `pending:${Date.now()}`
      appendPending(leadId, pendingId, text.trim(), to)
      await before?.()
      // Only WhatsApp quotes a message.
      const quote = to && path === '/api/whatsapp/inbox-send' ? { replyToMessageId: to.id } : {}
      await useStaffFetch(path, { method: 'POST', body: { leadId, text: text.trim(), ...quote } })
      sendEnded(leadId, pendingId)
      await load(leadId, { silent: true })
      return true
    } catch (e) {
      if (pendingId) sendFailed(leadId, pendingId, { kind: 'text', text: text.trim(), to })
      showToast(withServerDetail(t("Couldn't send the reply.", 'No se ha podido enviar la respuesta.'), e, t('Details:', 'Detalle:')), 'error')
      return false
    } finally {
      sending.value = false
    }
  }

  /**
   * A file or voice note, through the same route a patient thread's go
   * (whatsapp/inbox-send already takes a leadId), so the 24h window, Meta's
   * errors and the stored copy are the ones every other attachment gets.
   * WhatsApp only: instagram/send posts text alone.
   */
  async function sendMedia(leadId: string, media: InboxOutgoingFile, to: LeadReplyTo = null, before?: () => Promise<unknown>) {
    sending.value = true
    const pendingId = `pending:${Date.now()}`
    appendPending(leadId, pendingId, media.caption ?? '', to, media)
    try {
      await before?.()
      await useStaffFetch('/api/whatsapp/inbox-send', {
        method: 'POST',
        body: { leadId, mediaBase64: media.base64, mediaMimeType: media.mimeType, mediaFilename: media.filename, mediaKind: media.kind, caption: media.caption, replyToMessageId: to?.id },
      })
      sendEnded(leadId, pendingId)
      await load(leadId, { silent: true })
      return true
    } catch (e) {
      sendFailed(leadId, pendingId, { kind: 'media', media, to })
      showToast(withServerDetail(t("Couldn't send the file.", 'No se ha podido enviar el archivo.'), e, t('Details:', 'Detalle:')), 'error')
      return false
    } finally {
      sending.value = false
    }
  }

  /** A message that never left, sent again: it takes its place at the end. */
  async function retry(leadId: string, id: string) {
    const payload = failures.get(leadId)?.find((f) => f.message.id === id)?.payload
    if (!payload) return false
    forgetFailure(leadId, id)
    const hadDraft = !!cache.get(leadId)?.draft
    const sent = payload.kind === 'text' ? await reply(leadId, payload.text, payload.to) : await sendMedia(leadId, payload.media, payload.to)
    if (sent && hadDraft && payload.kind === 'text') await discardDraft(leadId)
    return sent
  }

  /** Asks the receptionist for a reply. Writes a draft; sends nothing. */
  async function draftReply(leadId: string) {
    drafting.value = true
    try {
      const result = await useStaffFetch<{ available: boolean; draft: string; refused?: boolean }>(
        `/api/growth/leads/${leadId}/draft-reply`,
        { method: 'POST' },
      )
      if (!result.available) {
        showToast(t("Reply drafts aren't available right now. Reply yourself.", 'Los borradores de respuesta no están disponibles ahora mismo. Responde tú.'), 'error')
        return false
      }
      if (result.refused || !result.draft) {
        // The model declining to write this is an answer, not a failure --
        // said plainly rather than shown as a broken request.
        showToast(t("The receptionist didn't write a draft for this message. Reply yourself.", 'La recepcionista no ha redactado nada para este mensaje. Responde tú.'))
        return false
      }
      await load(leadId, { silent: true })
      return true
    } catch (e) {
      showToast(withServerDetail(t("Couldn't draft a reply.", 'No se ha podido redactar una respuesta.'), e, t('Details:', 'Detalle:')), 'error')
      return false
    } finally {
      drafting.value = false
    }
  }

  async function discardDraft(leadId: string) {
    try {
      await useStaffFetch(`/api/growth/leads/${leadId}/draft-reply`, { method: 'DELETE' })
      await load(leadId, { silent: true })
    } catch {
      showToast(t('Could not discard that draft.', 'No se ha podido descartar el borrador.'), 'error')
    }
  }

  /**
   * Sends the draft, then clears it.
   *
   * The clear is deliberately after the send succeeds and deliberately not
   * inside the send route: a draft that survives its own send is a draft
   * somebody sends twice, and /api/whatsapp/inbox-send is the same route the
   * composer uses to type a reply by hand -- it should know nothing about
   * drafts.
   *
   * The card leaves the moment it is approved, though: the message it became
   * is already in the thread with its clock, and a card still asking for
   * approval under it (until the first tick, when the send and the re-read
   * were done) read as not sent yet. A send that fails leaves the message in
   * the thread, to be sent again from there (retry).
   */
  async function approveDraft(leadId: string, text: string, to: LeadReplyTo = null, before?: () => Promise<unknown>) {
    const current = thread.value?.id === leadId ? thread.value : null
    approving.add(leadId)
    if (current) thread.value = withoutApproved(current)
    let sent = false
    try {
      sent = await reply(leadId, text, to, before)
      if (sent) await discardDraft(leadId)
    } finally {
      approving.delete(leadId)
    }
    return sent
  }

  function close() {
    wanted = null
    thread.value = null
    failed.value = false
  }

  return { thread, loading, failed, sending, drafting, load, changeAiState, prefetch, patchStatus, patchReaction, react, reply, sendMedia, retry, discard: forgetFailure, draftReply, discardDraft, approveDraft, close }
}
