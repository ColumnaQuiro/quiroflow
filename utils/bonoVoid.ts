// Deleting ("voiding") a bono that money or sessions hang off.
//
// payments.package_purchase_id and package_sessions.package_purchase_id are
// both `on delete set null`, so a bare delete left the bono's money behind as
// credit and its sessions covering visits for no bono at all. The database
// side is void_bono (20261201085241_void_bono.sql), which applies the choice in
// one transaction; this decides what may be chosen, what is chosen by default,
// and turns the choice into that function's arguments.
//
// A bono imported from PracticeHub has used sessions on its counter and no
// session rows behind them ("imported sessions"). They count like any other:
// "Count on another bono" carries them to the other bono's counter
// (20261216063014_void_bono_carries_imported_sessions.sql).

export type BonoVoidPayments = 'move' | 'keep' | 'delete'
export type BonoVoidSessions = 'move' | 'drop'

export interface BonoVoidCandidate {
  id: string
  package_name: string
  sessions_used: number
  sessions_total: number
  is_closed?: boolean
  ownerName?: string
}

export interface BonoVoidLinked {
  payments: { amount_cents: number; invoice_id: string | null }[]
  sessionCount: number
  // Used sessions on the bono's counter with no row behind them.
  importedSessions?: number
}

export interface BonoVoidPermissions {
  // payments_allocate: moving or unlinking a payment is writing one.
  canChangePayments: boolean
  // financials_edit_all + payments_allocate, as Delete payment in the ledger.
  canDeletePayments: boolean
}

export interface BonoVoidPlan {
  paymentCount: number
  paymentCents: number
  // Session rows (sessions drawn on a visit).
  sessionCount: number
  // Imported sessions: on the counter, no visit behind them.
  importedSessions: number
  // Both: what a target bono needs room for.
  sessionTotal: number
  paymentOptions: BonoVoidPayments[]
  sessionOptions: BonoVoidSessions[]
  paymentTargets: BonoVoidCandidate[]
  sessionTargets: BonoVoidCandidate[]
  // Set when the bono cannot be voided by this person at all: it has money on
  // it and they may not touch payments.
  blocked: 'payments' | null
}

export interface BonoVoidChoice {
  payments: BonoVoidPayments | null
  paymentsTo: string | null
  sessions: BonoVoidSessions | null
  sessionsTo: string | null
}

export interface BonoVoidArgs {
  p_package_purchase_id: string
  p_payments: BonoVoidPayments | null
  p_payments_to: string | null
  p_sessions: BonoVoidSessions | null
  p_sessions_to: string | null
}

function sessionsLeft(b: BonoVoidCandidate) {
  return Math.max(b.sessions_total - b.sessions_used, 0)
}

export function planBonoVoid(bonoId: string, linked: BonoVoidLinked, candidates: BonoVoidCandidate[], perms: BonoVoidPermissions): BonoVoidPlan {
  const seen = new Set<string>([bonoId])
  const open: BonoVoidCandidate[] = []
  for (const c of candidates) {
    if (seen.has(c.id) || c.is_closed) continue
    seen.add(c.id)
    open.push(c)
  }

  const paymentCount = linked.payments.length
  const paymentCents = linked.payments.reduce((sum, p) => sum + p.amount_cents, 0)
  const sessionCount = Math.max(linked.sessionCount, 0)
  const importedSessions = Math.max(linked.importedSessions ?? 0, 0)
  const sessionTotal = sessionCount + importedSessions
  // Room for every session at once: the function moves them together.
  const sessionTargets = sessionTotal > 0 ? open.filter((c) => sessionsLeft(c) >= sessionTotal) : []

  const paymentOptions: BonoVoidPayments[] = []
  let blocked: BonoVoidPlan['blocked'] = null
  if (paymentCount > 0) {
    if (!perms.canChangePayments) {
      blocked = 'payments'
    } else {
      if (open.length > 0) paymentOptions.push('move')
      paymentOptions.push('keep')
      // A payment also against a receipt is that receipt's to remove.
      if (perms.canDeletePayments && linked.payments.every((p) => p.invoice_id === null)) paymentOptions.push('delete')
    }
  }

  const sessionOptions: BonoVoidSessions[] = []
  if (sessionTotal > 0) {
    if (sessionTargets.length > 0) sessionOptions.push('move')
    sessionOptions.push('drop')
  }

  return {
    paymentCount,
    paymentCents,
    sessionCount,
    importedSessions,
    sessionTotal,
    paymentOptions,
    sessionOptions,
    paymentTargets: paymentCount > 0 ? open : [],
    sessionTargets,
    blocked,
  }
}

