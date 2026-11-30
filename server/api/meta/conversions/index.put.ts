import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { getAccountSecret } from '~/server/utils/accountSecrets'
import { checkMetaDataset, saveMetaConversions } from '~/server/utils/metaConversions'

// Connects the clinic's Meta dataset (its pixel) for the Conversions API:
// the id, and a token made for it in Events Manager (Settings > Conversions
// API > Generate access token). Checked with Meta before it is kept, so a
// mistyped id says so here rather than failing quietly every 15 minutes.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const body = await readBody<{ datasetId?: unknown; token?: unknown }>(event)
  const datasetId = typeof body?.datasetId === 'string' ? body.datasetId.trim() : ''
  const pasted = typeof body?.token === 'string' ? body.token.trim() : ''
  if (!/^\d{6,20}$/.test(datasetId)) throw createError({ statusCode: 400, statusMessage: 'The dataset (pixel) ID is a number, as Events Manager shows it.' })

  const admin = serverSupabaseServiceRole<Database>(event)
  const token = pasted || (await getAccountSecret(admin, teamMember.account_id, 'meta_capi_access_token'))
  if (!token) throw createError({ statusCode: 400, statusMessage: 'Paste the access token generated for this dataset in Events Manager.' })

  const check = await checkMetaDataset(datasetId, token)
  if (!check.ok) throw createError({ statusCode: 400, statusMessage: `Meta did not accept that dataset and token: ${check.error}` })

  await saveMetaConversions(admin, teamMember.account_id, datasetId, pasted || null)
  return { ok: true, name: check.name }
})
