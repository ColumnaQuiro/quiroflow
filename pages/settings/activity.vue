<script setup lang="ts">
import type { Database } from '~/types/database.types'
import type { PatientSearchHit } from '~/composables/usePatientSearch'
import { sheetCsv, saveSheetFile, type SheetCell } from '~/utils/spreadsheetFile'

// The clinic's audit trail, for its owners: what changed and who changed it,
// who opened which patient's record or files, and who signed in.
//
// Everything here is read through owner-only functions
// (20261008070424_audit_trail.sql) -- the route rule is the courtesy, the
// database is the guard. A clinical note's every version and a deleted
// patient's record are on this page, which is why it is not a permission a
// role can be given.
//
// «Lujo y simplicidad» (canvas «Ajustes 10», board Registro, 18 Dec 2026):
// one 40-px line per entry, grouped by day and written as a sentence --
// «Sara Molina confirmó una cita de Lucía Navarro · Estado: pendiente →
// confirmada» -- instead of a table with «creado» / «modificado» pills. A
// change opens a side panel with the value before and after each field. The
// three logs are a segmented control; Exportar writes the current tab, with
// its filters, to CSV; the archive of old entries sits in the ⋯ beside it.

type AuditRow = Database['public']['Functions']['get_audit_log']['Returns'][number]
type AccessRow = Database['public']['Functions']['get_patient_access_log']['Returns'][number]
type SignInRow = Database['public']['Functions']['get_auth_events']['Returns'][number]
type Tab = 'changes' | 'access' | 'signins'
type Pair = [string, string]

const PAGE = 50
/** The RPCs return at most 200 a call; an export pages through them, up to this many. */
const EXPORT_PAGE = 200
const EXPORT_MAX = 20000

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { timeZone } = useAccountTimeZone()
const exportsBlocked = useExportsBlocked()
const { labelFor: methodLabel, ensureLoaded: loadMethods } = usePaymentMethods()

const tab = ref<Tab>('changes')
const tabs = computed<{ key: Tab; label: string }[]>(() => [
  { key: 'changes', label: t('Changes', 'Cambios') },
  { key: 'access', label: t('Patient access', 'Acceso a pacientes') },
  { key: 'signins', label: t('Sign-ins', 'Inicios de sesión') },
])

// -- Filters -------------------------------------------------------------------
// Departed members too: what they did is exactly what an owner may come
// looking for.
const members = ref<{ id: string; full_name: string; deleted_at: string | null }[]>([])
async function loadMembers() {
  const { data } = await supabase.from('team_members').select('id, full_name, deleted_at').eq('account_id', store.accountId!).order('full_name')
  members.value = data ?? []
}
const memberFilter = ref('')

const AREAS = computed(() => [
  { key: 'clinical', label: t('Clinical notes & files', 'Notas clínicas y archivos'), types: ['visit_note', 'patient_file', 'patient_doc', 'patient_letter', 'posture_comparison'] },
  { key: 'patients', label: t('Patients', 'Pacientes'), types: ['patient', 'care_stop', 'recall_assignment', 'patient_segment', 'patient_attribute_value', 'patient_third_party'] },
  { key: 'appointments', label: t('Appointments', 'Citas'), types: ['appointment'] },
  { key: 'money', label: t('Money', 'Cobros'), types: ['payment', 'invoice', 'account_credit', 'package_purchase', 'patient_membership', 'cash_shift', 'cash_movement', 'third_party_charge', 'third_party_payment', 'third_party_allocation'] },
  { key: 'access', label: t('Team & access', 'Equipo y accesos'), types: ['team_member', 'team_member_clinic', 'role', 'invite', 'api_token', 'webhook'] },
  { key: 'settings', label: t('Clinic settings', 'Ajustes de la clínica'), types: ['account', 'clinic', 'verifactu_certificate', 'verifactu_delegation', 'appointment_type', 'package', 'membership', 'service', 'care_stop_reason', 'patient_attribute', 'letter_template', 'third_party', 'third_party_rate', 'check_in_portal', 'receptionist_settings', 'email_template', 'care_plan_template'] },
  // One row per finished import step: the rows an import writes are not
  // audited one by one (20261124105403_import_writes_skip_row_audit.sql).
  { key: 'imports', label: t('Imports', 'Importaciones'), types: ['import_job'] },
])
const areaFilter = ref('')

// The patient: a search box that becomes the chosen name, with a ✕ to clear
// it. Sign-ins belong to no patient, so it is not offered there.
const patientQuery = ref('')
const patientFilter = ref<{ id: string; name: string } | null>(null)
const { results: patientResults } = usePatientSearch<PatientSearchHit>(patientQuery)
function choosePatient(p: PatientSearchHit) {
  patientFilter.value = { id: p.id, name: fullNameOf(p) }
  patientQuery.value = ''
  patientResults.value = []
}
function clearPatient() {
  patientFilter.value = null
}

// -- Loading -------------------------------------------------------------------
// Shallow: each page replaces the array, nothing mutates a row, and deep
// unwrapping the recursive Json columns is more than the type checker will
// instantiate (TS2589).
const changes = shallowRef<AuditRow[]>([])
const access = shallowRef<AccessRow[]>([])
const signIns = shallowRef<SignInRow[]>([])
const loading = ref(true)
const loadingMore = ref(false)
const hasMore = ref(false)
const loadError = ref('')

function currentRows(): { created_at: string }[] {
  return tab.value === 'changes' ? changes.value : tab.value === 'access' ? access.value : signIns.value
}

