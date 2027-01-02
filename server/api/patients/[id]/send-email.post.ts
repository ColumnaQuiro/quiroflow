import { serverSupabaseServiceRole } from '#supabase/server'
import { deliverEmail, sendResendEmail } from '~/server/utils/resend'
import { EmailDeferred, withEmailScope } from '~/server/utils/emailBudget'
import { unsubscribeClinicName, unsubscribeLinks } from '~/server/utils/unsubscribe'
import { unsubscribeFooterHtml, unsubscribeHeaders } from '~/utils/automationEmail'
import { emailGreeting } from '~/utils/formToFillMessage'

const escapeName = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Send a patient a plain message by email.
//
// This exists because of a WhatsApp message that fails. WhatsApp refuses for
// reasons that have nothing to do with the patient being reachable -- the
// 24-hour window closed, the template was never approved, the number is not
// opted in -- and in every one of those cases the clinic still has an email
// address and something that needs saying. Until now the only way to use it
// was to leave the app.
//
// Deliberately not a template system. The caller supplies the words, which
// for the fallback path are the words WhatsApp would have sent, so nobody
// has to rewrite the message to send it a second way.
//
// The guards are the same three the WhatsApp sender applies, and for the
// same reasons: a minor's messages go to their tutor, a do-not-contact
// patient is not contacted on any channel, and neither rule is worth
// re-deciding per channel.
export default defineEventHandler(async (event) => {
  const patientId = getRouterParam(event, 'id')
  const body = await readBody<{
    subject?: string
    body?: string
    /** The language the words are in, for the greeting above them. The patient's own when absent. */
    language?: string
    /** One of a list (BulkSendModal), not a person writing to them: stops at "do not contact". */
    bulk?: boolean
    /** The list is advertising (Recalls): only who agreed to it, with the way out under it. */
    marketing?: boolean
  }>(event)
  if (!patientId || !body?.body?.trim()) {
    throw createError({ statusCode: 400, statusMessage: 'A message body is required' })
  }

  const { supabase, teamMember } = await requirePermission(event, 'recalls_access')

  const { data: patient } = await supabase
    .from('patients')
    .select('id, first_name, email, is_minor, do_not_contact, marketing_channels, preferred_language')
    .eq('id', patientId)
    .maybeSingle()
  if (!patient) {
    throw createError({ statusCode: 404, statusMessage: 'Patient not found' })
  }
  // Only a minor, for an email a person writes to this one patient; "do not
  // contact" stops automatic messages and lists (below), not that.
  if (patient.is_minor) {
    throw createError({ statusCode: 400, statusMessage: 'This patient must not be contacted directly' })
  }
  if (!patient.email) {
    throw createError({ statusCode: 400, statusMessage: 'Patient has no email address' })
  }

  if ((body.bulk || body.marketing) && patient.do_not_contact) {
    throw createError({ statusCode: 400, statusMessage: 'This patient has asked not to be contacted' })
  }
  if (body.marketing && !(patient.marketing_channels ?? []).includes('email')) {
    throw createError({ statusCode: 400, statusMessage: 'This patient has not agreed to receive offers by email' })
  }

  const subject = body.subject?.trim() || 'A message from your clinic'
  // The body arrives as the plain text a person typed or a template
  // rendered. Escaped, then newlines become breaks -- so a message cannot
  // carry markup into the patient's inbox, and a two-paragraph message does
  // not arrive as one run-on line.
  const escaped = body.body
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br />')
  const html = `<div style="font-family:sans-serif;font-size:15px;line-height:1.6">
      <p>${escapeName(emailGreeting(patient.first_name, body.language ?? patient.preferred_language))}</p>
      <p>${escaped}</p>
    </div>`

  // A list takes from the day's budget for campaigns, not from the part kept
  // for reminders and confirmations (emailBudget.ts).
  const inBulk = <T>(send: () => Promise<T>) => withEmailScope({ kind: 'bulk', accountId: teamMember.account_id }, send).catch((e) => {
    if (e instanceof EmailDeferred && e.reason === 'provider') throw createError({ statusCode: 503, statusMessage: 'Emails are not going out right now. Try again in half an hour.' })
    if (e instanceof EmailDeferred) throw createError({ statusCode: 429, statusMessage: "Today's limit of emails to lists has been reached. Send the rest tomorrow." })
    throw e
  })
  let sent: { id: string | null }
  if (body.marketing) {
    const links = unsubscribeLinks(getRequestURL(event).origin, 'patient', patient.id)
    if (!links) throw createError({ statusCode: 500, statusMessage: 'The unsubscribe link could not be made, so nothing was sent' })
    const clinicName = await unsubscribeClinicName(supabase, teamMember.account_id)
    const { id } = await inBulk(() => deliverEmail({ to: patient.email!, subject, html: `${html}${unsubscribeFooterHtml(links.page, clinicName, body.language ?? patient.preferred_language)}`, headers: unsubscribeHeaders(links), accountId: teamMember.account_id }))
    sent = { id }
  } else if (body.bulk) {
    sent = await inBulk(() => deliverEmail({ to: patient.email!, subject, html, accountId: teamMember.account_id }))
  } else {
    sent = await sendResendEmail({ to: patient.email, subject, html, accountId: teamMember.account_id })
  }

  // Recorded after the send and never allowed to fail it: the mail has gone
  // by this point, and throwing over a bookkeeping row would tell the caller
  // it never went and invite them to send it twice.
  //
  // With the service role: email_messages has a read policy for staff and no
  // insert policy at all ("written only by the server and the webhook"), so
  // the caller's own client was refused on every send and the message never
  // reached the Communications log or its delivery events (JAVASCRIPT-NUXT-34).
  // The guard above has already checked the caller may send to this patient.
  if (sent.id) {
    const admin = serverSupabaseServiceRole(event)
    const { error } = await admin.from('email_messages').insert({
      account_id: teamMember.account_id,
      provider_message_id: sent.id,
      patient_id: patient.id,
      recipient_email: patient.email,
      subject,
    })
    if (error) console.error(`[patients] could not record email ${sent.id}: ${error.message}`)
  }

  return { sent: true, to: patient.email }
})
