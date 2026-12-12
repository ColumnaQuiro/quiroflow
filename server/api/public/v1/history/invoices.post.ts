import { ApiError, defineApiHandler } from '~/server/utils/publicApi'
import { asRow, loose } from '~/server/utils/publicApiHandlers'
import { applyMetadata, enumValue, integer, metadataChange, readApiBody, rejectUnknownFields, str, uuid } from '~/server/utils/publicApiBody'
import {
  HISTORY_INVOICE_SELECT,
  duplicateReference,
  historyAppointment,
  historyPatient,
  historyReference,
  pastInstant,
  serializeHistoryInvoice,
} from '~/server/utils/publicApiHistory'

const FIELDS = ['patient_id', 'appointment_id', 'number', 'total_cents', 'status', 'issued_at', 'external_reference', 'metadata']

// A receipt (recibo) from a clinic's previous software, written as the
// importers write theirs: one invoices row, dated when it was issued, with
// external_reference set. It is NOT a factura: nothing here numbers, signs or
// sends anything to the AEAT, and it never enters the VeriFactu chain. The
// clinic's own receipt series is not touched either: the number is the old
// system's, as Quirocitas' and PracticeHub's are.
//
// `status` is required and is what the receipt keeps. A payment written
// against it later does not change it -- marking it paid then would fire
// invoice.paid to the clinic's webhooks and automations for money taken years
// ago. Send the status the old system shows.
export default defineApiHandler({ scope: 'billing_history:write' }, async (ctx) => {
  const { event, supabase, accountId } = ctx
  const body = await readApiBody(event)
  rejectUnknownFields(body, FIELDS)

  const patientId = uuid(body, 'patient_id', { required: true })!
  const appointmentId = uuid(body, 'appointment_id')
  const externalReference = historyReference(body)
  const totalCents = integer(body, 'total_cents', { min: 0 })
  if (totalCents === undefined) throw new ApiError('invalid_request', '"total_cents" is required.', 'total_cents')
  const status = enumValue(body, 'status', ['paid', 'unpaid', 'void'] as const, { required: true })!
  const issuedAt = pastInstant(body, 'issued_at')
  const number = str(body, 'number', { max: 60 }) ?? externalReference
  const metadata = metadataChange(body)

  await historyPatient(ctx, patientId)
  if (appointmentId) await historyAppointment(ctx, appointmentId, patientId)

  const db = loose(supabase)
  const { data: existing } = await db.from('invoices').select('id').eq('account_id', accountId).eq('external_reference', externalReference).maybeSingle()
  if (existing) {
    throw new ApiError('conflict', `An invoice with external_reference "${externalReference}" already exists (id ${existing.id}).`, 'external_reference')
  }

  const { data, error } = await db
    .from('invoices')
    .insert({
      account_id: accountId,
      patient_id: patientId,
      appointment_id: appointmentId ?? null,
      invoice_number: number,
      status,
      total_cents: totalCents,
      created_at: issuedAt,
      external_reference: externalReference,
      metadata: metadata ? applyMetadata({}, metadata) : {},
    } as never)
    .select(HISTORY_INVOICE_SELECT)
    .single()
  if (error?.code === '23505') throw duplicateReference('invoice', externalReference)
  if (error) throw new ApiError('server_error', error.message)

  setResponseStatus(event, 201)
  return { data: serializeHistoryInvoice(asRow(data)) }
})
