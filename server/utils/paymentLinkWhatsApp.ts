// "Send payment link" in a patient's Money tab: the message with the link for
// one unpaid receipt, shown before it goes, and the send itself. The wording
// and the template are utils/paymentLinkMessage.ts.
//
// The link is the lasting one (/api/pay/<token>), not a Stripe Checkout page:
// a patient who opens the chat two days later still gets to pay, and pays what
// is owed then. Both routes take an invoice id and nothing that names a
// recipient or an amount.

import type { H3Event } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { currencyForRegion, formatMoney } from '~/utils/money'
import { PAYMENT_LINK_TEMPLATE, paymentLinkEmail, paymentLinkSms, paymentLinkText, paymentLinkVariables, type PaymentLinkBlocker, type PaymentLinkFacts } from '~/utils/paymentLinkMessage'
import { accountRegionOf } from '~/server/utils/accountMoney'
import { resolveTemplateVariant } from '~/server/utils/appointmentNotifications'
import { invoiceToPay } from '~/server/utils/invoiceCheckout'
import { invoicePayToken } from '~/server/utils/invoicePayLink'
import { patientWhatsAppNumber } from '~/server/utils/invoiceWhatsApp'
import { storedMessageText } from '~/server/utils/storedMessageText'
import { fillTemplateComponents, templateSendValues } from '~/server/utils/whatsappTemplateFill'
import { sendWhatsAppTemplate } from '~/server/utils/whatsappSend'
import { patientSendRoutes } from '~/server/utils/patientSendRoutes'
import { sendResendEmail } from '~/server/utils/resend'
import { activeSmsNumber, sendSms } from '~/server/utils/smsSend'
import type { SendChannel } from '~/utils/sendRoutes'

const BLOCKER_MESSAGES: Record<PaymentLinkBlocker, string> = {
  not_connected: 'WhatsApp is not connected. Connect it in Settings > Integrations.',
  no_template: 'The payment link template is not approved yet. See Settings > Messages.',
  unreachable: 'WhatsApp did not answer. Try again.',
  minor: 'This patient is under age, so nothing is sent to them by WhatsApp.',
  no_phone: 'This patient has no phone number on file',
  bad_phone: "This patient's phone number could not be formatted for WhatsApp",
}

interface Access {
  supabase: SupabaseClient<Database>
  teamMember: { id: string; account_id: string }
}

