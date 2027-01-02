// The History tab of an automation (server/api/automations/[id]/history.get.ts,
// components/automations/HistoryTab.vue): what it did, newest first.

export const HISTORY_DAYS = [7, 30, 90] as const
export type HistoryShow = 'all' | 'messages' | 'steps' | 'failed'
export const HISTORY_SHOW: readonly HistoryShow[] = ['all', 'messages', 'steps', 'failed']

export interface HistoryItem {
  kind: 'event' | 'whatsapp' | 'email'
  id: string
  runId: string | null
  stepId: string | null
  at: string
  outcome: string
  label: string | null
  detail: string | null
  person: string | null
  patientId: string | null
  leadId: string | null
  /** Their run is stopped on this failure, so "Retry" has something to do. */
  canRetry: boolean
}

export interface HistoryStats {
  entered: number
  whatsappSent: number
  whatsappRead: number
  emailSent: number
  emailOpened: number
  finished: number
  /** People with something that failed. */
  failed: number
}

export interface HistoryResponse {
  items: HistoryItem[]
  /** More happened in the period than is listed. */
  truncated: boolean
  stats: HistoryStats
  canReadWhatsApp: boolean
}

export const isHistoryFailure = (outcome: string) => outcome === 'failed' || outcome === 'bounced'

/** What a step's own row says about a message that has a row of its own. */
const SAID_BY_THE_MESSAGE = new Set(['sent', 'dry_run', 'failed'])
/** How far apart the engine's row and the message's may be written. */
const SAME_SEND_MS = 2 * 60 * 1000

/**
 * One line per message. A run that waits writes its own row for a step that
 * sends ("sent") and the message writes another ("delivered", "read"): the
 * message's is kept, which knows what became of it, and takes the run from
 * the step's so a failure can be retried. Newest first.
 */
export function mergeHistory(events: HistoryItem[], messages: HistoryItem[]): HistoryItem[] {
  const person = (i: HistoryItem) => i.patientId ?? i.leadId
  const kept = messages.map((m) => ({ ...m }))
  const taken = new Set<string>()
  const steps = events.filter((e) => {
    if (!e.stepId || !SAID_BY_THE_MESSAGE.has(e.outcome)) return true
    const twin = kept.find(
      (m) => !taken.has(m.id) && m.stepId === e.stepId && person(m) === person(e) && Math.abs(Date.parse(m.at) - Date.parse(e.at)) <= SAME_SEND_MS,
    )
    if (!twin) return true
    taken.add(twin.id)
    twin.runId = e.runId
    twin.canRetry = e.canRetry
    twin.detail ??= e.outcome === 'failed' ? e.detail : null
    return false
  })
  return [...steps, ...kept].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
}

/** The items by calendar day, as the person reading sees the days. */
export function historyByDay<T extends { at: string }>(items: T[], dayOf: (iso: string) => string): { day: string; items: T[] }[] {
  const out: { day: string; items: T[] }[] = []
  for (const item of items) {
    const day = dayOf(item.at)
    const last = out.at(-1)
    if (last?.day === day) last.items.push(item)
    else out.push({ day, items: [item] })
  }
  return out
}
