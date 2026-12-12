import { HISTORY_FILE_MAX_BYTES } from '~/utils/apiContract'
import { sanitizeStorageFilename } from '~/utils/storageFilename'
import { ApiError, badRequest, defineApiHandler } from '~/server/utils/publicApi'
import { asRow, loose } from '~/server/utils/publicApiHandlers'
import { applyMetadata, bool, metadataChange, rejectUnknownFields, str, uuid, type Body } from '~/server/utils/publicApiBody'
import {
  HISTORY_FILE_SELECT,
  duplicateReference,
  historyPatient,
  historyReference,
  pastInstant,
  requireClinicalAuthor,
  serializeHistoryFile,
} from '~/server/utils/publicApiHistory'
import { compressStoredFile } from '~/server/utils/patientFileProcessing'
import { removeStorageObjects } from '~/server/utils/storageCleanup'

const FIELDS = ['patient_id', 'external_reference', 'created_at', 'file_name', 'is_xray', 'metadata']

// A patient file from a clinic's previous software, sent as multipart/form-data
// (the file in a part named `file`, the rest as text parts). It goes where
// the app's Files tab puts an upload -- the private patient-files bucket, at
// <account>/<patient>/<time>-<name> (components/patients/FilesTab.vue) -- and
// then through the same compression, 2000 px resize and thumbnail every other
// way a file arrives gets (processStoredPatientFile).
//
// The bucket takes any type, so this does too; the size is capped lower than
// the bucket's because the whole file has to fit in one serverless request
// (HISTORY_FILE_MAX_BYTES).
export default defineApiHandler({ scope: 'clinical_history:write' }, async (ctx) => {
  const { event, supabase, accountId } = ctx
  await requireClinicalAuthor(ctx)

  if (!(getHeader(event, 'content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) {
    throw badRequest('Send the file as multipart/form-data: the file in a part named "file", the other fields as text parts.')
  }
  const parts = (await readMultipartFormData(event).catch(() => undefined)) ?? []
  const filePart = parts.find((p) => p.name === 'file' && p.filename !== undefined)
  // Text parts become an ordinary body, so the same validators and messages
  // apply as on the JSON endpoints.
  const body: Body = {}
  for (const part of parts) {
    if (!part.name || part === filePart) continue
    body[part.name] = part.data.toString('utf8')
  }
  rejectUnknownFields(body, FIELDS)
  if (typeof body.is_xray === 'string') body.is_xray = body.is_xray === 'true' ? true : body.is_xray === 'false' ? false : body.is_xray
  if (typeof body.metadata === 'string') {
    try {
      body.metadata = JSON.parse(body.metadata)
    } catch {
      throw badRequest('"metadata" must be a JSON object of strings, e.g. {"source_id": "F-1042"}.', 'metadata')
    }
  }

  if (!filePart || !filePart.data.length) throw badRequest('No file received. Send it in a part named "file", with a filename.', 'file')
  if (filePart.data.length > HISTORY_FILE_MAX_BYTES) {
    throw badRequest(`The file is ${filePart.data.length} bytes; the most this endpoint takes is ${HISTORY_FILE_MAX_BYTES} (${HISTORY_FILE_MAX_BYTES / 1024 / 1024} MB).`, 'file')
  }

  const patientId = uuid(body, 'patient_id', { required: true })!
  const externalReference = historyReference(body)
  const createdAt = pastInstant(body, 'created_at')
  const fileName = str(body, 'file_name', { max: 255 }) ?? (filePart.filename || 'file')
  const isXray = bool(body, 'is_xray') ?? false
  const metadata = metadataChange(body)
  const contentType = filePart.type || null

  await historyPatient(ctx, patientId)

  const db = loose(supabase)
  const { data: existing } = await db.from('patient_files').select('id').eq('account_id', accountId).eq('external_reference', externalReference).maybeSingle()
  if (existing) {
    throw new ApiError('conflict', `A file with external_reference "${externalReference}" already exists (id ${existing.id}).`, 'external_reference')
  }

  const path = `${accountId}/${patientId}/${Date.now()}-${sanitizeStorageFilename(fileName)}`
  const { error: uploadError } = await supabase.storage.from('patient-files').upload(path, filePart.data, { contentType: contentType ?? undefined, upsert: false })
  if (uploadError) throw new ApiError('server_error', `The file was not stored: ${uploadError.message}`)

  const { data, error } = await db
    .from('patient_files')
    .insert({
      account_id: accountId,
      patient_id: patientId,
      storage_path: path,
      file_name: fileName,
      file_type: contentType,
      size_bytes: filePart.data.length,
      is_xray: isXray,
      created_at: createdAt,
      external_reference: externalReference,
      metadata: metadata ? applyMetadata({}, metadata) : {},
    } as never)
    .select('id')
    .single()
  if (error) {
    // Nothing points at the object, so it must not stay behind.
    await removeStorageObjects(supabase as never, 'patient-files', [path], 'history file not saved')
    if (error.code === '23505') throw duplicateReference('file', externalReference)
    throw new ApiError('server_error', error.message)
  }
  const fileId = asRow(data).id as string

  // As the Files tab's upload does, but awaited: the answer then carries the
  // stored size. A file that cannot be compressed is kept as it came.
  await compressStoredFile(supabase as never, accountId, fileId).catch((e) => console.error('[public-api] history file not compressed', fileId, e))

  const { data: saved } = await db.from('patient_files').select(HISTORY_FILE_SELECT).eq('id', fileId).single()
  setResponseStatus(event, 201)
  return { data: serializeHistoryFile(asRow(saved)) }
})
