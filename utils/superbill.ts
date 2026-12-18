// What a superbill says about each visit, worked out from the visit, its
// receipt and its appointment type. Pure, so the arithmetic an insurer reads
// can be tested on its own (tests/unit/superbill.test.ts); the database reads
// are in server/utils/superbillData.ts.
//
// A superbill (US) is an itemized statement a patient who paid the clinic
// sends to their insurer to be reimbursed. Per visit it states:
//
//   charge    -- the clinic's list price for the service: the receipt's own
//                list price where the desk changed it, else the appointment
//                type's price. Never less than what was billed.
//   discount  -- charge less what the visit was billed at: a care plan's lower
//                per-visit rate (a bono session), or a price the desk lowered.
//   paid      -- what the patient has paid towards it. A visit drawn on a
//                prepaid plan is paid in full: the plan was.
//
// A visit is left off, and counted so the screen can say so, when its type has
// no CPT code (nothing an insurer can reimburse: a free consultation, a
// massage) or when nothing was ever charged for it (no receipt and no plan
// session: an imported visit whose money lives in another system).
//
// Relative imports only: utils/ is auto-imported by mobile/ too.

export interface SuperbillReceipt {
  totalCents: number
  /** What has come in against it: payments, or the whole of it once it is marked paid. */
  paidCents: number
  /** The price before the desk changed it (invoice_line_items.list_price_cents), when it did. */
  listPriceCents: number | null
  /** The care plan a line drew on (a bono session), for the discount's label. */
  planName: string | null
}

export interface SuperbillVisitInput {
  appointmentId: string
  startsAt: string
  serviceName: string
  cptCode: string | null
  cptUnits: number
  /** appointment_types.default_price_cents */
  typePriceCents: number | null
  practitionerId: string | null
  practitionerName: string | null
  /** The visit's receipts that stand: not void, not a refund. */
  receipts: SuperbillReceipt[]
  /** A plan session drawn for the visit with no receipt of its own (imported). */
  session: { amountCents: number; planName: string | null } | null
}

export interface SuperbillLine {
  appointmentId: string
  startsAt: string
  serviceName: string
  cptCode: string
  units: number
  chargeCents: number
  discountCents: number
  billedCents: number
  paidCents: number
  planName: string | null
  practitionerId: string | null
  practitionerName: string | null
}

export interface SuperbillTotals {
  chargeCents: number
  discountCents: number
  paidCents: number
  /** Billed less paid: what the patient still owes the clinic for these visits. */
  balanceCents: number
}

export interface SuperbillLines {
  lines: SuperbillLine[]
  totals: SuperbillTotals
  /** Visits in the period left off because their type has no CPT code. */
  withoutCode: number
  /** Visits in the period left off because nothing was charged for them. */
  withoutCharge: number
  /** The plan names behind the discounts, for "Discount (Foundation plan)". */
  planNames: string[]
}

export function superbillLines(visits: SuperbillVisitInput[]): SuperbillLines {
  const lines: SuperbillLine[] = []
  let withoutCode = 0
  let withoutCharge = 0
  for (const v of [...visits].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const code = v.cptCode?.trim()
    if (!code) {
      withoutCode++
      continue
    }
    let billed: number
    let paid: number
    let planName: string | null = null
    let listPrice: number | null = v.typePriceCents
    if (v.receipts.length > 0) {
      billed = v.receipts.reduce((s, r) => s + r.totalCents, 0)
      paid = v.receipts.reduce((s, r) => s + Math.min(Math.max(r.paidCents, 0), r.totalCents), 0)
      planName = v.receipts.find((r) => r.planName)?.planName ?? null
      const changed = v.receipts.find((r) => r.listPriceCents !== null)
      if (changed) listPrice = changed.listPriceCents
    } else if (v.session) {
      billed = v.session.amountCents
      paid = v.session.amountCents
      planName = v.session.planName
    } else {
      withoutCharge++
      continue
    }
    const charge = Math.max(listPrice ?? billed, billed)
    lines.push({
      appointmentId: v.appointmentId,
      startsAt: v.startsAt,
      serviceName: v.serviceName,
      cptCode: code,
      units: Math.max(1, v.cptUnits || 1),
      chargeCents: charge,
      discountCents: charge - billed,
      billedCents: billed,
      paidCents: paid,
      planName,
      practitionerId: v.practitionerId,
      practitionerName: v.practitionerName,
    })
  }
  const totals = lines.reduce<SuperbillTotals>(
    (t, l) => ({
      chargeCents: t.chargeCents + l.chargeCents,
      discountCents: t.discountCents + l.discountCents,
      paidCents: t.paidCents + l.paidCents,
      balanceCents: t.balanceCents + (l.billedCents - l.paidCents),
    }),
    { chargeCents: 0, discountCents: 0, paidCents: 0, balanceCents: 0 },
  )
  const planNames = [...new Set(lines.filter((l) => l.discountCents > 0 && l.planName).map((l) => l.planName!))]
  return { lines, totals, withoutCode, withoutCharge, planNames }
}

