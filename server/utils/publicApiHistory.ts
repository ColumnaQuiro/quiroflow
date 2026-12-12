import { ApiError, badRequest } from '~/server/utils/publicApi'
import type { ApiContext } from '~/server/utils/publicApi'
import { loose } from '~/server/utils/publicApiHandlers'
import { str, type Body } from '~/server/utils/publicApiBody'

// Shared rules for the /history/* endpoints: writing a clinic's past into
// QuiroFlow, for an integrator migrating it off its previous software.
//
// They write exactly the rows the in-app importers write (Quirocitas,
// PracticeHub; utils/quirocitasImport.ts, utils/practicehubImport/*) and mark
// them the same way: external_reference is set. That one column is how the
// rest of QuiroFlow tells imported history from things done here -- the
// "invoice issued" automations and reminders skip a receipt that has one
// (server/utils/automationAtomRules.ts), the PracticeHub ledger import never
// adopts a payment that has one as a desk payment, and the timeline shows a
// history note as imported. Nothing here calls issue_factura or writes
// facturas / factura_records: a migrated receipt is a record of the past,
// never a VeriFactu invoice.

// A little slack for a caller's clock running ahead of ours; anything later
// is the future, which is not history.
const FUTURE_SLACK_MS = 5 * 60 * 1000
const EARLIEST = Date.parse('1900-01-01T00:00:00Z')
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/**
 * When something happened, as a UTC ISO string: a datetime, or a bare date
 * (YYYY-MM-DD), which is read as midday UTC so it falls on the same calendar
 * day in every timezone a clinic can be in. Refused if it is in the future.
 */
export function pastInstant(body: Body, field: string): string {
  const value = str(body, field, { required: true })!
  const parsed = Date.parse(DATE_ONLY.test(value) ? `${value}T12:00:00Z` : value)
  if (Number.isNaN(parsed)) {
    throw badRequest(`"${field}" must be a date (2023-04-11) or an ISO 8601 datetime (2023-04-11T09:30:00Z). Got "${value}".`, field)
  }
  if (parsed > Date.now() + FUTURE_SLACK_MS) throw badRequest(`"${field}" is in the future. These endpoints write history only.`, field)
  if (parsed < EARLIEST) throw badRequest(`"${field}" is before 1900.`, field)
  return new Date(parsed).toISOString()
}

/** external_reference is required on every history write: it is what makes a re-run of a migration safe. */
export function historyReference(body: Body): string {
  return str(body, 'external_reference', { required: true, max: 255 })!
}

// A note's external_reference is stored with this in front. The patient
// timeline tells an imported history note from a call it logged by that
// prefix (utils/patientTimeline.ts), as it does for QH-, PH- and QC-; and it
// keeps a migration's references apart from the importers' own.
const NOTE_PREFIX = 'API-note-'
export const storedNoteReference = (ref: string) => `${NOTE_PREFIX}${ref}`
export const publicNoteReference = (stored: string | null) => (stored?.startsWith(NOTE_PREFIX) ? stored.slice(NOTE_PREFIX.length) : stored)

/** A unique-index violation on external_reference that raced past the check before the insert. */
export function duplicateReference(resource: string, ref: string): ApiError {
  return new ApiError('conflict', `A ${resource} with external_reference "${ref}" already exists.`, 'external_reference')
}

/**
 * Notes and files are clinical. A token acts for the clinic, not for a
 * person, so the one thing that can stand in for the app's permission check
 * is the person who made the token: they must still be on the team and
 * allowed to see and write visit notes (Settings → Team → Roles: "See visit
 * notes" and "Edit visit notes"), or be an owner. Someone who could not open
 * a patient's notes in QuiroFlow cannot hand an integration the means to
 * write them; and a token stops writing them the day its maker loses that.
 */
