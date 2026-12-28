import type { SupabaseClient } from '@supabase/supabase-js'
import { clinicDateOf, clinicStamp, DEFAULT_CLINIC_TIMEZONE, nextDate, startOfLocalDate } from '~/utils/clinicClock'
import { searchNameFilter, sanitizeSearchToken } from '~/utils/searchText'
import { computeAvailability } from '~/server/utils/availabilitySlots'
import { ApiError } from '~/server/utils/publicApi'
import { logPatientAccess } from '~/server/utils/patientAccessLog'
import type { JsonRpcRequest, JsonRpcResponse } from '~/server/utils/devPortalAi'
import { MCP_PROTOCOL_VERSIONS } from '~/server/utils/devPortalAi'

// The clinic MCP server (server/api/mcp.ts): the tools an AI assistant gets
// once somebody on the team has connected it to QuiroFlow.
//
// Every read goes through `user`, a client carrying the person's own OAuth
// token, so RLS answers exactly as it does for them in the app: a role that
// sees only its own calendar gives an assistant only that calendar. The one
// exception is find_free_slots, which has to count appointments the person
// may not see as busy (computeAvailability says why) and returns only times.
//
// Read only, on purpose, in v1: the database refuses writes from these
// tokens anyway (20261212063634_ai_assistants_mcp.sql). Clinical notes,
// documents, money and messages are not offered at all: those are the
// things a clinic should decide to hand an AI deliberately, one at a time.

export interface ClinicMcpContext {
  /** The person's own session (their OAuth token): RLS as them. */
  user: SupabaseClient
  /** Service role, scoped by hand to accountId. Only for busy time. */
  service: SupabaseClient
  accountId: string
  personName: string
  clientName: string
}

const SERVER_INSTRUCTIONS = `QuiroFlow is the practice-management software of a chiropractic or physiotherapy clinic. You are connected as one member of the clinic's team, and you see exactly what their role sees in the app.

Start with get_clinic_overview: it says who you are connected as, today's date at the clinic, and the ids of its locations, practitioners and appointment types, which the other tools take.

Times are on the clinic's own clock (its timezone is in get_clinic_overview), written "YYYY-MM-DD HH:MM". Dates you pass are calendar dates at the clinic.

This connection reads only: it cannot book, move, cancel or change anything. When the person asks for a change, tell them what to do in QuiroFlow instead. It does not include clinical notes, documents, payments or messages.

Patient details are health data. Show only what the person asked for, and do not repeat a patient's details into anything else unless they ask.`

type Tool = { name: string; title: string; description: string; inputSchema: Record<string, unknown>; annotations: Record<string, unknown> }

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'A calendar date at the clinic, YYYY-MM-DD.' }
const UUID = { type: 'string', format: 'uuid' }