/** An ICD-10-CM code as written: a letter, two characters, then an optional dot and up to four more. */
export function isIcd10Code(code: string): boolean {
  return /^[A-TV-Z][0-9][0-9A-Z](\.[0-9A-Z]{1,4})?$/.test(code.trim().toUpperCase())
}

/** "m99.01, M99.02 m9904" → ["M99.01", "M99.02", "M99.04"]: upper case, a dot after the third character, no repeats. */
export function parseDiagnosisCodes(text: string): string[] {
  const out: string[] = []
  for (const raw of text.split(/[\s,;]+/)) {
    let code = raw.trim().toUpperCase()
    if (!code) continue
    if (!code.includes('.') && code.length > 3) code = `${code.slice(0, 3)}.${code.slice(3)}`
    if (!out.includes(code)) out.push(code)
  }
  return out
}

/** A CPT/HCPCS code: five characters, digits or capitals (98941, 97140, G0283). */
export function isCptCode(code: string): boolean {
  return /^[0-9A-Z]{5}$/.test(code.trim().toUpperCase())
}

/** A National Provider Identifier: ten digits. */
export function isNpi(value: string): boolean {
  return /^[0-9]{10}$/.test(value.trim())
}

/**
 * The diagnosis codes a superbill starts from: the patient's own, else the
 * account's for a child (under 18 on the day the statement ends) or an adult.
 */
export function defaultDiagnosisCodes(
  patientCodes: string[] | null | undefined,
  dateOfBirth: string | null | undefined,
  onDate: string,
  account: { adult: string[]; child: string[] },
): string[] {
  if (patientCodes && patientCodes.length > 0) return patientCodes
  if (dateOfBirth && ageOn(dateOfBirth, onDate) < 18) return account.child.length > 0 ? account.child : account.adult
  return account.adult
}

function ageOn(dateOfBirth: string, onDate: string): number {
  const [by, bm, bd] = dateOfBirth.slice(0, 10).split('-').map(Number)
  const [y, m, d] = onDate.slice(0, 10).split('-').map(Number)
  return y! - by! - (m! < bm! || (m === bm && d! < bd!) ? 1 : 0)
}

// What the codes a chiropractic superbill most often carries mean, printed
// beside them. A code not listed prints on its own, which an insurer reads
// just as well; the description is for the patient.
export const ICD10_DESCRIPTIONS: Record<string, string> = {
  'M99.00': 'Segmental and somatic dysfunction of head region',
  'M99.01': 'Segmental and somatic dysfunction of cervical region',
  'M99.02': 'Segmental and somatic dysfunction of thoracic region',
  'M99.03': 'Segmental and somatic dysfunction of lumbar region',
  'M99.04': 'Segmental and somatic dysfunction of sacral region',
  'M99.05': 'Segmental and somatic dysfunction of pelvic region',
  'M99.06': 'Segmental and somatic dysfunction of lower extremity',
  'M99.07': 'Segmental and somatic dysfunction of upper extremity',
  'M99.08': 'Segmental and somatic dysfunction of rib cage',
  'M99.09': 'Segmental and somatic dysfunction of abdomen and other regions',
  'M54.2': 'Cervicalgia',
  'M54.50': 'Low back pain, unspecified',
  'M54.6': 'Pain in thoracic spine',
  'M62.830': 'Muscle spasm of back',
  'G44.209': 'Tension-type headache, unspecified, not intractable',
  'S13.4XXA': 'Sprain of ligaments of cervical spine, initial encounter',
  'S33.5XXA': 'Sprain of ligaments of lumbar spine, initial encounter',
}
