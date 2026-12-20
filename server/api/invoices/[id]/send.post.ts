import { formatMoney } from '~/utils/money'

export default defineEventHandler(async (event) => {
  const invoiceId = getRouterParam(event, 'id')
  const { supabase } = await requirePermission(event, 'billing_access')

  const data = await loadInvoiceDocumentData(supabase, invoiceId!)
  if (!data) {
    throw createError({ statusCode: 404, statusMessage: 'Invoice not found' })
  }
  if (!data.patient.email) {
    throw createError({ statusCode: 400, statusMessage: 'Patient has no email address' })
  }

  const pdf = await generateInvoicePdf(data)

  // Spanish (English for a clinic in the US), and in the account's currency written its own way ("45,00 €",
  // "$45.00"): these go to patients. A line's description is typed by staff,
  // so it is escaped like the body.
  const money = (cents: number) => formatMoney(cents, { currency: data.currency })
  const rows = data.lineItems
    .map(
      (l) =>
        `<tr><td style="padding:4px 8px">${escapeHtml(l.description)}</td><td style="padding:4px 8px;text-align:right">${l.quantity}</td><td style="padding:4px 8px;text-align:right">${money(l.price_cents * l.quantity)}</td></tr>`,
    )
    .join('')

  // The clinic's own subject and message (Settings > Invoicing), with
  // {{clinic_name}} and {{patient_name}} (their first name) filled in; the
  // built-in wording when it has written none.
  const clinicName = data.clinic?.name ?? ''
  const fill = (text: string) =>
    text.replace(/\{\{\s*clinic_name\s*\}\}/g, clinicName).replace(/\{\{\s*patient_name\s*\}\}/g, data.patient.firstName)
  // A clinic in the United States writes to its patients in English, and
  // sends the visit's superbill with its receipt when Settings › Superbills
  // says so and the visit is one an insurer can reimburse (its type has a CPT
  // code). A superbill that cannot be built never stops the receipt.
  const us = data.region === 'us'
  let superbill: { filename: string; content: string } | null = null
  if (us) {
    try {
      const [{ data: inv }, { data: acct }] = await Promise.all([
        supabase.from('invoices').select('appointment_id, patient_id').eq('id', invoiceId!).maybeSingle(),
        supabase.from('accounts').select('superbill_email_after_visit').eq('id', data.accountId).maybeSingle(),
      ])
      if (inv?.appointment_id && inv.patient_id && acct?.superbill_email_after_visit) {
        const sb = await loadSuperbillData(supabase, inv.patient_id, { appointmentIds: [inv.appointment_id] })
        if (sb && sb.lines.length > 0) {
          const pdf = await generateSuperbillPdf(sb)
          superbill = { filename: `superbill-${sb.from}.pdf`, content: pdf.toString('base64') }
        }
      }
    } catch (err) {
      console.error('[invoices/send] superbill not attached', invoiceId, err)
    }
  }

  const intro = data.email?.body
    ? fill(data.email.body)
        .split(/\n{2,}/)
        .map((para) => `<p>${escapeHtml(para).replace(/\n/g, '<br>')}</p>`)
        .join('')
    : us
      ? `<p>Hi ${escapeHtml(data.patient.firstName)},</p>
      <p>Here is the receipt for your visit; the full PDF is attached.</p>`
      : `<p>Hola ${escapeHtml(data.patient.firstName)}:</p>
      <p>Te enviamos el recibo de tu visita; lo tienes completo en el PDF
      adjunto. La factura de lo que has pagado se emite por separado.</p>`

  const html = `
    <div style="font-family:sans-serif">
      <h2>${us ? 'Receipt' : 'Recibo'} ${data.invoiceNumber}</h2>
      ${intro}
      <table style="border-collapse:collapse;width:100%">
        <thead><tr><th align="left">${us ? 'Description' : 'Concepto'}</th><th align="right">${us ? 'Qty' : 'Cant.'}</th><th align="right">Total</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin-top:16px"><strong>Total: ${money(data.totalCents)}</strong></p>
      ${superbill ? `<p>Your superbill for this visit is attached too: if you have insurance, submit it to them to be reimbursed.</p>` : ''}
    </div>
  `

  await sendResendEmail({
    to: data.patient.email,
    subject: data.email?.subject ? fill(data.email.subject) : `${us ? 'Receipt' : 'Recibo'} ${data.invoiceNumber}`,
    html,
    attachments: [{ filename: `${data.invoiceNumber}.pdf`, content: pdf.toString('base64') }, ...(superbill ? [superbill] : [])],
    accountId: data.accountId,
  })

  return { sent: true }
})

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