const TOOLS: Tool[] = [
  {
    name: 'get_clinic_overview',
    title: 'Clinic overview',
    description:
      "Who you are connected as, today's date and time at the clinic, and the clinic's locations, practitioners and appointment types with their ids. Call this first: the other tools take these ids.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'search_patients',
    title: 'Search patients',
    description:
      "Find patients by name (any order, accents ignored), email, or phone number. Returns up to `limit` matches with their ids, contact details and date of birth. Use get_patient for one patient's appointments.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 2, description: 'A name, part of a name, an email address or a phone number.' },
        limit: { type: 'integer', minimum: 1, maximum: 25, default: 10 },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'get_patient',
    title: 'Patient',
    description:
      "One patient's details, their next appointments and their most recent ones. Opening a patient is recorded in the clinic's access log, as it is in the app.",
    inputSchema: {
      type: 'object',
      properties: { patient_id: { ...UUID, description: 'From search_patients.' } },
      required: ['patient_id'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'list_appointments',
    title: 'Appointments',
    description:
      'The appointments between two dates (one day if `to` is left out, at most 31 days), optionally for one practitioner, location or patient. Each has its time, patient, appointment type, practitioner, location and status. Cancelled ones are left out unless asked for.',
    inputSchema: {
      type: 'object',
      properties: {
        from: DATE,
        to: { ...DATE, description: 'Last date included, YYYY-MM-DD. Defaults to `from`.' },
        practitioner_id: UUID,
        clinic_id: { ...UUID, description: 'A location id from get_clinic_overview.' },
        patient_id: UUID,
        include_cancelled: { type: 'boolean', default: false },
      },
      required: ['from'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'find_free_slots',
    title: 'Free slots',
    description:
      "Times an appointment type can be booked between two dates (at most 14 days), by practitioner, with the same rules as the clinic's own booking: each practitioner's hours at that location, their appointments and time off. It does not book anything.",
    inputSchema: {
      type: 'object',
      properties: {
        appointment_type_id: UUID,
        from: DATE,
        to: { ...DATE, description: 'Last date included, YYYY-MM-DD. Defaults to `from`.' },
        clinic_id: { ...UUID, description: 'Required when the clinic has more than one location.' },
        practitioner_id: UUID,
      },
      required: ['appointment_type_id', 'from'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
]

// The title goes in two places: the tool's own `title` (MCP 2025-06-18) and
// `annotations.title` (older clients, and what Claude's connector directory
// reads -- without it every tool is flagged "Missing title annotation").
export const CLINIC_MCP_TOOLS: Tool[] = TOOLS.map((tool) => ({
  ...tool,
  annotations: { title: tool.title, ...tool.annotations },
}))

class ToolError extends Error {}

function toolResult(value: unknown, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) }
}

/**
 * Answers one JSON-RPC message for the clinic MCP server. Returns null for a
 * notification. `onToolCall` is told the outcome of every tools/call, for
 * the activity log.
 */
export async function clinicMcpHandle(
  message: JsonRpcRequest,
  context: ClinicMcpContext,
  onToolCall: (tool: string, ok: boolean, error: string | null, durationMs: number) => void,
): Promise<JsonRpcResponse | null> {
  const id = message.id ?? null
  const ok = (result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result })
  const fail = (code: number, reason: string): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message: reason } })

  if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return fail(-32600, 'Invalid JSON-RPC request')
  if (message.id === undefined) return null

  switch (message.method) {
    case 'initialize': {
      const asked = String(message.params?.protocolVersion ?? '')
      return ok({
        protocolVersion: MCP_PROTOCOL_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'quiroflow', title: 'QuiroFlow', version: '1.0.0' },
        instructions: SERVER_INSTRUCTIONS,
      })
    }
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: CLINIC_MCP_TOOLS })
    case 'resources/list':
      return ok({ resources: [] })
    case 'resources/templates/list':
      return ok({ resourceTemplates: [] })
    case 'prompts/list':
      return ok({ prompts: [] })
    case 'tools/call': {
      const name = String(message.params?.name ?? '')
      const args = (message.params?.arguments ?? {}) as Record<string, unknown>
      if (!CLINIC_MCP_TOOLS.some((tool) => tool.name === name)) return fail(-32602, `Unknown tool: ${name}`)
      const started = Date.now()
      try {
        const result = await callTool(name, args, context)
        onToolCall(name, true, null, Date.now() - started)
        return ok(toolResult(result))
      } catch (error) {
        const reason = (error as Error).message
        onToolCall(name, false, reason, Date.now() - started)
        // A ToolError is the caller's to fix (a bad date, an unknown id) and
        // says how. Anything else is ours, and its text may name tables.
        return ok(toolResult(error instanceof ToolError ? reason : 'QuiroFlow could not answer that just now. Try again in a moment.', true))
      }
    }
    default:
      return fail(-32601, `Method not found: ${message.method}`)
  }
}

/**
 * One of the tools, for the in-app help assistant (server/utils/helpAssistant.ts):
 * its result, or what to tell the model when the question was wrong.
 */
export async function clinicReadTool(name: 'get_clinic_overview' | 'find_free_slots', args: Record<string, unknown>, context: ClinicMcpContext): Promise<{ result: unknown } | { error: string }> {
  try {
    return { result: await callTool(name, args, context) }
  } catch (error) {
    if (error instanceof ToolError) return { error: error.message }
    throw error
  }
}

async function callTool(name: string, args: Record<string, unknown>, context: ClinicMcpContext) {
  const timezone = await clinicTimezone(context)
  switch (name) {
    case 'get_clinic_overview':
      return await clinicOverview(context, timezone)
    case 'search_patients':
      return await searchPatients(context, args)
    case 'get_patient':
      return await getPatient(context, args, timezone)
    case 'list_appointments':
      return await listAppointments(context, args, timezone)
    default:
      return await findFreeSlots(context, args, timezone)
  }
}

