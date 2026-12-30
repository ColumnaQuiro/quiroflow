import { computePay, payFactsByMember, payPlanIsEmpty, withholding, type PayFacts, type PayLine, type PayPlan } from './payPlan'
import { splitSessions, type SessionBucket, type SessionPart } from './sessionBrackets'

// One month of a clinic that works with collaborators, worked out from its
// rows: every visit and payment as a line with who keeps what, each person's
// commission, the bono reserve, and what the owner can take out.
//
// Two different figures run through it and must not be mixed:
//
//   cobrado     money that came in this month (utils/paymentReceipts)
//   actividad   what the visits done this month were worth (utils/visitValue)
//
// A bono is cobrado when it is sold and actividad session by session, as each
// one is done; the difference waits in the reserve. Commissions are paid on
// the actividad, so selling a bono pays nothing and each session pays its
// share. Reached by the server (server/utils/collabMonth.ts), the web and the
// app: relative imports only.

/** The ways of paying that leave a proof behind: cash does not, and a card taken through QuiroFlow has its own. */
export const RECEIPT_METHODS: readonly string[] = ['bizum', 'card', 'transfer']

export interface MonthVisit {
  id: string
  at: string
  practitionerId: string | null
  patientId: string | null
  typeName: string | null
  /** What it was worth; undefined when it has no value. */
  valueCents?: number
  /** Their own patient, approved, with the practitioner who saw them. */
  own: boolean
  /** The bono it used, when it used one. */
  bonoName: string | null
}
export interface MonthPayment {
  id: string
  at: string
  cents: number
  method: string
  practitionerId: string | null
  patientId: string | null
  /** The visit it pays, if any. */
  appointmentId: string | null
  typeName: string | null
  bonoName: string | null
  onAccount: boolean
  own: boolean
  /** Bizum, card or transfer taken by hand. */
  needsReceipt: boolean
  hasReceipt: boolean
}
export interface MonthPurchase {
  id: string
  name: string
  patientId: string
  priceCents: number
  purchasedAt: string
  sessionsTotal: number
  sessionsUsed: number
  closed: boolean
  /** What has been paid of it to date: its price less what is owed and less any part written off. */
  paidCents: number
  /** Its payments by date, to know what was paid at another moment. */
  payments: { at: string; cents: number }[]
}
export interface MonthSessionUse { purchaseId: string | null; usedAt: string; cents: number }

export interface CollabLine {
  id: string
  at: string
  practitionerId: string | null
  patientId: string | null
  /** What it was: a visit, and/or a bono sold, or money for something else. */
  visit: string | null
  sessionOf: string | null
  saleOf: string[]
  other: 'on_account' | 'payment' | null
  own: boolean
  methods: string[]
  collectedCents: number
  activityCents: number
  reserveCents: number
  commissionCents: number
  parts: SessionPart[]
  clinicCents: number
  paymentIds: string[]
  /** Payments with no proof yet. */
  missing: { paymentId: string; cents: number; method: string }[]
  receipts: string[]
}
export interface CollabPerson {
  id: string | null
  hasPlan: boolean
  employee: boolean
  visits: number
  firstVisits: { count: number; cents: number }
  otherVisits: { count: number; cents: number }
  bonoVisits: { count: number; cents: number }
  activityCents: number
  collectedCents: number
  byMethod: Record<string, number>
  buckets: SessionBucket[]
  /** What the plan pays besides the sessions: a fixed amount, per visit... */
  otherPay: PayLine[]
  commissionCents: number
  irpfPct: number
  irpfCents: number
  payableCents: number
  clinicCents: number
}
export interface ReserveBono {
  name: string
  priceCents: number
  patients: number
  sessions: number
  valueCents: number
}
export interface CollabReserve {
  startCents: number
  startSessions: number
  /** Money taken for bonos in the month, whenever they were sold. */
  soldCents: number
  sold: { name: string; count: number }[]
  doneCents: number
  doneSessions: number
  /** What the balance moved for no reason above: a bono closed, expired or edited. By bono. */
  offCents: number
  off: { name: string; cents: number }[]
  endCents: number
  endSessions: number
  endPatients: number
  bonos: ReserveBono[]
  /** Who is owed them, bono by bono. */
  pending: { patientId: string; name: string; sessions: number; cents: number }[]
}
export interface CollabMonth {
  month: string
  lines: CollabLine[]
  people: CollabPerson[]
  reserve: CollabReserve
  provisionPct: number
  /** For utils/payPlan's readers of a closed month (composables/usePayMonth). */
  plans: Record<string, PayPlan>
  facts: Record<string, PayFacts>
  unattributedCents: number
}

