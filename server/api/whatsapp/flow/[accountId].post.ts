import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { getAccountSecret } from '~/server/utils/accountSecrets'
import { afterCalendarBooked } from '~/server/utils/whatsappCalendarSend'
import { answerCalendar, type CalendarBooking, type FlowRequest } from '~/server/utils/whatsappCalendarScreens'
import { decryptFlowRequest, encryptFlowResponse, isFlowEnvelope } from '~/server/utils/whatsappFlowCrypto'
import { webhookMayActOnAccount } from '~/server/utils/whatsappWebhookAuth'

// Where Meta asks for each screen of the calendar inside WhatsApp
// (whatsappCalendarScreens.ts). No session: Meta signs the request, as it does
// the webhook, and encrypts it for the clinic's own key. The statuses are the
// ones its documentation gives a meaning to: 432 for a signature that is not
// Meta's, 421 to make the phone fetch the public key again.
export default defineEventHandler(async (event) => {
  const accountId = getRouterParam(event, 'accountId') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  const rawBody = await readRawBody(event, false)
  if (!rawBody) throw createError({ statusCode: 400, statusMessage: 'Empty request body.' })
  const service = serverSupabaseServiceRole<Database>(event)

  const signatureHeader = getHeader(event, 'x-hub-signature-256')
  if (!signatureHeader || !(await webhookMayActOnAccount({ kind: 'signature', signatureHeader }, accountId, rawBody, service))) {
    throw createError({ statusCode: 432, statusMessage: 'Could not verify the signature.' })
  }

  const privateKey = await getAccountSecret(service, accountId, 'whatsapp_flow_private_key')
  let opened: ReturnType<typeof decryptFlowRequest<FlowRequest>>
  try {
    const envelope = JSON.parse(rawBody.toString('utf8'))
    if (!privateKey || !isFlowEnvelope(envelope)) throw new Error('nothing to open it with')
    opened = decryptFlowRequest<FlowRequest>(envelope, privateKey)
  } catch {
    throw createError({ statusCode: 421, statusMessage: 'Could not decrypt the request.' })
  }
  const { request, key } = opened
  setHeader(event, 'content-type', 'text/plain')

  if (request.action === 'ping') return encryptFlowResponse({ data: { status: 'active' } }, key)
  // A screen the phone could not draw: noted, and all Meta wants back is that.
  if (request.data?.error) {
    console.error(`[whatsapp-calendar] the phone refused screen ${request.screen} for account ${accountId}: ${request.data.error} ${request.data.error_message ?? ''}`)
    return encryptFlowResponse({ data: { acknowledged: true } }, key)
  }

  const booked: CalendarBooking[] = []
  const answer = await answerCalendar(event, service, accountId, request, (booking) => booked.push(booking))
  // Not waited for: the phone gives a screen ten seconds.
  for (const booking of booked) void afterCalendarBooked(event, service, booking)
  return encryptFlowResponse(answer, key)
})