// Each call awaited in its own branch: returning the three builders as one
// union is more than the type checker will instantiate (TS2589).
async function fetchPage(forTab: Tab, before: string | null, limit = PAGE): Promise<{ data: unknown[] | null; error: { message: string } | null }> {
  const member = memberFilter.value || undefined
  const common = { p_account_id: store.accountId!, p_before: before ?? undefined, p_limit: limit, p_team_member_id: member }
  const patient = patientFilter.value?.id
  if (forTab === 'changes') {
    const types = AREAS.value.find((a) => a.key === areaFilter.value)?.types
    const { data, error } = await supabase.rpc('get_audit_log', { ...common, p_entity_types: types, p_patient_id: patient })
    return { data, error }
  }
  if (forTab === 'access') {
    const { data, error } = await supabase.rpc('get_patient_access_log', { ...common, p_patient_id: patient })
    return { data, error }
  }
  const { data, error } = await supabase.rpc('get_auth_events', common)
  return { data, error }
}

async function load(more = false) {
  if (!store.accountId) return
  const rows = currentRows()
  const before = more && rows.length ? rows[rows.length - 1]!.created_at : null
  if (more) loadingMore.value = true
  else loading.value = true
  loadError.value = ''

  const forTab = tab.value
  const { data, error } = await fetchPage(forTab, before)
  // A tab switched while this was in flight: its own load is on the way.
  if (forTab !== tab.value) return
  if (error) {
    loadError.value = error.message
  } else {
    const page = (data ?? []) as never[]
    if (forTab === 'changes') changes.value = more ? [...changes.value, ...page] : page
    else if (forTab === 'access') access.value = more ? [...access.value, ...page] : page
    else signIns.value = more ? [...signIns.value, ...page] : page
    hasMore.value = page.length === PAGE
  }
  loading.value = false
  loadingMore.value = false
}

// Names for the ids a change carries: a room, a type, a practitioner.
const rooms = ref(new Map<string, string>())
const types = ref(new Map<string, string>())
async function loadNames() {
  const [{ data: r }, { data: ty }] = await Promise.all([
    supabase.from('calendar_resources').select('id, name').eq('account_id', store.accountId!),
    supabase.from('appointment_types').select('id, name').eq('account_id', store.accountId!),
  ])
  rooms.value = new Map((r ?? []).map((x) => [x.id, x.name]))
  types.value = new Map((ty ?? []).map((x) => [x.id, x.name]))
}

onMounted(() => {
  loadMembers()
  load()
  loadArchives()
  loadNames()
  loadMethods()
})

watch([tab, memberFilter, areaFilter, () => patientFilter.value?.id], () => {
  opened.value = null
  load()
})

// -- Archived ------------------------------------------------------------------
// What has moved out of the log into files (20261209172501_audit_log_archive.sql):
// the record-by-record rows imports left behind, and anything older than a
// year. Each is one gzipped file of JSON lines, downloaded through a link
// that lasts a minute; the bucket lets only owners of the account read it.
// Listed in a side panel opened from the ⋯ beside Exportar.
type ArchiveRow = Pick<Database['public']['Tables']['audit_log_archives']['Row'], 'id' | 'kind' | 'path' | 'row_count' | 'first_at' | 'last_at'>
const archives = ref<ArchiveRow[]>([])
const archivesOpen = ref(false)
const downloadingArchive = ref<string | null>(null)
const archiveError = ref('')
const logAccess = useAccessLog()

async function loadArchives() {
  if (!store.accountId) return
  const { data } = await supabase.from('audit_log_archives').select('id, kind, path, row_count, first_at, last_at').eq('account_id', store.accountId).order('first_at', { ascending: false })
  archives.value = data ?? []
}

async function downloadArchive(a: ArchiveRow) {
  downloadingArchive.value = a.id
  archiveError.value = ''
  const { data, error } = await supabase.storage.from('audit-archive').createSignedUrl(a.path, 60, { download: true })
  downloadingArchive.value = null
  if (error || !data) {
    archiveError.value = t('The file could not be opened. Try again.', 'No se ha podido abrir el archivo. Vuelve a intentarlo.')
    return
  }
  logAccess('export', null, { export: 'activity_archive', rows: a.row_count })
  window.location.href = data.signedUrl
}

function archiveKind(kind: string) {
  return kind === 'imported' ? t('Records brought in by imports', 'Registros traídos por importaciones') : t('More than a year old', 'Con más de un año')
}
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const nf = computed(() => new Intl.NumberFormat(locale.value))
function archiveDates(a: ArchiveRow) {
  const day = (iso: string) => new Date(iso).toLocaleDateString(locale.value, { dateStyle: 'medium' })
  return day(a.first_at) === day(a.last_at) ? day(a.first_at) : `${day(a.first_at)} – ${day(a.last_at)}`
}
const archiveMenuLabel = computed(() =>
  archives.value.length === 1
    ? t('Archive of older entries: more than a year old and those from each import, 1 file', 'Archivo de entradas antiguas: más de un año y las de cada importación, 1 fichero')
    : t(`Archive of older entries: more than a year old and those from each import, ${archives.value.length} files`, `Archivo de entradas antiguas: más de un año y las de cada importación, ${archives.value.length} ficheros`),
)

