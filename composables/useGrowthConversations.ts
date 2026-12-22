// Lead conversations, read from the database.
//
// These are rows in whatsapp_messages carrying a lead_id -- the same table
// the patient threads come from. That is what makes the merged-inbox
// decision real rather than cosmetic: one store, one composer, one unread
// count, and a conversation that does not have to hop anywhere when a lead
// becomes a patient.
//
// Only WhatsApp exists. The design also draws Instagram, web chat and
// email; none has a transport or an inbound webhook, so no conversation on
// those channels can exist and none is invented.

export type AiState = 'none' | 'handling' | 'paused' | 'needs_human' | 'blocked'

export interface LeadConversation {
  /** Always `lead:<id>`, so it can never collide with a patient id or phone. */
  key: string
  leadId: string
  name: string
  initials: string
  channel: string
  aiState: AiState
  /** Who took the thread off the AI, once someone has. */
  takenOverBy: string | null
  unread: boolean
  lastMessageAt: string
  /** Who wrote last -- `unread` stops saying once someone has read it. */
  lastDirection?: string
  /** A file or voice note, when the newest message is one. */
  lastMediaType?: string | null
  preview: string
  /** The previewed message was only recorded by a dry run, never sent. */
  previewWasNotSent?: boolean
  /** A receptionist draft is waiting on a person for this lead. */
  hasDraft?: boolean
  source: string | null
  stage: string
  value: string | null
  patientId: string | null
  phone: string | null
}

export const LEAD_KEY_PREFIX = 'lead:'

export function isLeadConversationKey(key: string | null | undefined) {
  return typeof key === 'string' && key.startsWith(LEAD_KEY_PREFIX)
}

export const CHANNEL_LABEL: Record<string, string> = {
  whatsapp: 'WhatsApp',
  sms: 'SMS',
  email: 'Email',
  webchat: 'Web chat',
  instagram: 'Instagram',
}

export function useGrowthConversations(enabled: Ref<boolean> | ComputedRef<boolean>) {
  const conversations = ref<LeadConversation[]>([])
  const loading = ref(false)
  const { showToast } = useToast()
  const t = useT()

  // `silent` is the Inbox's live refresh (realtime and its minute poll),
  // which used to leave this list alone: a new lead's first WhatsApp only
  // appeared once the page was reloaded. A failed background refresh keeps
  // what is on screen rather than emptying it.
  // Who-answers changes not yet confirmed by a read that began after them.
  // A refresh already on its way when someone clicked "Tomar el control"
  // brought the old state back over the new one, so the click looked as if
  // it had done nothing. `seq` is Infinity while the write is in flight.
  const settling = new Map<string, { aiState: AiState; takenOverBy: string | null; seq: number }>()
  let reads = 0

  async function load(opts: { silent?: boolean } = {}) {
    if (!enabled.value) return
    if (!opts.silent) loading.value = true
    const started = ++reads
    try {
      const data = await useStaffFetch<{ conversations: LeadConversation[] }>('/api/growth/conversations')
      conversations.value = data.conversations.map((c) => {
        const s = settling.get(c.leadId)
        return s ? { ...c, aiState: s.aiState, takenOverBy: s.takenOverBy } : c
      })
      for (const [id, s] of settling) if (s.seq < started) settling.delete(id)
    } catch {
      // Deliberately quiet. This list is merged into an Inbox that works
      // perfectly well without it -- a failure here must not take the
      // patient threads down with it.
      if (!opts.silent) conversations.value = []
    } finally {
      if (!opts.silent) loading.value = false
    }
  }

  // Watched rather than called once: the tier resolves after mount, so at
  // first run `enabled` is still false.
  watch(enabled, (on) => { if (on) load() }, { immediate: true })

  /**
   * Hands a lead between the AI and a person. Shown at once; returns what
   * the route saved (which records WHO took over), or null when it refused
   * -- after saying so.
   */
  async function setAiState(leadId: string, state: AiState, myName: string | null = null): Promise<{ aiState: AiState; takenOverBy: string | null } | null> {
    const find = () => conversations.value.find((c) => c.leadId === leadId)
    const before = find()
    const previous = before ? { aiState: before.aiState, takenOverBy: before.takenOverBy } : null
    const shown = { aiState: state, takenOverBy: state === 'paused' ? myName : null }
    settling.set(leadId, { ...shown, seq: Infinity })
    if (before) Object.assign(before, shown)
    try {
      const result = await useStaffFetch<{ aiState: AiState; takenOverBy: string | null }>(
        `/api/growth/leads/${leadId}/ai-state`,
        { method: 'POST', body: { state } },
      )
      const saved = { aiState: result.aiState, takenOverBy: result.takenOverBy }
      settling.set(leadId, { ...saved, seq: ++reads })
      const convo = find()
      if (convo) Object.assign(convo, saved)
      return saved
    } catch {
      settling.delete(leadId)
      const convo = find()
      if (convo && previous) Object.assign(convo, previous)
      showToast(t('Could not change who is answering.', 'No se ha podido cambiar quién responde.'), 'error')
      return null
    }
  }

  return { conversations, loading, reload: load, setAiState }
}
