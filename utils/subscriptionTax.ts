// Which clinics pay QuiroFlow's subscription without IVA because they are in
// the Canary Islands.
//
// Canarias is Spain but outside the territory of the IVA (art. 3.Dos.1.º b,
// Ley 37/1992), and a service sold to a business is taxed where the business
// is (art. 69.Uno.1.º). So the invoice carries no IVA -- which is not "IVA at
// 0 %": no rate and no cuota at all. The Canaries' own tax, the IGIC, does
// apply, and as QuiroFlow is not established there it is the clinic that
// declares it (art. 19.1.2.º, Ley 20/1991), which the invoice has to say:
// "inversión del sujeto pasivo" (Agencia Tributaria Canaria, consulta 2338
// of 31 Aug 2026).
//
// Whether the clinic's own services to its patients are exempt changes
// nothing here: that exemption is for what it sells, not for what it buys.

/**
 * At the foot of every subscription invoice to a clinic in the Canaries. A
 * customer's own footer REPLACES the Stripe account's default one, which is
 * where every other invoice says who issues it (the account is called just
 * "Quiroflow"), so the issuer is repeated here.
 */
export const CANARY_INVOICE_FOOTER =
  'Columnaquiro S.L. · NIF B16365504\n' +
  'Operación no sujeta a IVA por reglas de localización (art. 69.Uno.1.º de la Ley 37/1992). ' +
  'Inversión del sujeto pasivo: el IGIC lo declara el destinatario (art. 19.1.2.º de la Ley 20/1991).'

/** Las Palmas (35, which has Lanzarote and Fuerteventura) and Santa Cruz de Tenerife (38). */
export function isCanaryPostalCode(postalCode: string | null | undefined): boolean {
  return /^(35|38)\d{3}$/.test((postalCode ?? '').trim())
}

export interface BillingAddress {
  country?: string | null
  postalCode?: string | null
}

export interface TaxClinic {
  country?: string | null
  address?: string | null
  timezone?: string | null
}

/**
 * The postcode written in the address decides; the time zone only without one.
 * Also what suggests IGIC for the clinic's own facturas, where the database
 * decides by the same rule: factura_tax_type_of(), 20261230190500.
 */
export function clinicIsCanary(clinic: TaxClinic): boolean {
  if (clinic.country && clinic.country !== 'ES') return false
  const postalCode = clinic.address?.match(/\b\d{5}\b/g)?.at(-1)
  return postalCode ? isCanaryPostalCode(postalCode) : clinic.timezone === 'Atlantic/Canary'
}

/**
 * Whether a subscription is billed as a sale to the Canaries. The billing
 * address given at Stripe is the clinic's own word on where it is, so it
 * decides once there is one. Before the first checkout there is none, and
 * the clinics answer: all of them, because a company with some of its clinics
 * on the peninsula is not to lose its IVA for having one in Lanzarote.
 */
export function billedToCanaries(billing: BillingAddress | null | undefined, clinics: TaxClinic[]): boolean {
  if (billing?.country && billing.country !== 'ES') return false
  if (billing?.postalCode) return isCanaryPostalCode(billing.postalCode)
  return clinics.length > 0 && clinics.every(clinicIsCanary)
}