// -- Wording -------------------------------------------------------------------
// What each kind of record is called inside a sentence, with its article:
// «creó una cita», «eliminó un bono».
const NOUNS: Record<string, Pair> = {
  appointment: ['an appointment', 'una cita'],
  patient: ['the record', 'la ficha'],
  payment: ['a payment', 'un cobro'],
  visit_note: ['a clinical note', 'una nota clínica'],
  invoice: ['a charge', 'un cargo'],
  account_credit: ['account credit', 'saldo a favor'],
  package_purchase: ['a bono', 'un bono'],
  patient_membership: ['a membership', 'una membresía'],
  patient_file: ['a file', 'un archivo'],
  patient_doc: ['a document', 'un documento'],
  patient_letter: ['a clinical report', 'un informe clínico'],
  posture_comparison: ['a posture comparison', 'una comparación postural'],
  letter_template: ['a clinical report template', 'una plantilla de informe clínico'],
  team_member: ['a team member', 'un miembro del equipo'],
  team_member_clinic: ['a clinic assignment', 'una asignación de clínica'],
  role: ['a role', 'un rol'],
  account: ['the clinic settings', 'los ajustes de la clínica'],
  clinic: ['a clinic', 'una clínica'],
  invite: ['an invitation', 'una invitación'],
  api_token: ['an API token', 'un token de API'],
  webhook: ['a webhook', 'un webhook'],
  verifactu_certificate: ['the VeriFactu certificate', 'el certificado VeriFactu'],
  verifactu_delegation: ['the VeriFactu authorisation', 'la autorización VeriFactu'],
  cash_shift: ['a cash shift', 'un turno de caja'],
  cash_movement: ['a cash movement', 'un movimiento de caja'],
  package: ['a bono template', 'una plantilla de bono'],
  membership: ['a membership template', 'una plantilla de membresía'],
  service: ['a service or product', 'un servicio o producto'],
  appointment_type: ['an appointment type', 'un tipo de cita'],
  care_stop: ['a reason for stopping care', 'un motivo de baja'],
  care_stop_reason: ['a reason for stopping care on the list', 'un motivo de baja de la lista'],
  care_plan_template: ['a care plan template', 'una plantilla de plan de cuidados'],
  recall_assignment: ['a recall assignment', 'una asignación de recordatorio'],
  patient_segment: ['a patient segment', 'un segmento de pacientes'],
  patient_attribute: ['a custom field', 'un campo personalizado'],
  email_template: ['an email template', 'una plantilla de email'],
  patient_attribute_value: ['a custom field answer', 'una respuesta de campo personalizado'],
  third_party: ['a third party', 'un tercero'],
  third_party_rate: ['a third-party rate', 'una tarifa de tercero'],
  check_in_portal: ['the check-in portal', 'el portal de llegada'],
  receptionist_settings: ['the AI receptionist settings', 'los ajustes de la recepcionista IA'],
  patient_third_party: ['a patient cover', 'una cobertura del paciente'],
  third_party_charge: ['a third-party charge', 'un cargo a tercero'],
  third_party_payment: ['a third-party payment', 'un cobro de tercero'],
  third_party_allocation: ['a third-party payment applied', 'un cobro de tercero aplicado'],
  import_job: ['an import', 'una importación'],
}
function noun(entity: string) {
  const n = NOUNS[entity]
  return n ? t(n[0], n[1]) : entity.replace(/_/g, ' ')
}

// A field inside a sentence, with its article: «cambió el precio de un bono».
const FIELDS: Record<string, Pair> = {
  price_cents: ['the price', 'el precio'],
  amount_cents: ['the amount', 'el importe'],
  owed_cents: ['the amount owed', 'lo pendiente'],
  status: ['the status', 'el estado'],
  confirmation_status: ['the confirmation', 'la confirmación'],
  room_id: ['the room', 'la sala'],
  practitioner_id: ['the practitioner', 'el profesional'],
  appointment_type_id: ['the type', 'el tipo'],
  starts_at: ['the time', 'la hora'],
  ends_at: ['the end time', 'la hora de fin'],
  tags: ['the tags', 'las etiquetas'],
  email: ['the email', 'el correo'],
  phone: ['the phone', 'el teléfono'],
  first_name: ['the name', 'el nombre'],
  last_name: ['the surname', 'los apellidos'],
  name: ['the name', 'el nombre'],
  notes: ['the notes', 'las notas'],
  body: ['the text', 'el texto'],
  method: ['the payment method', 'la forma de pago'],
  sessions_total: ['the sessions', 'las sesiones'],
  sessions_used: ['the sessions used', 'las sesiones usadas'],
  expires_at: ['the expiry date', 'la caducidad'],
  paid_at: ['the payment date', 'la fecha de pago'],
  url: ['the address', 'la dirección'],
  events: ['the events', 'los eventos'],
  is_closed: ['whether it is closed', 'si está cerrado'],
}
function fieldInSentence(key: string) {
  const f = FIELDS[key]
  return f ? t(f[0], f[1]) : key.replace(/_/g, ' ')
}
/** The field on its own, for the panel and the grey detail: «Precio». */
function fieldName(key: string) {
  const f = FIELDS[key]
  if (!f) return key.replace(/_/g, ' ')
  const bare = t(f[0], f[1]).replace(/^(the|el|la|los|las|lo|si) /i, '')
  return bare.charAt(0).toUpperCase() + bare.slice(1)
}

const APPOINTMENT_STATUS: Record<string, Pair> = {
  booked: ['booked', 'reservada'],
  completed: ['attended', 'asistida'],
  cancelled: ['cancelled', 'cancelada'],
  no_show: ['missed', 'no asistida'],
}
const CONFIRMATION: Record<string, Pair> = {
  confirmed: ['confirmed', 'confirmada'],
  reschedule_requested: ['asked to move it', 'pide cambiarla'],
  cancelled: ['cancelled', 'cancelada'],
}

function isIsoDate(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)
}
/** A stored value as a person reads it: euros, a date, a room's name. */
function show(value: unknown, key = ''): string {
  if (value === null || value === undefined || value === '') {
    return key === 'confirmation_status' ? t('pending', 'pendiente') : '—'
  }
  if (key.endsWith('_cents') && typeof value === 'number') return formatMoney(value)
  if (key === 'room_id' && typeof value === 'string') return rooms.value.get(value) ?? '—'
  if (key === 'appointment_type_id' && typeof value === 'string') return types.value.get(value) ?? '—'
  if ((key === 'practitioner_id' || key === 'team_member_id') && typeof value === 'string') return members.value.find((m) => m.id === value)?.full_name ?? '—'
  const word = typeof value !== 'string' ? undefined : key === 'status' ? APPOINTMENT_STATUS[value] : key === 'confirmation_status' ? CONFIRMATION[value] : undefined
  if (word) return t(word[0], word[1])
  if (key === 'method' && typeof value === 'string') return methodLabel(value)
  if (typeof value === 'boolean') return value ? t('Yes', 'Sí') : t('No', 'No')
  if (isIsoDate(value)) return new Date(value).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' })
  if (typeof value === 'string') return value
  // Tags, channels, clinic ids: a list, not a JSON literal.
  if (Array.isArray(value) && value.every((v) => typeof v !== 'object' || v === null)) return value.length ? value.join(', ') : '—'
  return JSON.stringify(value)
}
function isLong(value: unknown) {
  return typeof value === 'string' && (value.length > 80 || value.includes('\n'))
}

