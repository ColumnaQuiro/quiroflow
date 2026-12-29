import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { creditRowCountsInBalance } from '~/utils/owing'
import type { MoneyCurrency } from '~/utils/money'
import { regionalLocale } from '~/utils/uiLanguage'
import { pdfFitOnPage, pdfRowHeight } from '~/server/utils/pdfTable'
import { accountCurrency } from '~/server/utils/accountMoney'

// PracticeHub's "Download/Send Statement" -- a PDF of the patient's whole
// Account Ledger (same merge logic as components/patients/AccountLedger.vue,
// re-derived server-side since that component's data lives client-side) plus
// a closing balance. Shared by the download and email-send endpoints.
export interface StatementRow {
  ref: string
  date: string
  description: string
  debitCents: number
  creditCents: number
}
export interface StatementDocumentData {
  patient: { firstName: string; lastName: string | null; email: string | null }
  clinic: { name: string; legalName: string | null; address: string | null; taxId: string | null; footerText: string | null } | null
  rows: StatementRow[]
  closingBalanceCents: number
  generatedAt: string
  // The account's currency (accounts.region); euros when left out.
  currency?: MoneyCurrency
}

/**
 * An amount as the statement writes it, in English: "€45.00" -- or "$45.00"
 * for a clinic in the United States.
 */
export function statementAmount(cents: number, currency: MoneyCurrency = 'EUR'): string {
  return `${currency === 'USD' ? '$' : '€'}${(cents / 100).toFixed(2)}`
}

export async function loadStatementDocumentData(supabase: SupabaseClient<Database>, patientId: string): Promise<StatementDocumentData | null> {
  const { data: patient } = await supabase.from('patients').select('first_name, last_name, email, account_id').eq('id', patientId).maybeSingle()
  if (!patient) return null

  const { data: invoices } = await supabase
    .from('invoices')
    .select('id, invoice_number, status, total_cents, created_at')
    .eq('patient_id', patientId)
    .order('created_at')

  // The clinic header is read live and is the account's first clinic, both on
  // purpose. A statement is generated "as of now" across every visit the
  // patient has had, possibly at several clinics, so there is no single
  // establishment it belongs to and no issue date to freeze it at. It is not a
  // fiscal document; the facturas it summarises carry their own frozen issuer.
  const [{ data: payments }, { data: credits }, { data: clinicRow }, { data: drawsIn }, { data: drawsOut }, currency] = await Promise.all([
    // By patient, not by their invoices: a statement that listed only payments
    // attached to an invoice would omit money on account and stop adding up.
    supabase.from('payments').select('id, amount_cents, method, paid_at').eq('patient_id', patientId),
    supabase.from('account_credits').select('id, amount_cents, reason, created_at, payment_id, is_spend, external_reference').eq('patient_id', patientId).order('created_at'),
    supabase.from('clinics').select('name, legal_name, address, tax_id, invoice_footer_text').eq('account_id', patient.account_id).order('created_at').limit(1).maybeSingle(),
    // Visits on a shared bono, from both sides (utils/owing sharedBonoBalanceCentsOf).
    supabase.from('shared_bono_draws').select('invoice_number, created_at, amount_cents').eq('patient_id', patientId),
    supabase.from('shared_bono_draws').select('invoice_number, created_at, amount_cents').eq('owner_patient_id', patientId),
    accountCurrency(supabase, patient.account_id),
  ])

  const rows: StatementRow[] = []
  for (const inv of invoices ?? []) {
    rows.push({
      ref: inv.invoice_number,
      date: inv.created_at,
      description: inv.status === 'void' ? 'Invoice (void)' : 'Invoice',
      debitCents: inv.status === 'void' ? 0 : inv.total_cents,
      creditCents: 0,
    })
  }
  // The closing balance is the sum of these rows, so they follow the balance's
  // own rule (patient_live_balances, utils/owing balanceCreditCentsOf): money
  // in, less what was charged, plus credit granted without a payment. A
  // 'credit' payment is not money, a credit row restating a payment is that
  // payment again, and a spend row moves nothing -- listed, each one counted
  // the same euros a second time, and a statement for a patient who had paid
  // exactly what they were charged did not close at zero.
  ;(payments ?? []).filter((p) => p.method !== 'credit').forEach((p, i) => {
    rows.push({ ref: `PAY-${i + 1}`, date: p.paid_at, description: `Payment — ${p.method}`, debitCents: 0, creditCents: p.amount_cents })
  })
  ;(credits ?? []).filter(creditRowCountsInBalance).forEach((c, i) => {
    rows.push({
      ref: `CR-${i + 1}`,
      date: c.created_at,
      description: c.reason ?? 'Account credit',
      debitCents: c.amount_cents < 0 ? -c.amount_cents : 0,
      creditCents: c.amount_cents > 0 ? c.amount_cents : 0,
    })
  })
  // A visit on someone else's bono was paid with the owner's money: credited
  // here to whoever had it, against the receipt above, and charged to the
  // owner, whose payment for the bono is on their statement. Without these
  // rows the statement closed on the phantom debt and phantom credit the
  // balance no longer shows (20261205192418).
  for (const d of drawsIn ?? []) {
    rows.push({ ref: d.invoice_number ?? '', date: d.created_at ?? '', description: 'Paid from a shared bono', debitCents: 0, creditCents: d.amount_cents ?? 0 })
  }
  for (const d of drawsOut ?? []) {
    rows.push({ ref: d.invoice_number ?? '', date: d.created_at ?? '', description: 'Your bono, used by a family member', debitCents: d.amount_cents ?? 0, creditCents: 0 })
  }
  rows.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())

  const closingBalanceCents = rows.reduce((sum, r) => sum + r.creditCents - r.debitCents, 0)

  return {
    patient: { firstName: patient.first_name, lastName: patient.last_name, email: patient.email },
    clinic: clinicRow
      ? { name: clinicRow.name, legalName: clinicRow.legal_name, address: clinicRow.address, taxId: clinicRow.tax_id, footerText: clinicRow.invoice_footer_text }
      : null,
    rows,
    closingBalanceCents,
    generatedAt: new Date().toISOString(),
    currency,
  }
}