// ------------------------------------------------------------ helpers

function uuidArg(args: Record<string, unknown>, key: string, required: true): string
function uuidArg(args: Record<string, unknown>, key: string, required?: false): string | undefined
function uuidArg(args: Record<string, unknown>, key: string, required = false) {
  const value = args[key]
  if (value === undefined || value === null || value === '') {
    if (required) throw new ToolError(`"${key}" is required.`)
    return undefined
  }
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new ToolError(`"${key}" must be an id (a UUID) as get_clinic_overview or search_patients return it.`)
  }
  return value
}

function dateArg(args: Record<string, unknown>, key: string, fallback?: string): string {
  const value = args[key] ?? fallback
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new ToolError(`"${key}" must be a date written YYYY-MM-DD.`)
  }
  return value
}

function dayRange(args: Record<string, unknown>, maxDays: number) {
  const from = dateArg(args, 'from')
  const to = dateArg(args, 'to', from)
  if (to < from) throw new ToolError('"to" must be on or after "from".')
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1
  if (days > maxDays) throw new ToolError(`That is ${days} days; ask for at most ${maxDays} at a time.`)
  return { from, to }
}

function failOn(error: { message: string } | null | undefined) {
  if (error) throw new Error(error.message)
}

// The clinic's clock: its only location's, or the first one's. Locations of
// one clinic in two timezones do not exist yet; when they do, the tools that
// take a clinic_id are where to read its own.
async function clinicTimezone(context: ClinicMcpContext) {
  const { data } = await context.user.from('clinics').select('timezone').eq('account_id', context.accountId).is('archived_at', null).order('created_at').limit(1).maybeSingle()
  return (data?.timezone as string | undefined) || DEFAULT_CLINIC_TIMEZONE
}

function fullName(first: string | null, last: string | null) {
  return [first, last].filter(Boolean).join(' ')
}

// ------------------------------------------------------------ tools

async function clinicOverview(context: ClinicMcpContext, timezone: string) {
  const { user, accountId } = context
  const [clinics, practitioners, types, account] = await Promise.all([
    user.from('clinics').select('id, name, address, phone, timezone').eq('account_id', accountId).is('archived_at', null).order('created_at'),
    user
      .from('team_members')
      .select('id, full_name, team_member_clinics(clinic_id)')
      .eq('account_id', accountId)
      .eq('is_practitioner', true)
      .is('deleted_at', null)
      .order('full_name'),
    user.from('appointment_types').select('id, name, duration_minutes, default_price_cents').eq('account_id', accountId).is('archived_at', null).order('sort_order'),
    user.from('accounts').select('name').eq('id', accountId).maybeSingle(),
  ])
  failOn(clinics.error ?? practitioners.error ?? types.error)

  const now = new Date()
  return {
    connected_as: context.personName,
    clinic: account.data?.name ?? null,
    now: clinicStamp(now.toISOString(), timezone),
    today: clinicDateOf(now, timezone),
    timezone,
    locations: clinics.data ?? [],
    practitioners: (practitioners.data ?? []).map((p) => ({
      id: p.id,
      name: p.full_name,
      location_ids: ((p.team_member_clinics ?? []) as { clinic_id: string }[]).map((c) => c.clinic_id),
    })),
    appointment_types: (types.data ?? []).map((type) => ({
      id: type.id,
      name: type.name,
      duration_minutes: type.duration_minutes,
      price: type.default_price_cents == null ? null : type.default_price_cents / 100,
    })),
  }
}

