import { consentCaller, recordApproval } from '~/server/utils/oauthConsent'

// What pages/oauth/consent.vue shows: which assistant is asking, and
// whether the person's role lets them connect one. When they approved this
// assistant before, Supabase approves the new request by itself as soon as
// it is read and answers only with where to send them back; that approval
// is recorded here, as decide.post.ts records a fresh one, before the page
// follows it (server/utils/oauthConsent.ts says why).
export default defineEventHandler(async (event) => {
  const id = String(getQuery(event).id ?? '')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'Missing authorization id' })
  const caller = await consentCaller(event)

  const { data, error } = await caller.user.auth.oauth.getAuthorizationDetails(id)
  if (error || !data) throw createError({ statusCode: 404, statusMessage: 'This request has expired. Start connecting the assistant again.' })

  if ('redirect_url' in data) {
    if (caller.canConnect) await recordApproval(event, caller, id)
    return { redirect_url: data.redirect_url }
  }

  return {
    authorization_id: data.authorization_id,
    client: { name: data.client.name, uri: data.client.uri ?? null, logo_uri: data.client.logo_uri ?? null },
    redirect_uri: data.redirect_uri,
    can_connect: caller.canConnect,
    trial_account: caller.trialAccount,
  }
})
