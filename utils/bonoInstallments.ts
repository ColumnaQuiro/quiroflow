// Paying a bono in plazos, priced per option.
//
// A bono template has its one-payment price (packages.price_cents) and,
// beside it, any number of split options (packages.installment_options):
// "2 plazos de 250 €", "3 plazos de 180 €", "2 plazos: 160 € + 140 €". Each is
// priced by the clinic -- a split may cost more in all than paying at once --
// and its plazos may all be one amount or each its own.
//
// A sale under an option records it on the purchase (installments, and
// installment_cents when every plazo is the same or installment_amounts when
// they differ) with price_cents = the option's total. So the price, the
// per-session rate and owed_cents mean exactly what they always have; the
// plan only answers one more question: how much of what is still owed is
// DUE yet.
//
// A plazo falls due once the patient has used the sessions the plazos before
// it paid for. A 10-session bono in 2 plazos: the first is due at the sale,
// the second once 5 sessions are used. Until then the second plazo is still
// to come, not owed -- the clinic agreed to it -- and Debtors would otherwise
// list every split bono from the day it was sold.
//
// Pure, and imported relatively by the shared code that uses it: the staff
// app auto-imports root utils too, and there `~` means mobile/.

export interface InstallmentOption {
  installments: number
  /** What each plazo costs, in order: installments entries. */
  amountsCents: number[]
}

/** How a sold bono is paid, as far as what is due goes. */
export interface BonoInstallmentPlan {
  installments: number | null
  installmentCents: number | null
  /** One amount per plazo, when they differ; installmentCents is then null. */
  installmentAmounts?: number[] | null
  sessionsTotal: number
  sessionsUsed: number
}

const MAX_CENTS = 100_000_000

function isCents(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_CENTS
}

/**
 * packages.installment_options as stored, defensively: anything malformed is
 * dropped rather than sold. An option is {installments, installment_cents}
 * (every plazo the same) or {installments, amounts_cents: [...]} (each its own).
 */
export function readInstallmentOptions(raw: unknown): InstallmentOption[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<number>()
  const out: InstallmentOption[] = []
  for (const o of raw) {
    const n = Number((o as { installments?: unknown })?.installments)
    if (!Number.isInteger(n) || n < 2 || n > 24 || seen.has(n)) continue
    const each = (o as { installment_cents?: unknown })?.installment_cents
    const list = (o as { amounts_cents?: unknown })?.amounts_cents
    let amountsCents: number[] | null = null
    if (list === undefined && isCents(Number(each)) && each !== null && each !== '') amountsCents = Array.from({ length: n }, () => Number(each))
    else if (each === undefined && Array.isArray(list) && list.length === n && list.every(isCents)) amountsCents = [...list]
    if (!amountsCents) continue
    seen.add(n)
    out.push({ installments: n, amountsCents })
  }
  return out.sort((a, b) => a.installments - b.installments)
}

/** Every plazo of the option costs the same. */
export function optionIsEven(o: Pick<InstallmentOption, 'amountsCents'>): boolean {
  return o.amountsCents.every((c) => c === o.amountsCents[0])
}

/** What the option costs in all. */
export function optionTotalCents(o: Pick<InstallmentOption, 'amountsCents'>): number {
  return o.amountsCents.reduce((sum, c) => sum + c, 0)
}

/** What the first plazo costs: what is taken at the sale. */
export function optionFirstCents(o: Pick<InstallmentOption, 'amountsCents'>): number {
  return o.amountsCents[0] ?? 0
}

/** The plazos one after another, "160,00 € + 140,00 €", for an option whose plazos differ. */
export function optionAmountsText(o: Pick<InstallmentOption, 'amountsCents'>, format: (cents: number) => string): string {
  return o.amountsCents.map(format).join(' + ')
}

/**
 * How an option reads in a sale form: "3 plazos de 180,00 €", or each plazo
 * when they differ, "2 plazos: 160,00 € + 140,00 €".
 */
export function installmentOptionLabel(
  o: InstallmentOption,
  format: (cents: number) => string,
  t: (en: string, es: string) => string,
): string {
  if (optionIsEven(o)) return t(`${o.installments} plazos of ${format(optionFirstCents(o))}`, `${o.installments} plazos de ${format(optionFirstCents(o))}`)
  return t(`${o.installments} plazos: ${optionAmountsText(o, format)}`, `${o.installments} plazos: ${optionAmountsText(o, format)}`)
}

/**
 * The stored shape of a list of options. An even option is written the way it
 * always was, so a release that knows only installment_cents still sells it;
 * an uneven one carries amounts_cents, which such a release skips.
 */
export function writeInstallmentOptions(options: InstallmentOption[]): ({ installments: number; installment_cents: number } | { installments: number; amounts_cents: number[] })[] {
  return [...options]
    .sort((a, b) => a.installments - b.installments)
    .map((o) => (optionIsEven(o) ? { installments: o.installments, installment_cents: optionFirstCents(o) } : { installments: o.installments, amounts_cents: [...o.amountsCents] }))
}

/** The columns a sale under this option writes on package_purchases (all null: paid at once). */
export function purchasePlanColumns(o: InstallmentOption | null): { installments: number | null; installment_cents: number | null; installment_amounts: number[] | null } {
  if (!o) return { installments: null, installment_cents: null, installment_amounts: null }
  return optionIsEven(o)
    ? { installments: o.installments, installment_cents: optionFirstCents(o), installment_amounts: null }
    : { installments: o.installments, installment_cents: null, installment_amounts: [...o.amountsCents] }
}

