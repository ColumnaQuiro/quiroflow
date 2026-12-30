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

/**
 * The link of a reminder about one or several invoices. Several are paid one
 * after another, each on its own Stripe page, so every payment is recorded on
 * its own invoice (and gets its own factura): `next` carries the rest, and
 * `paid` says one before it was, so stopping there does not read "nothing was
 * charged".
 */
export function payLinkFor(origin: string, tokens: string[], paidBefore = false): string {
  const [first, ...rest] = tokens
  const query = [rest.length ? `next=${rest.join(',')}` : '', paidBefore ? 'paid=1' : ''].filter(Boolean).join('&')
  return `${origin}/api/pay/${first}${query ? `?${query}` : ''}`
}

/** The tokens in a link's `next`: well-formed ones, each once, at most 20. */
export function nextPayTokens(raw: unknown): string[] {
  if (typeof raw !== 'string') return []
  return [...new Set(raw.split(',').filter((t) => /^[0-9a-f-]{36}$/i.test(t)))].slice(0, 20)
}