// "Quirocitas · Citas: 104503" from the row an import step writes.
function importSummary(snapshot: unknown) {
  const s = snapshot as { source?: string; step?: string; written?: number }
  return `${importSourceName(s.source)} · ${importJobStepLabel(s.step ?? '', t, s.source)}: ${s.written ?? 0}`
}

function actorLabel(row: { actor?: string | null; actor_detail?: string | null; actor_name: string | null }) {
  if (row.actor === 'patient') return t('Patient (app)', 'Paciente (app)')
  if (row.actor === 'user') return row.actor_detail ?? t('Signed-in user', 'Usuario con sesión')
  if (row.actor === 'public') return t('Online booking / patient link', 'Reserva online / enlace de paciente')
  // A change the database made on its own (a trigger, a cron, a migration)
  // says who wrote it no more than a server route does: «Sistema (postgres)»
  // read like an error to an owner.
  if (row.actor === 'server' || row.actor === 'system') return t('QuiroFlow (automatic)', 'QuiroFlow (automático)')
  if (row.actor_name) return row.actor_name
  // Rows written before 8 Oct 2026 recorded only a team member, when there
  // was one.
  return row.actor === 'staff' ? t('Former team member', 'Antiguo miembro del equipo') : t('Not recorded', 'No registrado')
}

function changeList(row: AuditRow) {
  const c = (row.changes ?? {}) as Record<string, { from: unknown; to: unknown }>
  return Object.entries(c).map(([key, v]) => ({ key, from: v?.from, to: v?.to }))
}
// A created or deleted row's own fields, minus the plumbing nobody reads.
function snapshotList(row: AuditRow) {
  const snapshot = (row.snapshot ?? {}) as Record<string, unknown>
  return Object.entries(snapshot)
    .filter(([key, value]) => value !== null && value !== '' && !(Array.isArray(value) && value.length === 0) && key !== 'account_id' && key !== 'id')
    .map(([key, value]) => ({ key, value }))
}
function hasDetail(row: AuditRow) {
  return changeList(row).length > 0 || snapshotList(row).length > 0
}

/**
 * One entry as a sentence: what the actor did («confirmó una cita»), the
 * word that joins it to the patient («de»), and the grey detail after it.
 */
interface Sentence {
  what: string
  of: string
  detail: string
}
const OF: Pair = ['for', 'de']

function changeSentence(row: AuditRow): Sentence {
  const snap = (row.snapshot ?? {}) as Record<string, unknown>
  const of = t(OF[0], OF[1])
  const n = noun(row.entity_type)
  const fields = changeList(row)

  if (row.entity_type === 'import_job') return { what: t('imported records', 'importó registros'), of, detail: row.snapshot ? importSummary(row.snapshot) : '' }

  if (row.action === 'created') {
    if (row.entity_type === 'payment' && typeof snap.amount_cents === 'number') {
      return { what: t(`took ${formatMoney(snap.amount_cents)}`, `cobró ${formatMoney(snap.amount_cents)}`), of: t('from', 'de'), detail: typeof snap.method === 'string' ? methodLabel(snap.method) : '' }
    }
    if (row.entity_type === 'appointment' && snap.source === 'online') return { what: t('booked an appointment', 'reservó una cita'), of, detail: t('Online booking', 'Reserva online') }
    if (row.entity_type === 'webhook') {
      let host = ''
      try {
        host = typeof snap.url === 'string' ? new URL(snap.url).host : ''
      } catch {
        host = String(snap.url ?? '')
      }
      return { what: t('added a webhook', 'añadió un webhook'), of, detail: host }
    }
    if (row.entity_type === 'api_token' && typeof snap.name === 'string') return { what: t(`created the API token «${snap.name}»`, `creó el token de API «${snap.name}»`), of, detail: '' }
    return { what: t(`created ${n}`, `creó ${n}`), of, detail: '' }
  }

  if (row.action === 'deleted') {
    if (row.entity_type === 'payment' && typeof snap.amount_cents === 'number') {
      return { what: t(`deleted a payment of ${formatMoney(snap.amount_cents)}`, `eliminó un cobro de ${formatMoney(snap.amount_cents)}`), of, detail: '' }
    }
    return { what: t(`deleted ${n}`, `eliminó ${n}`), of, detail: '' }
  }

  // Updated. One field says which and how; several are listed.
  const one = fields.length === 1 ? fields[0]! : null
  const fromTo = (f: { key: string; from: unknown; to: unknown }) => `${show(f.from, f.key)} → ${show(f.to, f.key)}`

  if (row.entity_type === 'appointment') {
    const status = fields.find((f) => f.key === 'status')
    if (status && fields.length <= 2) {
      const detail = `${t('Status', 'Estado')}: ${fromTo(status)}`
      if (status.to === 'cancelled') return { what: t('cancelled an appointment', 'canceló una cita'), of, detail }
      if (status.to === 'completed') return { what: t('marked as attended an appointment', 'marcó como asistida una cita'), of, detail }
      if (status.to === 'no_show') return { what: t('marked as missed an appointment', 'marcó como no asistida una cita'), of, detail }
      return { what: t('changed the status of an appointment', 'cambió el estado de una cita'), of, detail }
    }
    const confirmation = fields.find((f) => f.key === 'confirmation_status')
    if (confirmation && fields.length <= 2 && confirmation.to === 'confirmed') {
      return { what: t('confirmed an appointment', 'confirmó una cita'), of, detail: `${t('Status', 'Estado')}: ${fromTo(confirmation)}` }
    }
    const moved = fields.find((f) => f.key === 'starts_at')
    if (moved && fields.every((f) => f.key === 'starts_at' || f.key === 'ends_at')) return { what: t('moved an appointment', 'movió una cita'), of, detail: fromTo(moved) }
    // Rows from before the changes column carry only the trigger's summary.
    if (!fields.length && row.summary) {
      const parsed = parseActivitySummary(row.summary)
      const s = parsed.find((p) => p.kind === 'status')
      if (s && s.kind === 'status') return { what: t('changed the status of an appointment', 'cambió el estado de una cita'), of, detail: `${t('Status', 'Estado')}: ${show(s.from, 'status')} → ${show(s.to, 'status')}` }
      if (parsed.some((p) => p.kind === 'time')) return { what: t('moved an appointment', 'movió una cita'), of, detail: '' }
    }
  }

  if (row.entity_type === 'package_purchase') {
    const closed = fields.find((f) => f.key === 'is_closed')
    if (closed && fields.length <= 2) return closed.to ? { what: t('closed a bono', 'cerró un bono'), of, detail: '' } : { what: t('reopened a bono', 'reabrió un bono'), of, detail: '' }
  }

  if (one) {
    const which = fieldInSentence(one.key)
    // A long text (a note's body) is not repeated in the line: the panel has it.
    const detail = isLong(one.from) || isLong(one.to) ? '' : fromTo(one)
    return { what: t(`changed ${which} of ${n}`, `cambió ${which} de ${n}`), of, detail }
  }
  const names = fields.map((f) => fieldName(f.key))
  const shown = names.slice(0, 3).join(', ')
  const detail = names.length > 3 ? t(`${shown} and ${names.length - 3} more`, `${shown} y ${names.length - 3} más`) : shown
  return { what: t(`changed ${n}`, `cambió ${n}`), of, detail }
}

