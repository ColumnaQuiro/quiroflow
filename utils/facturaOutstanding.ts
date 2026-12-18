// What a factura still documents, and whether it can be annulled. A refund
// rectifies part or all of one with a rectificativa; annulling it (a registro
// de anulación, annul_factura) rectifies the rest.

export interface FacturaForOutstanding {
  id: string
  kind: string
  amount_cents: number
  payment_id: string | null
  rectifies_factura_id: string | null
  annulled_at: string | null
}

/** Its amount once its rectificativas (negative amounts) are taken off; 0 once annulled outright. */
export function facturaOutstandingCents(f: FacturaForOutstanding, facturas: FacturaForOutstanding[]): number {
  // Annulled outright: the AEAT holds it as annulled, so it documents nothing.
  if (f.annulled_at) return 0
  const rectified = facturas.filter((r) => r.kind === 'rectificativa' && r.rectifies_factura_id === f.id).reduce((sum, r) => sum + r.amount_cents, 0)
  return f.amount_cents + rectified
}

/**
 * A factura whose payment was removed, and which nothing has cancelled yet.
 * That is the only kind that can be annulled: the money it documents was never
 * taken, so it needs a rectificativa with no refund behind it. One whose
 * payment still stands documents money the clinic did receive, and the way to
 * undo that is a refund, which records the money going back as well.
 */
export function canAnnulFactura(f: FacturaForOutstanding, facturas: FacturaForOutstanding[]): boolean {
  return !f.payment_id && f.kind !== 'rectificativa' && facturaOutstandingCents(f, facturas) > 0
}
