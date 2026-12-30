import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { getAccountSecret } from '~/server/utils/accountSecrets'

// The saved Organízate connection, minus its password, which never comes back
// to the browser: only the import job reads it, on the server.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'data_admin')
  const admin = serverSupabaseServiceRole<Database>(event)
  const [centre, username, password] = await Promise.all([
    getAccountSecret(admin, teamMember.account_id, 'organizate_centre'),
    getAccountSecret(admin, teamMember.account_id, 'organizate_username'),
    getAccountSecret(admin, teamMember.account_id, 'organizate_password'),
  ])
  return { centre, username, hasPassword: Boolean(password) }
})