// Moving is the default wherever there is somewhere to move to: the case this
// exists for is a bono sold by mistake and replaced, and both its money and
// its sessions belong on the replacement.
export function defaultBonoVoidChoice(plan: BonoVoidPlan): BonoVoidChoice {
  const payments = plan.paymentOptions.length ? (plan.paymentOptions.includes('move') ? 'move' : 'keep') : null
  const sessions = plan.sessionOptions.length ? (plan.sessionOptions.includes('move') ? 'move' : 'drop') : null
  return {
    payments,
    paymentsTo: payments === 'move' ? plan.paymentTargets[0]!.id : null,
    sessions,
    sessionsTo: sessions === 'move' ? plan.sessionTargets[0]!.id : null,
  }
}

// The function's arguments, or why the choice is not complete yet.
export function bonoVoidArgs(bonoId: string, plan: BonoVoidPlan, choice: BonoVoidChoice): { ok: true; args: BonoVoidArgs } | { ok: false; reason: 'blocked' | 'payments' | 'sessions' } {
  if (plan.blocked) return { ok: false, reason: 'blocked' }

  let payments: BonoVoidPayments | null = null
  let paymentsTo: string | null = null
  if (plan.paymentCount > 0) {
    if (!choice.payments || !plan.paymentOptions.includes(choice.payments)) return { ok: false, reason: 'payments' }
    payments = choice.payments
    if (payments === 'move') {
      if (!plan.paymentTargets.some((b) => b.id === choice.paymentsTo)) return { ok: false, reason: 'payments' }
      paymentsTo = choice.paymentsTo
    }
  }

  let sessions: BonoVoidSessions | null = null
  let sessionsTo: string | null = null
  if (plan.sessionTotal > 0) {
    if (!choice.sessions || !plan.sessionOptions.includes(choice.sessions)) return { ok: false, reason: 'sessions' }
    sessions = choice.sessions
    if (sessions === 'move') {
      if (!plan.sessionTargets.some((b) => b.id === choice.sessionsTo)) return { ok: false, reason: 'sessions' }
      sessionsTo = choice.sessionsTo
    }
  }

  return {
    ok: true,
    args: { p_package_purchase_id: bonoId, p_payments: payments, p_payments_to: paymentsTo, p_sessions: sessions, p_sessions_to: sessionsTo },
  }
}

// What void_bono's refusal means, by the hint it raises with. Anything else
// is shown as the database said it.
export function bonoVoidRefusal(hint: string | null | undefined): [string, string] | null {
  switch (hint) {
    case 'has_autopay':
      return ['This bono has autopay running. Cancel the autopay first.', 'Este bono tiene un pago automático activo. Cancélalo primero.']
    case 'payments_choice':
    case 'sessions_choice':
      return ['Something was paid or used on this bono since this opened. Close it and try again.', 'Se ha pagado o usado algo de este bono mientras tanto. Cierra y vuelve a intentarlo.']
    case 'payments_target':
    case 'sessions_target':
      return ['Choose another bono of this patient or their family.', 'Elige otro bono de este paciente o de su familia.']
    case 'target_closed':
      return ['That bono is closed. Choose another one.', 'Ese bono está cerrado. Elige otro.']
    case 'target_full':
      return ['That bono does not have enough sessions left.', 'A ese bono no le quedan sesiones suficientes.']
    case 'payment_on_invoice':
      return ['A payment on this bono is also against a receipt. Keep it or move it instead.', 'Un pago de este bono está también en un recibo. Consérvalo o muévelo.']
    case 'processor':
      return ['A payment on this bono was charged by card online or by direct debit, so it did happen. Keep it or move it instead.', 'Un pago de este bono se cobró por internet o por domiciliación, así que sí se hizo. Consérvalo o muévelo.']
    case 'refunded':
      return ['Part of a payment on this bono has already been returned. Keep it or move it instead.', 'Ya se ha devuelto una parte de un pago de este bono. Consérvalo o muévelo.']
    case 'packages':
      return ['Your role does not allow deleting bonos.', 'Tu rol no permite eliminar bonos.']
    case 'payments':
    case 'payments_delete':
      return ['Your role does not allow changing these payments.', 'Tu rol no permite cambiar estos pagos.']
    case 'sessions':
      return ['Your role does not allow changing bono sessions.', 'Tu rol no permite cambiar sesiones de bonos.']
    case 'patient':
      return ['You do not have access to every patient on this bono.', 'No tienes acceso a todos los pacientes de este bono.']
    case 'two_factor':
      return ['Enter your two-factor code first.', 'Introduce primero tu código de doble factor.']
    default:
      return null
  }
}
