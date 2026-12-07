// The leads pipeline, now read from the database.
//
// This file used to serve the design's worked example from a module-level
// fixture. The interfaces below are unchanged from that version on purpose:
// the board, the columns and the cards were built against them, so swapping
// the source was a change here and nowhere else. That was the point of the
// seam.

/** Short channel tag rendered on the card. Formatted by the API. */
export type LeadChannel = string

export interface GrowthLead {
  id: string
  name: string
  channel: LeadChannel
  source: string
  /** The AI receptionist is mid-conversation with this person right now. */
  aiHandling?: boolean
  /** Appointment line shown in green -- booked, attended, or converted. */
  appointment?: string
  timeInStage: string
  /** When it entered the stage; the board words it as timeInStage. */
  stageChangedAt?: string
  value: string
}

export interface GrowthLeadColumn {
  key: string
  title: string
  /** Total in the stage, which can exceed cards.length -- see `more`. */
  count: number
  value: string
  /** The stage's estimated value alone, "6030 €". */
  amount?: string
  cards: GrowthLead[]
  /** "+16 more" footer where the stage holds more than the board renders. */
  more?: string
  /** How many matching cards are not drawn: what "Show N more" draws. */
  hidden?: number
  /** Cards matching the search in this stage, all of them, drawn or not. */
  found?: number
  /** Shown instead of cards when the stage is genuinely empty. */
  emptyTitle?: string
  emptyDetail?: string
}

export interface GrowthLeadsSummary {
  openLeads: number
  estimatedValue: string
  handledByAi: number
}

interface LeadsResponse {
  columns: GrowthLeadColumn[]
  summary: GrowthLeadsSummary
  /** Every channel there is, before the filters: what the dropdown offers. */
  channels?: string[]
}

/** The board's period dropdown: when the leads on it arrived. */
export type LeadsPeriod = '7' | '30' | '90' | 'month' | 'custom'

/**
 * [since, until) as ISO instants for a period, on the browser's clock. A
 * custom range is two calendar days, both included; either may be left
 * empty. Exported for the unit test.
 */
export function leadsPeriodRange(period: LeadsPeriod, from: string, to: string, now = new Date()): { since?: string; until?: string } {
  const DAY = 86_400_000
  if (period === 'month') return { since: new Date(now.getFullYear(), now.getMonth(), 1).toISOString() }
  if (period === 'custom') {
    const day = (iso: string, plus = 0) => {
      const [y, m, d] = iso.split('-').map(Number)
      return y && m && d ? new Date(y, m - 1, d + plus).toISOString() : undefined
    }
    return { since: from ? day(from) : undefined, until: to ? day(to, 1) : undefined }
  }
  return { since: new Date(now.getTime() - Number(period) * DAY).toISOString() }
}

// The one stage that explains itself when empty, because an empty Lost column
// is good news rather than missing data. Copy lives here rather than in the
// API: it is presentation, and it needs translating. It said "Nothing closed
// out in the last 30 days", but the column holds every lost lead, of any age.
const EMPTY_STAGE_COPY: Record<string, { title: [string, string]; detail: [string, string] }> = {
  lost: { title: ['No lost leads', 'Ningún lead perdido'], detail: ['No lead has been marked as lost.', 'No se ha marcado ningún lead como perdido.'] },
}

