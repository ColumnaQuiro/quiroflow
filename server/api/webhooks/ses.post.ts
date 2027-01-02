import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { confirmSnsSubscription, recordSesEvent, sesDeliveryEvent, verifySnsMessage, type SnsMessage } from '~/server/utils/sesEvents'

// Delivery events for the emails that went out through Amazon SES
// (server/utils/sesEmail.ts), posted by the SNS topic in
// infra/cdk/lib/email-stack.ts and recorded as the Resend and Brevo webhooks
// beside this one record theirs.
//
// The topic is NUXT_SES_EVENTS_TOPIC_ARN; unset, everything is refused. Its
// subscription confirms itself: SNS posts a confirmation here when it is made.
//
// SNS gives up at once on a 4xx and retries a 5xx for an hour, so what is not
// ours is 401, what cannot be used is 200, and only what may work later is 5xx.
export default defineEventHandler(async (event) => {
  let message: SnsMessage
  try {
    // SNS posts JSON as text/plain.
    message = JSON.parse((await readRawBody(event)) ?? '')
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Not JSON' })
  }

  const verified = await verifySnsMessage(message, String(useRuntimeConfig().sesEventsTopicArn ?? '')).catch((e) => {
    console.error('[ses-webhook] could not check the signature:', e?.message ?? e)
    throw createError({ statusCode: 503, statusMessage: 'Could not check the signature' })
  })
  if (!verified.ok) {
    // The reason is not returned to an unauthenticated caller.
    console.warn(`[ses-webhook] rejected: ${verified.reason}`)
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  if (message.Type === 'SubscriptionConfirmation') {
    await confirmSnsSubscription(message).catch((e) => {
      console.error('[ses-webhook] could not confirm the subscription:', e?.message ?? e)
      throw createError({ statusCode: 502, statusMessage: 'Could not confirm the subscription' })
    })
    console.info('[ses-webhook] subscription confirmed')
    return { confirmed: true }
  }
  if (message.Type !== 'Notification') return { ignored: message.Type }

  let payload: Record<string, any> | null
  try {
    payload = JSON.parse(message.Message)
  } catch {
    // SES's "Successfully validated SNS topic" when the destination is made.
    return { ignored: 'not an event' }
  }
  const delivery = sesDeliveryEvent(payload)
  if (!delivery) return { ignored: payload?.eventType ?? 'no event' }

  try {
    const recorded = await recordSesEvent(serverSupabaseServiceRole<Database>(event), delivery, getRequestURL(event).origin)
    return { recorded, type: delivery.type }
  } catch (e: any) {
    console.error(`[ses-webhook] ${delivery.type} for ${delivery.messageId}: ${e?.message ?? e}`)
    throw createError({ statusCode: 500, statusMessage: 'Could not record the event' })
  }
})