export interface CollabMonthInput {
  month: string
  /** The month's bounds, ISO. */
  from: string
  to: string
  /** An instant's date at the clinic, YYYY-MM-DD. */
  dayOf: (iso: string) => string
  visits: MonthVisit[]
  /** Money in, already without credit, write-offs and voided charges. */
  payments: MonthPayment[]
  seenBefore: Set<string>
  sales: { cents: number; soldBy: string | null }[]
  plans: Map<string, PayPlan>
  employees: Set<string>
  members: string[]
  purchases: MonthPurchase[]
  /** Bono sessions used since the month began, later months included. */
  sessionUses: MonthSessionUse[]
  /** The balance the month before was closed with. */
  previousReserve: { cents: number; sessions: number } | null
  provisionPct: number
}

const sum = <T>(list: T[], of: (x: T) => number) => list.reduce((s, x) => s + of(x), 0)

export function buildCollabMonth(input: CollabMonthInput): CollabMonth {
  const visits = [...input.visits].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
  const facts = payFactsByMember({
    payments: input.payments.map((p) => ({ cents: p.cents, practitionerId: p.practitionerId })),
    visits,
    seenBefore: input.seenBefore,
    sales: input.sales,
  })

  // -- Lines ----------------------------------------------------------------
  const line = (over: Partial<CollabLine> & Pick<CollabLine, 'id' | 'at' | 'practitionerId' | 'patientId'>): CollabLine => ({
    visit: null, sessionOf: null, saleOf: [], other: null, own: false, methods: [], collectedCents: 0, activityCents: 0, reserveCents: 0,
    commissionCents: 0, parts: [], clinicCents: 0, paymentIds: [], missing: [], receipts: [], ...over,
  })
  const byVisit = new Map<string, CollabLine>()
  for (const v of visits) {
    byVisit.set(v.id, line({ id: v.id, at: v.at, practitionerId: v.practitionerId, patientId: v.patientId, visit: v.typeName ?? '', sessionOf: v.bonoName, own: v.own, activityCents: v.valueCents ?? 0 }))
  }
  const take = (l: CollabLine, p: MonthPayment) => {
    l.collectedCents += p.cents
    l.paymentIds.push(p.id)
    if (!l.methods.includes(p.method)) l.methods.push(p.method)
    if (p.hasReceipt) l.receipts.push(p.id)
    else if (p.needsReceipt) l.missing.push({ paymentId: p.id, cents: p.cents, method: p.method })
    if (p.bonoName) {
      l.reserveCents += p.cents
      if (!l.saleOf.includes(p.bonoName)) l.saleOf.push(p.bonoName)
    }
  }
  const loose: CollabLine[] = []
  const paidHere = input.payments.filter((p) => !p.bonoName)
  for (const p of paidHere) {
    const at = p.appointmentId ? byVisit.get(p.appointmentId) : undefined
    if (at) take(at, p)
    else {
      const l = line({ id: p.id, at: p.at, practitionerId: p.practitionerId, patientId: p.patientId, visit: p.typeName, other: p.onAccount ? 'on_account' : 'payment', own: p.own })
      take(l, p)
      loose.push(l)
    }
  }
  for (const p of input.payments.filter((x) => x.bonoName)) {
    // A bono sold in the same payment as the visit reads as one line: same
    // patient, same day, paid the same way.
    const together = [...byVisit.values()].find((l) => l.patientId === p.patientId && l.collectedCents > 0 && !l.sessionOf && l.methods.includes(p.method) && input.dayOf(l.at) === input.dayOf(p.at) && l.practitionerId === (p.practitionerId ?? l.practitionerId))
    if (together) take(together, p)
    else {
      const l = line({ id: p.id, at: p.at, practitionerId: p.practitionerId, patientId: p.patientId, own: p.own })
      take(l, p)
      loose.push(l)
    }
  }

  // -- Who keeps what, visit by visit -----------------------------------------
  const splits = new Map<string, ReturnType<typeof splitSessions>>()
  for (const [id, f] of facts) {
    const plan = input.plans.get(id)
    if (!plan) continue
    const split = splitSessions(plan, f.sessions ?? [])
    splits.set(id, split)
    f.sessions?.forEach((s, i) => {
      const l = s.id ? byVisit.get(s.id) : undefined
      if (!l) return
      l.commissionCents = split.lines[i]!.commissionCents
      l.parts = split.lines[i]!.parts
    })
  }
  const lines = [...byVisit.values(), ...loose].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
  for (const l of lines) l.clinicCents = l.activityCents - l.commissionCents

  // -- People -------------------------------------------------------------------
  const firstSeen = new Set<string>()
  const kindOf = new Map<string, 'first' | 'bono' | 'other'>()
  for (const v of visits) {
    const first = !!v.patientId && !input.seenBefore.has(v.patientId) && !firstSeen.has(v.patientId)
    if (first) firstSeen.add(v.patientId!)
    kindOf.set(v.id, v.bonoName ? 'bono' : first ? 'first' : 'other')
  }
  const ids: (string | null)[] = [...input.members]
  for (const l of lines) if (!ids.includes(l.practitionerId)) ids.push(l.practitionerId)
  for (const id of input.plans.keys()) if (!ids.includes(id)) ids.push(id)
  const people = ids.map((id): CollabPerson => {
    const mine = lines.filter((l) => l.practitionerId === id)
    const plan = id ? input.plans.get(id) ?? null : null
    const pay = plan && id ? computePay(plan, facts.get(id) ?? { paymentsCents: 0, visits: 0, sessionValueCents: 0, newPatients: 0, salesCents: 0 }) : null
    const activityCents = sum(mine, (l) => l.activityCents)
    const commissionCents = pay?.totalCents ?? 0
    const held = withholding(plan, commissionCents)
    const kind = (k: string) => {
      const those = mine.filter((l) => kindOf.get(l.id) === k)
      return { count: those.length, cents: sum(those, (l) => l.activityCents) }
    }
    const byMethod: Record<string, number> = {}
    for (const p of input.payments) if (p.practitionerId === id) byMethod[p.method] = (byMethod[p.method] ?? 0) + p.cents
    return {
      id,
      hasPlan: !!plan && !payPlanIsEmpty(plan),
      employee: !!id && input.employees.has(id),
      visits: mine.filter((l) => kindOf.has(l.id)).length,
      firstVisits: kind('first'),
      otherVisits: kind('other'),
      bonoVisits: kind('bono'),
      activityCents,
      collectedCents: Object.values(byMethod).reduce((s, c) => s + c, 0),
      byMethod,
      buckets: (id && splits.get(id)?.buckets) || [],
      otherPay: pay?.lines.filter((l) => l.key !== 'sessions') ?? [],
      commissionCents,
      ...held,
      clinicCents: activityCents - commissionCents,
    }
  })

  return {
    month: input.month,
    lines,
    people: people.filter((p) => p.hasPlan || p.visits || p.collectedCents),
    reserve: buildReserve(input),
    provisionPct: input.provisionPct,
    plans: Object.fromEntries(input.plans),
    facts: Object.fromEntries(facts),
    unattributedCents: sum(input.payments.filter((p) => !p.practitionerId), (p) => p.cents),
  }
}

