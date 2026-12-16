import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { dropMindbodySnapshot } from '~/server/utils/mindbodyImportJob'

// Forgets the saved Mindbody connection and the copy read with it. What was
// already imported stays. The site owner withdraws QuiroFlow's access in
// Mindbody itself, if they want to.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'data_admin')
  const admin = serverSupabaseServiceRole<Database>(event)
  const { error } = await admin
    .from('account_secrets')
    .delete()
    .eq('account_id', teamMember.account_id)
    .in('name', ['mindbody_site_id', 'mindbody_site_name', 'mindbody_username', 'mindbody_password'])
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  await dropMindbodySnapshot(admin, teamMember.account_id)
  return { ok: true }
})