export function useGrowthLeads() {
  const columns = ref<GrowthLeadColumn[]>([])
  const summary = ref<GrowthLeadsSummary | null>(null)
  const loading = ref(true)
  // Strictly a *load* failure, because the page renders this instead of the
  // board. A failed drag must never set it: one rejected move would blank the
  // whole pipeline, which is a far worse outcome than the move not happening.
  const error = ref<string | null>(null)
  const { showToast } = useToast()
  const t = useT()

  // What the board asks for: a search (run on the server, across every
  // lead), and the stages drawn in full -- 'all' for the table view.
  const query = ref('')
  const expanded = ref<string[]>([])
  // Which leads are on the board: those that arrived in the last 30 days
  // unless the period says otherwise, from every channel unless one is picked.
  const period = ref<LeadsPeriod>('30')
  const customFrom = ref('')
  const customTo = ref('')
  const channel = ref('')
  const channels = ref<string[]>([])
  let latest = 0

  async function load() {
    const mine = ++latest
    try {
      const params: Record<string, string> = {}
      if (query.value.trim()) params.q = query.value.trim()
      if (expanded.value.length) params.expand = expanded.value.join(',')
      const range = leadsPeriodRange(period.value, customFrom.value, customTo.value)
      if (range.since) params.since = range.since
      if (range.until) params.until = range.until
      if (channel.value) params.channel = channel.value
      const data = await useStaffFetch<LeadsResponse>('/api/growth/leads', { query: params })
      // Typing fires a load per pause; only the newest answer is drawn.
      if (mine !== latest) return
      const now = Date.now()
      columns.value = data.columns.map((column) => {
        const empty = EMPTY_STAGE_COPY[column.key]
        const worded: GrowthLeadColumn = {
          ...column,
          title: growthLeadStageTitle(column.key, t, column.title),
          value: column.amount ? `${column.amount} est.` : column.value,
          cards: column.cards.map((card) => ({
            ...card,
            source: growthLeadSource(card.source, t),
            timeInStage: card.stageChangedAt ? growthLeadTimeInStage(card.stageChangedAt, t, now) : card.timeInStage,
          })),
        }
        return empty ? { ...worded, emptyTitle: t(...empty.title), emptyDetail: t(...empty.detail) } : worded
      })
      summary.value = data.summary
      channels.value = data.channels ?? []
      error.value = null
    } catch {
      // Deliberately not e.message: $fetch throws a FetchError whose message
      // is '[GET] "/api/growth/leads": 500 Internal Server Error'. That
      // belongs in the console, which already has it, not on the screen of
      // someone trying to work a pipeline.
      if (mine === latest) error.value = t('Could not load leads. Refresh the page to try again.', 'No se han podido cargar los leads. Actualiza la página para reintentarlo.')
    } finally {
      loading.value = false
    }
  }

  onMounted(load)
  watch([period, customFrom, customTo, channel], () => load())

  function search(term: string) {
    query.value = term
    return load()
  }
  function expand(stage: string) {
    if (!expanded.value.includes(stage)) expanded.value = [...expanded.value, stage]
    return load()
  }
  /** The table lists every lead; the board goes back to 25 per stage. */
  function showAll(all: boolean) {
    expanded.value = all ? ['all'] : []
    return load()
  }

  /**
   * Moves a lead into `toKey`. The board is updated first and the request
   * follows, because a drag that visibly snaps back while a round trip
   * completes feels broken -- and reverted on failure, because a drag that
   * silently did nothing is worse.
   */
  async function moveLead(leadId: string, toKey: string) {
    const from = columns.value.find((c) => c.cards.some((card) => card.id === leadId))
    const to = columns.value.find((c) => c.key === toKey)
    if (!from || !to || from === to) return

    const index = from.cards.findIndex((card) => card.id === leadId)
    const [lead] = from.cards.splice(index, 1)
    if (!lead) return

    to.cards.unshift({ ...lead, timeInStage: t('Just now', 'Ahora mismo'), stageChangedAt: new Date().toISOString() })
    from.count = Math.max(0, from.count - 1)
    to.count += 1

    try {
      await useStaffFetch(`/api/growth/leads/${leadId}`, { method: 'PATCH', body: { stage: toKey } })
    } catch {
      // Put it back exactly where it was rather than reloading the board:
      // a reload would also discard any other drag made in the meantime.
      const moved = to.cards.findIndex((card) => card.id === leadId)
      // Guarded: splice(-1, 1) would quietly delete the last card in the
      // column instead of doing nothing.
      if (moved !== -1) to.cards.splice(moved, 1)
      from.cards.splice(index, 0, lead)
      from.count += 1
      to.count = Math.max(0, to.count - 1)
      // A toast, not the page-level error: the board is still perfectly
      // usable, and the one thing that failed has already been undone.
      showToast(t('Could not move that lead. It is back in its stage.', 'No se ha podido mover el lead. Ha vuelto a su etapa.'), 'error')
    }
  }

  return { columns, summary, loading, error, moveLead, reload: load, search, expand, showAll, period, customFrom, customTo, channel, channels }
}
