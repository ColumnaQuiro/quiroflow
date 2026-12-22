import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { terminalStripeFor } from '~/server/utils/stripeTerminal'
import { currencyForRegion, formatMoney } from '~/utils/money'

// A receipt for a Tap to Pay attempt that was NOT approved, emailed to the
// patient from the checkout ("Send the patient a receipt"). Apple requires
// that the customer can have a digital receipt of a declined transaction too
// (Tap to Pay on iPhone App Requirements 5.10); an approved one has the
// clinic's ordinary receipt (/api/invoices/[id]/send).
//
// Built from Stripe, not from the app: the PaymentIntent must be one this
// clinic created for Tap to Pay, and what is written -- amount, card, the
// reason, the time -- is read from its last charge attempt. Nothing is
// recorded: a declined card moved no money.
export default defineEventHandler(async (event) => {
  const { supabase, teamMember } = await requirePermission(event, 'billing_access')
  const body = await readBody<{ paymentIntentId?: string }>(event)
  const id = body?.paymentIntentId
  if (!id || !id.startsWith('pi_')) throw createError({ statusCode: 400, statusMessage: 'paymentIntentId is required' })

  const { account, stripe, options } = await terminalStripeFor(event, teamMember.account_id)
  let intent
  try {
    intent = await stripe.paymentIntents.retrieve(id, { expand: ['latest_charge'] }, options)
  } catch {
    throw createError({ statusCode: 404, statusMessage: 'Payment not found' })
  }
  if (intent.metadata?.account_id !== teamMember.account_id || intent.metadata?.source !== 'terminal' || !intent.metadata?.invoice_id) {
    throw createError({ statusCode: 404, statusMessage: 'Payment not found' })
  }
  if (intent.status === 'succeeded') throw createError({ statusCode: 400, statusMessage: 'This payment was approved: send the receipt instead.' })

  // Through the staff member's own client: their patient scope decides
  // whether they may write to this patient.
  const { data: invoice } = await supabase
    .from('invoices')
    .select('invoice_number, patient_id, patients(first_name, email, preferred_language)')
    .eq('id', intent.metadata.invoice_id)
    .eq('account_id', teamMember.account_id)
    .maybeSingle()
  const patient = (invoice as unknown as { patients: { first_name: string | null; email: string | null; preferred_language: string | null } | null } | null)?.patients
  if (!invoice || !patient) throw createError({ statusCode: 404, statusMessage: 'Invoice not found' })
  if (!patient.email) throw createError({ statusCode: 400, statusMessage: 'Patient has no email address' })

  const service = serverSupabaseServiceRole<Database>(event)
  const { data: clinic } = await service.from('clinics').select('name, timezone').eq('account_id', account.id).order('created_at').limit(1).maybeSingle()

  const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null
  const card = charge?.payment_method_details?.card_present ?? null
  const en = (patient.preferred_language || (account.region === 'us' ? 'en' : 'es')).startsWith('en')
  const money = formatMoney(intent.amount, { currency: currencyForRegion(account.region) })
  const when = new Date((charge?.created ?? intent.created) * 1000).toLocaleString(en ? 'en-US' : 'es-ES', {
    timeZone: clinic?.timezone || 'Europe/Madrid',
    dateStyle: 'long',
    timeStyle: 'short',
  })
  const reason = charge?.failure_message || intent.last_payment_error?.message || (en ? 'The payment was not completed.' : 'El pago no se completó.')
  const cardLine = card?.last4 ? `${(card.brand ?? '').toUpperCase()} ···· ${card.last4}` : null
  const clinicName = clinic?.name || account.name
  const rows: [string, string][] = [
    [en ? 'Amount' : 'Importe', money],
    [en ? 'Result' : 'Resultado', en ? 'Not approved' : 'No aprobado'],
    [en ? 'Reason' : 'Motivo', reason],
    ...(cardLine ? ([[en ? 'Card' : 'Tarjeta', cardLine]] as [string, string][]) : []),
    [en ? 'Date' : 'Fecha', when],
    [en ? 'Receipt' : 'Recibo', invoice.invoice_number],
    [en ? 'Reference' : 'Referencia', intent.id],
  ]
  const html = `
    <div style="font-family:sans-serif">
      <h2>${en ? 'Card payment not completed' : 'Pago con tarjeta no completado'}</h2>
      <p>${en ? `Hi ${escapeHtml(patient.first_name ?? '')},` : `Hola ${escapeHtml(patient.first_name ?? '')}:`}</p>
      <p>${
        en
          ? `A card payment at ${escapeHtml(clinicName)} was not approved, and nothing was charged to your card.`
          : `Un pago con tarjeta en ${escapeHtml(clinicName)} no se ha aprobado y no se ha cobrado nada en tu tarjeta.`
      }</p>
      <table style="border-collapse:collapse">
        ${rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#666">${k}</td><td style="padding:4px 0">${escapeHtml(v)}</td></tr>`).join('')}
      </table>
    </div>
  `
  await sendResendEmail({
    to: patient.email,
    subject: en ? `Card payment not completed · ${clinicName}` : `Pago con tarjeta no completado · ${clinicName}`,
    html,
    accountId: account.id,
  })
  return { sent: true }
})

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