async function searchPatients(context: ClinicMcpContext, args: Record<string, unknown>) {
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  if (query.length < 2) throw new ToolError('Give at least two characters to search for.')
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 25)

  // Name always; email when it looks like one; phone when it has enough
  // digits to mean a number (patients.phone_search holds every number's
  // digits). Its last nine are what a Spanish number is with or without +34.
  const filters = [searchNameFilter(query)]
  if (query.includes('@')) filters.push(`email.ilike.%${sanitizeSearchToken(query)}%`)
  const digits = query.replace(/\D/g, '')
  if (digits.length >= 6) filters.push(`phone_search.ilike.%${digits.slice(-9)}%`)

  const { data, error } = await context.user
    .from('patients')
    .select('id, first_name, last_name, preferred_name, email, date_of_birth, status, is_minor')
    .eq('account_id', context.accountId)
    .is('anonymized_at', null)
    .or(filters.join(','))
    .order('last_name')
    .order('first_name')
    .limit(limit)
  failOn(error)

  const patients = data ?? []
  const phones = await phonesOf(context, patients.map((p) => p.id))
  return {
    count: patients.length,
    patients: patients.map((p) => ({
      id: p.id,
      name: fullName(p.first_name, p.last_name),
      preferred_name: p.preferred_name || null,
      email: p.email,
      phones: phones.get(p.id) ?? [],
      date_of_birth: p.date_of_birth,
      status: p.status,
      is_minor: p.is_minor,
    })),
  }
}

async function phonesOf(context: ClinicMcpContext, patientIds: string[]) {
  const byPatient = new Map<string, string[]>()
  if (!patientIds.length) return byPatient
  const { data } = await context.user.from('patient_contact_numbers').select('patient_id, number, country_code').in('patient_id', patientIds)
  for (const row of data ?? []) {
    const list = byPatient.get(row.patient_id) ?? []
    list.push(row.country_code ? `+${String(row.country_code).replace(/^\+/, '')} ${row.number}` : row.number)
    byPatient.set(row.patient_id, list)
  }
  return byPatient
}

const APPOINTMENT_SELECT =
  'id, starts_at, ends_at, status, note, patient_id, patients(first_name, last_name), appointment_types(name), team_members!appointments_practitioner_id_fkey(full_name), clinics(name)'

function appointmentOut(row: Record<string, any>, timezone: string, withPatient = true) {
  return {
    id: row.id,
    starts: clinicStamp(row.starts_at, timezone),
    ends: clinicStamp(row.ends_at, timezone),
    status: row.status,
    ...(withPatient ? { patient: row.patients ? { id: row.patient_id, name: fullName(row.patients.first_name, row.patients.last_name) } : null } : {}),
    appointment_type: row.appointment_types?.name ?? null,
    practitioner: row.team_members?.full_name ?? null,
    location: row.clinics?.name ?? null,
    note: row.note || null,
  }
}

async function getPatient(context: ClinicMcpContext, args: Record<string, unknown>, timezone: string) {
  const patientId = uuidArg(args, 'patient_id', true)
  const { user, accountId } = context

  const { data: patient, error } = await user
    .from('patients')
    .select(
      'id, first_name, last_name, preferred_name, email, date_of_birth, gender, status, is_minor, tags, preferred_language, do_not_contact, address, city, postal_code, occupation, referral_source, default_practitioner_name, created_at',
    )
    .eq('account_id', accountId)
    .eq('id', patientId)
    .is('anonymized_at', null)
    .maybeSingle()
  failOn(error)
  if (!patient) throw new ToolError('There is no patient with that id that you can see.')

  const now = new Date().toISOString()
  const [phones, upcoming, recent] = await Promise.all([
    phonesOf(context, [patientId]),
    user.from('appointments').select(APPOINTMENT_SELECT).eq('patient_id', patientId).is('deleted_at', null).gte('starts_at', now).order('starts_at').limit(5),
    user.from('appointments').select(APPOINTMENT_SELECT).eq('patient_id', patientId).is('deleted_at', null).lt('starts_at', now).order('starts_at', { ascending: false }).limit(5),
  ])
  failOn(upcoming.error ?? recent.error)

  // As the app records opening a record (useAccessLog): the person's own
  // session, so it is attributed to them, with the assistant named.
  await logPatientAccess(user as never, accountId, 'record_opened', patientId, { via: 'ai_assistant', client: context.clientName })

  return {
    id: patient.id,
    name: fullName(patient.first_name, patient.last_name),
    preferred_name: patient.preferred_name || null,
    email: patient.email,
    phones: phones.get(patientId) ?? [],
    date_of_birth: patient.date_of_birth,
    gender: patient.gender,
    status: patient.status,
    is_minor: patient.is_minor,
    tags: patient.tags ?? [],
    preferred_language: patient.preferred_language,
    do_not_contact: patient.do_not_contact,
    address: [patient.address, patient.postal_code, patient.city].filter(Boolean).join(', ') || null,
    occupation: patient.occupation,
    referral_source: patient.referral_source,
    usual_practitioner: patient.default_practitioner_name,
    patient_since: clinicDateOf(new Date(patient.created_at), timezone),
    next_appointments: (upcoming.data ?? []).map((row) => appointmentOut(row, timezone, false)),
    recent_appointments: (recent.data ?? []).map((row) => appointmentOut(row, timezone, false)),
  }
}

