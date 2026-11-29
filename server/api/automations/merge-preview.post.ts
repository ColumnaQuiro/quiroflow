import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { EMAIL_MERGE_FIELDS } from '~/utils/automationCatalog'
import { previewMergeValues } from '~/server/utils/runAutomationActions'

// "Ver como" in the email editor: the merge fields of an email filled with
// one real patient's data -- their name, their practitioners, how long since
// their last visit, their next appointment -- the way a send to them would.
//
// The patient is looked up through the caller's own client first, so nobody
// previews an email as a patient they could not open; the rest is read with
// the service role, like the send itself. Nothing is minted: a preview is not
// a review request or a survey sent.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ patientId?: unknown }>(event)
  const patientId = typeof body?.patientId === 'string' ? body.patientId : ''
  if (!/^[0-9a-f-]{36}$/i.test(patientId)) throw createError({ statusCode: 400, statusMessage: 'patientId is required' })
  const { supabase, teamMember } = await requirePermission(event, 'communication_config')
  const accountId = teamMember.account_id

  const { data: visible } = await supabase.from('patients').select('id').eq('id', patientId).eq('account_id', accountId).maybeSingle()
  if (!visible) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })

  const service = serverSupabaseServiceRole<Database>(event)
  const preview = await previewMergeValues(service, accountId, patientId, getRequestURL(event).origin, EMAIL_MERGE_FIELDS.map((f) => f.value))
  if (!preview) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })
  return preview
})
