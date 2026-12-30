import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { loadImportedInvoices } from '~/server/utils/importedInvoices'
import { reportPeriod } from '~/server/utils/reportPeriod'

// Informes › Facturas emitidas: what the clinic invoiced in the program it had
// before, for ?from=&to= (YYYY-MM-DD), one block per program
// (utils/importedInvoices.ts). [] for a clinic that imported nothing.
export default defineEventHandler(async (event) => {
  const { supabase, teamMember } = await requireAllPermissions(event, ['reports_access', 'billing_access'])
  const query = getQuery(event)
  const { start, end, tz } = await reportPeriod(supabase, query.from, query.to)
  return { timeZone: tz, blocks: await loadImportedInvoices(supabase, serverSupabaseServiceRole<Database>(event), teamMember.account_id, start, end, tz) }
})