/** What each plazo of a sold bono costs, in order; null when it was paid at once or the plan is unreadable. */
export function planAmounts(plan: { installments: number | null; installmentCents: number | null; installmentAmounts?: number[] | null }): number[] | null {
  const n = plan.installments
  if (!n || n < 2) return null
  const list = plan.installmentAmounts
  if (Array.isArray(list)) return list.length === n && list.every(isCents) ? list : null
  const each = plan.installmentCents
  return each === null || each === undefined || !isCents(each) ? null : Array.from({ length: n }, () => each)
}

/** How many whole plazos the money paid so far covers, counting from the first. */
export function plazosPaid(amounts: number[], paidCents: number): number {
  let covered = 0
  let sum = 0
  for (const c of amounts) {
    sum += c
    if (sum > paidCents) break
    covered++
  }
  return covered
}

function splitOf(plan: BonoInstallmentPlan): number[] | null {
  return plan.sessionsTotal > 0 ? planAmounts(plan) : null
}

/**
 * How many plazos are due: the first at the sale, plazo k once the sessions
 * the first k-1 paid for have been used -- floor((k-1) x sessions / plazos).
 */
export function installmentsDue(plan: BonoInstallmentPlan): number {
  const amounts = splitOf(plan)
  if (!amounts) return 1
  const n = amounts.length
  let due = 1
  for (let k = 2; k <= n; k++) {
    if (plan.sessionsUsed >= Math.floor(((k - 1) * plan.sessionsTotal) / n)) due = k
  }
  return due
}

/**
 * Of what is still owed on a bono (utils/bonoOwed), how much is due now: the
 * plazos not yet due come off it. A bono paid at once has everything due.
 * Money paid ahead of a plazo counts towards it like any other.
 */
export function bonoDueCents(outstandingCents: number, plan: BonoInstallmentPlan | null | undefined): number {
  const amounts = plan ? splitOf(plan) : null
  if (!plan || !amounts) return outstandingCents
  const notYetDue = amounts.slice(installmentsDue(plan)).reduce((sum, c) => sum + c, 0)
  return Math.max(0, outstandingCents - notYetDue)
}

/**
 * Which plazo a payment is, for its factura: "plazo 2 de 3". Only when the
 * payment is exactly the next plazo and what was paid before it is exactly the
 * plazos before that one -- any other amount is money towards the bono,
 * described as such.
 */
export function installmentBeingPaid(
  plan: { installments: number | null; installmentCents: number | null; installmentAmounts?: number[] | null },
  paidBeforeCents: number,
  amountCents: number,
): { number: number; of: number } | null {
  const amounts = planAmounts(plan)
  if (!amounts || paidBeforeCents < 0) return null
  let before = 0
  for (let i = 0; i < amounts.length; i++) {
    if (before === paidBeforeCents) return amounts[i] > 0 && amountCents === amounts[i] ? { number: i + 1, of: amounts.length } : null
    if (before > paidBeforeCents) return null
    before += amounts[i]
  }
  return null
}

/** A purchase row's plan, for bonoDueCents. */
export function installmentPlanOf(row: {
  installments?: number | null
  installment_cents?: number | null
  installment_amounts?: number[] | null
  sessions_total: number
  sessions_used: number
}): BonoInstallmentPlan {
  return {
    installments: row.installments ?? null,
    installmentCents: row.installment_cents ?? null,
    installmentAmounts: row.installment_amounts ?? null,
    sessionsTotal: row.sessions_total,
    sessionsUsed: row.sessions_used,
  }
}

/** Where a sold bono stands: its plan, its price, and what is owed and due on it (utils/bonoOwed, bonoDueCents). */
export interface BonoOwedPosition {
  plan: BonoInstallmentPlan
  priceCents: number
  owedCents: number
  dueCents: number
}

/**
 * "Plazo 1 de 2 pagado · el siguiente (250 €) tras la sesión 5", for a bono
 * sold in plazos with one still to come; just the count once one is due or
 * none is left; '' for a bono paid at once.
 */
export function bonoInstallmentLine(bono: BonoOwedPosition, t: (en: string, es: string) => string, money: (cents: number) => string): string {
  const amounts = planAmounts(bono.plan)
  if (!amounts) return ''
  const n = amounts.length
  const paidPlazos = plazosPaid(amounts, bono.priceCents - bono.owedCents)
  const head = t(`${paidPlazos} of ${n} plazos paid`, `${paidPlazos} de ${n} plazos pagados`)
  if (bono.owedCents <= 0 || bono.dueCents > 0) return head
  const next = installmentsDue(bono.plan) + 1
  if (next > n) return head
  const afterSession = Math.floor(((next - 1) * bono.plan.sessionsTotal) / n)
  const each = amounts[next - 1]
  return `${head} · ${t(`next (${money(each)}) after session ${afterSession}`, `el siguiente (${money(each)}) tras la sesión ${afterSession}`)}`
}

/**
 * What the form collecting a bono's debt starts at. A bono in plazos is
 * collected a plazo at a time: what is due if anything is, otherwise the next
 * plazo, paid ahead. One paid at once: everything owed.
 */
export function bonoCollectPrefillCents(bono: BonoOwedPosition): number {
  const amounts = planAmounts(bono.plan)
  if (!amounts) return bono.owedCents
  if (bono.dueCents > 0) return bono.dueCents
  const nextPlazo = amounts[plazosPaid(amounts, bono.priceCents - bono.owedCents)] ?? bono.owedCents
  return Math.min(bono.owedCents, nextPlazo)
}