export async function generateStatementPdf(data: StatementDocumentData): Promise<Buffer> {
  const { default: PDFDocument } = await import('pdfkit')
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 })
    const chunks: Buffer[] = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    if (data.clinic) {
      doc.fontSize(14).font('Helvetica-Bold').text(data.clinic.name)
      doc.fontSize(10).font('Helvetica').fillColor('#555')
      if (data.clinic.legalName) doc.text(data.clinic.legalName)
      if (data.clinic.address) doc.text(data.clinic.address)
      if (data.clinic.taxId) doc.text(`Tax ID: ${data.clinic.taxId}`)
      doc.moveDown(1.5)
    }

    // Dates as the account's region writes them ("Dec 17, 2026" in the US),
    // known here by its currency, which is the region's.
    const dateLocale = regionalLocale('en-GB', data.currency === 'USD' ? 'us' : 'eu')
    doc.fillColor('#000').fontSize(18).font('Helvetica-Bold').text('Account Statement')
    doc
      .fontSize(10)
      .font('Helvetica')
      .fillColor('#555')
      .text(`Generated ${new Date(data.generatedAt).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' })}`)
    doc.moveDown(1)

    doc.fillColor('#000').fontSize(12).font('Helvetica-Bold').text(`${data.patient.firstName} ${data.patient.lastName ?? ''}`.trim())
    doc.moveDown(1.5)

    const col = { ref: 50, date: 115, desc: 195, debit: 385, credit: 465 }
    let y = doc.y
    doc.fontSize(9).font('Helvetica-Bold').fillColor('#000')
    doc.text('Ref', col.ref, y)
    doc.text('Date', col.date, y)
    doc.text('Description', col.desc, y)
    doc.text('Debit', col.debit, y, { width: 70, align: 'right' })
    doc.text('Credit', col.credit, y, { width: 80, align: 'right' })
    doc
      .moveTo(50, y + 14)
      .lineTo(545, y + 14)
      .strokeColor('#ddd')
      .stroke()

    y += 20
    doc.font('Helvetica').fillColor('#333').fontSize(8.5)
    for (const row of data.rows) {
      const rowHeight = pdfRowHeight(doc, [{ text: row.description, width: 185 }, { text: row.ref, width: 60 }], 16)
      y = pdfFitOnPage(doc, y, rowHeight)
      doc.text(row.ref, col.ref, y, { width: 60 })
      doc.text(new Date(row.date).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' }), col.date, y, { width: 75 })
      doc.text(row.description, col.desc, y, { width: 185 })
      doc.text(row.debitCents > 0 ? statementAmount(row.debitCents, data.currency) : '', col.debit, y, { width: 70, align: 'right' })
      doc.text(row.creditCents > 0 ? statementAmount(row.creditCents, data.currency) : '', col.credit, y, { width: 80, align: 'right' })
      y += rowHeight
    }

    if (y > 740) {
      doc.addPage()
      y = 50
    }
    doc
      .moveTo(50, y + 4)
      .lineTo(545, y + 4)
      .strokeColor('#ddd')
      .stroke()
    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor('#000')
      .text(
        `Closing balance: ${statementAmount(Math.abs(data.closingBalanceCents), data.currency)} ${data.closingBalanceCents < 0 ? 'due' : 'credit'}`,
        col.debit,
        y + 14,
        { width: 200, align: 'right' },
      )

    if (data.clinic?.footerText) {
      doc.font('Helvetica').fontSize(9).fillColor('#777').text(data.clinic.footerText, 50, y + 50, { width: 495 })
    }

    doc.end()
  })
}
