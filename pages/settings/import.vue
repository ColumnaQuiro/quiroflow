<script setup lang="ts">
import type { QuirocitasStepKind } from '~/utils/quirocitasImport'
import type { ImportJobRow } from '~/composables/useImportJob'

// Settings › Datos y seguridad › Importar, proposal B of canvas «Ajustes 10»
// (CtEt8X7W…, approved 18 Dec 2026): by state, not by group.
//
//   Importar desde   the system, in a dropdown. Empty («Elige el sistema») for
//                    a clinic that has never connected one, with «Probar antes
//                    de importar» below an «o».
//   Conexión         one row per way in -- «Clave API», «Acceso web» -- each
//                    with its state; change or disconnect in its ⋯.
//   N de M           steps done, and when the last full sync finished.
//   Siguiente        the first step not done, in the order a migration has to
//                    run (patients before anything, Bonos before the Ledger),
//                    with «Ver qué se importa».
//   Hecho            what the old system has beside what QuiroFlow has, how
//                    it came in, and why the two differ where they do.
//   Falta            the rest, each with «Importar».
//
// Every step opens in a side panel: the step's own importer, which previews
// what it will create and update and writes nothing until it is confirmed.
//
// Gone from here: «Comprobar un paciente» (the table says whether a step
// adds up), the Archivos tab's «Comprimir» (files are compressed as they come
// in; what came in before is compressed in the background below), and Stripe,
// which imports no patients: pairing the subscriptions a clinic already
// charged in Stripe is in Ajustes › Pagos, under the Stripe connection.

type Via = 'key' | 'web' | 'gocardless' | 'file'
type SourceKey = 'practicehub' | 'quirocitas' | 'quirohiro' | 'mindbody' | 'organizate' | 'other'

interface Step {
  key: string
  label: string
  /** One plain line: what it brings. */
  desc: string
  via: Via
  /** How many records this step has brought across, by the reference its importer stamps on them. */
  count?: () => PromiseLike<{ count: number | null }>
  /** Done by something other than a count (Quirocitas' read). */
  done?: () => boolean
  /** Writes nothing when run (a read into a copy): no sample-data warning. */
  readOnly?: boolean
}

interface Connection {
  kind: 'key' | 'web'
  label: string
  info: string
  /** Null while it is read. */
  state: 'connected' | 'off' | null
  summary: string
}

