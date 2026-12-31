// "Enviar" lists only the channels the clinic has, so a spec that sends by
// WhatsApp has to connect one first. Nothing here reaches Meta: the spec stubs
// the template list and the send, or starts the Graph stub.
export function connectWhatsapp(accountId: string) {
  cy.task('db:setWhatsappBusinessAccount', { accountId, businessAccountId: `waba-${Date.now()}` })
  cy.task('db:setAccountWhatsappToken', { accountId, token: 'wa-test-token' })
}