/**
 * The bonos paid and not done yet. Worked out backwards from what each bono
 * has left today and the sessions used since, because a bono brought from
 * another system arrives half used with no rows for the sessions before.
 *
 * Only money that came in is in it: a bono nobody has paid yet is worth
 * nothing here, and one paid in part is worth what was paid less the sessions
 * already done. Until 30 Dec 2026 every bono counted at its full price, so
 * the clinic was told to put aside money it had not been given.
 */
export function buildReserve(input: Pick<CollabMonthInput, 'from' | 'to' | 'purchases' | 'sessionUses' | 'previousReserve'>): CollabReserve {
  const uses = new Map<string, MonthSessionUse[]>()
  for (const u of input.sessionUses) if (u.purchaseId) uses.set(u.purchaseId, [...(uses.get(u.purchaseId) ?? []), u])
  const rows = input.purchases
    .filter((p) => p.sessionsTotal > 0 && p.priceCents > 0 && p.purchasedAt < input.to)
    .map((p) => {
      const unit = p.priceCents / p.sessionsTotal
      const since = (uses.get(p.id) ?? []).filter((u) => u.usedAt >= input.from)
      const after = since.filter((u) => u.usedAt >= input.to)
      const inMonth = since.filter((u) => u.usedAt < input.to)
      const left = Math.max(0, (p.closed ? 0 : p.sessionsTotal - p.sessionsUsed) + after.length)
      const sold = p.purchasedAt >= input.from
      const startSessions = sold ? 0 : left + inMonth.length
      const paidBy = (at: string) => Math.min(p.priceCents, Math.max(0, p.paidCents - sum(p.payments.filter((x) => x.at >= at), (x) => x.cents)))
      const paidEnd = paidBy(input.to)
      const paidStart = sold ? 0 : paidBy(input.from)
      const usedEnd = (p.sessionsUsed - after.length) * unit
      const usedStart = sold ? 0 : usedEnd - inMonth.length * unit
      // Never more than its sessions left are worth: that is all it can owe.
      const worth = (paid: number, used: number, sessions: number) => Math.round(Math.min(Math.max(0, paid - used), sessions * unit))
      const endCents = worth(paidEnd, usedEnd, left)
      const startCents = worth(paidStart, usedStart, startSessions)
      const inCents = paidEnd - paidStart
      // Sessions done, as far as they had been paid: what a session done
      // before its bono is paid takes out, it takes when the money comes in.
      const atUnit = Math.min(paidEnd, usedEnd) - Math.min(paidStart, usedStart)
      const whole = Math.abs(atUnit - inMonth.length * unit) < 1
      const doneCents = whole ? sum(inMonth, (u) => u.cents) : Math.round(atUnit)
      // Rounding a session's share is not a difference worth a word.
      const gap = endCents - (startCents + inCents - doneCents)
      const off = Math.abs(gap) <= p.sessionsTotal ? 0 : gap
      return { p, left, sold, inMonth, inCents, doneCents, endCents, startSessions, startCents: startCents + (off ? 0 : gap), off }
    })
  const sold = new Map<string, number>()
  for (const r of rows) if (r.sold) sold.set(r.p.name, (sold.get(r.p.name) ?? 0) + 1)
  const off = new Map<string, number>()
  for (const r of rows) if (r.off) off.set(r.p.name, (off.get(r.p.name) ?? 0) + r.off)

  const groups = new Map<string, ReserveBono & { who: Set<string> }>()
  for (const r of rows) {
    if (!r.left) continue
    const key = `${r.p.name}|${r.p.priceCents}|${r.p.sessionsTotal}`
    const g = groups.get(key) ?? { name: r.p.name, priceCents: r.p.priceCents, patients: 0, sessions: 0, valueCents: 0, who: new Set<string>() }
    g.who.add(r.p.patientId)
    g.patients = g.who.size
    g.sessions += r.left
    g.valueCents += r.endCents
    groups.set(key, g)
  }
  const soldCents = sum(rows, (r) => r.inCents)
  const doneCents = sum(rows, (r) => r.doneCents)
  const endCents = sum(rows, (r) => r.endCents)
  const startCents = input.previousReserve?.cents ?? sum(rows, (r) => r.startCents)
  const offCents = endCents - (startCents + soldCents - doneCents)
  return {
    startCents,
    startSessions: input.previousReserve?.sessions ?? sum(rows, (r) => r.startSessions),
    soldCents,
    sold: [...sold].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    doneCents,
    doneSessions: sum(rows, (r) => r.inMonth.length),
    offCents,
    off: [...off].map(([name, cents]) => ({ name, cents })).sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents)),
    endCents,
    endSessions: sum(rows, (r) => r.left),
    endPatients: new Set(rows.filter((r) => r.left).map((r) => r.p.patientId)).size,
    bonos: [...groups.values()].map(({ who: _who, ...g }) => g).sort((a, b) => b.valueCents - a.valueCents),
    pending: rows.filter((r) => r.left).map((r) => ({ patientId: r.p.patientId, name: r.p.name, sessions: r.left, cents: r.endCents })),
  }
}

