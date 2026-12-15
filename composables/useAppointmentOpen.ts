// Everything opening a visit reads, as one request: appointment_open
// (20261215091659_appointment_open.sql).
//
// A click on a visit mounts several pieces at once -- the window
// (CalendarCheckoutDialog), the visit (AppointmentPanel and its facts), the
// charge (useVisitCharging), the forms (CheckoutPending) -- and each used to
// read its own facts: ~20 small requests per click, several in series. Each
// piece still asks for what it needs, here; the first to ask starts the
// request and the others, asking within SHARE_MS, are handed the same answer.
//
// A reload is never served from that: anything that re-reads after a write
// (a payment, a check-in, an edit) passes `fresh`, which also drops what was
// kept for the visit, and usually narrows the request to the part that
// changed (`parts`). The window forgets the visit as it closes, so opening it
// again shows what is true now, not what it read a moment ago.
//
// Shared with the staff app (mobile/ auto-imports this directory, through
// useVisitCharging), so no `~/` imports here.

export type AppointmentOpenPart = 'appointment' | 'facts' | 'patient' | 'charging' | 'services' | 'activity' | 'plan'

export interface AppointmentOpenInvoice {
  id: string
  invoice_number: string
  status: string
  total_cents: number
  is_refund: boolean
  created_at: string
  /** Null on a void receipt or a refund: the panel never shows those. */
  lines: { id: string; description: string; quantity: number; price_cents: number; service_id: string | null; package_purchase_id: string | null; list_price_cents: number | null; price_change_reason: string | null }[] | null
  payments: { id: string; amount_cents: number; method: string; paid_at: string }[] | null
  pending_third_party: number | null
}

/** What appointment_open returns. A part that was not asked for is null. */
export interface AppointmentOpenData {
  appointment: { starts_at: string; checked_in_at: string | null; visit_mode: string | null; stage: string | null; room_name: string | null } | null
  facts: {
    visits: number
    next_visit_at: string | null
    unpaid: { id: string; total_cents: number; created_at: string; appointments: { starts_at: string; appointment_types: { name: string } | null } | null }[]
    reschedules: { from_starts_at: string; to_starts_at: string; created_at: string }[]
  } | null
  /** Sent with 'facts' too, which needs the number; pending_docs only with 'patient'. */
  patient: {
    phone: { country_code: string; number: string } | null
    is_minor: boolean | null
    whatsapp_unreachable_since: string | null
    pending_docs: { id: string; title: string; language: string | null; public_token: string; created_at: string; fields: unknown }[] | null
  } | null
  charging: { package_session: { amount_cents: number; package_purchases: { package_name: string } | null } | null; invoices: AppointmentOpenInvoice[] } | null
  services: { id: string; name: string; price_cents: number }[] | null
  activity: { summary: string; created_at: string; actor: string | null; team_members: { full_name: string } | null }[] | null
  plan: { care_plan: Record<string, unknown> | null; visit_number: number; future: unknown[] } | null
}

// Long enough for every piece of one click to mount and ask -- the charge asks
// only after the payment methods are in, ~0.6 s after the click -- and short
// enough that a piece mounted later (a tab opened, the quick charge drawn
// again) reads for itself. A piece that asks after it only costs a request.
const SHARE_MS = 3000

interface Kept {
  at: number
  parts: AppointmentOpenPart[] | null
  promise: Promise<AppointmentOpenData | null>
}
const kept = new Map<string, Kept[]>()

function covers(entry: Kept, parts: AppointmentOpenPart[] | undefined) {
  if (entry.parts === null) return true
  return !!parts && parts.every((p) => entry.parts!.includes(p))
}

/** Drops what was kept for a visit, so the next ask reads it again. */
export function forgetAppointmentOpen(appointmentId: string) {
  kept.delete(appointmentId)
}

export function useAppointmentOpen() {
  const supabase = useSupabaseClient()

  /**
   * The visit's facts. `parts` narrows the request (all of them when absent);
   * `fresh` reads again rather than share an answer already on its way.
   * Throws when the read fails, as a refused request would have.
   */
  function load(appointmentId: string, opts: { parts?: AppointmentOpenPart[]; fresh?: boolean } = {}): Promise<AppointmentOpenData | null> {
    const now = Date.now()
    if (opts.fresh) forgetAppointmentOpen(appointmentId)
    else {
      const hit = (kept.get(appointmentId) ?? []).find((e) => now - e.at < SHARE_MS && covers(e, opts.parts))
      if (hit) return hit.promise
    }
    const promise = (async () => {
      const { data, error } = await supabase.rpc('appointment_open' as never, { p_appointment_id: appointmentId, p_parts: opts.parts ?? null } as never)
      if (error) throw error
      return (data ?? null) as unknown as AppointmentOpenData | null
    })()
    const entry: Kept = { at: now, parts: opts.parts ?? null, promise }
    kept.set(appointmentId, [...(kept.get(appointmentId) ?? []).filter((e) => now - e.at < SHARE_MS), entry])
    // A failed read is not kept: the next piece to ask tries again.
    promise.catch(() => {
      const list = kept.get(appointmentId)
      if (list) kept.set(appointmentId, list.filter((e) => e !== entry))
    })
    return promise
  }

  return { load, forget: forgetAppointmentOpen }
}
