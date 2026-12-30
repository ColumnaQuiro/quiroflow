/**
 * The tax breakdown a factura is issued under.
 *
 * Shared by the two issuing paths -- useFacturas() in the browser and
 * issueFacturaServer() for money that arrives with nobody at a screen -- for
 * the same reason facturaKind() is shared: two copies of a rule about tax is
 * two chances to disagree about what a patient was charged.
 *
 * ColumnaQuiro's services are exempt under art. 20.Uno.3 of Ley 37/1992
 * (asistencia sanitaria prestada por profesionales), so base equals total and
 * the cuota is zero. That is not hardcoded here: the account carries its own
 * rate and exemption code, because a clinic that is not exempt has to be able
 * to issue a taxed factura without a code change.
 *
 * The code is stored, not the sentence. AEAT's CausaExencion values are what
 * a registro de facturación carries, and keeping the wording out of the
 * database means a better-phrased clause can be printed on future documents
 * without rewriting invoices already issued.
 */
/** The tax a factura is issued under: IVA, or the Canary Islands' IGIC. */
export type FacturaTaxType = 'iva' | 'igic'

/** What is stored or answered, read strictly: anything that is not IGIC is IVA. */
export function facturaTaxType(value: string | null | undefined): FacturaTaxType {
  return value === 'igic' ? 'igic' : 'iva'
}

export function taxLabel(type: string | null | undefined): 'IVA' | 'IGIC' {
  return facturaTaxType(type) === 'igic' ? 'IGIC' : 'IVA'
}

export interface FacturaTax {
  taxBaseCents: number
  taxRateBp: number
  taxAmountCents: number
  taxExemptionCode: string | null
}

export interface AccountTaxDefaults {
  factura_tax_rate_bp?: number | null
  factura_tax_exemption_code?: string | null
}

/**
 * Splits a gross amount into base and cuota.
 *
 * The amount handed in is what the patient paid, so a taxed operation works
 * backwards from the gross rather than adding tax on top -- the total on the
 * document has to equal the money that changed hands, to the cent, or the
 * factura contradicts the payment it was issued for.
 */
export function facturaTaxFor(amountCents: number, account: AccountTaxDefaults | null | undefined): FacturaTax {
  const exemptionCode = account?.factura_tax_exemption_code ?? null
  const rateBp = exemptionCode ? 0 : (account?.factura_tax_rate_bp ?? 0)

  if (rateBp <= 0) {
    return { taxBaseCents: amountCents, taxRateBp: 0, taxAmountCents: 0, taxExemptionCode: exemptionCode }
  }

  // Round the base, then derive the cuota by subtraction. Rounding both
  // independently is how base + cuota ends up a cent away from the total.
  const base = Math.round((amountCents * 10000) / (10000 + rateBp))
  return {
    taxBaseCents: base,
    taxRateBp: rateBp,
    taxAmountCents: amountCents - base,
    taxExemptionCode: null,
  }
}

/**
 * The rates in force, in percent. Offered, not enforced, for a clinic's
 * services; what a product can be sold at.
 *
 * IGIC: art. 32 of the texto refundido approved by the Decreto Legislativo
 * 1/2025, as amended for 2026. 7 is the general one.
 */
export const TAX_RATES: Record<FacturaTaxType, readonly number[]> = {
  iva: [21, 10, 4],
  igic: [7, 0, 1, 3, 5, 9.5, 15, 20],
}

/** The general rate: what a clinic that taxes its services starts from. */
export const GENERAL_TAX_RATE: Record<FacturaTaxType, number> = { iva: 21, igic: 7 }

/**
 * The exemptions a clinic can choose from. The AEAT's list is one, read
 * against a different law for each tax; E7 and E8 exist for the IGIC only.
 * E2 and E3 (exports) are left out of it: the AEAT refuses both under the
 * general regime, and a clinic exports nothing.
 */
export const EXEMPTION_CODES: Record<FacturaTaxType, readonly string[]> = {
  iva: ['E1', 'E2', 'E3', 'E4', 'E5', 'E6'],
  igic: ['E1', 'E4', 'E5', 'E6', 'E7', 'E8'],
}

/** The clause an exempt invoice has to carry on its face. */
const EXEMPTION_CLAUSES: Record<string, string> = {
  E1: 'Operación exenta de IVA (art. 20 de la Ley 37/1992)',
  E2: 'Operación exenta de IVA (art. 21 de la Ley 37/1992)',
  E3: 'Operación exenta de IVA (art. 22 de la Ley 37/1992)',
  E4: 'Operación exenta de IVA (arts. 23 y 24 de la Ley 37/1992)',
  E5: 'Operación exenta de IVA (art. 25 de la Ley 37/1992)',
  E6: 'Operación exenta de IVA',
}

/**
 * The same codes under the IGIC, from the AEAT's own glossary (Validaciones
 * de los sistemas VERI*FACTU 1.2.2, 5.2.2).
 *
 * E1 there is every exemption of the texto refundido's first chapter. The one
 * a clinic uses is its art. 11, care by medical and health professionals,
 * which until 20 Oct 2025 was art. 50.Uno.3.º of the Ley 4/2012: that article
 * is repealed, so it is not cited.
 */
const IGIC_LAW = 'texto refundido aprobado por el Decreto Legislativo 1/2025, de Canarias'
const IGIC_EXEMPTION_CLAUSES: Record<string, string> = {
  E1: `Operación exenta de IGIC (art. 11 del ${IGIC_LAW})`,
  E2: 'Operación exenta de IGIC (art. 11 de la Ley 20/1991)',
  E3: 'Operación exenta de IGIC (art. 12 de la Ley 20/1991)',
  E4: 'Operación exenta de IGIC (art. 13 de la Ley 20/1991)',
  E5: 'Operación exenta de IGIC (art. 25 de la Ley 19/1994)',
  E6: 'Operación exenta de IGIC (art. 47 de la Ley 19/1994)',
  E7: `Operación exenta de IGIC (art. 90 del ${IGIC_LAW}: régimen especial del pequeño empresario o profesional)`,
  E8: 'Operación exenta de IGIC (Ley 20/1991)',
}

export function exemptionClause(code: string | null | undefined, type?: string | null): string | null {
  if (!code) return null
  if (facturaTaxType(type) === 'igic') return IGIC_EXEMPTION_CLAUSES[code] ?? IGIC_EXEMPTION_CLAUSES.E8!
  return EXEMPTION_CLAUSES[code] ?? EXEMPTION_CLAUSES.E6!
}