export interface MonthResult {
  activityCents: number
  commissionCents: number
  beforeCostsCents: number
  fixedCostsCents: number
  profitCents: number
  provisionPct: number
  provisionCents: number
  withdrawableCents: number
  collectedCents: number
  withholdingCents: number
  payableCents: number
  /** Paid for bonos less sessions done. */
  reserveMoveCents: number
  setAsideCents: number
}

/** What the owner can take out, and what to move apart first. */
export function monthResult(m: Pick<CollabMonth, 'people' | 'reserve' | 'provisionPct'>, fixedCostsCents: number | null): MonthResult {
  const activityCents = sum(m.people, (p) => p.activityCents)
  const commissionCents = sum(m.people, (p) => p.commissionCents)
  const beforeCostsCents = activityCents - commissionCents
  const fixed = fixedCostsCents ?? 0
  const profitCents = beforeCostsCents - fixed
  const provisionCents = profitCents > 0 ? Math.round((profitCents * m.provisionPct) / 100) : 0
  const withholdingCents = sum(m.people, (p) => p.irpfCents)
  const reserveMoveCents = m.reserve.endCents - m.reserve.startCents
  return {
    activityCents,
    commissionCents,
    beforeCostsCents,
    fixedCostsCents: fixed,
    profitCents,
    provisionPct: m.provisionPct,
    provisionCents,
    withdrawableCents: profitCents - provisionCents,
    collectedCents: sum(m.people, (p) => p.collectedCents),
    withholdingCents,
    payableCents: sum(m.people, (p) => p.payableCents),
    reserveMoveCents,
    setAsideCents: reserveMoveCents + withholdingCents + provisionCents,
  }
}

