import { HISTORY_FILE_MAX_BYTES, IDEMPOTENCY_KEY_MAX_LENGTH, METADATA_MAX_KEYS, METADATA_MAX_VALUE_LENGTH } from '~/utils/apiContract'

// The /history/* endpoints in the OpenAPI document. Kept beside the handlers'
// shared rules rather than inside openapi.json.get.ts, which every API change
// edits: the contract there only spreads these in.

const NEVER_FACTURA =
  'A record of the past only: it never becomes a factura, is never numbered in the clinic’s own series, signed or sent to the AEAT, and never enters the VeriFactu chain.'
const DATE_HELP = 'A date (`2023-04-11`, read as midday UTC so it stays on that day in any timezone) or an ISO 8601 datetime. Must not be in the future.'

const uuid = (description?: string) => ({ type: 'string', format: 'uuid', ...(description ? { description } : {}) })
const reference = (what: string) => ({
  type: 'string',
  maxLength: 255,
  description: `Your id for this ${what} in the system you are migrating from. Required, unique per clinic: sending it again is a 409, so re-running a migration never writes anything twice.`,
})
const pastDate = (description: string) => ({ type: 'string', description: `${description} ${DATE_HELP}` })
const metadata = {
  type: 'object',
  additionalProperties: { type: 'string', maxLength: METADATA_MAX_VALUE_LENGTH },
  maxProperties: METADATA_MAX_KEYS,
  example: { source_id: 'R-1042' },
  description: 'Your own key/value pairs (strings), as on patients. QuiroFlow never reads it.',
}

const errorResponse = (description: string) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } })
const created = (schema: string) => ({
  description: 'Created.',
  content: { 'application/json': { schema: { type: 'object', properties: { data: { $ref: `#/components/schemas/${schema}` } } } } },
})
const idempotencyKey = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  schema: { type: 'string', maxLength: IDEMPOTENCY_KEY_MAX_LENGTH },
  description: 'Optional: makes a retry of this exact request return the first answer. `external_reference` already refuses a second copy for good.',
}

function operation(summary: string, description: string, scope: string, contentType: string, body: Record<string, unknown>, schema: string, extraErrors: Record<number, unknown> = {}) {
  return {
    post: {
      tags: ['Migration'],
      summary,
      description,
      security: [{ bearerAuth: [scope] }],
      parameters: [idempotencyKey],
      requestBody: { required: true, content: { [contentType]: { schema: body } } },
      responses: {
        201: created(schema),
        400: errorResponse('Validation failed: a date in the future, an id from elsewhere, an unknown field. `error.field` names it.'),
        403: errorResponse(`The token is missing \`${scope}\`.`),
        409: errorResponse('That `external_reference` was already written, or the `Idempotency-Key` was used for a different request.'),
        ...extraErrors,
      },
    },
  }
}

