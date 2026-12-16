import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { getAccountSecret } from '~/server/utils/accountSecrets'
import { mindbodyApiKey } from '~/server/utils/mindbody'

// The saved Mindbody connection, minus its password, which never comes back
// to the browser: only the import job reads it, on the server. `configured`
// says whether this server has QuiroFlow's Mindbody developer key at all.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'data_admin')
  const admin = serverSupabaseServiceRole<Database>(event)
  const [siteId, siteName, username, password] = await Promise.all([
    getAccountSecret(admin, teamMember.account_id, 'mindbody_site_id'),
    getAccountSecret(admin, teamMember.account_id, 'mindbody_site_name'),
    getAccountSecret(admin, teamMember.account_id, 'mindbody_username'),
    getAccountSecret(admin, teamMember.account_id, 'mindbody_password'),
  ])
  return { siteId, siteName, username, hasPassword: Boolean(password), configured: Boolean(mindbodyApiKey()) }
})