const ACCESS_WORDS: Record<string, Pair> = {
  record_opened: ['opened the record', 'abrió la ficha'],
  file_viewed: ['viewed a file', 'vio un archivo'],
  file_downloaded: ['downloaded a file', 'descargó un archivo'],
  invoice_pdf: ['downloaded a receipt or factura', 'descargó un recibo o factura'],
  statement_pdf: ['downloaded the statement', 'descargó el extracto'],
  export: ['exported', 'exportó'],
}

function accessDetail(row: AccessRow) {
  const d = (row.detail ?? {}) as Record<string, unknown>
  if (row.kind === 'export') {
    // One patient's document rather than a list: there are no rows to count.
    if (d.document === 'clinical_history') return `${t('clinical history', 'historial clínico')} · ${d.notes ?? '?'} ${t('notes', 'notas')}`
    if (d.document === 'letter') return `${t('clinical report', 'informe clínico')}${d.title ? ` · ${d.title}` : ''}`
    if (d.document === 'attendance_certificate') return t('attendance certificate', 'justificante de asistencia')
    const which =
      d.export === 'recalls'
        ? t('recalls list', 'lista de recordatorios')
        : d.export === 'patient_list'
          ? t('patient list', 'lista de pacientes')
          : d.export === 'activity_archive'
            ? t('activity log archive', 'archivo del registro de actividad')
            : d.export === 'activity_log'
              ? t('activity log', 'registro de actividad')
              : t('data export', 'exportación de datos')
    return `${which} · ${d.rows ?? '?'} ${t('rows', 'filas')}`
  }
  return String(d.file ?? d.invoice ?? d.factura ?? '')
}
function accessSentence(row: AccessRow): Sentence {
  const w = ACCESS_WORDS[row.kind]
  // An export with a patient is one of their documents («exportó un documento
  // de …»); without one it is a list, named in the detail.
  if (row.kind === 'export' && row.patient_id) return { what: t('exported a document', 'exportó un documento'), of: t('of', 'de'), detail: accessDetail(row) }
  return { what: w ? t(w[0], w[1]) : row.kind, of: t('of', 'de'), detail: accessDetail(row) }
}

const SIGNIN_WORDS: Record<string, Pair> = {
  signed_in: ['signed in', 'inició sesión'],
  two_factor_verified: ['entered the two-factor code', 'introdujo el código de verificación'],
  two_factor_enabled: ['turned on two-factor login', 'activó la verificación en dos pasos'],
  two_factor_removed: ['removed two-factor login', 'quitó la verificación en dos pasos'],
  password_changed: ['changed their password', 'cambió su contraseña'],
  password_reset_requested: ['asked for a password reset', 'pidió restablecer la contraseña'],
  email_changed: ['changed their email', 'cambió su correo'],
}
/** "Chrome · Mac", from a user agent; enough to tell a phone from a desk. */
function device(ua: string | null) {
  if (!ua) return ''
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /QuiroFlow|Capacitor/i.test(ua) ? 'App' : ''
  return [browser, os].filter(Boolean).join(' · ')
}
function signInSentence(row: SignInRow): Sentence {
  const w = SIGNIN_WORDS[row.event]
  return { what: w ? t(w[0], w[1]) : row.event, of: '', detail: [device(row.user_agent), row.ip].filter(Boolean).join(' · ') }
}

// -- Lines, by day ---------------------------------------------------------------
interface Line {
  id: string
  at: string
  actor: string
  sentence: Sentence
  patient: { id: string; name: string } | null
  /** The change behind it, for the panel; null on the access and sign-in logs. */
  change: AuditRow | null
  entity?: string
  fields?: string
}

