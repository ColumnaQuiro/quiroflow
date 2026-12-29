// Sends the receipt's payment link by WhatsApp to the patient it belongs to.
// The body names no recipient and no amount on purpose.
export default defineEventHandler(async (event) => {
  const access = await requirePermission(event, 'billing_access')
  return sendPaymentLink(event, access, getRouterParam(event, 'id')!)
})
