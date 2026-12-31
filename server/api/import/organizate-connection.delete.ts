import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { dropOrganizateSnapshot } from '~/server/utils/organizateImportJob'

// Forgets the saved Organízate login and the copy read with it. What was
// already imported stays.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'data_admin')
  const admin = serverSupabaseServiceRole<Database>(event)
  const { error } = await admin
    .from('account_secrets')
    .delete()
    .eq('account_id', teamMember.account_id)
    .in('name', ['organizate_centre', 'organizate_username', 'organizate_password', 'organizate_session'])
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  await dropOrganizateSnapshot(admin, teamMember.account_id)
  return { ok: true }
})
