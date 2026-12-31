// What "Send payment link" shows before sending: the link, and the message
// exactly as the patient would read it on each channel, or why WhatsApp cannot. A POST
// because the link's token is made the first time.
export default defineEventHandler(async (event) => {
  const access = await requirePermission(event, 'billing_access')
  const { link, blocker, message, patientId, sms, email } = await preparePaymentLink(event, access, getRouterParam(event, 'id')!)
  return { link, blocker, text: message?.text ?? null, patientId, sms, email }
})
