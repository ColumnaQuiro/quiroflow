import { serverSupabaseServiceRole } from '#supabase/server'
import { receptionistIncludedBy, requireReceptionist } from '~/server/utils/requireGrowth'
import { loadReceptionistActivity } from '~/server/utils/receptionistActivity'
import { loadReceptionistConfig, loadTypeChoices, readOpenClinics } from '~/server/utils/receptionist'
import { repliesThisMonth, trialAllowance } from '~/server/utils/receptionistUsage'

export default defineEventHandler(async (event) => {
  const { supabase, teamMember, subscription } = await requireReceptionist(event)
  const accountId = teamMember.account_id
  const service = serverSupabaseServiceRole(event)

  // Everything below is independent of everything else but the type choices
  // (which filter by the config), so it is all asked for at once. Awaited
  // one after another, as it was, it was about ten round trips in a row and
  // most of what the receptionist page waited on.
  //
  // Channel status is read from where it actually lives rather than stored
  // twice. A second copy would say "connected" the day after someone's
  // WhatsApp session expired.
  const accountRead = (async () => {
    const { data } = await supabase
      .from('accounts')
      .select('whatsapp_phone_number_id, whatsapp_access_token, instagram_user_id, instagram_access_token, messenger_page_id, webchat_enabled')
      .eq('id', accountId)
      .maybeSingle()
    await withMessagingTokens(accountId, data)
    return data
  })()
  const configRead = loadReceptionistConfig(supabase, accountId)
  const typesRead = configRead.then((config) => loadTypeChoices(supabase, accountId, config))
  // This month's replies, for the usage card and its warnings.
  const repliesRead = repliesThisMonth(supabase, accountId)
  // A trial that has bought nothing: its replies so far of the trial's
  // allowance, or null. With the service role, as the drafting reads it.
  const trialRead = trialAllowance(service, accountId)
  // What it has done, for the Overview (server/utils/receptionistActivity.ts).
  // In this response rather than a route of its own: one more file under
  // server/api tips Nitro's typed route map into TS2589 ("excessively
  // deep") in an unrelated $fetch call, as it did for #791.
  const activityRead = loadReceptionistActivity(service, accountId)
  // Where it can work, for the switches of an account with several clinics.
  const clinicsRead = readOpenClinics(supabase, accountId)
  const smsRead = supabase.from('sms_connections').select('status').eq('account_id', accountId).maybeSingle().then(({ data }) => data)
  // The first failure is thrown, as it was; Promise.all handles the rest.
  const [config, account, typeChoices, replies, trial, activity, clinics, smsNumber] = await Promise.all([configRead, accountRead, typesRead, repliesRead, trialRead, activityRead, clinicsRead, smsRead])

  const whatsappReady = Boolean(account?.whatsapp_phone_number_id && account?.whatsapp_access_token)
  // Receiving needs only the account id -- the webhook is shared with
  // WhatsApp and verified by the same app secret. The token is what replying
  // needs, so an account id alone is a real, working, half-connected state
  // and is reported as connected rather than as nothing.
  const instagramReady = Boolean(account?.instagram_user_id)
  const messengerReady = Boolean(account?.messenger_page_id)
  const webchatReady = Boolean(account?.webchat_enabled)

  return {
    config,
    ...typeChoices,
    clinics,
    channels: [
      {
        key: 'whatsapp',
        name: 'WhatsApp',
        status: whatsappReady ? 'connected' : 'not_set_up',
        statusLabel: whatsappReady ? 'Connected' : 'Not set up',
      },
      // Instagram is built. This said "Not available yet" for a day after it
      // shipped, while an Instagram lead sat in the Inbox -- a screen telling
      // an owner their clinic cannot do something it is doing.
      {
        key: 'instagram',
        name: 'Instagram DM',
        status: instagramReady ? 'connected' : 'not_set_up',
        statusLabel: instagramReady ? 'Connected' : 'Not set up',
      },
      // Stated as not built rather than omitted: an owner comparing this
      // screen to what they were sold should see which channels exist.
      {
        key: 'messenger',
        name: 'Facebook Messenger',
        status: messengerReady ? 'connected' : 'not_set_up',
        statusLabel: messengerReady ? 'Connected' : 'Not set up',
      },
      {
        key: 'web-chat',
        name: 'Web chat',
        status: webchatReady ? 'connected' : 'not_set_up',
        statusLabel: webchatReady ? 'Connected' : 'Not set up',
      },
      // US clinics only (sms_connections): a clinic without a number is not
      // shown a channel it cannot have.
      ...(smsNumber ? [{ key: 'sms', name: 'SMS', status: smsNumber.status === 'active' ? 'connected' : 'not_set_up', statusLabel: smsNumber.status === 'active' ? 'Connected' : 'Not set up' }] : []),
    ],
    testModelAvailable: Boolean(useRuntimeConfig().anthropicApiKey),
    // Why the clinic has it (Growth, the add-on, a trial), for the header.
    includedBy: receptionistIncludedBy(subscription),
    repliesThisMonth: replies,
    trialAllowance: trial,
    activity,
  }
})
