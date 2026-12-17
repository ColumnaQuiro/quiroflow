import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { metaConversionsStatus } from '~/server/utils/metaConversions'

// The Conversions API connection as Settings › Integraciones shows it (its row and side panel): which
// dataset, whether a token is stored, and how the last send went. Never the token.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  return metaConversionsStatus(serverSupabaseServiceRole<Database>(event), teamMember.account_id)
})
