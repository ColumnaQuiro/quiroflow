// A visit charged against a bono leaves two rows behind (utils/bonoVisitInvoice
// chargeBonoVisit): the session's own receipt, "Bono X — sesión" at the
// per-session rate, and the package_sessions row that drew the session. The
// Money tab's ledger listed both, the same amount twice for one visit, and
// read as a visit charged twice. It was not: the receipt is the charge, the
// session is the bono being drawn down. This pairs them so the ledger can
// show one row. It changes no data and no figure: the paired row carries the
// receipt's money exactly as the receipt's own row did, and the session row
// it replaces carried none.
//
// Paired by the VISIT, never by the amount: two visits a week apart on the
// same bono have the same amount and are not each other's. And only when
// the receipt is the session's own -- every line on it is that bono's, which
// is the rule return_visit_bono_session uses to find the charge it voids. A
// receipt for the same visit that also sold a product, or one raised before
// the bono existed, stays a row of its own; so does a void one, a refund, an
// imported receipt with no session (PracticeHub / Quirocitas "QC-V…") and a
// session nobody raised a receipt for.
//
// Pure, and imported relatively for the same reason as bonoVisitInvoice.

export interface LedgerPackageSession {
  id: string
  amount_cents: number
  used_at: string
  package_name: string | null
  appointment_id?: string | null
  package_purchase_id?: string | null
  /** The bono's size and counter, for "session 4 of 10". */
  sessions_total?: number | null
  sessions_used?: number | null
  /** Sessions drawn on the same bono after this one, by anyone. */
  sessions_after?: number | null
}

interface PairableInvoice {
  id: string
  status: string
  is_refund: boolean
  total_cents: number
  appointment_id?: string | null
}

/**
 * Receipt id → the session it is the charge for. A receipt and a session are
 * each paired at most once.
 */
export function pairBonoVisits(
  invoices: PairableInvoice[],
  sessions: LedgerPackageSession[],
  lineBonoIds: Record<string, (string | null)[]>,
): Map<string, LedgerPackageSession> {
  const sessionsByVisit = new Map<string, LedgerPackageSession[]>()
  for (const s of sessions) {
    if (!s.appointment_id || !s.package_purchase_id) continue
    const list = sessionsByVisit.get(s.appointment_id) ?? []
    list.push(s)
    sessionsByVisit.set(s.appointment_id, list)
  }
  const pairs = new Map<string, LedgerPackageSession>()
  const taken = new Set<string>()
  for (const inv of invoices) {
    if (!inv.appointment_id || inv.status === 'void' || inv.is_refund || inv.total_cents < 0) continue
    const lines = lineBonoIds[inv.id] ?? []
    if (lines.length === 0) continue
    const session = (sessionsByVisit.get(inv.appointment_id) ?? []).find(
      (s) => !taken.has(s.id) && lines.every((bonoId) => bonoId === s.package_purchase_id),
    )
    if (!session) continue
    taken.add(session.id)
    pairs.set(inv.id, session)
  }
  return pairs
}

/**
 * Which session of its bono this was -- the 4th of 10 -- read from the bono's
 * counter less the sessions drawn after it. Null where the counter and the
 * rows disagree (an imported bono whose counter ran ahead of its rows can put
 * the figure outside 1..total), rather than a number that is plainly wrong.
 */
export function bonoSessionOrdinal(s: LedgerPackageSession): { number: number; total: number; left: number } | null {
  const total = s.sessions_total
  const used = s.sessions_used
  if (total == null || used == null || s.sessions_after == null || total <= 0) return null
  const number = used - s.sessions_after
  if (number < 1 || number > total) return null
  return { number, total, left: total - number }
}