export function historyOpenApiPaths() {
  return {
    '/history/invoices': operation(
      'Import a past invoice (receipt)',
      [
        `Writes a receipt (recibo) from the system the clinic is leaving, dated when it was issued and marked as imported, exactly as QuiroFlow’s own importers do. ${NEVER_FACTURA}`,
        '',
        'It appears on the patient’s ledger and in reports on its own date. Automations and payment reminders ignore it, as they ignore every imported receipt. `status` is kept as sent: a payment written against it later does not change it, so send what the old system shows.',
      ].join('\n'),
      'billing_history:write',
      'application/json',
      {
        type: 'object',
        required: ['patient_id', 'total_cents', 'status', 'issued_at', 'external_reference'],
        properties: {
          patient_id: uuid('The patient it was issued to.'),
          appointment_id: uuid('The visit it charged, if the old system says. Must be the same patient’s.'),
          number: { type: 'string', maxLength: 60, description: 'The number it had in the old system. Defaults to `external_reference`. Not the clinic’s own series, which is never touched.' },
          total_cents: { type: 'integer', minimum: 0, description: 'Total, in cents.' },
          status: { type: 'string', enum: ['paid', 'unpaid', 'void'], description: '`unpaid` shows as owed on the patient: use it only for what is really still owed.' },
          issued_at: pastDate('When it was issued.'),
          external_reference: reference('invoice'),
          metadata,
        },
      },
      'HistoryInvoice',
    ),
    '/history/payments': operation(
      'Import a past payment',
      [
        'Writes a payment from the system the clinic is leaving, dated when it was taken and marked as imported. Against a migrated invoice when you know which one; otherwise unallocated, which is how QuiroFlow keeps money paid ahead (bono sessions not used yet, for instance). A negative amount is a refund.',
        '',
        'No card is charged, nothing enters a cash drawer, and no factura is issued.',
      ].join('\n'),
      'billing_history:write',
      'application/json',
      {
        type: 'object',
        required: ['amount_cents', 'method', 'paid_at', 'external_reference'],
        properties: {
          patient_id: uuid('Who paid. Required unless `invoice_id` is sent, which then decides it.'),
          invoice_id: uuid('A migrated invoice (from `POST /history/invoices` or an import) this payment settled. An invoice raised in QuiroFlow itself is refused.'),
          amount_cents: { type: 'integer', description: 'In cents. Negative for a refund; never 0.' },
          method: { type: 'string', example: 'card', description: 'The key of one of the clinic’s payment methods (Settings → Payments → Payment methods), usually `cash`, `card` or `other`. `credit` is refused: spending credit already held is not money arriving.' },
          paid_at: pastDate('When it was paid.'),
          external_reference: reference('payment'),
          metadata,
        },
      },
      'HistoryPayment',
    ),
    '/history/notes': operation(
      'Import a past clinical note',
      [
        'Writes a clinical note from the system the clinic is leaving, dated when it was written. With `appointment_id` it goes on that visit as a visit note; without one, on the patient’s history, where the timeline shows it as an imported note. It has no author in QuiroFlow.',
        '',
        'Clinical: the token must have been made by an owner, or by someone whose role can see and edit visit notes, who is still on the team. Otherwise 403.',
      ].join('\n'),
      'clinical_history:write',
      'application/json',
      {
        type: 'object',
        required: ['patient_id', 'body', 'written_at', 'external_reference'],
        properties: {
          patient_id: uuid(),
          appointment_id: uuid('The visit it belongs to, the same patient’s. Without it the note goes on the patient’s history.'),
          body: { type: 'string', maxLength: 50000, description: 'The note, as plain text. Line breaks are kept.' },
          written_at: pastDate('When it was written.'),
          external_reference: reference('note'),
          metadata,
        },
      },
      'HistoryNote',
    ),
    '/history/files': operation(
      'Import a patient file',
      [
        'Uploads a file from the system the clinic is leaving to the patient’s Files, sent as `multipart/form-data`: the file in a part named `file` (with its filename and content type), every other field as a text part. It is stored and compressed as a file uploaded in QuiroFlow is.',
        '',
        `At most ${HISTORY_FILE_MAX_BYTES / 1024 / 1024} MB per file. Clinical, with the same token rule as notes. With an \`Idempotency-Key\` a retry is matched on its parts, not on the multipart boundary.`,
      ].join('\n'),
      'clinical_history:write',
      'multipart/form-data',
      {
        type: 'object',
        required: ['file', 'patient_id', 'created_at', 'external_reference'],
        properties: {
          file: { type: 'string', format: 'binary', description: `The file itself. Any type; at most ${HISTORY_FILE_MAX_BYTES} bytes.` },
          patient_id: uuid(),
          created_at: pastDate('When the file was made or added in the old system.'),
          file_name: { type: 'string', maxLength: 255, description: 'The name to show. Defaults to the part’s filename.' },
          is_xray: { type: 'string', enum: ['true', 'false'], description: 'Marks an X-ray, as the Files tab does. Defaults to false.' },
          external_reference: reference('file'),
          metadata: { type: 'string', description: 'A JSON object of strings, e.g. `{"source_id":"F-1042"}`.' },
        },
      },
      'HistoryFile',
    ),
  }
}

export function historyOpenApiSchemas() {
  const common = { external_reference: { type: 'string' }, metadata: { type: 'object', additionalProperties: { type: 'string' } } }
  return {
    HistoryInvoice: {
      type: 'object',
      properties: {
        id: uuid(),
        invoice_number: { type: 'string' },
        patient_id: uuid(),
        appointment_id: { ...uuid(), nullable: true },
        status: { type: 'string', enum: ['paid', 'unpaid', 'void'] },
        total_cents: { type: 'integer' },
        is_refund: { type: 'boolean' },
        refunds_invoice_id: { ...uuid(), nullable: true },
        ...common,
        created_at: { type: 'string', format: 'date-time', description: 'When it was issued.' },
      },
    },
    HistoryPayment: {
      type: 'object',
      properties: {
        id: uuid(),
        patient_id: uuid(),
        invoice_id: { ...uuid(), nullable: true },
        amount_cents: { type: 'integer' },
        method: { type: 'string' },
        paid_at: { type: 'string', format: 'date-time' },
        ...common,
      },
    },
    HistoryNote: {
      type: 'object',
      properties: {
        id: uuid(),
        kind: { type: 'string', enum: ['visit_note', 'history_note'], description: 'Where it went: on the visit, or on the patient’s history.' },
        patient_id: uuid(),
        appointment_id: { ...uuid(), nullable: true },
        body: { type: 'string' },
        written_at: { type: 'string', format: 'date-time' },
        ...common,
      },
    },
    HistoryFile: {
      type: 'object',
      properties: {
        id: uuid(),
        patient_id: uuid(),
        file_name: { type: 'string' },
        content_type: { type: 'string', nullable: true },
        size_bytes: { type: 'integer', description: 'As stored, after compression.' },
        is_xray: { type: 'boolean' },
        ...common,
        created_at: { type: 'string', format: 'date-time' },
      },
    },
  }
}