interface Source {
  key: SourceKey
  label: string
  steps: Step[]
  connections: Connection[]
  /** «Sincronizar todo» / «Importar todo», for a source with a full run. */
  fullLabel: string | null
  /** Its full run can start: the connection it reads with works. */
  canRunAll: boolean
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const route = useRoute()
const router = useRouter()
const { showToast } = useToast()
const { ask } = useConfirm()
const sample = useSampleData()

const connection = usePracticeHubConnection()
const quirocitas = useQuirocitasConnection()
const { copy: quirocitasCopy } = useQuirocitasCopy()
const { job: quirocitasJob } = useQuirocitasJob()
const { job: practiceHubJob } = useImportJob('practicehub')
const quirohiro = useQuirohiroConnection()
const { job: quirohiroJob } = useImportJob('quirohiro')
const mindbody = useMindbodyConnection()
const { job: mindbodyJob } = useImportJob('mindbody')
const organizate = useOrganizateConnection()
const { job: organizateJob } = useImportJob('organizate')
// PracticeHub's website sign-in: Invoice originals and Signed forms read with
// it, because PracticeHub's API does not give them out.
const web = usePracticeHubWeb(() => false)

const nf = new Intl.NumberFormat('es-ES')

// --- counting ----------------------------------------------------------------------
type CountedTable = 'patients' | 'appointments' | 'payments' | 'package_purchases' | 'contact_log' | 'care_plans' | 'patient_docs' | 'patient_files' | 'exercises' | 'services_products'

// Head counts scoped to the account: a select of the rows would stop at
// PostgREST's 1,000-row cap and show that as the total.
function headCount(table: CountedTable, prefix?: string) {
  const q = supabase.from(table).select('*', { count: 'exact', head: true }).eq('account_id', store.accountId!)
  // Unprefixed is PracticeHub's (bare numbers): not the "QC-" rows Quirocitas
  // writes, nor QuiroHiro's "QH-", nor Mindbody's "MB-", nor Organízate's "OZ-".
  return prefix ? q.like('external_reference', `${prefix}%`) : q.not('external_reference', 'is', null).not('external_reference', 'like', 'QC-%').not('external_reference', 'like', 'QH-%').not('external_reference', 'like', 'MB-%').not('external_reference', 'like', 'OZ-%')
}
const counted = (table: CountedTable, prefix?: string) => () => headCount(table, prefix)

// --- the sources ---------------------------------------------------------------------
const host = (url: string | null | undefined) => (url ?? '').replace(/^https?:\/\//, '').replace(/\/$/, '')

const webState = computed<Connection['state']>(() => (web.status.value ? (web.status.value.email ? 'connected' : 'off') : null))

// Ordered the way a migration has to run. Everything downstream finds its
// patient by the external_reference Patients stores, so Patients goes first;
// a visit paid from a relative's shared bono is only marked paid once the
// bono is here, so Bonos goes before the Ledger.
const sources = computed<Source[]>(() => [
  {
    key: 'practicehub',
    label: 'PracticeHub',
    fullLabel: t('Sync everything', 'Sincronizar todo'),
    canRunAll: !!connection.value,
    connections: [
      {
        kind: 'key',
        label: t('API key', 'Clave API'),
        info: t('Almost every step and «Sync everything» use it. Saved once.', 'La usan casi todos los pasos y «Sincronizar todo». Se guarda una vez.'),
        state: connectionsRead.value ? (connection.value ? 'connected' : 'off') : null,
        summary: connection.value ? t(`Connected · ${host(connection.value.baseUrl)}`, `Conectada · ${host(connection.value.baseUrl)}`) : t('Not connected', 'Sin conectar'),
      },
      {
        kind: 'web',
        label: t('Web sign-in', 'Acceso web'),
        info: t('Your PracticeHub username and password. Only Invoice originals and Signed forms need it, because PracticeHub’s API does not give them out.', 'Usuario y contraseña de PracticeHub. Solo lo necesitan Originales de facturas y Formularios firmados, porque la API de PracticeHub no los da.'),
        state: webState.value,
        summary: web.status.value?.email ? t(`Connected · ${web.status.value.email}`, `Conectado · ${web.status.value.email}`) : t('Not connected', 'Sin conectar'),
      },
    ],
    steps: [
      { key: 'patients', label: t('Patients', 'Pacientes'), desc: t('Details, phones and consent.', 'Datos, teléfonos y consentimiento.'), via: 'key', count: counted('patients') },
      // A type carries no PracticeHub reference, so this counts the clinic's
      // types: the importer reuses one already here by name, so once they exist
      // the step has nothing left to create.
      { key: 'appointment_types', label: t('Appointment types', 'Tipos de cita'), desc: t('The types, and visits attached to the wrong one.', 'Los tipos, y las visitas asociadas al equivocado.'), via: 'key', count: () => supabase.from('appointment_types').select('*', { count: 'exact', head: true }).eq('account_id', store.accountId!) },
      { key: 'appointments', label: t('Appointments', 'Citas'), desc: t('Past and upcoming visits.', 'Visitas pasadas y futuras.'), via: 'key', count: counted('appointments') },
      { key: 'patient_packages', label: t('Packages / bonos', 'Bonos'), desc: t('Sessions, price, family sharing and autopay.', 'Sesiones, precio, bonos compartidos y cobro automático.'), via: 'key', count: counted('package_purchases', 'PH-package-') },
      { key: 'ledger', label: t('Ledger', 'Libro mayor'), desc: t('What each patient has paid and owes, visit by visit.', 'Lo que cada paciente ha pagado y lo que debe, visita a visita.'), via: 'key', count: counted('payments', 'phpay-') },
      { key: 'invoice_pdfs', label: t('Invoice originals', 'Originales de facturas'), desc: t('The PDFs PracticeHub issued.', 'Los PDF que emitió PracticeHub.'), via: 'web', count: counted('patient_files', 'PH-invoice-pdf-') },
      { key: 'products', label: t('Products', 'Productos'), desc: t('Over-the-counter sales and their stock.', 'Ventas sueltas y su stock.'), via: 'key', count: counted('services_products', 'PH-product-') },
      { key: 'gocardless', label: t('Direct debits', 'Domiciliaciones'), desc: t('Active SEPA mandates.', 'Mandatos SEPA activos.'), via: 'gocardless', count: () => supabase.from('patient_gocardless_mandates').select('*', { count: 'exact', head: true }).eq('account_id', store.accountId!) },
      { key: 'treatment_notes', label: t('Treatment notes', 'Notas de tratamiento'), desc: t('The notes of each visit.', 'Notas de cada visita.'), via: 'key', count: counted('contact_log', 'PH-clinicalnote-') },
      { key: 'care_plans', label: t('Care plans', 'Planes de cuidados'), desc: t('Visits per week and dates.', 'Visitas por semana y fechas.'), via: 'key', count: counted('care_plans', 'PH-careplan-') },
      { key: 'patient_logs', label: t('Patient logs', 'Registros de pacientes'), desc: t('History entries.', 'Entradas del historial.'), via: 'key', count: counted('contact_log', 'PH-log-') },
      // A sticky note is a column on the patient: PracticeHub's patients that have one.
      { key: 'sticky_notes', label: t('Sticky notes', 'Notas adhesivas'), desc: t('Front-desk reminders.', 'Recordatorios de recepción.'), via: 'key', count: () => supabase.from('patients').select('*', { count: 'exact', head: true }).eq('account_id', store.accountId!).not('external_reference', 'is', null).not('external_reference', 'like', 'QC-%').not('external_reference', 'like', 'QH-%').not('external_reference', 'like', 'MB-%').not('external_reference', 'like', 'OZ-%').not('sticky_note', 'is', null).neq('sticky_note', '') },
      { key: 'custom_form_responses', label: t('Form responses', 'Respuestas de formularios'), desc: t('What each patient answered.', 'Lo que contestó cada paciente.'), via: 'key', count: counted('patient_docs', 'PH-form-') },
      { key: 'signed_forms', label: t('Signed forms', 'Formularios firmados'), desc: t('Consents and admissions.', 'Consentimientos y admisiones.'), via: 'web', count: counted('patient_files', 'PH-form-pdf-') },
      { key: 'exercises', label: t('Exercises', 'Ejercicios'), desc: t('The library, and each patient’s.', 'La biblioteca y los de cada paciente.'), via: 'key', count: counted('exercises', 'PH-exercise-') },
      { key: 'file_attachments', label: t('Files', 'Archivos'), desc: t('Scans, photos and PDFs.', 'Escaneos, fotos y PDF.'), via: 'key', count: () => headCount('patient_files').not('storage_path', 'is', null) },
    ],
  },
  {
    key: 'quirocitas',
    label: 'Quirocitas',
    fullLabel: t('Import everything', 'Importar todo'),
    canRunAll: quirocitasConnected(quirocitas.value),
    connections: [
      {
        kind: 'web',
        label: t('Web sign-in', 'Acceso web'),
        info: t('The Quirocitas address and a staff login. Every step reads with it.', 'La dirección de Quirocitas y un usuario del personal. Todos los pasos leen con él.'),
        state: connectionsRead.value ? (quirocitasConnected(quirocitas.value) ? 'connected' : 'off') : null,
        summary: quirocitasConnected(quirocitas.value) ? t(`Connected · ${host(quirocitas.value!.baseUrl)}`, `Conectado · ${host(quirocitas.value!.baseUrl)}`) : t('Not connected', 'Sin conectar'),
      },
    ],
    // Quirocitas has no export of its own beyond patients: QuiroFlow reads it
    // page by page into a copy on its server, then imports from that copy.
    steps: [
      { key: 'read', label: t('Read Quirocitas', 'Leer Quirocitas'), desc: t('A copy of every record, on the server. Writes nothing.', 'Una copia de cada ficha, en el servidor. No escribe nada.'), via: 'web', readOnly: true, done: () => !!quirocitasCopy.value?.state.finished },
      { key: 'patients', label: t('Patients', 'Pacientes'), desc: t('Details, phones, consent and chiropractor.', 'Datos, teléfonos, consentimiento y quiropráctico.'), via: 'web', count: counted('patients', 'QC-') },
      { key: 'appointments', label: t('Appointments', 'Citas'), desc: t('Past and upcoming visits.', 'Visitas pasadas y futuras.'), via: 'web', count: counted('appointments', 'QC-') },
      { key: 'clinical', label: t('Clinical history and calls', 'Historial clínico y llamadas'), desc: t('Visit notes, plans, anamnesis and calls.', 'Notas de visita, planes, anamnesis y llamadas.'), via: 'web', count: counted('contact_log', 'QC-') },
      { key: 'files', label: t('Files and photos', 'Archivos y fotos'), desc: t('Attached tests, x-rays and photos.', 'Pruebas adjuntas, radiografías y fotos.'), via: 'web', count: () => headCount('patient_files', 'QC-test-').not('storage_path', 'is', null) },
      { key: 'bonos', label: 'Bonos', desc: t('Sessions, price, what is owed, family sharing.', 'Sesiones, precio, pendiente, familia.'), via: 'web', count: counted('package_purchases', 'QC-bono-') },
      { key: 'ledger', label: t('Payments and invoices', 'Pagos y facturas'), desc: t('The cash ledger and Quirocitas invoices.', 'La caja y las facturas de Quirocitas.'), via: 'web', count: counted('payments', 'QC-pay-') },
    ],
  },
  {
    key: 'quirohiro',
    label: 'QuiroHiro',
    fullLabel: t('Import everything', 'Importar todo'),
    canRunAll: quirohiroConnected(quirohiro.value),
    connections: [
      {
        kind: 'key',
        label: t('API key', 'Clave API'),
        info: t('A read-only key created in QuiroHiro, and the clinic’s address there.', 'Una clave de solo lectura creada en QuiroHiro, y la dirección de la clínica allí.'),
        state: connectionsRead.value ? (quirohiroConnected(quirohiro.value) ? 'connected' : 'off') : null,
        summary: quirohiroConnected(quirohiro.value) ? t(`Connected · ${quirohiro.value!.locationName ?? ''}`, `Conectada · ${quirohiro.value!.locationName ?? ''}`) : t('Not connected', 'Sin conectar'),
      },
    ],
    // All of it comes in with Import everything: no step has a run of its own.
    steps: [
      { key: 'patients', label: t('Patients', 'Pacientes'), desc: t('Details, phones and practitioner.', 'Datos, teléfonos y quiropráctico.'), via: 'key', count: counted('patients', 'QH-') },
      { key: 'appointments', label: t('Appointments', 'Citas'), desc: t('Past and upcoming visits.', 'Visitas pasadas y futuras.'), via: 'key', count: counted('appointments', 'QH-appt-') },
      { key: 'clinical', label: t('Records and notes', 'Fichas y notas'), desc: t('The clinical fields, and notes.', 'Los campos clínicos y las notas.'), via: 'key', count: counted('contact_log', 'QH-') },
      { key: 'ledger', label: t('Payments and bonos', 'Pagos y bonos'), desc: t('Only for a clinic that charges through QuiroHiro.', 'Solo para una clínica que cobra con QuiroHiro.'), via: 'key', count: counted('payments', 'QH-') },
    ],
  },
  {
    key: 'mindbody',
    label: 'Mindbody',
    fullLabel: t('Import everything', 'Importar todo'),
    canRunAll: mindbodyConnected(mindbody.value),
    connections: [
      {
        kind: 'web',
        label: t('Web sign-in', 'Acceso web'),
        info: t('The site id and a staff login, approved once by the site’s owner.', 'El id del centro y un usuario del equipo, aprobado una vez por el propietario del centro.'),
        state: connectionsRead.value ? (mindbodyConnected(mindbody.value) ? 'connected' : 'off') : null,
        summary: mindbodyConnected(mindbody.value) ? t(`Connected · ${mindbody.value!.siteName ?? ''}`, `Conectado · ${mindbody.value!.siteName ?? ''}`) : t('Not connected', 'Sin conectar'),
      },
    ],
    steps: [
      { key: 'patients', label: t('Patients', 'Pacientes'), desc: t('Details, phones and practitioner.', 'Datos, teléfonos y quiropráctico.'), via: 'web', count: counted('patients', 'MB-') },
      { key: 'appointments', label: t('Appointments', 'Citas'), desc: t('Past and upcoming visits, and class visits.', 'Visitas pasadas y futuras, y visitas a clases.'), via: 'web', count: counted('appointments', 'MB-') },
      { key: 'bonos', label: 'Bonos', desc: t('Packages with visits left.', 'Paquetes con visitas pendientes.'), via: 'web', count: counted('package_purchases', 'MB-') },
      { key: 'ledger', label: t('Payments', 'Pagos'), desc: t('Sales and what paid for them.', 'Ventas y con qué se pagaron.'), via: 'web', count: counted('payments', 'MB-') },
    ],
  },
  {
    key: 'organizate',
    label: 'Organízate',
    fullLabel: t('Import everything', 'Importar todo'),
    canRunAll: organizateConnected(organizate.value),
    connections: [
      {
        kind: 'web',
        label: t('Web sign-in', 'Acceso web'),
        info: t('The centre code, username and password you sign in to Organízate with.', 'El código de centro, el usuario y la contraseña con los que entras en Organízate.'),
        state: connectionsRead.value ? (organizateConnected(organizate.value) ? 'connected' : 'off') : null,
        summary: organizateConnected(organizate.value) ? t(`Connected · ${organizate.value!.centre ?? ''}`, `Conectado · ${organizate.value!.centre ?? ''}`) : t('Not connected', 'Sin conectar'),
      },
    ],
    steps: [
      { key: 'patients', label: t('Patients', 'Pacientes'), desc: t('Details, phones and practitioner.', 'Datos, teléfonos y quiropráctico.'), via: 'web', count: counted('patients', 'OZ-') },
      { key: 'appointments', label: t('Appointments', 'Citas'), desc: t('Past and upcoming visits.', 'Visitas pasadas y futuras.'), via: 'web', count: counted('appointments', 'OZ-') },
      { key: 'ledger', label: t('Payments', 'Pagos'), desc: t('Charges and what paid for them.', 'Cargos y con qué se pagaron.'), via: 'web', count: counted('payments', 'OZ-') },
      { key: 'bonos', label: 'Bonos', desc: t('Sessions used, price and expiry.', 'Sesiones gastadas, precio y caducidad.'), via: 'web', count: counted('package_purchases', 'OZ-') },
      { key: 'files', label: t('Files', 'Archivos'), desc: t('The documents in each patient’s history.', 'Los documentos del historial de cada paciente.'), via: 'web', count: counted('patient_files', 'OZ-') },
    ],
  },
  {
    key: 'other',
    label: t('Another system', 'Otro sistema'),
    fullLabel: null,
    canRunAll: false,
    connections: [],
    steps: [{ key: 'patients', label: t('Patients', 'Pacientes'), desc: t('From a CSV or Excel file.', 'Desde un archivo CSV o Excel.'), via: 'file' }],
  },
])

// QuiroHiro, Mindbody and Organízate have one run for everything: a step's panel is it.
const isOneRun = (key: string) => key === 'quirohiro' || key === 'mindbody' || key === 'organizate'

// --- which source ----------------------------------------------------------------
// Kept in the URL (?source=…&type=…) so a reload, a bookmark, or a link sent to
// whoever runs the migration opens the same step. `?source=gocardless` is the
// payment_setup_url registered with GoCardless's partner apps, where GoCardless
// sends a clinic to pair its mandates: that step is PracticeHub's.
const querySource = typeof route.query.source === 'string' ? route.query.source : null
const gocardlessAlias = querySource === 'gocardless'
const SOURCE_KEYS: SourceKey[] = ['practicehub', 'quirocitas', 'quirohiro', 'mindbody', 'organizate', 'other']
const sourceKey = ref<SourceKey | ''>(gocardlessAlias ? 'practicehub' : SOURCE_KEYS.includes(querySource as SourceKey) ? (querySource as SourceKey) : '')
const activeSource = computed(() => sources.value.find((s) => s.key === sourceKey.value) ?? null)

// Stripe used to be a source here; it imports no patients, so it moved to
// Ajustes › Pagos. An old link still lands on it.
if (querySource === 'stripe') navigateTo({ path: '/settings/payments', query: { open: 'stripe-subscriptions' } }, { replace: true })

const connectionsRead = ref(false)
// Whether anything was ever imported here: a clinic that has neither that nor
// a connection is offered the choice from scratch, and the sample data.
const everImported = ref(false)


// The source to open when the address names none: the one connected, else
// PracticeHub for a clinic that has imported before, else none yet.
function defaultSource(): SourceKey | '' {
  if (connection.value) return 'practicehub'
  if (quirocitasConnected(quirocitas.value)) return 'quirocitas'
  if (quirohiroConnected(quirohiro.value)) return 'quirohiro'
  if (mindbodyConnected(mindbody.value)) return 'mindbody'
  if (organizateConnected(organizate.value)) return 'organizate'
  if (web.status.value?.email) return 'practicehub'
  return everImported.value ? 'practicehub' : ''
}

function selectSource(key: string) {
  if (key === sourceKey.value) return
  sourceKey.value = key as SourceKey | ''
  panel.value = null
}

// --- counts ---------------------------------------------------------------------
const counts = ref<Record<string, number>>({})
const countsLoaded = ref(false)
const missingFiles = ref(0)
// quiet: keep the numbers already there while the new ones load.
async function loadCounts(opts: { quiet?: boolean } = {}) {
  const source = activeSource.value
  if (!source) {
    countsLoaded.value = true
    return
  }
  if (!opts.quiet) countsLoaded.value = false
  const steps = source.steps.filter((s) => s.count)
  const [results, missing] = await Promise.all([
    Promise.all(steps.map((s) => s.count!())),
    source.key === 'practicehub' ? headCount('patient_files').is('storage_path', null) : Promise.resolve({ count: 0 }),
  ])
  // Switched source while counting: these numbers belong to the other one.
  if (source.key !== sourceKey.value) return
  counts.value = Object.fromEntries(steps.map((s, i) => [s.key, results[i]?.count ?? 0]))
  missingFiles.value = missing.count ?? 0
  countsLoaded.value = true
}

async function countStep(source: string, step: Step) {
  const { count } = await step.count!()
  if (source !== sourceKey.value || count == null) return
  counts.value = { ...counts.value, [step.key]: count }
}

function isDone(step: Step) {
  if (step.done) return step.done()
  if (!step.count) return false
  return (counts.value[step.key] ?? 0) > 0
}
const doneSteps = computed(() => activeSource.value?.steps.filter(isDone) ?? [])
const pendingSteps = computed(() => activeSource.value?.steps.filter((s) => !isDone(s)) ?? [])
const nextStep = computed(() => pendingSteps.value[0] ?? null)
const laterSteps = computed(() => pendingSteps.value.slice(1))

// --- what the old system holds ----------------------------------------------------
// From «Comprobar la migración», kept per clinic in this browser
// (utils/importOverview.ts), and from Quirocitas' copy on the server.
const reconcile = ref<PracticeHubReconcileSnapshot | null>(null)
const RECONCILE_ROW: Record<string, string> = { patients: 'patients', ledger: 'payments', patient_packages: 'packages' }
function reconcileRow(step: Step) {
  const key = RECONCILE_ROW[step.key]
  return key ? reconcile.value?.rows.find((r) => r.key === key) ?? null : null
}

function sourceCount(step: Step): number | null {
  const source = sourceKey.value
  if (source === 'practicehub') {
    // Every file PracticeHub listed came across as a row, with its content or without.
    if (step.key === 'file_attachments') return countsLoaded.value ? (counts.value.file_attachments ?? 0) + missingFiles.value : null
    return reconcileRow(step)?.phCount ?? null
  }
  if (source === 'quirocitas') {
    const c = quirocitasCopy.value?.counts
    if (!c) return null
    const byStep: Record<string, number | undefined> = { patients: c.patients, appointments: c.appointments, clinical: c.notes, files: c.files, bonos: c.bonos }
    return byStep[step.key] ?? null
  }
  return null
}

function noteOf(step: Step): string {
  if (sourceKey.value === 'practicehub' && step.key === 'file_attachments' && missingFiles.value > 0) return t(`${nf.format(missingFiles.value)} without content`, `${nf.format(missingFiles.value)} sin contenido`)
  const row = reconcileRow(step)
  if (!row) return ''
  if (row.missing) return t(`${nf.format(row.missing)} not imported`, `${nf.format(row.missing)} sin importar`)
  if (row.extra) return t(`${nf.format(row.extra)} no longer in PracticeHub`, `${nf.format(row.extra)} ya no están en PracticeHub`)
  if (row.leftOut?.count) return `${nf.format(row.leftOut.count)} ${row.leftOut.why}`
  return ''
}

function viaWords(via: Via) {
  if (via === 'key') return t('API key', 'Clave API')
  if (via === 'web') return t('Web sign-in', 'Acceso web')
  if (via === 'gocardless') return 'GoCardless'
  return t('File', 'Archivo')
}

// The last full run that wrote, for «Última sincronización».
const sourceJob = (): ImportJobRow | null =>
  sourceKey.value === 'practicehub' ? practiceHubJob.value : sourceKey.value === 'quirohiro' ? quirohiroJob.value : sourceKey.value === 'mindbody' ? mindbodyJob.value : sourceKey.value === 'organizate' ? organizateJob.value : sourceKey.value === 'quirocitas' ? quirocitasJob.value : null
const jobRunning = computed(() => importJobActive(sourceJob()))
const lastSync = computed(() => {
  const j = sourceJob()
  if (!j || j.status !== 'done' || !j.finished_at || (j.options as { dryRun?: boolean } | null)?.dryRun) return null
  return whenWords(j.finished_at)
})

function whenWords(iso: string) {
  const at = new Date(iso)
  const locale = regionalLocale(t('en-GB', 'es-ES'))
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  const day = (d: Date) => d.toDateString()
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  if (day(at) === day(new Date())) return t(`today, ${time}`, `hoy, ${time}`)
  if (day(at) === day(yesterday)) return t(`yesterday, ${time}`, `ayer, ${time}`)
  return `${at.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: at.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}, ${time}`
}

// --- the side panel -------------------------------------------------------------
type Panel = { kind: 'step'; key: string } | { kind: 'connection'; which: 'key' | 'web' } | { kind: 'full' } | { kind: 'reconcile' } | { kind: 'care_plans_v3' }
const panel = ref<Panel | null>(null)
const panelStep = computed(() => (panel.value?.kind === 'step' ? activeSource.value?.steps.find((s) => s.key === (panel.value as { key: string }).key) ?? null : null))

const panelTitle = computed(() => {
  const p = panel.value
  const source = activeSource.value
  if (!p || !source) return ''
  if (p.kind === 'step') return `${panelStep.value?.label ?? ''} · ${source.label}`
  if (p.kind === 'connection') return `${source.connections.find((c) => c.kind === p.which)?.label ?? ''} · ${source.label}`
  if (p.kind === 'full') return `${source.fullLabel ?? ''} · ${source.label}`
  if (p.kind === 'reconcile') return t('Check the migration', 'Comprobar la migración')
  return t('PracticeHub 2.0 care plans', 'Planes 2.0 de PracticeHub')
})

// The address names what is open, as the old step list did.
function panelType(p: Panel | null): string | undefined {
  if (!p) return undefined
  if (p.kind === 'step') return p.key
  if (p.kind === 'connection') return p.which === 'web' && sourceKey.value === 'practicehub' ? 'web' : 'general'
  if (p.kind === 'full') return 'full'
  if (p.kind === 'reconcile') return 'reconciliation'
  return 'care_plans_v3'
}
function panelFromType(type: string): Panel | null {
  const source = activeSource.value
  if (!source) return null
  if (type === 'general') return source.connections[0] ? { kind: 'connection', which: source.connections[0].kind } : null
  if (type === 'web' && source.key === 'practicehub') return { kind: 'connection', which: 'web' }
  if (type === 'full' && source.fullLabel) return { kind: 'full' }
  if (type === 'reconciliation' && source.key === 'practicehub') return { kind: 'reconcile' }
  if (type === 'care_plans_v3' && source.key === 'practicehub') return { kind: 'care_plans_v3' }
  return source.steps.some((s) => s.key === type) ? { kind: 'step', key: type } : null
}

watch([sourceKey, panel], ([source, p]) => {
  if (!ready.value) return
  const { source: _s, type: _t, step: _st, ...rest } = route.query
  router.replace({ query: { ...rest, ...(source ? { source } : {}), ...(panelType(p) ? { type: panelType(p) } : {}) } })
})

function openPanel(p: Panel) {
  panel.value = p
}
function openStep(step: Step) {
  openPanel({ kind: 'step', key: step.key })
}

// --- writing: live counts, and the sample data first ------------------------------
// While the open step writes, re-count it every few seconds so its number climbs
// as records land; when it stops, count every step once more (useImportWriting).
const LIVE_COUNT_MS = 3000
let liveTimer: ReturnType<typeof setInterval> | null = null
function stopLiveCount() {
  if (liveTimer) clearInterval(liveTimer)
  liveTimer = null
}
const writing = ref(false)
provideImportWriting((now) => {
  stopLiveCount()
  writing.value = now
  if (!now) {
    loadCounts({ quiet: true })
    compressInBackground()
    return
  }
  const source = sourceKey.value
  const step = panelStep.value
  if (!step?.count) return
  liveTimer = setInterval(() => { countStep(source, step).catch(() => {}) }, LIVE_COUNT_MS)
})
onBeforeUnmount(stopLiveCount)

// Canvas point 13: the sample practice is deleted before the first import
// writes anything, so nothing imported is matched to it. The step's panel says
// so beforehand.
provideImportGate(async () => {
  await sample.ensure()
  if (!sample.present.value) return
  try {
    await sample.clear()
  } catch (e) {
    showToast(t('The sample data could not be deleted first, so nothing was imported. Try again.', 'No se han podido borrar antes los datos de ejemplo, así que no se ha importado nada. Inténtalo de nuevo.'), 'error')
    throw e
  }
})
const sampleFirst = computed(() => sample.present.value && panel.value?.kind === 'step' && !panelStep.value?.readOnly)

// A server-run import is not a step on this page, so the counts follow its job:
// a few seconds apart while it writes, and once more when it ends.
let lastJobCount = 0
watch(() => {
  const j = sourceJob()
  return j && [j.status, j.step_index, JSON.stringify(j.progress)].join('|')
}, () => {
  const j = sourceJob()
  if ((j?.options as { dryRun?: boolean } | null)?.dryRun) return
  const active = importJobActive(j)
  if (active && Date.now() - lastJobCount < 6000) return
  lastJobCount = Date.now()
  loadCounts({ quiet: true })
  if (!active) {
    if (sourceKey.value === 'quirocitas') loadQuirocitasCopy({ counts: true })
    compressInBackground()
  }
})

// --- connections ------------------------------------------------------------------
async function disconnect(c: Connection) {
  const source = activeSource.value
  if (!source) return
  const ok = await ask({
    title: t(`Disconnect the ${source.label} ${c.label}?`, `¿Desconectar ${c.label} de ${source.label}?`),
    body: t('What was imported stays. To import again, connect again.', 'Lo importado se queda. Para volver a importar, vuelve a conectar.'),
    confirmLabel: t('Disconnect', 'Desconectar'),
    cancelLabel: t('Cancel', 'Cancelar'),
    danger: true,
  })
  if (!ok) return
  try {
    if (source.key === 'practicehub' && c.kind === 'web') {
      if (!(await web.act({ op: 'forget' }))) throw new Error(web.error.value)
    } else if (source.key === 'practicehub') {
      await useStaffFetch('/api/import/practicehub-connection', { method: 'DELETE' })
      connection.value = null
      usePracticeHubReads().forget()
    } else if (source.key === 'quirocitas') {
      await useStaffFetch('/api/import/quirocitas-connection', { method: 'DELETE' })
      quirocitas.value = null
    } else if (source.key === 'quirohiro') {
      await useStaffFetch('/api/import/quirohiro-connection', { method: 'DELETE' })
      quirohiro.value = null
    } else if (source.key === 'mindbody') {
      await useStaffFetch('/api/import/mindbody-connection', { method: 'DELETE' })
      mindbody.value = null
    } else if (source.key === 'organizate') {
      await useStaffFetch('/api/import/organizate-connection', { method: 'DELETE' })
      organizate.value = null
    }
    showToast(t('Disconnected', 'Desconectado'))
  } catch (e) {
    showToast(importErrorText(e, t, { en: 'The connection was not removed.', es: 'No se eliminó la conexión.' }), 'error')
  }
}

// A connection saved or changed in its panel is read again when it closes.
async function closePanel() {
  const was = panel.value
  panel.value = null
  // A step can sign in to PracticeHub's website itself (Signed forms).
  if (sourceKey.value === 'practicehub') web.call({ op: 'status' })
  if (was?.kind === 'connection') {
    if (sourceKey.value === 'practicehub' && was.which === 'key') {
      connection.value = null
      await loadSavedPracticeHubConnection()
    } else if (sourceKey.value === 'quirocitas') await loadQuirocitasConnection(true)
    else if (sourceKey.value === 'quirohiro') await loadQuirohiroConnection(true)
    else if (sourceKey.value === 'mindbody') await loadMindbodyConnection(true)
    else if (sourceKey.value === 'organizate') await loadOrganizateConnection(true)
    loadCounts({ quiet: true })
  }
}

function onReconciled(rows: PracticeHubReconcileSummary[]) {
  reconcile.value = savePracticeHubReconcile(store.accountId, rows) ?? { at: new Date().toISOString(), rows }
}

// --- files from another system are compressed --------------------------------------
// They are as they arrive (each importer calls the compression uploads get).
// What came in before that, and anything that failed then, is compressed here
// while someone with Import open has the page, a batch at a time, with no
// button: the same job Settings › Archivos ran by hand.
let compressing = false
let unmounted = false
onBeforeUnmount(() => {
  unmounted = true
})
async function compressInBackground() {
  if (compressing || !import.meta.client) return
  compressing = true
  try {
    const { count } = await supabase.from('patient_files').select('*', { count: 'exact', head: true }).eq('account_id', store.accountId!).not('storage_path', 'is', null).is('compressed_at', null)
    let remaining = count ?? 0
    while (remaining > 0 && !unmounted) {
      const res = await useStaffFetch<{ results: unknown[]; remaining: number }>('/api/internal/compress-existing-files', { method: 'POST', body: { limit: 10 } }).catch(() => null)
      if (!res || res.results.length === 0) break
      remaining = res.remaining
    }
  } finally {
    compressing = false
  }
}

// --- first read ---------------------------------------------------------------------
const ready = ref(false)
onMounted(async () => {
  reconcile.value = readPracticeHubReconcile(store.accountId)
  const imported = supabase.from('patients').select('*', { count: 'exact', head: true }).eq('account_id', store.accountId!).not('external_reference', 'is', null)
  const [{ count }] = await Promise.all([
    imported,
    loadSavedPracticeHubConnection(),
    loadQuirocitasConnection(),
    loadQuirocitasCopy({ counts: true }),
    loadQuirohiroConnection(),
    loadMindbodyConnection(),
    loadOrganizateConnection(),
    sample.ensure(),
  ])
  everImported.value = (count ?? 0) > 0
  connectionsRead.value = true
  if (!sourceKey.value) sourceKey.value = defaultSource()
  await loadCounts()
  const type = gocardlessAlias ? 'gocardless' : typeof route.query.type === 'string' ? route.query.type : null
  panel.value = type ? panelFromType(type) : null
  ready.value = true
  // The alias becomes the real address once open; so does a stale ?step=.
  router.replace({ query: { ...Object.fromEntries(Object.entries(route.query).filter(([k]) => k !== 'source' && k !== 'type' && k !== 'step')), ...(sourceKey.value ? { source: sourceKey.value } : {}), ...(panelType(panel.value) ? { type: panelType(panel.value) } : {}) } })
  compressInBackground()
})
watch(sourceKey, () => {
  if (ready.value) loadCounts()
})

const sourceOptions = computed(() => sources.value.map((s) => ({ value: s.key, label: s.label })))
const progressPct = computed(() => {
  const total = activeSource.value?.steps.length ?? 0
  return total ? Math.round((doneSteps.value.length / total) * 1000) / 10 : 0
})

const row = 'flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-2'
const labelCol = 'flex w-[220px] shrink-0 items-center gap-1 text-[14.5px] text-ink-900 max-sm:w-full'
const group = 'flex items-center gap-1 pb-2 text-[13px] text-ink-500'
const hint = 'text-[13.5px] text-ink-500'
// The table: check, step, there, here, how, why, action.
const doneGrid = 'grid grid-cols-[28px_minmax(140px,200px)_110px_110px_100px_minmax(0,1fr)_96px] items-center gap-x-3'
const pendingGrid = 'grid grid-cols-[28px_minmax(140px,200px)_minmax(0,232px)_100px_minmax(0,1fr)_96px] items-center gap-x-3'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Import', 'Importar')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[900px] flex-1 flex-col gap-9" data-cy="import-settings" :data-ready="ready && countsLoaded ? 'true' : undefined" :data-source="sourceKey || undefined">
          <header class="flex items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Import', 'Importar') }}</h2>
              <UiInfoTip :text="t('Brings the clinic’s records across from the system it is leaving. Each step shows first what it will write, and nothing is written until you confirm it.', 'Trae los registros de la clínica desde el sistema que deja. Cada paso enseña antes lo que va a escribir, y no se escribe nada hasta que lo confirmas.')" />
            </div>
            <UiBtn v-if="activeSource?.fullLabel && activeSource.canRunAll" data-cy="import-full" @click="openPanel({ kind: 'full' })">
              {{ jobRunning ? t('Running…', 'En marcha…') : activeSource.fullLabel }}
            </UiBtn>
            <UiMenu
              v-if="sourceKey === 'practicehub' && connection"
              :label="t('More: check the migration, PracticeHub 2.0 care plans', 'Más: comprobar la migración, planes 2.0 de PracticeHub')"
              cy="import-more"
              :items="[
                { label: t('Check the migration', 'Comprobar la migración'), action: () => openPanel({ kind: 'reconcile' }), cy: 'import-reconcile' },
                { label: t('PracticeHub 2.0 care plans (read-only)', 'Planes 2.0 de PracticeHub (solo lectura)'), action: () => openPanel({ kind: 'care_plans_v3' }), cy: 'import-care-plans-v3' },
              ]"
            />
          </header>

