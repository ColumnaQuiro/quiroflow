// Dinero › Facturas: what patient_facturas() returns, and what its panel asks
// of the Money tab (components/patients/FacturasPanel.vue).
export interface FacturaRow {
  id: string
  number: string
  kind: string
  description: string
  amount_cents: number
  issued_at: string
  /** Fixed on the document; null is read from the record as it is now. */
  recipient_name: string | null
  recipient_nif: string | null
  recipient_address: string | null
  /** A minor's tutor, when the factura is in their name (20261021173018). */
  recipient_patient_id: string | null
  // Null once the payment this documented has been deleted. The factura still
  // stands -- a number issued in a correlative series cannot just disappear --
  // but it no longer matches any money, which someone has to resolve.
  payment_id: string | null
  rectifies_factura_id: string | null
  /** 'S': replaces the one it rectifies («Corregir factura»). */
  rectification_type: string | null
  /** Annulled with a registro de anulación (annul_factura): documents nothing. */
  annulled_at: string | null
}

export interface FacturaPerson {
  first_name: string
  last_name: string | null
  national_id: string | null
  address: string | null
  postal_code: string | null
  city: string | null
  country: string | null
}
/** The payment behind a factura, and what may be answered about it. */
export interface FacturaAnnulQuestion {
  pay: { id: string; invoice_id: string | null; amount_cents: number; method: string; paid_at: string; package_purchase_id: string | null }
  refundableCents: number
  notMadePossible: boolean
}
