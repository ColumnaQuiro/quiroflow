import { consentCaller, recordApproval } from '~/server/utils/oauthConsent'

// Approve or refuse an AI assistant's request, from pages/oauth/consent.vue.
// Returns where to send the person back: the assistant's own redirect, with
// a code or with access_denied.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ authorization_id?: string; approve?: boolean }>(event)
  const id = String(body?.authorization_id ?? '')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'Missing authorization id' })
  const caller = await consentCaller(event)

  if (body?.approve !== true) {
    const { data, error } = await caller.user.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true })
    if (error || !data) throw createError({ statusCode: 404, statusMessage: 'This request has expired.' })
    return { redirect_url: data.redirect_url }
  }

  if (caller.trialAccount) {
    throw createError({ statusCode: 403, statusMessage: 'AI assistants can be connected once the clinic subscribes, not during the free trial.' })
  }
  if (!caller.canConnect) {
    throw createError({ statusCode: 403, statusMessage: 'Your role does not allow connecting AI assistants.' })
  }
  // Recorded first: the database ties the assistant's session to this row
  // when the code is exchanged, which can be moments after Supabase approves.
  await recordApproval(event, caller, id)
  const { data, error } = await caller.user.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
  if (error || !data) throw createError({ statusCode: 404, statusMessage: 'This request has expired. Start connecting the assistant again.' })
  return { redirect_url: data.redirect_url }
})
