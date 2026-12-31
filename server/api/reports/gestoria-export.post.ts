import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { createZip, toCsv, type ZipEntry } from '~/server/utils/zipStore'
import { loadFacturaDocumentData } from '~/server/utils/facturaData'
import { generateInvoicePdf } from '~/server/utils/invoiceData'
import { mapWithConcurrency } from '~/server/utils/concurrency'
import { eurPlain, facturaBookRows, ivaSummary, ivaSummaryRows, paymentsByMethod, taxNameOf, type GestoriaFactura, type GestoriaPayment } from '~/utils/gestoriaExport'
import { isReceipt } from '~/utils/paymentReceipts'
import { methodLabelEs, visitRows, visitsSummary } from '~/utils/visitsExport'
import { loadPeriodVisits } from '~/server/utils/periodVisits'
import { loadImportedInvoices } from '~/server/utils/importedInvoices'
import { reportPeriod } from '~/server/utils/reportPeriod'
import { IMPORTED_CSV_NAMES, importedBlockSummary, importedCsvRows, importedOriginalParts } from '~/utils/importedInvoices'

// Reports > Gestoría: a period's facturas for the clinic's accountant
// (utils/gestoriaExport.ts). { from, to } as YYYY-MM-DD on the clinic's clock.
//   preview: true   the IVA summary and the money by method, for the page
//   otherwise       a ZIP -- the libro registro de facturas expedidas, the
//                   IVA summary, the payments and the visits (visitas.csv:
//                   who was seen, with their DNI, and what each visit was
//                   charged; utils/visitsExport.ts) -- stored privately and
//                   handed back as a link valid for an hour, as the GDPR
//                   export is: a function answers at most ~6 MB.
//   pdfPart: n      instead, a ZIP of the facturas' PDFs, the n-th group
//                   of PDF_PART (0-based). A PDF takes ~85 ms to make, and
//                   a function has ~10 s, so a period's PDFs come in parts.
//   originalsPart: n  the same for the PDFs the clinic issued in the program
//                   it had before, as they were imported.
// What that program invoiced (utils/importedInvoices.ts) goes in CSVs of its
// own, facturas and mere charges apart, and in no figure of QuiroFlow's: the
// numbering is another and its base and IVA are not on record.
// Billing and reports access both, as the income reports and the facturas
// themselves need.
const LINK_SECONDS = 3600
const KEEP_HOURS = 24
/** PDFs per part: comfortably inside a function's time. */
const PDF_PART = 80
/** Patients without a DNI named on the page; the count says how many more. */
const MISSING_DNI_SHOWN = 50

