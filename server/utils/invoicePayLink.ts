/**
 * The token of an invoice's lasting "pay here" link (/api/pay/<token>),
 * made the first time it is needed. A Stripe Checkout page lasts 24 hours;
 * this link opens a fresh one each time, for whatever is still owed then.
 * Null when it could not be saved.
 */
export async function invoicePayToken(service: any, invoice: { id: string; pay_token: string | null }): Promise<string | null> {
  if (invoice.pay_token) return invoice.pay_token
  const token: string = crypto.randomUUID()
  const { error } = await service.from('invoices').update({ pay_token: token }).eq('id', invoice.id).is('pay_token', null)
  if (error) return null
  // Someone else may have set one first; read back whichever won.
  const { data: fresh } = await service.from('invoices').select('pay_token').eq('id', invoice.id).maybeSingle()
  return fresh?.pay_token ?? token
}