/** Who gets an invoice draft when the month closes: paid by a plan, and not on the payroll. */
export const invoicesTheClinic = (p: CollabPerson) => p.hasPlan && !p.employee && p.commissionCents > 0

type T = (en: string, es: string) => string

/** "Centro, hasta 4.000 €": a bracket, as Comisiones lists it. */
export function bucketLabel(b: SessionBucket, separateOwn: boolean, t: T, euros: (cents: number) => string): string {
  if (b.scope === 'all') return t(`Above ${euros(b.fromCents)} in total`, `Lo que pasa de ${euros(b.fromCents)} en total`)
  const who = b.scope === 'own' ? t('Own', 'Propios') : separateOwn ? t('Clinic', 'Centro') : t('Sessions', 'Sesiones')
  if (b.fromCents > 0) return t(`${who}, from ${euros(b.fromCents)}`, `${who}, de ${euros(b.fromCents)} en adelante`)
  return b.toCents ? t(`${who}, up to ${euros(b.toCents)}`, `${who}, hasta ${euros(b.toCents)}`) : who
}

const ORDINALS: [string, string][] = [['first', 'primer'], ['second', 'segundo'], ['third', 'tercer'], ['fourth', 'cuarto'], ['fifth', 'quinto']]

/** The same bracket, as the invoice says it: "Pacientes del centro, primer tramo". */
export function bucketConcept(b: SessionBucket, separateOwn: boolean, t: T, euros: (cents: number) => string): string {
  if (b.scope === 'all') return t(`Extra above ${euros(b.fromCents)}`, `Extra sobre ${euros(b.fromCents)}`)
  const who = b.scope === 'own' ? t('Own patients', 'Pacientes propios') : separateOwn ? t('Clinic patients', 'Pacientes del centro') : t('Sessions performed', 'Sesiones realizadas')
  if (!b.toCents && !b.index) return who
  const nth = ORDINALS[b.index]
  return nth ? t(`${who}, ${nth[0]} bracket`, `${who}, ${nth[1]} tramo`) : `${who}, ${b.index + 1}`
}

/** "Primera visita y Bono A", "Sesión de Bono B", "Venta de Bono B". */
export function lineConcept(l: Pick<CollabLine, 'visit' | 'sessionOf' | 'saleOf' | 'other'>, t: T): string {
  if (l.sessionOf) return t(`Session of ${l.sessionOf}`, `Sesión de ${l.sessionOf}`)
  const sold = l.saleOf.join(' + ')
  if (l.other === 'on_account') return t('On account', 'A cuenta')
  if (l.other === 'payment') return l.visit ? t(`Payment for ${l.visit}`, `Pago de ${l.visit}`) : t('Payment', 'Pago')
  if (l.visit !== null) {
    const visit = l.visit || t('Visit', 'Visita')
    return sold ? t(`${visit} and ${sold}`, `${visit} y ${sold}`) : visit
  }
  return t(`Sale of ${sold}`, `Venta de ${sold}`)
}

/** "75 %", or "10 € al 60 % y 30 € al 75 %" when a visit crossed a bracket. */
export function partsLabel(parts: SessionPart[], t: T, euros: (cents: number) => string): string {
  const pct = (p: number) => `${String(p).replace('.', ',')} %`
  if (parts.length < 2) return parts[0] ? pct(parts[0].pct) : ''
  return parts.map((p) => t(`${euros(p.cents)} at ${pct(p.pct)}`, `${euros(p.cents)} al ${pct(p.pct)}`)).join(t(' and ', ' y '))
}