export async function requireClinicalAuthor(ctx: Pick<ApiContext, 'supabase' | 'tokenId' | 'accountId'>) {
  const db = loose(ctx.supabase)
  const { data: token } = await db.from('api_tokens').select('created_by').eq('id', ctx.tokenId).maybeSingle()
  const creatorId = (token as { created_by: string | null } | null)?.created_by
  const refuse = (why: string) =>
    new ApiError('forbidden', `${why} Clinical history can only be written by a token made by an owner, or by someone whose role can see and edit visit notes.`)
  if (!creatorId) throw refuse('Nobody is recorded as having made this token.')

  const { data: member } = await db
    .from('team_members')
    .select('is_owner, deleted_at, account_roles(permissions)')
    .eq('id', creatorId)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  const row = member as { is_owner: boolean; deleted_at: string | null; account_roles: { permissions: Record<string, unknown> | null } | null } | null
  if (!row || row.deleted_at) throw refuse('The person who made this token is no longer on the team.')
  if (row.is_owner) return
  const permissions = row.account_roles?.permissions ?? {}
  if (permissions.visit_notes_access !== true || permissions.visit_notes_edit !== true) {
    throw refuse('The person who made this token cannot edit visit notes.')
  }
}

/** The patient a history row belongs to: this account's, and not an anonymised record. */
export async function historyPatient(ctx: Pick<ApiContext, 'supabase' | 'accountId'>, patientId: string, field = 'patient_id') {
  const { data } = await loose(ctx.supabase).from('patients').select('id, anonymized_at').eq('id', patientId).eq('account_id', ctx.accountId).maybeSingle()
  const row = data as { id: string; anonymized_at: string | null } | null
  if (!row) throw new ApiError('invalid_request', `No patient in this account with id "${patientId}".`, field)
  if (row.anonymized_at) throw new ApiError('invalid_request', 'This patient record has been anonymised; nothing can be added to it.', field)
}

/** An appointment of this account that belongs to the given patient. */
export async function historyAppointment(ctx: Pick<ApiContext, 'supabase' | 'accountId'>, appointmentId: string, patientId: string) {
  const { data } = await loose(ctx.supabase)
    .from('appointments')
    .select('id, patient_id')
    .eq('id', appointmentId)
    .eq('account_id', ctx.accountId)
    .is('deleted_at', null)
    .maybeSingle()
  const row = data as { id: string; patient_id: string } | null
  if (!row) throw new ApiError('invalid_request', `No appointment in this account with id "${appointmentId}".`, 'appointment_id')
  if (row.patient_id !== patientId) throw new ApiError('invalid_request', 'That appointment belongs to another patient.', 'appointment_id')
}

// --- What each endpoint answers with ----------------------------------------------------

export const HISTORY_INVOICE_SELECT = 'id, invoice_number, patient_id, appointment_id, status, total_cents, is_refund, refunds_invoice_id, external_reference, metadata, created_at'
export function serializeHistoryInvoice(row: Record<string, any>) {
  return {
    id: row.id,
    invoice_number: row.invoice_number,
    patient_id: row.patient_id,
    appointment_id: row.appointment_id,
    status: row.status,
    total_cents: row.total_cents,
    is_refund: row.is_refund,
    refunds_invoice_id: row.refunds_invoice_id,
    external_reference: row.external_reference,
    metadata: row.metadata ?? {},
    created_at: row.created_at,
  }
}

export const HISTORY_PAYMENT_SELECT = 'id, patient_id, invoice_id, amount_cents, method, paid_at, external_reference, metadata'
export function serializeHistoryPayment(row: Record<string, any>) {
  return {
    id: row.id,
    patient_id: row.patient_id,
    invoice_id: row.invoice_id,
    amount_cents: row.amount_cents,
    method: row.method,
    paid_at: row.paid_at,
    external_reference: row.external_reference,
    metadata: row.metadata ?? {},
  }
}

export const HISTORY_FILE_SELECT = 'id, patient_id, file_name, file_type, size_bytes, is_xray, external_reference, metadata, created_at'
export function serializeHistoryFile(row: Record<string, any>) {
  return {
    id: row.id,
    patient_id: row.patient_id,
    file_name: row.file_name,
    content_type: row.file_type,
    size_bytes: row.size_bytes,
    is_xray: row.is_xray,
    external_reference: row.external_reference,
    metadata: row.metadata ?? {},
    created_at: row.created_at,
  }
}
