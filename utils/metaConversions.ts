// Telling Meta what became of the leads its ads brought: the Conversions API,
// as a CRM uses it. A lead ad's campaign can only learn which people turn
// into patients if somebody reports back; an agency's GoHighLevel did that on
// every lead, and a clinic moving to QuiroFlow would otherwise lose it and
// watch its ads optimise for form-fillers instead of visits.
//
// Pure: the server reads the leads and hashes (server/utils/metaConversions.ts),
// this decides what each event says. No `~` imports: the app auto-imports
// this directory too.

/** The stages worth an event, and what Meta is told each one is called. */
export const CAPI_STAGE_EVENTS: Record<string, string> = {
  new: 'Lead',
  contacted: 'Contacted',
  qualified: 'Qualified',
  booked: 'Schedule',
  showed: 'Showed',
  converted: 'Converted',
}

/** Meta drops events older than seven days; a stalled sender skips past them rather than retrying for ever. */
export const CAPI_MAX_AGE_MS = 6 * 24 * 60 * 60 * 1000

/** At most this many events in one request (Meta's own limit is 1,000). */
export const CAPI_BATCH = 500

export interface CapiLead {
  id: string
  full_name: string | null
  email: string | null
  phone: string | null
  external_id: string | null
  external_source: string | null
}

export interface CapiEvent {
  event_name: string
  event_time: number
  event_id: string
  action_source: 'system_generated'
  user_data: Record<string, string | string[]>
  custom_data: { event_source: 'crm'; lead_event_source: 'QuiroFlow' }
}

/** Lower case, trimmed: how Meta wants an email before hashing. */
export function normalEmail(email: string | null | undefined): string | null {
  const e = (email ?? '').trim().toLowerCase()
  return e.includes('@') ? e : null
}

/** Digits only, with the country code: "+34 622 21 09 99" is 34622210999. A bare Spanish number gets 34. */
export function normalPhone(phone: string | null | undefined): string | null {
  const raw = (phone ?? '').trim()
  let digits = raw.replace(/\D/g, '')
  if (raw.startsWith('00')) digits = digits.slice(2)
  if (!raw.startsWith('+') && !raw.startsWith('00') && digits.length === 9) digits = `34${digits}`
  return digits.length >= 8 ? digits : null
}

/** First and last name, lower case: "Ana María López" is ana / maría lópez. */
export function nameParts(fullName: string | null | undefined): { fn: string | null; ln: string | null } {
  const words = (fullName ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  return { fn: words[0] ?? null, ln: words.length > 1 ? words.slice(1).join(' ') : null }
}

/**
 * One event for one lead at one stage. `hash` is SHA-256 hex, passed in so
 * this stays free of node:crypto. The event id makes a resend of the same
 * stage a duplicate Meta discards, not a second conversion.
 */
export function capiEvent(lead: CapiLead, stage: string, at: string, hash: (value: string) => string): CapiEvent | null {
  const eventName = CAPI_STAGE_EVENTS[stage]
  if (!eventName) return null
  const userData: Record<string, string | string[]> = {}
  const email = normalEmail(lead.email)
  const phone = normalPhone(lead.phone)
  const { fn, ln } = nameParts(lead.full_name)
  if (email) userData.em = [hash(email)]
  if (phone) userData.ph = [hash(phone)]
  if (fn) userData.fn = [hash(fn)]
  if (ln) userData.ln = [hash(ln)]
  // The lead ad's own id: what lets Meta tie a stage to the ad that brought
  // the person in, with nothing to match on. Never hashed.
  if (lead.external_source === 'facebook' && lead.external_id) userData.lead_id = lead.external_id
  // Nothing to match the person on: Meta would refuse the whole batch.
  if (Object.keys(userData).length === 0) return null
  return {
    event_name: eventName,
    event_time: Math.floor(new Date(at).getTime() / 1000),
    event_id: `${lead.id}:${stage}`,
    action_source: 'system_generated',
    user_data: userData,
    custom_data: { event_source: 'crm', lead_event_source: 'QuiroFlow' },
  }
}

export interface CapiState {
  /** Everything up to here has been sent. */
  cursor: string
  lastSentAt?: string | null
  lastCount?: number
  lastError?: string | null
}

export function parseCapiState(raw: string | null | undefined, now: Date = new Date()): CapiState {
  try {
    const s = JSON.parse(raw ?? '') as Partial<CapiState>
    if (s && typeof s.cursor === 'string' && Number.isFinite(new Date(s.cursor).getTime())) return s as CapiState
  } catch {
    // Missing or unreadable: start from now, never from the beginning of time.
  }
  return { cursor: now.toISOString() }
}

/** Where to read from: the cursor, or six days back when it is older than Meta still accepts. */
export function capiReadFrom(state: CapiState, now: Date = new Date()): string {
  const oldest = now.getTime() - CAPI_MAX_AGE_MS
  return new Date(Math.max(new Date(state.cursor).getTime(), oldest)).toISOString()
}