async function listAppointments(context: ClinicMcpContext, args: Record<string, unknown>, timezone: string) {
  const { from, to } = dayRange(args, 31)
  const practitionerId = uuidArg(args, 'practitioner_id')
  const clinicId = uuidArg(args, 'clinic_id')
  const patientId = uuidArg(args, 'patient_id')

  let query = context.user
    .from('appointments')
    .select(APPOINTMENT_SELECT)
    .eq('account_id', context.accountId)
    .is('deleted_at', null)
    .gte('starts_at', startOfLocalDate(from, timezone).toISOString())
    .lt('starts_at', startOfLocalDate(nextDate(to), timezone).toISOString())
    .order('starts_at')
    .limit(500)
  if (!args.include_cancelled) query = query.neq('status', 'cancelled')
  if (practitionerId) query = query.eq('practitioner_id', practitionerId)
  if (clinicId) query = query.eq('clinic_id', clinicId)
  if (patientId) query = query.eq('patient_id', patientId)

  const { data, error } = await query
  failOn(error)
  const rows = data ?? []
  return {
    from,
    to,
    timezone,
    count: rows.length,
    ...(rows.length === 500 ? { truncated: 'Only the first 500 are listed. Ask for fewer days or one practitioner.' } : {}),
    appointments: rows.map((row) => appointmentOut(row, timezone)),
  }
}

async function findFreeSlots(context: ClinicMcpContext, args: Record<string, unknown>, timezone: string) {
  const { from, to } = dayRange(args, 14)
  const appointmentTypeId = uuidArg(args, 'appointment_type_id', true)
  const practitionerId = uuidArg(args, 'practitioner_id')
  let clinicId = uuidArg(args, 'clinic_id')

  // Somebody whose role sees no calendar at all is not told when it is free
  // either. RLS cannot say that here: the busy time is read with the service
  // role.
  const { data: scope } = await context.user.rpc('permission_scope', { target_account_id: context.accountId, perm_key: 'calendar_scope' })
  if (scope === 'none') throw new ToolError('Your role in QuiroFlow does not show the calendar, so this connection cannot look for free times.')

  if (!clinicId) {
    const { data: clinics } = await context.user.from('clinics').select('id').eq('account_id', context.accountId).is('archived_at', null)
    if ((clinics ?? []).length !== 1) throw new ToolError('This clinic has more than one location: give "clinic_id" (from get_clinic_overview).')
    clinicId = clinics![0]!.id as string
  }

  let availability
  try {
    availability = (await computeAvailability(context.service, context.accountId, { clinicId, appointmentTypeId, practitionerId, from, to })).data
  } catch (error) {
    // The API's own 4xx ("no practitioner with that id works here") are the
    // caller's to fix, and say how.
    if (error instanceof ApiError && error.status < 500) throw new ToolError((error as Error).message)
    throw error
  }

  const names = new Map(availability.practitioners.map((p) => [p.id, p.full_name]))
  let listed = 0
  const days = availability.days.map((day) => {
    const slots = day.slots.slice(0, Math.max(0, 200 - listed))
    listed += slots.length
    return {
      date: day.date,
      free: slots.map((slot) => ({ starts: clinicStamp(slot.starts_at, timezone).slice(11), practitioner: slot.practitioner_id ? (names.get(slot.practitioner_id) ?? null) : 'whoever is on duty', practitioner_id: slot.practitioner_id })),
      ...(slots.length < day.slots.length ? { more_not_listed: day.slots.length - slots.length } : {}),
    }
  })
  return { timezone, appointment_type_id: appointmentTypeId, location_id: clinicId, days }
}
