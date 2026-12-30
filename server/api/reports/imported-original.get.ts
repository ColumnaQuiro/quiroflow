import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { IMPORTED_ORIGINAL_PREFIXES } from '~/utils/importedInvoices'

// ?file=<patient_files.id>: a link, good for five minutes, to the PDF an
// imported invoice was issued as. Only an invoice's original, and only of a
// patient the caller can see; whoever may see the clinic's invoices may open
// one, as /api/facturas/[id]/pdf allows for QuiroFlow's own.
export default defineEventHandler(async (event) => {
  const { supabase, teamMember } = await requireAllPermissions(event, ['reports_access', 'billing_access'])
  const id = String(getQuery(event).file ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw createError({ statusCode: 400, statusMessage: 'file is required' })
  const service = serverSupabaseServiceRole<Database>(event)
  const { data: file } = await service
    .from('patient_files')
    .select('patient_id, storage_path, external_reference')
    .eq('id', id)
    .eq('account_id', teamMember.account_id)
    .maybeSingle()
  const isOriginal = IMPORTED_ORIGINAL_PREFIXES.some((prefix) => file?.external_reference?.startsWith(prefix))
  const { data: patient } = file && isOriginal ? await supabase.from('patients').select('id').eq('id', file.patient_id).maybeSingle() : { data: null }
  if (!file?.storage_path || !patient) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  const { data: signed } = await service.storage.from('patient-files').createSignedUrl(file.storage_path, 300)
  if (!signed?.signedUrl) throw createError({ statusCode: 500, statusMessage: 'Could not create the link.' })
  return { url: signed.signedUrl }
})
