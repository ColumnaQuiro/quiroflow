// What a factura still documents, and what can be done with it. A refund
// rectifies part or all of one with a rectificativa for the difference;
// annulling it (a registro de anulación, annul_factura) cancels the rest; and
// correcting its name, NIF, address or concept issues a rectificativa that
// REPLACES it ('S', por sustitución), which then is the one in force.

export interface FacturaForOutstanding {
  id: string
  kind: string
  amount_cents: number
  payment_id: string | null
  rectifies_factura_id: string | null
  annulled_at: string | null
  /** 'S' replaces what it rectifies; null or 'I' is a difference. */
  rectification_type?: string | null
}

const isReplacement = (f: FacturaForOutstanding) => f.kind === 'rectificativa' && f.rectification_type === 'S'

/** The rectificativa that replaced it, if one did. */
export function facturaReplacedBy<T extends FacturaForOutstanding>(f: FacturaForOutstanding, facturas: T[]): T | null {
  return facturas.find((r) => isReplacement(r) && !r.annulled_at && r.rectifies_factura_id === f.id) ?? null
}

/** The first of the chain: the factura the payment was issued with. */
export function facturaRoot<T extends FacturaForOutstanding>(f: T, facturas: T[]): T {
  let root = f
  // As many steps as there are rows at most, whatever the data says.
  for (let i = 0; i < facturas.length && isReplacement(root); i++) {
    const before = facturas.find((x) => x.id === root.rectifies_factura_id)
    if (!before) break
    root = before
  }
  return root
}

/** The last of the chain: the document that stands for it today. */
export function facturaCurrent<T extends FacturaForOutstanding>(f: T, facturas: T[]): T {
  let current = f
  for (let i = 0; i < facturas.length; i++) {
    const next = facturaReplacedBy(current, facturas)
    if (!next) break
    current = next
  }
  return current
}

/** Its amount once its rectificativas by difference are added; 0 once annulled or replaced. */
export function facturaOutstandingCents(f: FacturaForOutstanding, facturas: FacturaForOutstanding[]): number {
  // Annulled outright: the AEAT holds it as annulled, so it documents nothing.
  if (f.annulled_at || facturaReplacedBy(f, facturas)) return 0
  const rectified = facturas
    .filter((r) => r.kind === 'rectificativa' && !isReplacement(r) && !r.annulled_at && r.rectifies_factura_id === f.id)
    .reduce((sum, r) => sum + r.amount_cents, 0)
  return f.amount_cents + rectified
}

/** The document in force with something left on it: the one «Corregir» and «Anular» act on. */
export function facturaInForce(f: FacturaForOutstanding, facturas: FacturaForOutstanding[]): boolean {
  return (f.kind !== 'rectificativa' || isReplacement(f)) && facturaOutstandingCents(f, facturas) > 0
}

/**
 * A factura whose payment was removed, and which nothing has cancelled yet:
 * the money it documents was never taken, so it is annulled with no question
 * to answer. One whose payment still stands asks what happened to the money
 * first (AnnulFacturaDialog).
 */
export function canAnnulFactura(f: FacturaForOutstanding, facturas: FacturaForOutstanding[]): boolean {
  return facturaInForce(f, facturas) && !facturaRoot(f, facturas).payment_id
}
