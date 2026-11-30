import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { forgetMetaConversions } from '~/server/utils/metaConversions'

// Stops reporting to Meta and forgets the dataset, its token and the cursor.
// What was already sent stays in Meta, which is where it lives.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  await forgetMetaConversions(serverSupabaseServiceRole<Database>(event), teamMember.account_id)
  return { ok: true }
})
