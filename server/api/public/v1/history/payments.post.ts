import { ApiError, defineApiHandler } from '~/server/utils/publicApi'
import { asRow, loose } from '~/server/utils/publicApiHandlers'
import { applyMetadata, integer, metadataChange, readApiBody, rejectUnknownFields, str, uuid } from '~/server/utils/publicApiBody'
import {
  HISTORY_PAYMENT_SELECT,
  duplicateReference,
  historyPatient,
  historyReference,
  pastInstant,
  serializeHistoryPayment,
} from '~/server/utils/publicApiHistory'

const FIELDS = ['patient_id', 'invoice_id', 'amount_cents', 'method', 'paid_at', 'external_reference', 'metadata']

// A payment from a clinic's previous software, written as the importers
// write theirs (utils/practicehubImport/ledger.ts, utils/quirocitasImport.ts):
// one payments row on the patient, dated when it was taken, external_reference
// set. Against a migrated receipt when the old system says which one, and
// otherwise unallocated -- which is what PracticeHub's payments all are, and
// what the balance already reads as money paid ahead.
//
// A negative amount is a refund, as QuiroFlow and the Quirocitas import
// record one. No factura, no Stripe, no cash-drawer movement: this is a
// record of money that changed hands then.
export default defineApiHandler({ scope: 'billing_history:write' }, async (ctx) => {
  const { event, supabase, accountId } = ctx
  const body = await readApiBody(event)
  rejectUnknownFields(body, FIELDS)

  const invoiceId = uuid(body, 'invoice_id')
  let patientId = uuid(body, 'patient_id', { required: !invoiceId })
  const externalReference = historyReference(body)
  const amountCents = integer(body, 'amount_cents')
  if (amountCents === undefined) throw new ApiError('invalid_request', '"amount_cents" is required.', 'amount_cents')
  if (amountCents === 0) throw new ApiError('invalid_request', '"amount_cents" cannot be 0. A refund is a negative amount.', 'amount_cents')
  const method = str(body, 'method', { required: true, max: 60 })!
  const paidAt = pastInstant(body, 'paid_at')
  const metadata = metadataChange(body)
  const db = loose(supabase)

  if (invoiceId) {
    const { data: invoice } = await db.from('invoices').select('id, patient_id, external_reference').eq('id', invoiceId).eq('account_id', accountId).maybeSingle()
    if (!invoice) throw new ApiError('invalid_request', `No invoice in this account with id "${invoiceId}".`, 'invoice_id')
    // Only against history. A back-dated payment on a receipt raised in
    // QuiroFlow would rewrite what the clinic's own desk recorded.
    if (!invoice.external_reference) {
      throw new ApiError('invalid_request', 'That invoice was raised in QuiroFlow, not migrated. A history payment can only be written against a migrated invoice (one created through POST /history/invoices or an import).', 'invoice_id')
    }
    if (patientId && patientId !== invoice.patient_id) throw new ApiError('invalid_request', 'That invoice belongs to another patient.', 'invoice_id')
    patientId = invoice.patient_id as string
  }
  await historyPatient(ctx, patientId!)

  // payments.method names one of the clinic's payment methods by key
  // (Settings → Payments → Payment methods), as the importers require.
  // "credit" is refused: it is not money arriving but credit already held
  // being spent, and a migrated one would count those euros twice.
  const { data: methods } = await db.from('payment_methods').select('key').eq('account_id', accountId)
  const keys = ((methods ?? []) as { key: string }[]).map((m) => m.key).filter((k) => k !== 'credit')
  if (!keys.includes(method)) {
    throw new ApiError('invalid_request', `"method" must be one of this clinic's payment methods: ${keys.join(', ')}. Got "${method}". A clinic adds more under Settings → Payments → Payment methods.`, 'method')
  }

  const { data: existing } = await db.from('payments').select('id').eq('account_id', accountId).eq('external_reference', externalReference).maybeSingle()
  if (existing) {
    throw new ApiError('conflict', `A payment with external_reference "${externalReference}" already exists (id ${existing.id}).`, 'external_reference')
  }

  const { data, error } = await db
    .from('payments')
    .insert({
      account_id: accountId,
      patient_id: patientId,
      invoice_id: invoiceId ?? null,
      amount_cents: amountCents,
      method,
      paid_at: paidAt,
      external_reference: externalReference,
      metadata: metadata ? applyMetadata({}, metadata) : {},
    } as never)
    .select(HISTORY_PAYMENT_SELECT)
    .single()
  if (error?.code === '23505') throw duplicateReference('payment', externalReference)
  if (error) throw new ApiError('server_error', error.message)

  setResponseStatus(event, 201)
  return { data: serializeHistoryPayment(asRow(data)) }
})
