import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'

// What a factura's line says for a service or a bono (Settings › Facturación ›
// «Concepto en la factura», edited on each appointment type and bono).
//
// Every caller that issues a factura already knows the NAME of what was paid
// for -- the type a visit was booked as, the bono bought -- and that is what
// the line used to say. Rather than teach a dozen call sites to carry an id
// too, the name is looked up here, once, where the description is built
// (useFacturas() at the desk and issueFacturaServer() for Stripe, gift
// vouchers and memberships). Archived types are included: a visit booked as a
// type archived since still bills under it.
//
// Never throws, and never blocks a factura: anything short of a concept found
// falls back to the name, which is exactly what the line said before.
export async function invoiceConceptFor(
  supabase: SupabaseClient<Database>,
  accountId: string,
  kind: 'service' | 'bono',
  name: string,
): Promise<string> {
  const trimmed = name.trim()
  if (!trimmed) return name
  try {
    const query =
      kind === 'service'
        ? supabase.from('appointment_types').select('invoice_concept').eq('account_id', accountId).eq('name', trimmed).not('invoice_concept', 'is', null)
        : supabase.from('packages').select('invoice_concept').eq('account_id', accountId).eq('name', trimmed).not('invoice_concept', 'is', null)
    const { data } = await query.limit(1)
    const concept = data?.[0]?.invoice_concept?.trim()
    return concept || name
  } catch {
    return name
  }
}