/** The link for one receipt, and the message it would go in, or why it cannot. */
export async function preparePaymentLink(event: H3Event, { supabase, teamMember }: Access, invoiceId: string) {
  const accountId = teamMember.account_id
  // The caller's own client: their patient scope decides which receipts exist.
  const { data: invoice } = await supabase
    .from('invoices')
    .select('id, account_id, patient_id, appointment_id, invoice_number, status, total_cents, is_refund, pay_token')
    .eq('id', invoiceId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!invoice) throw createError({ statusCode: 404, statusMessage: 'Invoice not found' })
  const { remainingCents } = await invoiceToPay(event, invoice)

  const admin = serverSupabaseServiceRole<Database>(event)
  const token = await invoicePayToken(admin, invoice)
  if (!token) throw createError({ statusCode: 500, statusMessage: 'The payment link could not be created.' })
  const link = `${getRequestURL(event).origin}/api/pay/${token}`

  const [{ data: visit }, { data: clinics }, region, { data: named }] = await Promise.all([
    invoice.appointment_id ? supabase.from('appointments').select('starts_at, clinic_id').eq('id', invoice.appointment_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from('clinics').select('id, name, timezone').eq('account_id', accountId).is('archived_at', null).order('created_at'),
    accountRegionOf(supabase, accountId),
    invoice.patient_id ? supabase.from('patients').select('id, first_name, preferred_language').eq('id', invoice.patient_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const clinic = clinics?.find((c) => c.id === visit?.clinic_id) ?? clinics?.[0]
  const facts: PaymentLinkFacts = {
    firstName: (named?.first_name ?? '').trim(),
    clinicName: clinic?.name ?? '',
    receiptNumber: invoice.invoice_number,
    visitAt: visit?.starts_at ?? null,
    timeZone: clinic?.timezone || 'Europe/Madrid',
    amount: formatMoney(remainingCents, { currency: currencyForRegion(region) }),
    link,
    region,
  }
  const base = { link, patientId: invoice.patient_id, invoiceNumber: invoice.invoice_number, sms: paymentLinkSms(facts), email: paymentLinkEmail(facts, named?.preferred_language) }
  const blocked = (blocker: PaymentLinkBlocker) => ({ ...base, blocker, message: null })

  const { data: account } = await supabase.from('accounts').select('whatsapp_phone_number_id, whatsapp_business_account_id, whatsapp_access_token').eq('id', accountId).maybeSingle()
  await withMessagingTokens(accountId, account)
  if (!account?.whatsapp_phone_number_id || !account.whatsapp_access_token || !account.whatsapp_business_account_id) return blocked('not_connected')

  const { patient, to, blocker } = await patientWhatsAppNumber(supabase, accountId, invoice.patient_id)
  if (blocker || !patient || !to) return blocked(blocker ?? 'no_phone')

  let variant: Awaited<ReturnType<typeof resolveTemplateVariant>>
  try {
    variant = await resolveTemplateVariant(account.whatsapp_business_account_id, account.whatsapp_access_token, PAYMENT_LINK_TEMPLATE, 'es', patient.preferred_language)
  } catch {
    return blocked('unreachable')
  }
  if (!variant) return blocked('no_template')

  const kept = await templateSendValues(serverSupabaseServiceRole<Database>(event), accountId, PAYMENT_LINK_TEMPLATE, variant.language).catch(() => null)
  const variables = paymentLinkVariables(
    variant.bodyText,
    { ...facts, firstName: (patient.first_name ?? '').trim() },
    variant.language,
    kept?.slots,
  )
  if (!variables) return blocked('no_template')

  return {
    ...base,
    blocker: null,
    message: {
      text: paymentLinkText(variant.bodyText, variables),
      variables,
      variant,
      to,
      patientId: patient.id,
      invoiceNumber: invoice.invoice_number,
      account: { whatsapp_phone_number_id: account.whatsapp_phone_number_id, whatsapp_access_token: account.whatsapp_access_token },
    },
  }
}

/** Sends it, and records it where a template send is recorded: the contact log and the patient's thread. */
export async function sendPaymentLink(event: H3Event, access: Access, invoiceId: string, channel: SendChannel = 'whatsapp'): Promise<{ sent: true }> {
  const prepared = await preparePaymentLink(event, access, invoiceId)
  if (channel !== 'whatsapp') return sendPaymentLinkWithoutWhatsApp(event, access, prepared, channel)
  const { message, blocker } = prepared
  if (!message) throw createError({ statusCode: 400, statusMessage: BLOCKER_MESSAGES[blocker] })
  const { supabase, teamMember } = access
  const admin = serverSupabaseServiceRole<Database>(event)

  let missing: string[] = []
  let wamid: string | null = null
  try {
    wamid = await sendWhatsAppTemplate(message.account, message.to, PAYMENT_LINK_TEMPLATE, message.variant.language, message.variables, undefined, async (components) => {
      const filled = await fillTemplateComponents(admin, teamMember.account_id, message.variant.template, components, { firstName: message.variables[0] ?? null, phone: message.to })
      missing = filled.missing
      if (missing.length) throw new Error('template part missing')
      return filled.components
    })
  } catch (err: any) {
    if (missing.length) {
      throw createError({ statusCode: 400, statusMessage: `This template has a part QuiroFlow cannot fill (${missing.join(', ')}). Edit it in Settings > Messages.` })
    }
    const metaError = err?.data?.error
    const metaMessage = metaError ? [metaError.message, metaError.error_data?.details].filter(Boolean).join(': ') : null
    throw createError({ statusCode: 502, statusMessage: metaMessage || 'WhatsApp send failed' })
  }

  const recorded = await Promise.all([
    supabase.from('contact_log').insert({
      account_id: teamMember.account_id,
      patient_id: message.patientId,
      action: 'sent_whatsapp',
      note: `Template: ${PAYMENT_LINK_TEMPLATE} (${message.invoiceNumber})`,
      created_by: teamMember.id,
    }),
    supabase.from('whatsapp_messages').insert({
      account_id: teamMember.account_id,
      patient_id: message.patientId,
      phone_number: message.to,
      wamid,
      direction: 'outbound',
      purpose: 'other',
      template_name: PAYMENT_LINK_TEMPLATE,
      status: 'sent',
      body_preview: storedMessageText(message.text),
    }),
  ])
  // It has gone: an error now would have them send it twice.
  for (const { error } of recorded) if (error) console.error(`[payment-link] ${message.invoiceNumber} sent but not recorded:`, error.message)
  return { sent: true }
}

/** The same link by text or email: checked again here, whatever the dialog showed. */
async function sendPaymentLinkWithoutWhatsApp(
  event: H3Event,
  { supabase, teamMember }: Access,
  prepared: Awaited<ReturnType<typeof preparePaymentLink>>,
  channel: 'sms' | 'email',
): Promise<{ sent: true }> {
  const accountId = teamMember.account_id
  const admin = serverSupabaseServiceRole<Database>(event)
  if (!prepared.patientId) throw createError({ statusCode: 400, statusMessage: 'This receipt has no patient to write to' })
  const [reach] = await patientSendRoutes(supabase, admin, accountId, [prepared.patientId], { as: 'person' })
  const route = reach?.routes.find((r) => r.channel === channel)
  if (!route || route.blocker || !route.to) throw createError({ statusCode: 400, statusMessage: channel === 'sms' ? 'This patient cannot be sent text messages' : 'This patient cannot be sent email' })

  if (channel === 'sms') {
    const from = await activeSmsNumber(admin, accountId)
    if (!from || !reach?.smsPhone) throw createError({ statusCode: 400, statusMessage: 'This patient cannot be sent text messages' })
    const { sent } = await sendSms(admin, { accountId, from, to: reach.smsPhone, text: prepared.sms, patientId: prepared.patientId, purpose: 'other' })
    if (!sent) throw createError({ statusCode: 502, statusMessage: 'The text could not be sent' })
    return { sent: true }
  }
  const { subject, text } = prepared.email
  const words = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br />')
  const { id } = await sendResendEmail({ to: route.to, subject, html: `<div style="font-family:sans-serif;font-size:15px;line-height:1.6"><p>${words}</p></div>`, accountId })
  if (id) {
    const { error } = await admin.from('email_messages').insert({ account_id: accountId, provider_message_id: id, patient_id: prepared.patientId, recipient_email: route.to, subject })
    if (error) console.error(`[payment-link] ${prepared.invoiceNumber} emailed but not recorded:`, error.message)
  }
  return { sent: true }
}
