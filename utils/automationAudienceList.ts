// The full patient list behind an automation's group audience -- "Ver
// pacientes" and its export -- in the shapes the server route
// (server/api/automations/audience-patients.post.ts) and the dialogs
// (components/automations/AudienceTable.vue, AudienceExportDialog.vue) share.
//
// Who is in it is segmentAudience's answer, the same one segment-preview
// counts, so the list and the number above it cannot disagree. What this file
// adds is how each of them will be reached, and why someone matching the
// conditions is left out.

export type AudienceChannel = 'whatsapp' | 'email'

/** The tabs of the list. `receive` is everyone the send enrols -- the count. */
export type AudienceTab = 'receive' | 'whatsapp' | 'email' | 'no_contact' | 'left_out'
export const AUDIENCE_TAB_KEYS: readonly AudienceTab[] = ['receive', 'whatsapp', 'email', 'no_contact', 'left_out']

/**
 * Why someone is on the list (`filters`, `audience`, `picked`), or why the
 * send's gates keep them off it although they match (the other three; see
 * audienceGateReason in server/utils/segmentAudience.ts).
 */
export type AudienceReason = 'filters' | 'audience' | 'picked' | 'do_not_contact' | 'minor' | 'not_consented'

export interface AudiencePatientRow {
  id: string
  name: string
  /** In the send (true) or left out by a gate (false). */
  included: boolean
  /** How the send will reach them; null for someone left out. */
  channel: AudienceChannel | 'none' | null
  reason: AudienceReason
  lastVisitAt: string | null
  /** Completed visits. */
  visits: number
  /** The type of their last completed visit (list only, not the export). */
  lastType: string | null
  nextVisitAt: string | null
  practitioner: string | null
  /** The marketing channels they accepted. */
  marketing: string[]
  // Export only.
  phone?: string | null
  email?: string | null
  tags?: string[]
  balanceCents?: number | null
}

export type AudienceCounts = Record<AudienceTab, number>

export interface AudiencePatientsResponse {
  counts: AudienceCounts
  /** Rows the current tab and search leave, before paging. */
  total: number
  page: number
  pageSize: number
  /** In the audience but outside what the caller's own patient scope shows. */
  hidden: number
  rows: AudiencePatientRow[]
}

/** The channels a flow can send by, in the order a patient is tried on them. */
export function asAudienceChannels(value: unknown): AudienceChannel[] {
  const list = Array.isArray(value) ? value : []
  const out = list.filter((c): c is AudienceChannel => c === 'whatsapp' || c === 'email')
  const unique = [...new Set(out)]
  return unique.length ? unique : Array.of<AudienceChannel>('whatsapp', 'email')
}

/**
 * The channel a send will reach someone by: the first of the flow's channels
 * they have the details for -- and, for a marketing send, accepted. 'none'
 * when there is none: they are enrolled, and the message step has nowhere to
 * go ("Sin contacto").
 */
export function reachChannel(
  p: { hasPhone: boolean; hasEmail: boolean; marketing: string[] | null },
  opts: { isMarketing: boolean; channels: AudienceChannel[] },
): AudienceChannel | 'none' {
  for (const ch of opts.channels) {
    if (opts.isMarketing && !(p.marketing ?? []).includes(ch)) continue
    if (ch === 'whatsapp' ? p.hasPhone : p.hasEmail) return ch
  }
  return 'none'
}

/** Lower case, accents off: "Íñigo" is found by "inigo". */
export function audienceFold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

/**
 * Whether a row answers the search box: by name or email, accents and case
 * ignored, or by phone digits (patients.phone_search holds the digits of
 * every number on the record).
 */
export function audienceSearchMatches(q: string, p: { name: string; email: string | null; phoneSearch: string | null }): boolean {
  const needle = audienceFold(q)
  if (!needle) return true
  if (audienceFold(p.name).includes(needle)) return true
  if (p.email && audienceFold(p.email).includes(needle)) return true
  const digits = needle.replace(/\D/g, '')
  return digits.length >= 3 && !!p.phoneSearch && p.phoneSearch.includes(digits)
}

/** Which tab a row belongs to besides `receive` (every included one). */
export function audienceRowInTab(row: Pick<AudiencePatientRow, 'included' | 'channel'>, tab: AudienceTab): boolean {
  if (tab === 'left_out') return !row.included
  if (!row.included) return false
  if (tab === 'receive') return true
  if (tab === 'no_contact') return row.channel === 'none'
  return row.channel === tab
}

/** The channels a flow's message steps send by, in the order they come; both when it has none yet. */
export function flowChannels(steps: readonly { action_type: string }[] | null | undefined): AudienceChannel[] {
  const out: AudienceChannel[] = []
  for (const s of steps ?? []) {
    const ch = s.action_type === 'whatsapp_template' ? 'whatsapp' : s.action_type === 'email' ? 'email' : null
    if (ch && !out.includes(ch)) out.push(ch)
  }
  return asAudienceChannels(out)
}