          <template v-if="!ready">
            <UiSkeleton v-for="i in 3" :key="i" class="h-14 w-full rounded-ctl" />
          </template>
          <template v-else>
            <!-- Where from, and how QuiroFlow gets in -->
            <section :aria-label="t('Connection', 'Conexión')">
              <div class="border-b border-line-row">
                <div :class="row">
                  <span :class="labelCol">
                    <label for="import-source">{{ t('Import from', 'Importar desde') }}</label>
                    <UiInfoTip :text="t('PracticeHub, Quirocitas, QuiroHiro, Mindbody, Organízate or another system with a patient file.', 'PracticeHub, Quirocitas, QuiroHiro, Mindbody, Organízate u otro sistema con un archivo de pacientes.')" />
                  </span>
                  <UiSelect id="import-source" :model-value="sourceKey" class="w-[220px]" data-cy="import-source" @update:model-value="selectSource(String($event))">
                    <option v-if="!sourceKey" value="" disabled>{{ t('Choose the system', 'Elige el sistema') }}</option>
                    <option v-for="o in sourceOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
                  </UiSelect>
                </div>
                <div v-for="c in activeSource?.connections ?? []" :key="c.kind" :class="row" data-cy="import-connection" :data-kind="c.kind" :data-state="c.state ?? undefined">
                  <span :class="labelCol">{{ c.label }} <UiInfoTip :text="c.info" /></span>
                  <div class="flex min-w-0 flex-1 items-center gap-2.5">
                    <UiSkeleton v-if="!c.state" class="h-[14px] w-[180px] rounded-ctlSm" />
                    <span v-else class="flex min-w-0 items-center gap-[7px] text-[14px]" :class="c.state === 'connected' ? 'text-ink-900' : 'text-ink-500'" data-cy="import-connection-status">
                      <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="c.state === 'connected' ? 'bg-ink-900' : 'bg-toggle-off'" aria-hidden="true" />
                      <span class="truncate">{{ c.summary }}</span>
                    </span>
                    <span class="flex-1" />
                    <UiMenu
                      v-if="c.state === 'connected'"
                      :label="t('Change or disconnect', 'Cambiar o desconectar')"
                      cy="import-connection-menu"
                      :items="[
                        { label: c.kind === 'key' ? t('Change the key', 'Cambiar la clave') : t('Change the sign-in', 'Cambiar el acceso'), action: () => openPanel({ kind: 'connection', which: c.kind }), cy: 'import-connection-change' },
                        { label: t('Disconnect', 'Desconectar'), action: () => disconnect(c), danger: true, cy: 'import-connection-disconnect' },
                      ]"
                    />
                    <UiBtn v-else-if="c.state === 'off'" variant="ghost" data-cy="import-connect" @click="openPanel({ kind: 'connection', which: c.kind })">{{ t('Connect', 'Conectar') }}</UiBtn>
                  </div>
                </div>
              </div>
              <p v-if="!sourceKey" class="pt-4 text-[14px] text-ink-500" data-cy="import-choose">
                {{ t('Choose where your patients come from. It will then ask for that system’s key, and its steps will appear here.', 'Elige de dónde vienen tus pacientes. Después te pedirá la clave de ese sistema y aquí aparecerán sus pasos.') }}
              </p>
            </section>

            <!-- A clinic that has not started: or try it with invented patients -->
            <template v-if="!sourceKey">
              <div class="flex items-center gap-3.5 text-[13px] text-ink-faint3" aria-hidden="true">
                <span class="h-px flex-1 bg-line-row" />{{ t('or', 'o') }}<span class="h-px flex-1 bg-line-row" />
              </div>
              <SettingsSampleDataSection />
            </template>

            <template v-else-if="activeSource">
              <!-- How far, and what to do next -->
              <section v-if="sourceKey !== 'other'" class="flex flex-col gap-2.5" data-cy="import-progress" :data-done="doneSteps.length" :data-total="activeSource.steps.length">
                <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                  <span class="text-[22px] font-semibold tabular-nums tracking-tightTitle text-ink-900">{{ t(`${doneSteps.length} of ${activeSource.steps.length}`, `${doneSteps.length} de ${activeSource.steps.length}`) }}</span>
                  <span class="text-[15px] text-ink-900">{{ t('steps done', 'pasos hechos') }}</span>
                  <span class="flex-1" />
                  <span v-if="lastSync" :class="hint" data-cy="import-last-sync">{{ t(`Last sync ${lastSync}`, `Última sincronización ${lastSync}`) }}</span>
                </div>
                <div role="progressbar" aria-valuemin="0" :aria-valuemax="activeSource.steps.length" :aria-valuenow="doneSteps.length" :aria-label="t('Steps done', 'Pasos hechos')" class="h-1 overflow-hidden rounded-sm bg-line-row">
                  <div class="h-full bg-ink-900 transition-[width]" :style="{ width: `${progressPct}%` }" />
                </div>
              </section>

              <section v-if="nextStep" class="flex flex-col" data-cy="import-next" :data-step="nextStep.key" :class="sourceKey === 'other' ? '' : '-mt-5'">
                <h3 :class="group">{{ t('Next', 'Siguiente') }}</h3>
                <div class="flex flex-wrap items-center gap-4 border-y border-line-row pb-[18px] pt-3.5">
                  <div class="flex min-w-0 flex-1 flex-col gap-1">
                    <span class="text-[16px] font-medium text-ink-900">{{ nextStep.label }}</span>
                    <span class="text-[14px] text-ink-500">{{ nextStep.desc }}</span>
                  </div>
                  <UiBtn variant="primary" data-cy="import-next-open" @click="openStep(nextStep)">{{ t('See what is imported', 'Ver qué se importa') }}</UiBtn>
                </div>
              </section>

              <!-- Done: there, here, and why they differ -->
              <section v-if="doneSteps.length" aria-labelledby="h-import-done" data-cy="import-done">
                <h3 id="h-import-done" :class="group">
                  {{ t('Done', 'Hecho') }}
                  <UiInfoTip :text="t('What the previous system has beside what QuiroFlow has. Where they differ, the row says why.', 'Lo que tiene el sistema anterior frente a lo que hay en QuiroFlow. Si no cuadra, la fila dice por qué.')" />
                </h3>
                <div class="overflow-x-auto">
                  <div class="min-w-[760px]">
                    <div :class="doneGrid" class="pb-2 text-[13px] text-ink-500">
                      <span />
                      <span>{{ t('Step', 'Paso') }}</span>
                      <span class="text-right">{{ t(`In ${activeSource.label}`, `En ${activeSource.label}`) }}</span>
                      <span class="text-right">{{ t('In QuiroFlow', 'En QuiroFlow') }}</span>
                      <span class="pl-4">{{ t('With', 'Con') }}</span>
                      <span />
                      <span />
                    </div>
                    <div class="border-b border-line-row">
                      <div v-for="s in doneSteps" :key="s.key" :class="doneGrid" class="min-h-[48px] border-t border-line-row text-[14.5px] text-ink-900" data-cy="import-step" :data-step="s.key" data-state="done">
                        <span class="inline-flex h-5 w-5 items-center justify-center rounded-full bg-ink-900 text-surface" :aria-label="t('Done', 'Hecho')" role="img">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
                        </span>
                        <button type="button" class="truncate text-left hover:underline" data-cy="import-step-name" @click="openStep(s)">{{ s.label }}</button>
                        <span class="text-right tabular-nums text-ink-500" data-cy="import-step-source">{{ sourceCount(s) == null ? '—' : nf.format(sourceCount(s)!) }}</span>
                        <span class="text-right tabular-nums" data-cy="import-step-status">{{ s.count ? nf.format(counts[s.key] ?? 0) : '—' }}</span>
                        <span class="truncate pl-4" :class="hint">{{ viaWords(s.via) }}</span>
                        <span class="truncate" :class="hint" :title="noteOf(s) || undefined" data-cy="import-step-note">{{ noteOf(s) }}</span>
                        <span class="flex justify-end">
                          <UiBtn v-if="sourceKey === 'practicehub' && s.key === 'file_attachments' && missingFiles > 0" variant="ghost" data-cy="import-fetch-missing" @click="openStep(s)">
                            {{ t(`Fetch ${nf.format(missingFiles)}`, `Traer ${nf.format(missingFiles)}`) }}
                          </UiBtn>
                          <UiIconBtn
                            v-else
                            icon="chevron-right"
                            size="md"
                            :label="t(`Open ${s.label} or import it again`, `Abrir ${s.label} o volver a importarlo`)"
                            data-cy="import-step-open"
                            @click="openStep(s)"
                          />
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              <!-- Still to do -->
              <section v-if="laterSteps.length" aria-labelledby="h-import-pending" data-cy="import-pending">
                <h3 id="h-import-pending" :class="group">{{ t('To do', 'Falta') }}</h3>
                <div class="overflow-x-auto">
                  <div class="min-w-[680px] border-b border-line-row">
                    <div v-for="s in laterSteps" :key="s.key" :class="pendingGrid" class="min-h-[48px] border-t border-line-row text-[14.5px] text-ink-900" data-cy="import-step" :data-step="s.key" data-state="pending">
                      <span class="inline-flex h-5 w-5 items-center justify-center" :aria-label="t('Pending', 'Pendiente')" role="img">
                        <span class="h-1.5 w-1.5 rounded-full bg-ink-faint3" />
                      </span>
                      <span class="truncate">{{ s.label }}</span>
                      <span class="truncate" :class="hint">{{ s.desc }}</span>
                      <span class="truncate pl-4" :class="hint">{{ viaWords(s.via) }}</span>
                      <span />
                      <span class="flex justify-end">
                        <UiBtn variant="ghost" data-cy="import-step-open" @click="openStep(s)">{{ t('Import', 'Importar') }}</UiBtn>
                      </span>
                    </div>
                  </div>
                </div>
              </section>
            </template>
          </template>
        </div>
      </div>
    </div>

    <!-- One step, a connection, or a full run, beside the page -->
    <UiSheet v-if="panel && activeSource" :title="panelTitle" width="lg" :busy="writing" cy="import-panel" @close="closePanel">
      <div class="flex flex-col gap-4" :data-type="panelType(panel)">
        <p v-if="sampleFirst" class="border-y border-line-row py-2.5 text-[14px] text-ink-700" data-cy="import-sample-first">
          {{ t('The sample data will be deleted first.', 'Antes se borrarán los datos de ejemplo.') }}
        </p>

        <!-- Connections -->
        <template v-if="panel.kind === 'connection'">
          <template v-if="sourceKey === 'practicehub'">
            <ImportPracticeHubGeneralSettings v-if="panel.which === 'key'" />
            <template v-else-if="web.status.value">
              <ImportPracticeHubWebSignIn :status="web.status.value" :busy="web.busy.value" :locked="false" :act="web.act" />
              <p v-if="web.error.value" class="text-[13px] text-danger-text" role="alert">{{ web.error.value }}</p>
            </template>
            <UiSkeleton v-else class="h-24 w-full rounded-ctl" />
          </template>
          <ImportQuirocitasConnection v-else-if="sourceKey === 'quirocitas'" />
          <ImportQuirohiroConnection v-else-if="sourceKey === 'quirohiro'" />
          <ImportMindbodyConnection v-else-if="sourceKey === 'mindbody'" />
          <ImportOrganizateConnection v-else-if="sourceKey === 'organizate'" />
        </template>

        <!-- Everything at once -->
        <template v-else-if="panel.kind === 'full'">
          <ImportPracticeHubFullSync v-if="sourceKey === 'practicehub'" />
          <ImportQuirocitasFullImport v-else-if="sourceKey === 'quirocitas'" />
          <ImportQuirohiroFullImport v-else-if="sourceKey === 'quirohiro'" />
          <ImportMindbodyFullImport v-else-if="sourceKey === 'mindbody'" />
          <ImportOrganizateFullImport v-else-if="sourceKey === 'organizate'" />
        </template>

        <ImportPracticeHubReconciliation v-else-if="panel.kind === 'reconcile'" @report="onReconciled" />
        <ImportPracticeHub20CarePlansPreview v-else-if="panel.kind === 'care_plans_v3'" />

        <!-- One step: its own preview, and nothing written until it is confirmed -->
        <template v-else-if="panel.kind === 'step'">
          <template v-if="sourceKey === 'practicehub'">
            <ImportPracticeHubPatientsImporter v-if="panel.key === 'patients'" />
            <ImportPracticeHubAppointmentTypesImporter v-else-if="panel.key === 'appointment_types'" />
            <ImportPracticeHubAppointmentsImporter v-else-if="panel.key === 'appointments'" />
            <ImportPracticeHubPatientPackagesImporter v-else-if="panel.key === 'patient_packages'" />
            <ImportPracticeHubLedgerImporter v-else-if="panel.key === 'ledger'" />
            <ImportPracticeHubInvoicePdfs v-else-if="panel.key === 'invoice_pdfs'" />
            <ImportPracticeHubProductsImporter v-else-if="panel.key === 'products'" />
            <ImportGoCardlessMandates v-else-if="panel.key === 'gocardless'" />
            <ImportPracticeHubClinicalNotesImporter v-else-if="panel.key === 'treatment_notes'" />
            <ImportPracticeHubCarePlansImporter v-else-if="panel.key === 'care_plans'" />
            <ImportPracticeHubPatientLogsImporter v-else-if="panel.key === 'patient_logs'" />
            <ImportPracticeHubStickyNotesImporter v-else-if="panel.key === 'sticky_notes'" />
            <ImportPracticeHubCustomFormResponsesImporter v-else-if="panel.key === 'custom_form_responses'" />
            <ImportPracticeHubSignedForms v-else-if="panel.key === 'signed_forms'" />
            <ImportPracticeHubExercisesImporter v-else-if="panel.key === 'exercises'" />
            <ImportPracticeHubFilesImporter v-else-if="panel.key === 'file_attachments'" />
            <!-- Rebuilding the templates also lives under Signed forms, where its sign-in was first asked for. -->
            <ImportPracticeHubTemplatesStep v-if="panel.key === 'treatment_notes' || panel.key === 'custom_form_responses'" :key="panel.key" />
          </template>
          <template v-else-if="sourceKey === 'quirocitas'">
            <ImportQuirocitasRead v-if="panel.key === 'read'" />
            <ImportQuirocitasStep v-else :kind="panel.key as QuirocitasStepKind" />
          </template>
          <template v-else-if="isOneRun(sourceKey)">
            <p class="text-[14px] text-ink-500" data-cy="import-one-run-note">
              {{ t('This comes in with Import everything: there is no separate step for it.', 'Esto llega con Importar todo: no tiene un paso aparte.') }}
            </p>
            <ImportQuirohiroFullImport v-if="sourceKey === 'quirohiro'" />
            <ImportOrganizateFullImport v-else-if="sourceKey === 'organizate'" />
            <ImportMindbodyFullImport v-else />
          </template>
          <ImportGenericCsvPatientsImporter v-else />
        </template>
      </div>
    </UiSheet>
  </div>
</template>
