// What "Send payment link" shows before sending: the link, and the WhatsApp
// exactly as the patient would read it, or why it can only be copied. A POST
// because the link's token is made the first time.
export default defineEventHandler(async (event) => {
  const access = await requirePermission(event, 'billing_access')
  const { link, blocker, message } = await preparePaymentLink(event, access, getRouterParam(event, 'id')!)
  return { link, blocker, text: message?.text ?? null }
})
