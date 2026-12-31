// Sends the receipt's payment link to the patient it belongs to, on the channel
// the body names (WhatsApp when it names none). It names no recipient and no
// amount on purpose.
import { readSendChannel } from '~/utils/sendRoutes'

export default defineEventHandler(async (event) => {
  const access = await requirePermission(event, 'billing_access')
  const body = await readBody<{ channel?: unknown } | null>(event).catch(() => null)
  return sendPaymentLink(event, access, getRouterParam(event, 'id')!, readSendChannel(body?.channel) ?? 'whatsapp')
})