export default defineEventHandler(async (event) => {
  const { supabase, teamMember, subscription } = await requireAllPermissions(event, ['reports_access', 'billing_access'])
  const body = await readBody<{ from?: string; to?: string; pdfPart?: number; originalsPart?: number; preview?: boolean }>(event)
  // The preview is the page's own figures; the ZIP is the export.
  if (!body?.preview) assertDataExportAllowed(subscription)
  const { from: fromDay, to: toDay, start, end, tz } = await reportPeriod(supabase, body?.from, body?.to)
  const accountId = teamMember.account_id
  const service = serverSupabaseServiceRole<Database>(event)
  const partOf = (n: unknown) => (typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null)

  /** Keeps the ZIP privately, clears the ones left from before, and hands back a link. */
  async function handOver(entries: ZipEntry[], suffix = '') {
    const zip = createZip(entries)
    const folder = `${accountId}/exports`
    const { data: old } = await service.storage.from('patient-files').list(folder, { limit: 100 })
    const stale = (old ?? []).filter((f) => f.created_at && Date.now() - Date.parse(f.created_at) > KEEP_HOURS * 3_600_000).map((f) => `${folder}/${f.name}`)
    if (stale.length) await service.storage.from('patient-files').remove(stale)
    const fileName = `gestoria-${fromDay}-a-${toDay}${suffix}.zip`
    const path = `${folder}/${Date.now()}-${fileName}`
    const { error: uploadError } = await service.storage.from('patient-files').upload(path, zip, { contentType: 'application/zip' })
    if (uploadError) throw createError({ statusCode: 500, statusMessage: 'Could not store the export.' })
    const { data: signed } = await service.storage.from('patient-files').createSignedUrl(path, LINK_SECONDS, { download: fileName })
    if (!signed?.signedUrl) throw createError({ statusCode: 500, statusMessage: 'Could not create the download link.' })
    return { url: signed.signedUrl, fileName, expiresInSeconds: LINK_SECONDS }
  }

  const part = partOf(body?.pdfPart)
  const originalsPart = partOf(body?.originalsPart)
  // Not for a part of QuiroFlow's own PDFs, which holds nothing else.
  const imported = part === null ? await loadImportedInvoices(supabase, service, accountId, start, end, tz) : []

  if (originalsPart !== null && !body?.preview) {
    const files = importedOriginalParts(imported)[originalsPart]
    if (!files) throw createError({ statusCode: 400, statusMessage: 'No such part' })
    const read = await mapWithConcurrency(files, 6, async ({ name, file }) => {
      const { data } = await service.storage.from('patient-files').download(file.storage_path)
      return { name, data: data ? new Uint8Array(await data.arrayBuffer()) : null }
    })
    // One that cannot be read is named, never left out unsaid.
    const missing = read.filter((r) => !r.data).map((r) => r.name.split('/').pop()!)
    const entries = read.flatMap((r) => (r.data ? [{ name: r.name, data: r.data }] : []))
    if (!entries.length) throw createError({ statusCode: 500, statusMessage: 'Could not read the original invoices.' })
    return { ...(await handOver(entries, `-originales-${originalsPart + 1}`)), count: entries.length, missing }
  }

  // Every factura of the period, a page at a time (PostgREST answers 1,000).
  type Row = { id: string; number: string; kind: string; issued_at: string; description: string | null; amount_cents: number; tax_base_cents: number | null; tax_rate_bp: number | null; tax_amount_cents: number | null; tax_exemption_code: string | null; tax_type: string; recipient_name: string | null; recipient_nif: string | null; rectifies_factura_id: string | null; rectification_type: string | null; rectified_base_cents: number | null; rectified_tax_cents: number | null; payment_id: string | null; annulled_at: string | null }
  const rows: Row[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('facturas')
      .select('id, number, kind, issued_at, description, amount_cents, tax_base_cents, tax_rate_bp, tax_amount_cents, tax_exemption_code, tax_type, recipient_name, recipient_nif, rectifies_factura_id, rectification_type, rectified_base_cents, rectified_tax_cents, payment_id, annulled_at')
      .eq('account_id', accountId)
      .gte('issued_at', start)
      .lt('issued_at', end)
      .order('issued_at')
      .order('id')
      .range(from, from + 999)
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    rows.push(...((data as Row[] | null) ?? []))
    if (!data || data.length < 1000) break
  }

  // What each rectificativa corrects, and how each was paid.
  const numberOf = new Map(rows.map((r) => [r.id, r.number]))
  const missing = [...new Set(rows.map((r) => r.rectifies_factura_id).filter((id): id is string => !!id && !numberOf.has(id)))]
  if (missing.length) {
    const { data, error } = await supabase.from('facturas').select('id, number').in('id', missing)
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    for (const r of data ?? []) numberOf.set(r.id, r.number)
  }
  const methodOf = new Map<string, string>()
  const paymentIds = rows.map((r) => r.payment_id).filter((id): id is string => !!id)
  for (let i = 0; i < paymentIds.length; i += 200) {
    const { data, error } = await supabase.from('payments').select('id, method').in('id', paymentIds.slice(i, i + 200))
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    for (const p of data ?? []) methodOf.set(p.id, p.method)
  }
  const facturas: (GestoriaFactura & { id: string })[] = rows.map((r) => ({
    ...r,
    rectifies_number: r.rectifies_factura_id ? (numberOf.get(r.rectifies_factura_id) ?? null) : null,
    payment_method: r.payment_id ? (methodOf.get(r.payment_id) ?? null) : null,
  }))

  // Money in during the period, by method.
  const payments: GestoriaPayment[] = []
  const facturaOfPayment = new Map(rows.filter((r) => r.payment_id).map((r) => [r.payment_id!, r.number]))
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('payments').select('id, paid_at, amount_cents, method').eq('account_id', accountId).gte('paid_at', start).lt('paid_at', end).order('paid_at').order('id').range(from, from + 999)
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    for (const p of data ?? []) payments.push({ paid_at: p.paid_at, amount_cents: p.amount_cents, method: p.method, factura_number: facturaOfPayment.get(p.id) ?? null })
    if (!data || data.length < 1000) break
  }

  // The visits, for the page's counts and visitas.csv -- not for a part of PDFs.
  const visits = part === null ? await loadPeriodVisits(supabase, accountId, start, end) : []

  if (body?.preview) {
    const v = visitsSummary(visits, Date.now())
    const { data: clinicTax } = await supabase.rpc('factura_tax_type_of', { p_account_id: accountId })
    return {
      count: facturas.length,
      taxName: taxNameOf(facturas, clinicTax),
      iva: ivaSummary(facturas),
      byMethod: paymentsByMethod(payments),
      pdfParts: Math.ceil(facturas.length / PDF_PART),
      // No rows: the page only sums them.
      imported: imported.map(importedBlockSummary),
      originalParts: importedOriginalParts(imported).length,
      visits: { attended: v.attended, unmarked: v.unmarked, missingDniCount: v.missingDni.length, missingDni: v.missingDni.slice(0, MISSING_DNI_SHOWN) },
    }
  }

  const { data: methodRows } = await supabase.from('payment_methods').select('key, name').eq('account_id', accountId)
  const methodName = new Map((methodRows ?? []).map((m) => [m.key, m.name]))

  const entries: ZipEntry[] = part !== null ? [] : [
    { name: 'libro-facturas-expedidas.csv', data: toCsv(facturaBookRows(facturas, tz)) },
    { name: `resumen-${taxNameOf(facturas).toLowerCase().replace(' / ', '-')}.csv`, data: toCsv(ivaSummaryRows(facturas)) },
    {
      name: 'cobros.csv',
      data: toCsv(payments.filter((p) => isReceipt(p.method)).map((p) => ({
        Fecha: new Date(p.paid_at).toLocaleDateString('es-ES', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric' }),
        Importe: eurPlain(p.amount_cents),
        'Forma de pago': methodLabelEs(p.method, methodName.get(p.method)),
        Factura: p.factura_number ?? '',
      }))),
    },
    { name: 'visitas.csv', data: toCsv(visitRows(visits, { timeZone: tz, money: true })) },
    // Only for a clinic that imported something in the period.
    ...(['factura', 'cargo'] as const).flatMap((kind) => {
      const rows = importedCsvRows(imported.filter((b) => b.kind === kind), tz)
      return rows.length ? [{ name: IMPORTED_CSV_NAMES[kind], data: toCsv(rows) }] : []
    }),
  ]
  if (part !== null) {
    const slice = facturas.slice(part * PDF_PART, (part + 1) * PDF_PART)
    if (!slice.length) throw createError({ statusCode: 400, statusMessage: 'No such part' })
    const pdfs = await mapWithConcurrency(slice, 6, async (f) => {
      const data = await loadFacturaDocumentData(supabase, f.id)
      return data ? { name: `facturas/${f.number}.pdf`, data: new Uint8Array(await generateInvoicePdf(data)) } : null
    })
    for (const p of pdfs) if (p) entries.push(p)
  }
  const link = await handOver(entries, part !== null ? `-pdf-${part + 1}` : '')
  return { ...link, count: facturas.length, visits: visitsSummary(visits, Date.now()).attended, imported: imported.reduce((n, b) => n + b.count, 0) }
})
