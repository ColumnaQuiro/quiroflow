import { ApiError, defineApiHandler } from '~/server/utils/publicApi'
import { asRow, loose } from '~/server/utils/publicApiHandlers'
import { applyMetadata, metadataChange, readApiBody, rejectUnknownFields, str, uuid } from '~/server/utils/publicApiBody'
import {
  duplicateReference,
  historyAppointment,
  historyPatient,
  historyReference,
  pastInstant,
  publicNoteReference,
  requireClinicalAuthor,
  storedNoteReference,
} from '~/server/utils/publicApiHistory'

const FIELDS = ['patient_id', 'appointment_id', 'body', 'written_at', 'external_reference', 'metadata']
const BODY_MAX = 50_000

// A clinical note from a clinic's previous software, filed where the
// importers file theirs (utils/practicehubImport/clinical.ts,
// utils/quirocitasImport.ts):
//
//   * with an appointment_id, on that visit, as a visit note;
//   * without one, on the patient's history (contact_log, action 'other'),
//     which the timeline shows as an imported note rather than a call.
//
// Written with no author, as imported notes are: whoever wrote it in the old
// system is not a QuiroFlow user, and the token's maker did not write it.
export default defineApiHandler({ scope: 'clinical_history:write' }, async (ctx) => {
  const { event, supabase, accountId } = ctx
  await requireClinicalAuthor(ctx)
  const body = await readApiBody(event)
  rejectUnknownFields(body, FIELDS)

  const patientId = uuid(body, 'patient_id', { required: true })!
  const appointmentId = uuid(body, 'appointment_id')
  const text = str(body, 'body', { required: true, max: BODY_MAX })!
  const writtenAt = pastInstant(body, 'written_at')
  const externalReference = historyReference(body)
  const metadata = metadataChange(body)
  const stored = storedNoteReference(externalReference)

  await historyPatient(ctx, patientId)
  if (appointmentId) await historyAppointment(ctx, appointmentId, patientId)

  // One reference space for both places a note can go: a note re-sent with
  // an appointment it did not have the first time is still the same note.
  const db = loose(supabase)
  const [onVisit, onHistory] = await Promise.all([
    db.from('visit_notes').select('id').eq('account_id', accountId).eq('external_reference', stored).maybeSingle(),
    db.from('contact_log').select('id').eq('account_id', accountId).eq('external_reference', stored).maybeSingle(),
  ])
  const existing = onVisit.data ?? onHistory.data
  if (existing) {
    throw new ApiError('conflict', `A note with external_reference "${externalReference}" already exists (id ${existing.id}).`, 'external_reference')
  }

  const meta = metadata ? applyMetadata({}, metadata) : {}
  const { data, error } = appointmentId
    ? await db
        .from('visit_notes')
        .insert({ account_id: accountId, appointment_id: appointmentId, body: text, created_at: writtenAt, external_reference: stored, metadata: meta } as never)
        .select('id, appointment_id, body, created_at, external_reference, metadata')
        .single()
    : await db
        .from('contact_log')
        .insert({ account_id: accountId, patient_id: patientId, action: 'other', note: text, created_at: writtenAt, external_reference: stored, metadata: meta } as never)
        .select('id, note, created_at, external_reference, metadata')
        .single()
  if (error?.code === '23505') throw duplicateReference('note', externalReference)
  if (error) throw new ApiError('server_error', error.message)

  const row = asRow(data)
  setResponseStatus(event, 201)
  return {
    data: {
      id: row.id,
      kind: appointmentId ? 'visit_note' : 'history_note',
      patient_id: patientId,
      appointment_id: appointmentId ?? null,
      body: appointmentId ? row.body : row.note,
      written_at: row.created_at,
      external_reference: publicNoteReference(row.external_reference),
      metadata: row.metadata ?? {},
    },
  }
})
