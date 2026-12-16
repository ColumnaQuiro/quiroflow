import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { getAccountSecret, setAccountSecret } from '~/server/utils/accountSecrets'
import { mindbodyApiKey, mindbodyCheckConnection, mindbodySiteId, MindbodyError } from '~/server/utils/mindbody'

// Saves the Mindbody connection: the clinic's site id and the login of one
// of its staff. The password is write-only, in account_secrets; leaving it
// empty keeps the one already stored. QuiroFlow's developer key comes from
// the environment.
//
// The connection is tried before anything is saved, so a site its owner has
// not approved yet, or a login that sees no clients, is named here rather
// than ten minutes into an import. A site not approved yet answers with
// Mindbody's activation link when Mindbody hands one out
// (`data.activationLink`), for the owner to open.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'data_admin')
  const accountId = teamMember.account_id
  const body = await readBody<{ siteId?: string; username?: string; password?: string }>(event)
  const siteId = mindbodySiteId(String(body?.siteId ?? ''))
  if (!siteId) throw createError({ statusCode: 400, statusMessage: 'That is not a Mindbody site id: it is a number, such as 123456.' })
  const username = typeof body?.username === 'string' ? body.username.trim().slice(0, 200) : ''
  if (!username) throw createError({ statusCode: 400, statusMessage: 'Type the username of a Mindbody staff login.' })
  const admin = serverSupabaseServiceRole<Database>(event)
  const typed = typeof body?.password === 'string' ? body.password.slice(0, 200) : ''
  const password = typed || (await getAccountSecret(admin, accountId, 'mindbody_password'))
  if (!password) throw createError({ statusCode: 400, statusMessage: 'Type that login\'s password as well.' })

  let name: string
  try {
    ({ name } = await mindbodyCheckConnection({ apiKey: mindbodyApiKey(), siteId, username, password }))
  } catch (e) {
    if (e instanceof MindbodyError) {
      throw createError({ statusCode: e.statusCode >= 500 ? 502 : 400, statusMessage: e.message, data: e.activationLink ? { activationLink: e.activationLink } : undefined })
    }
    throw e
  }
  await setAccountSecret(admin, accountId, 'mindbody_site_id', siteId)
  await setAccountSecret(admin, accountId, 'mindbody_site_name', name)
  await setAccountSecret(admin, accountId, 'mindbody_username', username)
  if (typed) await setAccountSecret(admin, accountId, 'mindbody_password', typed)
  return { siteId, siteName: name, username }
})
