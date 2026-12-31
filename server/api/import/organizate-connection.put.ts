import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { getAccountSecret, setAccountSecret } from '~/server/utils/accountSecrets'
import { OrganizateClient, OrganizateError, OrganizateLimitError } from '~/server/utils/organizate'

// Saves the Organízate connection: the clinic's centre code and one of its
// logins. The password is write-only, in account_secrets; leaving it empty
// keeps the one already stored.
//
// The login is tried before anything is saved, so a mistyped code is named
// here rather than by a failed import, and the session it opens is kept for
// the import to use.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'data_admin')
  const accountId = teamMember.account_id
  const body = await readBody<{ centre?: string; username?: string; password?: string }>(event)
  const centre = typeof body?.centre === 'string' ? body.centre.trim().slice(0, 40) : ''
  const username = typeof body?.username === 'string' ? body.username.trim().slice(0, 200) : ''
  if (!centre || !username) throw createError({ statusCode: 400, statusMessage: 'Type the Organízate centre code and username.' })
  const admin = serverSupabaseServiceRole<Database>(event)
  const typed = typeof body?.password === 'string' ? body.password.slice(0, 200) : ''
  const password = typed || (await getAccountSecret(admin, accountId, 'organizate_password'))
  if (!password) throw createError({ statusCode: 400, statusMessage: 'Type that login\'s password as well.' })

  let session = ''
  try {
    await new OrganizateClient({ centre, username, password }, { load: async () => null, save: async (cookie) => { session = cookie } }).signIn()
  } catch (e) {
    if (e instanceof OrganizateLimitError) throw createError({ statusCode: 429, statusMessage: e.message })
    if (e instanceof OrganizateError) throw createError({ statusCode: e.statusCode >= 500 ? 502 : 400, statusMessage: e.message })
    throw e
  }
  await setAccountSecret(admin, accountId, 'organizate_centre', centre)
  await setAccountSecret(admin, accountId, 'organizate_username', username)
  if (typed) await setAccountSecret(admin, accountId, 'organizate_password', typed)
  await setAccountSecret(admin, accountId, 'organizate_session', session)
  return { centre, username }
})