const lines = computed<Line[]>(() => {
  if (tab.value === 'changes') {
    return changes.value.map((row) => ({
      id: row.id,
      at: row.created_at,
      actor: actorLabel(row),
      sentence: changeSentence(row),
      patient: row.patient_id && row.patient_name ? { id: row.patient_id, name: row.patient_name } : null,
      change: row,
      entity: row.entity_type,
      fields: changeList(row).map((f) => f.key).join(','),
    }))
  }
  if (tab.value === 'access') {
    return access.value.map((row) => ({
      id: row.id,
      at: row.created_at,
      actor: row.actor_name ?? t('Former team member', 'Antiguo miembro del equipo'),
      sentence: accessSentence(row),
      patient: row.patient_id && row.patient_name ? { id: row.patient_id, name: row.patient_name } : null,
      change: null,
    }))
  }
  return signIns.value.map((row) => ({
    id: row.id,
    at: row.created_at,
    actor: row.actor_name ?? t('Former team member', 'Antiguo miembro del equipo'),
    sentence: signInSentence(row),
    patient: null,
    change: null,
  }))
})

function dayKey(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}
/** «Hoy», «Ayer, 16 de diciembre», «Domingo, 14 de diciembre». */
function dayLabel(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const date = d.toLocaleDateString(locale.value, { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
  if (dayKey(iso) === dayKey(now.toISOString())) return t('Today', 'Hoy')
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return t(`Yesterday, ${date}`, `Ayer, ${date}`)
  const weekday = d.toLocaleDateString(locale.value, { weekday: 'long' })
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${date}`
}
const days = computed(() => {
  const out: { key: string; label: string; lines: Line[] }[] = []
  for (const line of lines.value) {
    const key = dayKey(line.at)
    const last = out[out.length - 1]
    if (last && last.key === key) last.lines.push(line)
    else out.push({ key, label: dayLabel(line.at), lines: [line] })
  }
  return out
})
function time(iso: string) {
  return new Date(iso).toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' })
}
function when(iso: string) {
  return new Date(iso).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' })
}

// -- One change, in a panel ----------------------------------------------------
// Shallow, like the rows: a Line carries the Json columns (TS2589).
const opened = shallowRef<Line | null>(null)
function open(line: Line) {
  if (line.change && hasDetail(line.change)) opened.value = line
}

// -- Export ----------------------------------------------------------------------
// The tab on screen, with its filters, every page of it -- not just the lines
// loaded so far.
const exporting = ref(false)
async function exportCsv() {
  if (exporting.value || !store.accountId) return
  exporting.value = true
  const forTab = tab.value
  const all: unknown[] = []
  let before: string | null = null
  try {
    for (;;) {
      const { data, error } = await fetchPage(forTab, before, EXPORT_PAGE)
      if (error) {
        loadError.value = error.message
        return
      }
      const page = (data ?? []) as { created_at: string }[]
      all.push(...page)
      if (page.length < EXPORT_PAGE || all.length >= EXPORT_MAX) break
      before = page[page.length - 1]!.created_at
    }
    const rows: SheetCell[][] = []
    if (forTab === 'changes') {
      rows.push([t('When', 'Cuándo'), t('Who', 'Quién'), t('What', 'Qué'), t('Detail', 'Detalle'), t('Patient', 'Paciente'), t('Record', 'Registro'), t('Action', 'Acción'), t('Fields', 'Campos')])
      for (const row of all as AuditRow[]) {
        const s = changeSentence(row)
        rows.push([when(row.created_at), actorLabel(row), s.what, s.detail, row.patient_name ?? '', row.entity_type, row.action, changeList(row).map((f) => f.key).join(', ')])
      }
    } else if (forTab === 'access') {
      rows.push([t('When', 'Cuándo'), t('Who', 'Quién'), t('What', 'Qué'), t('Detail', 'Detalle'), t('Patient', 'Paciente')])
      for (const row of all as AccessRow[]) {
        const s = accessSentence(row)
        rows.push([when(row.created_at), row.actor_name ?? '', s.what, s.detail, row.patient_name ?? ''])
      }
    } else {
      rows.push([t('When', 'Cuándo'), t('Who', 'Quién'), t('What', 'Qué'), 'IP', t('Device', 'Dispositivo')])
      for (const row of all as SignInRow[]) {
        const w = SIGNIN_WORDS[row.event]
        rows.push([when(row.created_at), row.actor_name ?? '', w ? t(w[0], w[1]) : row.event, row.ip ?? '', device(row.user_agent)])
      }
    }
    const stamp = clinicToday(timeZone.value)
    const name = forTab === 'changes' ? t('changes', 'cambios') : forTab === 'access' ? t('patient-access', 'acceso-a-pacientes') : t('sign-ins', 'inicios-de-sesion')
    saveSheetFile(sheetCsv(rows), `${t('activity-log', 'registro-de-actividad')}-${name}-${stamp}.csv`)
    logAccess('export', null, { export: 'activity_log', rows: all.length })
  } finally {
    exporting.value = false
  }
}

const inputClass = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-ink-900 focus:outline-none focus:ring-1 focus:ring-ink-900'
const selectClass = `${inputClass} appearance-none pr-8 cursor-pointer`
const iconBtn = 'inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11 touch:w-11'
const group = 'flex items-center gap-1 pb-2 text-[13px] text-ink-500'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Activity log', 'Registro de actividad')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[900px] flex-1 flex-col gap-9" data-cy="activity-log" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Activity log', 'Registro de actividad') }}</h2>
              <UiInfoTip
                :text="t('Every change to patients, clinical notes, money, the team and the settings, with who made it; who opens a patient’s record or files; and every sign-in. Only owners see it, and it cannot be edited or deleted.', 'Cada cambio en pacientes, notas clínicas, dinero, el equipo y los ajustes, con quién lo hizo; quién abre la ficha o los archivos de un paciente; y cada inicio de sesión. Solo lo ven los propietarios y no se puede editar ni borrar.')"
              />
            </div>
            <template v-if="store.isOwner">
              <ExportTrialTip />
              <UiBtn :disabled="exportsBlocked || loading" :loading="exporting" data-cy="activity-export" @click="exportCsv">
                <svg v-if="!exporting" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11" /><path d="m7 10 5 5 5-5" /><path d="M5 20h14" /></svg>
                {{ t('Export', 'Exportar') }}
              </UiBtn>
            </template>
            <UiMenu v-if="archives.length" :label="archiveMenuLabel" cy="activity-archive-menu">
              <UiMenuItem
                :note="archives.length === 1 ? t('More than a year old and those from each import · 1 file', 'Más de un año y las de cada importación · 1 fichero') : t(`More than a year old and those from each import · ${archives.length} files`, `Más de un año y las de cada importación · ${archives.length} ficheros`)"
                data-cy="activity-archive-open"
                @select="archivesOpen = true"
              >
                {{ t('Archive of older entries', 'Archivo de entradas antiguas') }}
              </UiMenuItem>
            </UiMenu>
          </header>

          <div class="-mt-3 flex flex-col gap-3">
            <div v-glide role="tablist" :aria-label="t('What to see', 'Qué ver')" class="inline-flex self-start rounded-[9px] bg-surface-subtle p-[3px]">
              <button
                v-for="tb in tabs"
                :key="tb.key"
                type="button"
                role="tab"
                :aria-selected="tab === tb.key"
                :data-cy="`activity-tab-${tb.key}`"
                class="h-[30px] whitespace-nowrap rounded-[7px] px-3.5 text-[14px] touch:h-10"
                :class="tab === tb.key ? 'bg-surface font-medium text-ink-900 shadow-[0_1px_2px_rgba(21,23,30,.12)]' : 'text-ink-500 hover:text-ink-900'"
                @click="tab = tb.key"
              >
                {{ tb.label }}
              </button>
            </div>

            <div class="flex flex-wrap items-center gap-2.5">
              <div class="relative">
                <select v-model="memberFilter" :aria-label="t('Person', 'Persona')" data-cy="activity-member" :class="[selectClass, 'w-[190px]']">
                  <option value="">{{ t('Everyone', 'Todas las personas') }}</option>
                  <option v-for="m in members" :key="m.id" :value="m.id">{{ m.full_name }}{{ m.deleted_at ? ` (${t('former', 'antiguo')})` : '' }}</option>
                </select>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint3"><path d="m6 9 6 6 6-6" /></svg>
              </div>
              <div v-if="tab === 'changes'" class="relative">
                <select v-model="areaFilter" :aria-label="t('Area', 'Área')" data-cy="activity-area" :class="[selectClass, 'w-[190px]']">
                  <option value="">{{ t('Everything', 'Todo') }}</option>
                  <option v-for="a in AREAS" :key="a.key" :value="a.key">{{ a.label }}</option>
                </select>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint3"><path d="m6 9 6 6 6-6" /></svg>
              </div>
              <div v-if="tab !== 'signins'" class="relative w-[220px]">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint3"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                <template v-if="patientFilter">
                  <span :class="[inputClass, 'flex w-full items-center pl-8 pr-8']" data-cy="activity-patient-chosen"><span class="truncate">{{ patientFilter.name }}</span></span>
                  <button type="button" :aria-label="t('Clear the patient', 'Quitar el paciente')" :title="t('Clear the patient', 'Quitar el paciente')" class="absolute right-1 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900" data-cy="activity-patient-clear" @click="clearPatient">
                    <UiCloseIcon />
                  </button>
                </template>
                <template v-else>
                  <input
                    v-model="patientQuery"
                    type="search"
                    autocomplete="off"
                    name="search"
                    data-1p-ignore
                    data-lpignore="true"
                    :placeholder="t('Patient', 'Paciente')"
                    :aria-label="t('Patient', 'Paciente')"
                    :class="[inputClass, 'w-full pl-8']"
                    data-cy="activity-patient"
                  />
                  <ul v-if="patientResults.length" class="absolute left-0 right-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-ctl border border-line bg-surface py-1 shadow-popover" role="listbox">
                    <li v-for="p in patientResults" :key="p.id">
                      <button type="button" class="w-full px-3 py-2 text-left text-[13.5px] text-ink-700 hover:bg-surface-subtle touch:min-h-11" data-cy="activity-patient-result" @click="choosePatient(p)"><span class="pii">{{ fullNameOf(p) }}</span></button>
                    </li>
                  </ul>
                </template>
              </div>
            </div>
          </div>

          <div v-if="loading" class="flex flex-col gap-3">
            <UiSkeleton v-for="i in 6" :key="i" class="h-4 w-full rounded-ctlSm" />
          </div>
          <p v-else-if="loadError" class="text-[14px] text-danger-text">{{ loadError }}</p>
          <p v-else-if="!lines.length" class="text-[14px] text-ink-500" data-cy="activity-empty">{{ t('Nothing recorded yet.', 'Todavía no hay nada registrado.') }}</p>

          <template v-else>
            <section v-for="day in days" :key="day.key" :aria-label="day.label" data-cy="activity-day">
              <h3 :class="group">{{ day.label }}</h3>
              <ul class="border-b border-line-row">
                <li
                  v-for="line in day.lines"
                  :key="line.id"
                  class="flex h-10 items-center gap-3.5 border-t border-line-row text-[14px] text-ink-900"
                  :data-cy="tab === 'changes' ? 'activity-change' : tab === 'access' ? 'activity-access' : 'activity-signin'"
                  :data-entity="line.entity"
                  :data-fields="line.fields || undefined"
                >
                  <span class="w-11 shrink-0 text-[13px] tabular-nums text-ink-500">{{ time(line.at) }}</span>
                  <span class="min-w-0 flex-1 truncate" :title="`${line.actor} ${line.sentence.what}${line.patient ? ` ${line.sentence.of} ${line.patient.name}` : ''}${line.sentence.detail ? ` · ${line.sentence.detail}` : ''}`">
                    <strong class="font-medium">{{ line.actor }}</strong>
                    {{ line.sentence.what }}<template v-if="line.patient">
                      {{ line.sentence.of }}
                      <NuxtLink :to="`/patients/${line.patient.id}`" class="hover:underline">{{ line.patient.name }}</NuxtLink></template>
                    <span v-if="line.sentence.detail" class="pl-2 text-[13.5px] text-ink-500">· {{ line.sentence.detail }}</span>
                  </span>
                  <button
                    v-if="line.change && hasDetail(line.change)"
                    type="button"
                    :class="iconBtn"
                    :aria-label="t('See before and after', 'Ver el antes y el después')"
                    :title="t('See before and after', 'Ver el antes y el después')"
                    data-cy="activity-change-toggle"
                    @click="open(line)"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
                  </button>
                </li>
              </ul>
            </section>
            <p v-if="tab === 'signins'" class="-mt-6 text-[13px] text-ink-500">
              {{ t('Failed password attempts are not listed here; they never create a session.', 'Los intentos fallidos de contraseña no aparecen aquí: nunca llegan a crear una sesión.') }}
            </p>
            <div v-if="hasMore" class="-mt-6">
              <UiBtn variant="ghost" class="-ml-2.5" :disabled="loadingMore" data-cy="activity-more" @click="load(true)">{{ loadingMore ? t('Loading…', 'Cargando…') : t('Show older', 'Ver anteriores') }}</UiBtn>
            </div>
          </template>
        </div>
      </div>
    </div>

    <SettingsSidePanel v-if="opened && opened.change" :title="noun(opened.change.entity_type).replace(/^./, (c) => c.toUpperCase())" cy="activity-change-detail" @close="opened = null">
      <p class="text-[14px] text-ink-900">
        <strong class="font-medium">{{ opened.actor }}</strong>
        {{ opened.sentence.what }}<template v-if="opened.patient">
          {{ opened.sentence.of }}
          <NuxtLink :to="`/patients/${opened.patient.id}`" class="hover:underline">{{ opened.patient.name }}</NuxtLink></template>
        <span class="block pt-1 text-[13px] text-ink-500">{{ when(opened.at) }}</span>
      </p>
      <section>
        <h3 :class="group">
          {{ changeList(opened.change).length ? t('Before and after', 'Antes y después') : opened.change.action === 'deleted' ? t('As it was when deleted', 'Tal como estaba al eliminarse') : t('As created', 'Tal como se creó') }}
        </h3>
        <div class="border-b border-line-row">
          <template v-if="changeList(opened.change).length">
            <div v-for="c in changeList(opened.change)" :key="c.key" class="flex flex-col gap-1.5 border-t border-line-row py-2.5 text-[14px]" data-cy="activity-field">
              <span class="text-[13px] text-ink-500">{{ fieldName(c.key) }}</span>
              <div v-if="isLong(c.from) || isLong(c.to)" class="flex flex-col gap-1.5">
                <p class="whitespace-pre-wrap text-ink-500 line-through"><span class="sr-only">{{ t('Before:', 'Antes:') }} </span>{{ show(c.from, c.key) }}</p>
                <p class="whitespace-pre-wrap text-ink-900"><span class="sr-only">{{ t('After:', 'Después:') }} </span>{{ show(c.to, c.key) }}</p>
              </div>
              <span v-else class="break-words text-ink-900">
                <span class="text-ink-500 line-through">{{ show(c.from, c.key) }}</span>
                <span class="mx-1.5 text-ink-faint" aria-hidden="true">→</span>
                <span class="sr-only">{{ t('now', 'ahora') }} </span>{{ show(c.to, c.key) }}
              </span>
            </div>
          </template>
          <template v-else>
            <div v-for="f in snapshotList(opened.change)" :key="f.key" class="flex flex-col gap-1 border-t border-line-row py-2.5 text-[14px]" data-cy="activity-field">
              <span class="text-[13px] text-ink-500">{{ fieldName(f.key) }}</span>
              <span class="break-words text-ink-900" :class="isLong(f.value) ? 'whitespace-pre-wrap' : ''">{{ show(f.value, f.key) }}</span>
            </div>
          </template>
        </div>
      </section>
    </SettingsSidePanel>

    <SettingsSidePanel v-if="archivesOpen" :title="t('Archive of older entries', 'Archivo de entradas antiguas')" cy="activity-archives" @close="archivesOpen = false">
      <p class="text-[14px] text-ink-500">
        {{ t('Entries more than a year old, and the entry each import left for every record it brought in, are kept in these files instead of the log. Each file holds the entries one per line, as JSON.', 'Las entradas con más de un año, y la que dejó cada importación por cada registro que trajo, se guardan en estos ficheros en lugar de en el registro. Cada fichero tiene una entrada por línea, en JSON.') }}
      </p>
      <ul class="border-b border-line-row">
        <li v-for="a in archives" :key="a.id" class="flex min-h-[56px] items-center gap-3 border-t border-line-row py-2" data-cy="activity-archive">
          <span class="min-w-0 flex-1">
            <span class="block text-[14px] text-ink-900">{{ archiveDates(a) }}</span>
            <span class="block text-[13px] text-ink-500">{{ archiveKind(a.kind) }} · {{ t(`${nf.format(a.row_count)} entries`, `${nf.format(a.row_count)} entradas`) }}</span>
          </span>
          <button
            type="button"
            :class="iconBtn"
            :disabled="downloadingArchive === a.id"
            :aria-label="t('Download', 'Descargar')"
            :title="t('Download', 'Descargar')"
            data-cy="activity-archive-download"
            @click="downloadArchive(a)"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11" /><path d="m7 10 5 5 5-5" /><path d="M5 20h14" /></svg>
          </button>
        </li>
      </ul>
      <p v-if="archiveError" class="text-[13px] text-danger-text">{{ archiveError }}</p>
    </SettingsSidePanel>
  </div>
</template>
