<script setup lang="ts">
import Papa from 'papaparse'
import type { TablesInsert, TablesUpdate } from '~/types/database.types'
import { firstFilledRow, headersMissing, importDate, importDateOrder, importErrorReason, skipBlankLeadingLines } from '~/utils/patientImportFile'

// The "Other system" patients importer -- unlike the PracticeHub CSV
// importers, this one can't hardcode column names (row['First Name'] etc.)
// since every export a clinic drags in here (Cliniko, MyClinic, Dentally, a
// hand-built spreadsheet) uses different headers. So there's an extra
// "mapping" stage between picking the file and previewing the diff, where
// the clinic points each QuiroFlow field at one of their file's actual
// columns -- pre-guessed from the header text where possible. Everything
// after that (dedupe by external_reference/email, diff-based update on
// re-run, chunked insert) follows the same convention as
// PracticeHubPatientsImporter.vue.
//
// It also feeds a list (patient_lists, 20261105143740): every row, new or
// matched to someone already here, can be put on an existing list or a new
// one -- a list of marketing contacts from elsewhere is the usual case. Rows
// are matched rather than duplicated by record ID, DNI/NIE, email, and then
// phone, the last only when one patient alone has that number and the first
// name agrees (a family shares a phone far more often than an email).
//
// Marketing consent is set only on patients this import CREATES, and only
// when the person importing declares it. A patient already here keeps their
// own: a withdrawn channel is stored as its absence (20260930141326), so
// "fill in the blanks" would be re-subscribing whoever unsubscribed.

const props = withDefaults(defineProps<{
  /** A list to add every imported row to, chosen beforehand (Patients > Lists). */
  initialListId?: string | null
}>(), { initialListId: null })

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const beforeWrite = useImportGate()
const { showToast } = useToast()

type CsvRow = Record<string, string>
type ContactNumber = { country_code: string; number: string; is_whatsapp: boolean }

interface TargetField {
  key: string
  label: string
  required: boolean
  // Substrings matched against a lowercased, accent-stripped header to
  // pre-select a column -- first field in TARGET_FIELDS order wins a given
  // header, so order matters a little (first_name before last_name, etc.).
  guesses: string[]
}
const TARGET_FIELDS: TargetField[] = [
  { key: 'first_name', label: t('First name', 'Nombre'), required: true, guesses: ['first name', 'firstname', 'nombre', 'name'] },
  { key: 'last_name', label: t('Last name', 'Apellidos'), required: false, guesses: ['last name', 'lastname', 'surname', 'apellido'] },
  { key: 'email', label: t('Email', 'Correo electrónico'), required: false, guesses: ['email', 'e-mail', 'correo'] },
  { key: 'phone', label: t('Phone', 'Teléfono'), required: false, guesses: ['phone', 'mobile', 'cell', 'telefono', 'teléfono', 'celular'] },
  { key: 'date_of_birth', label: t('Date of birth', 'Fecha de nacimiento'), required: false, guesses: ['birth', 'dob', 'nacimiento'] },
  { key: 'address', label: t('Street address', 'Dirección'), required: false, guesses: ['address', 'direccion', 'dirección', 'street'] },
  { key: 'postal_code', label: t('Postal code', 'Código postal'), required: false, guesses: ['postal', 'zip', 'postcode', 'codigo postal'] },
  { key: 'city', label: t('City', 'Ciudad'), required: false, guesses: ['city', 'ciudad', 'poblacion', 'población', 'town'] },
  { key: 'country', label: t('Country', 'País'), required: false, guesses: ['country', 'pais', 'país'] },
  { key: 'national_id', label: t('National ID', 'DNI/NIE'), required: false, guesses: ['dni', 'nie', 'national id', 'passport'] },
  { key: 'tags', label: t('Tags', 'Etiquetas'), required: false, guesses: ['tags', 'etiquetas'] },
  {
    key: 'marketing',
    label: t('Marketing consent (yes/no, or email / WhatsApp)', 'Consentimiento de publicidad (sí/no, o correo / WhatsApp)'),
    required: false,
    guesses: ['consent', 'consentimiento', 'marketing', 'publicidad', 'newsletter', 'rgpd', 'gdpr'],
  },
  {
    key: 'external_id',
    label: t('Record ID (optional: lets you import the file again without duplicates)', 'ID de registro (opcional: permite volver a importar el archivo sin duplicar)'),
    required: false,
    guesses: ['patient id', 'patient number', 'record id', 'external id', 'id'],
  },
]

const stage = ref<'pick' | 'mapping' | 'preview' | 'importing' | 'done' | 'error'>('pick')
const dragOver = ref(false)
const fileError = ref('')
const fileName = ref('')
const runError = ref('')
const rawRows = ref<CsvRow[]>([])
const headers = ref<string[]>([])
const mapping = ref<Record<string, string>>({})
// Blank lines above the header (Quirocitas' list export starts with one),
// skipped -- counted so a row number in an error is still the file's own.
const leadingBlankRows = ref(0)

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(new RegExp('[\\u0300-\\u036f]', 'g'), '')
}

function guessMapping() {
  const used = new Set<string>()
  const guessed: Record<string, string> = {}
  for (const field of TARGET_FIELDS) {
    const match = headers.value.find((h) => !used.has(h) && field.guesses.some((g) => normalizeHeader(h).includes(g)))
    if (match) {
      guessed[field.key] = match
      used.add(match)
    }
  }
  mapping.value = guessed
}

// An Excel cell as the text a CSV would have had: dates as YYYY-MM-DD (read
// from the UTC parts, which is how the library hands a date cell over), whole
// numbers without a trailing ".0" -- a phone typed as a number stays a phone.
function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''
    return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`
  }
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(value)
  return String(value).trim()
}

/** The first sheet of an .xlsx as header-keyed rows, the shape Papa gives a CSV. */
async function readExcel(file: File): Promise<{ rows: CsvRow[]; fields: string[]; skipped: number }> {
  // Loaded only when someone picks a spreadsheet, not with the page.
  const { readSheet } = await import('read-excel-file/browser')
  const sheet = (await readSheet(file)) as unknown[][]
  const skipped = firstFilledRow(sheet)
  const [head, ...body] = sheet.slice(skipped)
  const fields = (head ?? []).map((h, i) => cellText(h) || `${t('Column', 'Columna')} ${i + 1}`)
  const rows: CsvRow[] = []
  for (const line of body) {
    const row: CsvRow = {}
    let any = false
    fields.forEach((field, i) => {
      const text = cellText(line[i])
      row[field] = text
      if (text) any = true
    })
    if (any) rows.push(row)
  }
  return { rows, fields, skipped }
}

async function handleFile(file: File) {
  fileError.value = ''
  fileName.value = file.name

  let rows: CsvRow[]
  let fields: string[]
  let skipped = 0
  if (/\.xlsx$/i.test(file.name)) {
    try {
      ;({ rows, fields, skipped } = await readExcel(file))
    } catch (err) {
      fileError.value = t(`Could not read this spreadsheet: ${(err as Error).message}`, `No se pudo leer esta hoja de cálculo: ${(err as Error).message}`)
      return
    }
  } else if (/\.xls$/i.test(file.name)) {
    fileError.value = t('Old .xls files cannot be read. Save it as .xlsx or CSV and try again.', 'Los archivos .xls antiguos no se pueden leer. Guárdalo como .xlsx o CSV y vuelve a intentarlo.')
    return
  } else {
    const { text, skipped: blankLines } = skipBlankLeadingLines(await file.text())
    skipped = blankLines
    const parsed = Papa.parse<CsvRow>(text, { header: true, skipEmptyLines: true })
    if (parsed.errors.length > 0) {
      fileError.value = t(`Could not parse this file: ${parsed.errors[0].message}`, `No se pudo procesar este archivo: ${parsed.errors[0].message}`)
      return
    }
    rows = parsed.data
    fields = parsed.meta.fields ?? Object.keys(parsed.data[0] ?? {})
  }
  if (rows.length === 0) {
    fileError.value = t('This file has no rows.', 'Este archivo no tiene filas.')
    return
  }
  if (headersMissing(fields)) {
    fileError.value = t(
      'The columns of this file have no titles. Open it, make sure its first row with data holds the column titles (Name, Phone, Email…), save it and drop it here again.',
      'Las columnas de este archivo no tienen título. Ábrelo, comprueba que su primera fila con datos tenga los títulos de las columnas (Nombre, Teléfono, Email…), guárdalo y suéltalo aquí otra vez.',
    )
    return
  }

  rawRows.value = rows
  headers.value = fields
  leadingBlankRows.value = skipped
  guessMapping()
  stage.value = 'mapping'
}
function onDrop(e: DragEvent) {
  dragOver.value = false
  const file = e.dataTransfer?.files?.[0]
  if (file) handleFile(file)
}
function onFileInput(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (file) handleFile(file)
}

const mappingComplete = computed(() => TARGET_FIELDS.filter((f) => f.required).every((f) => !!mapping.value[f.key]))

const targetClinicId = ref('')
const clinicManuallySet = ref(false)
watch(
  () => store.currentClinicId,
  (id) => {
    if (!clinicManuallySet.value && id) targetClinicId.value = id
  },
  { immediate: true },
)

// -- The list every row goes on, if any ---------------------------------------
const { lists, refresh: refreshLists, canManage: canManageList, create: createList, addPatients: addPatientsToList } = usePatientLists()
const NEW_LIST = '__new__'
const listChoice = ref<string>(props.initialListId ?? '')
const newListName = ref('')
onMounted(async () => {
  await refreshLists()
  if (props.initialListId && !lists.value.some((l) => l.id === props.initialListId)) listChoice.value = ''
})
const manageableLists = computed(() => lists.value.filter(canManageList))
const listChoiceValid = computed(() => listChoice.value !== NEW_LIST || (newListName.value.trim().length > 0 && newListName.value.trim().length <= 80))
const targetListName = computed(() =>
  listChoice.value === NEW_LIST ? newListName.value.trim() : (lists.value.find((l) => l.id === listChoice.value)?.name ?? ''),
)
const listedId = ref<string | null>(null)
const listedCount = ref(0)

// -- Marketing consent, for patients this import creates -----------------------
// Declared by whoever imports, per channel. With a consent column mapped, it
// narrows to the rows that say yes (and to the channel a row names, if it
// names one); without one, it applies to every new patient in the file.
const consentEmail = ref(false)
const consentWhatsapp = ref(false)
const YES = /^(s[ií]|si|yes|y|true|1|x|ok|acepta|accepted|opt[- ]?in)$/i
function rowConsent(row: CsvRow): string[] {
  const declared = [consentEmail.value ? 'email' : null, consentWhatsapp.value ? 'whatsapp' : null].filter((c): c is string => !!c)
  if (declared.length === 0) return []
  if (!mapping.value.marketing) return declared
  const raw = normalizeHeader(mappedValue(row, 'marketing'))
  if (!raw) return []
  const named = [/mail|correo/.test(raw) ? 'email' : null, /whats|wa\b|movil|sms/.test(raw) ? 'whatsapp' : null].filter((c): c is string => !!c)
  if (named.length) return declared.filter((c) => named.includes(c))
  return YES.test(raw) ? declared : []
}

interface MappedPatient { patient: TablesInsert<'patients'>; numbers: ContactNumber[]; sourceRow: number }
interface FieldDiff { field: string; from: string; to: string }
interface MappedUpdate { id: string; label: string; updates: TablesUpdate<'patients'>; diff: FieldDiff[]; numbers: ContactNumber[]; sourceRow: number }
interface ExistingPatient {
  id: string
  external_reference: string | null
  email: string | null
  first_name: string
  last_name: string | null
  date_of_birth: string | null
  address: string | null
  postal_code: string | null
  city: string | null
  country: string | null
  national_id: string | null
  marketing_channels: string[] | null
}
// Update-on-rematch fields -- tags are deliberately excluded (insert-only),
// same choice PracticeHubPatientsImporter.vue makes, so a re-import never
// clobbers tags a clinic has since added by hand in QuiroFlow.
const OVERWRITE_FIELDS = ['first_name', 'last_name', 'email', 'date_of_birth', 'address', 'postal_code', 'city', 'country', 'national_id'] as const

const toImport = ref<MappedPatient[]>([])
const toUpdate = ref<MappedUpdate[]>([])
// Everyone the file matched to a patient already here, changed or not: they
// go on the list too.
const matchedExistingIds = ref<string[]>([])
// Of those, how many have no marketing consent of their own -- shown, since
// the import will not give them any.
const matchedWithoutConsent = ref(0)
const skippedDuplicate = ref(0)
const skippedNoName = ref(0)
// Dates of birth the file has but that are not a real date in any reading:
// imported blank rather than failing the rows around them.
const unreadableDates = ref<number[]>([])
const unreadableDatesShown = computed(() =>
  unreadableDates.value.slice(0, 10).join(', ') + (unreadableDates.value.length > 10 ? '…' : ''),
)
const totalRows = ref(0)

function mappedValue(row: CsvRow, key: string): string {
  const header = mapping.value[key]
  if (!header) return ''
  return (row[header] ?? '').trim()
}
function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return t('(blank)', '(vacío)')
  return String(value)
}
// The changes preview names a field the way the mapping step does, not by
// its database column.
function fieldLabel(field: string): string {
  if (field === 'external_reference') return t('Record ID', 'ID de registro')
  return TARGET_FIELDS.find((f) => f.key === field)?.label ?? field
}
// fillOnly: a match made by phone is a good guess, not an identity -- the
// file's spelling of a name ("Lucia") must not replace the record's
// ("Lucía"), so only fields the record has empty are filled in.
function buildPatientUpdate(existing: ExistingPatient, incoming: TablesInsert<'patients'>, externalRef: string, fillOnly = false) {
  const updates: TablesUpdate<'patients'> = {}
  const diff: FieldDiff[] = []
  for (const field of OVERWRITE_FIELDS) {
    const value = (incoming as Record<string, unknown>)[field]
    if (value === null || value === undefined || value === '') continue
    const existingValue = (existing as unknown as Record<string, unknown>)[field]
    if (fillOnly && existingValue !== null && existingValue !== undefined && existingValue !== '') continue
    if (value !== existingValue) {
      ;(updates as Record<string, unknown>)[field] = value
      diff.push({ field, from: formatValue(existingValue), to: formatValue(value) })
    }
  }
  if (!existing.external_reference && externalRef) {
    updates.external_reference = externalRef
    diff.push({ field: 'external_reference', from: formatValue(null), to: externalRef })
  }
  return { updates, diff }
}

async function computeDiff() {
  const rows = rawRows.value
  totalRows.value = rows.length

  const byRef = new Map<string, ExistingPatient>()
  const byEmail = new Map<string, ExistingPatient>()
  const byNationalId = new Map<string, ExistingPatient>()
  const byId = new Map<string, ExistingPatient>()
  const PAGE_SIZE = 1000
  for (let page = 0; ; page++) {
    const { data: existing, error } = await supabase
      .from('patients')
      .select('id, external_reference, email, first_name, last_name, date_of_birth, address, postal_code, city, country, national_id, marketing_channels')
      .order('id').range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1)
    if (error) throw error
    for (const p of existing ?? []) {
      const row = p as ExistingPatient
      byId.set(row.id, row)
      if (row.external_reference) byRef.set(row.external_reference, row)
      if (row.email) byEmail.set(row.email.toLowerCase(), row)
      const nid = normalizeNationalId(row.national_id)
      if (nid) byNationalId.set(nid, row)
    }
    if (!existing || existing.length < PAGE_SIZE) break
  }
  // Phones, only when the file has a phone column: the last nine digits, so
  // "+34 600 11 22 33" and "600112233" are one number. A number two patients
  // share matches nobody.
  const byPhone = new Map<string, ExistingPatient | null>()
  if (mapping.value.phone) {
    for (let page = 0; ; page++) {
      const { data: numbers, error } = await supabase
        .from('patient_contact_numbers')
        .select('id, patient_id, number')
        .order('id').range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1)
      if (error) throw error
      for (const n of numbers ?? []) {
        const key = phoneKey(n.number)
        const patient = byId.get(n.patient_id)
        if (!key || !patient) continue
        const seen = byPhone.get(key)
        byPhone.set(key, seen === undefined || seen?.id === patient.id ? patient : null)
      }
      if (!numbers || numbers.length < PAGE_SIZE) break
    }
  }
  const findByPhone = (phone: string, firstName: string) => {
    const key = phoneKey(phone)
    const patient = key ? byPhone.get(key) : null
    return patient && firstWord(patient.first_name) === firstWord(firstName) ? patient : undefined
  }

  skippedDuplicate.value = 0
  skippedNoName.value = 0
  const unreadable: number[] = []
  // Which way round the file writes its dates, settled once from the whole
  // column: "06-08-1970" alone could be either.
  const dateOrder = importDateOrder(mapping.value.date_of_birth ? rows.map((r) => mappedValue(r, 'date_of_birth')) : [])
  // The file's own line number: header, plus any blank lines above it.
  const lineOf = (index: number) => index + 2 + leadingBlankRows.value
  const mapped: MappedPatient[] = []
  const updates: MappedUpdate[] = []
  const matchedIds: string[] = []
  const matchedSet = new Set<string>()

  rows.forEach((row, index) => {
    const firstName = mappedValue(row, 'first_name')
    if (!firstName) {
      skippedNoName.value++
      return
    }
    const email = mappedValue(row, 'email')
    const externalRef = mappedValue(row, 'external_id')
    const nationalId = normalizeNationalId(mappedValue(row, 'national_id'))
    const phone = mappedValue(row, 'phone')
    const strongMatch =
      (externalRef && byRef.get(externalRef))
      || (nationalId && byNationalId.get(nationalId))
      || (email && byEmail.get(email.toLowerCase()))
      || undefined
    const existing = strongMatch || (phone ? findByPhone(phone, firstName) : undefined)

    const consent = existing ? [] : rowConsent(row)
    const numbers: ContactNumber[] = phone ? [{ country_code: store.defaultPhoneCountry, number: phone, is_whatsapp: consent.includes('whatsapp') }] : []

    const tagsRaw = mappedValue(row, 'tags')
    const dateText = mappedValue(row, 'date_of_birth')
    const dateOfBirth = importDate(dateText, dateOrder)
    if (dateText && !dateOfBirth) unreadable.push(lineOf(index))
    const patient: TablesInsert<'patients'> = {
      account_id: store.accountId!,
      clinic_id: targetClinicId.value || null,
      first_name: firstName,
      last_name: mappedValue(row, 'last_name') || null,
      email: email || null,
      date_of_birth: dateOfBirth,
      address: mappedValue(row, 'address') || null,
      postal_code: mappedValue(row, 'postal_code') || null,
      city: mappedValue(row, 'city') || null,
      country: mappedValue(row, 'country') || null,
      national_id: mappedValue(row, 'national_id') || null,
      tags: tagsRaw ? tagsRaw.split(',').map((s) => s.trim()).filter(Boolean) : [],
      external_reference: externalRef || null,
      marketing_channels: consent,
    }

    if (!existing) {
      mapped.push({ sourceRow: lineOf(index), patient, numbers })
      return
    }
    if (matchedSet.has(existing.id)) {
      // Two rows of the file are the same person: the first one stands.
      skippedDuplicate.value++
      return
    }
    matchedIds.push(existing.id)
    matchedSet.add(existing.id)
    const { updates: fieldUpdates, diff } = buildPatientUpdate(existing, patient, externalRef, !strongMatch)
    if (Object.keys(fieldUpdates).length === 0) {
      skippedDuplicate.value++
      return
    }
    updates.push({ id: existing.id, label: fullNameOf(patient), updates: fieldUpdates, diff, numbers, sourceRow: lineOf(index) })
  })

  // Contact numbers are additive-only on an update, same as the PracticeHub
  // importer -- never touch a number the patient already has.
  if (matchedIds.length > 0) {
    const existingNumbersByPatient = new Map<string, Set<string>>()
    const ID_CHUNK = 200
    for (let i = 0; i < matchedIds.length; i += ID_CHUNK) {
      const idChunk = matchedIds.slice(i, i + ID_CHUNK)
      const { data } = await supabase.from('patient_contact_numbers').select('patient_id, number').in('patient_id', idChunk)
      for (const n of data ?? []) {
        const set = existingNumbersByPatient.get(n.patient_id) ?? new Set<string>()
        set.add(n.number.replace(/\D/g, ''))
        existingNumbersByPatient.set(n.patient_id, set)
      }
    }
    for (const u of updates) {
      const existingSet = existingNumbersByPatient.get(u.id) ?? new Set<string>()
      u.numbers = u.numbers.filter((n) => !existingSet.has(n.number.replace(/\D/g, '')))
    }
  }

  toImport.value = mapped
  toUpdate.value = updates
  unreadableDates.value = unreadable
  matchedExistingIds.value = matchedIds
  matchedWithoutConsent.value = matchedIds.filter((id) => !(byId.get(id)?.marketing_channels ?? []).length).length
}

/** DNI/NIE/passport as typed in two different systems: no spaces, dashes or dots, upper case. */
function normalizeNationalId(value: string | null | undefined): string {
  return (value ?? '').replace(/[\s.-]/g, '').toUpperCase()
}
function phoneKey(value: string | null | undefined): string {
  const digits = (value ?? '').replace(/\D/g, '')
  return digits.length >= 9 ? digits.slice(-9) : ''
}
function firstWord(value: string | null | undefined): string {
  return normalizeHeader(value ?? '').split(/\s+/)[0] ?? ''
}

async function confirmMapping() {
  await computeDiff()
  stage.value = 'preview'
}

const importing = ref(false)
const importedCount = ref(0)
const updatedCount = ref(0)
const importErrors = ref<string[]>([])

async function runWithConcurrency<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let index = 0
  async function worker() {
    while (index < items.length) {
      const item = items[index++]
      await fn(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}
// What went wrong with a row, and what to do about it -- the database's own
// words kept at the end, in brackets, for whoever is asked to help.
function rowError(what: 'imported' | 'chunk' | 'updated' | 'phones', rows: string, label: string, message: string): string {
  // Translated on its own, then put into the sentence: a reason passed
  // through as English would stay English in Portuguese and German.
  const reason = importErrorReason(message)
  const why = t(reason.en, reason.es)
  const who = label ? ` (${label})` : ''
  switch (what) {
    case 'phones': return t(`Phone numbers for ${rows}${who} were not saved: ${why} (${message})`, `No se guardaron los teléfonos de ${rows}${who}: ${why} (${message})`)
    case 'chunk': return t(`${rows} were not imported: ${why} (${message})`, `${rows} no se importaron: ${why} (${message})`)
    case 'updated': return t(`${rows}${who} was not updated: ${why} (${message})`, `${rows}${who} no se actualizó: ${why} (${message})`)
    default: return t(`${rows}${who} was not imported: ${why} (${message})`, `${rows}${who} no se importó: ${why} (${message})`)
  }
}
const rowName = (n: number) => t(`Row ${n}`, `La fila ${n}`)
const rowsName = (from: number, to: number) => t(`Rows ${from}-${to}`, `Las filas ${from}-${to}`)
const patientName = (p: TablesInsert<'patients'>) => fullNameOf(p)
// A bad value in one row (class 22, data exception) or a clash with another
// patient (class 23, integrity) fails only that row: worth saving the rest
// one by one. Anything else -- no connection, no permission -- would fail
// every row the same way.
const rowSpecific = (code: string | undefined) => !!code && (code.startsWith('22') || code.startsWith('23'))

async function insertContactNumbers(patientId: string, numbers: ContactNumber[], sourceRow: number, label = '') {
  if (numbers.length === 0) return
  const { error } = await supabase.from('patient_contact_numbers').insert(
    numbers.map((n) => ({ account_id: store.accountId!, patient_id: patientId, country_code: n.country_code, number: n.number, is_whatsapp: n.is_whatsapp })),
  )
  if (error) importErrors.value.push(rowError('phones', t(`row ${sourceRow}`, `la fila ${sourceRow}`), label, error.message))
}

async function runImport() {
  // Sample data goes first (Settings › Import); a refusal writes nothing.
  await beforeWrite()
  importing.value = true
  stage.value = 'importing'
  runError.value = ''
  importedCount.value = 0
  updatedCount.value = 0
  importErrors.value = []
  listedId.value = null
  listedCount.value = 0
  const listedPatientIds: string[] = [...matchedExistingIds.value]

  try {
    const CHUNK_SIZE = 100
    for (let i = 0; i < toImport.value.length; i += CHUNK_SIZE) {
      const chunk = toImport.value.slice(i, i + CHUNK_SIZE)
      const { data: inserted, error } = await supabase.from('patients').insert(chunk.map((c) => c.patient)).select('id')
      if (error && rowSpecific(error.code)) {
        // One bad row fails its whole chunk of 100: save them one at a time,
        // so only that row is left out, and named.
        for (const c of chunk) {
          const { data: one, error: oneError } = await supabase.from('patients').insert(c.patient).select('id').single()
          if (oneError) {
            importErrors.value.push(rowError('imported', rowName(c.sourceRow), patientName(c.patient), oneError.message))
            continue
          }
          importedCount.value++
          listedPatientIds.push(one.id)
          await insertContactNumbers(one.id, c.numbers, c.sourceRow, patientName(c.patient))
        }
        continue
      }
      if (error) {
        importErrors.value.push(rowError('chunk', rowsName(chunk[0].sourceRow, chunk[chunk.length - 1].sourceRow), '', error.message))
        continue
      }
      importedCount.value += inserted.length
      listedPatientIds.push(...inserted.map((r) => r.id))
      const numberRows = chunk.flatMap((c, idx) =>
        c.numbers.map((n) => ({ account_id: store.accountId!, patient_id: inserted[idx].id, country_code: n.country_code, number: n.number, is_whatsapp: n.is_whatsapp })),
      )
      if (numberRows.length > 0) {
        const { error: numbersError } = await supabase.from('patient_contact_numbers').insert(numberRows)
        if (numbersError) importErrors.value.push(rowError('phones', t(`rows ${chunk[0].sourceRow}-${chunk[chunk.length - 1].sourceRow}`, `las filas ${chunk[0].sourceRow}-${chunk[chunk.length - 1].sourceRow}`), '', numbersError.message))
      }
    }

    const UPDATE_CHUNK_SIZE = 100
    const CONCURRENCY = 8
    for (let i = 0; i < toUpdate.value.length; i += UPDATE_CHUNK_SIZE) {
      const chunk = toUpdate.value.slice(i, i + UPDATE_CHUNK_SIZE)
      await runWithConcurrency(chunk, CONCURRENCY, async (row) => {
        const { error } = await supabase.from('patients').update(row.updates).eq('id', row.id)
        if (error) {
          importErrors.value.push(rowError('updated', rowName(row.sourceRow), row.label, error.message))
          return
        }
        updatedCount.value++
        await insertContactNumbers(row.id, row.numbers, row.sourceRow, row.label)
      })
    }

    if (listChoice.value && listedPatientIds.length > 0) {
      try {
        const listId = listChoice.value === NEW_LIST ? (await createList(newListName.value.trim(), true)).id : listChoice.value
        listedCount.value = await addPatientsToList(listId, listedPatientIds, 'import', fileName.value.slice(0, 200))
        listedId.value = listId
      } catch (err) {
        importErrors.value.push(t(`The patients were imported but not all were added to the list: ${(err as Error).message}`, `Los pacientes se importaron, pero no todos se añadieron a la lista: ${(err as Error).message}`))
      }
    }

    importing.value = false
    stage.value = 'done'
    showToast(
      t(`${importedCount.value} new patients imported, ${updatedCount.value} existing patients updated.`, `${importedCount.value} pacientes nuevos importados, ${updatedCount.value} pacientes existentes actualizados.`),
      importErrors.value.length > 0 ? 'error' : 'success',
    )
  } catch (err) {
    importing.value = false
    runError.value = err instanceof Error ? err.message : String(err)
    stage.value = 'error'
  }
}
async function retryImport() {
  stage.value = 'importing'
  runError.value = ''
  try {
    await computeDiff()
  } catch (err) {
    runError.value = err instanceof Error ? err.message : String(err)
    stage.value = 'error'
    return
  }
  await runImport()
}
function reset() {
  stage.value = 'pick'
  fileName.value = ''
  fileError.value = ''
  headers.value = []
  mapping.value = {}
  leadingBlankRows.value = 0
  toImport.value = []
  toUpdate.value = []
  matchedExistingIds.value = []
  listedId.value = null
  listedCount.value = 0
  importedCount.value = 0
  updatedCount.value = 0
  importErrors.value = []
}

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <div>
    <p class="text-sm text-ink-muted2">
      {{ t('Export your patients as a CSV or Excel file from the system you use now, then drop it here. The column names do not need to match: you choose which column is which in the next step, and nothing is written until you confirm.', 'Exporta tus pacientes como CSV o Excel desde el sistema que usas ahora y suéltalo aquí. Los nombres de columna no tienen que coincidir: en el paso siguiente eliges qué columna es cada cosa, y no se escribe nada hasta que lo confirmes.') }}
    </p>

    <div v-if="stage === 'pick'" class="mt-4">
      <div
        class="flex flex-col items-center justify-center rounded-card border border-dashed px-6 py-12 text-center"
        :class="dragOver ? 'border-brand bg-brand-tint' : 'border-line-control bg-surface'"
        @dragover.prevent="dragOver = true"
        @dragleave.prevent="dragOver = false"
        @drop.prevent="onDrop"
      >
        <p class="text-sm text-ink-600">{{ t('Drag and drop a CSV or Excel (.xlsx) file here, or', 'Arrastra y suelta un archivo CSV o Excel (.xlsx) aquí, o') }}</p>
        <!-- sr-only, not hidden: display:none took the input out of the tab
        order, so a keyboard could not choose a file at all. -->
        <label class="mt-3 inline-flex h-9 cursor-pointer items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[13px] font-normal text-ink-500 focus-within:shadow-focus hover:border-line-controlHover touch:h-11">
          {{ t('browse for a file', 'busca un archivo') }}
          <input type="file" accept=".csv,.xlsx,.xls" data-cy="import-file" class="sr-only" @change="onFileInput" />
        </label>
      </div>
      <p v-if="fileError" role="alert" class="mt-2 text-sm text-danger-text">{{ fileError }}</p>
    </div>

    <div v-else-if="stage === 'mapping'" class="mt-4 space-y-4">
      <div class="rounded-card border border-line bg-surface p-4">
        <p class="text-sm font-normal text-ink-900">{{ fileName }}</p>
        <p class="mt-1 text-sm text-ink-muted2">{{ t(`${rawRows.length} rows detected.`, `${rawRows.length} filas detectadas.`) }}</p>
      </div>

      <div class="overflow-hidden rounded-card border border-line bg-surface">
        <table class="w-full text-sm">
          <thead class="border-b border-line bg-surface-subtle text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">
            <tr>
              <th class="px-3 py-2">{{ t('QuiroFlow field', 'Campo de QuiroFlow') }}</th>
              <th class="px-3 py-2">{{ t('Column in your file', 'Columna en tu archivo') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <tr v-for="field in TARGET_FIELDS" :key="field.key">
              <td class="px-3 py-2 text-ink-900">
                {{ field.label }}
                <span v-if="field.required" class="text-danger-text">*</span>
              </td>
              <td class="px-3 py-2">
                <select
                  v-model="mapping[field.key]"
                  :data-cy="`import-map-${field.key}`"
                  class="h-9 w-full rounded-ctl border border-line-control bg-surface px-2 text-sm touch:h-11 text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                >
                  <option value="">{{ t('Not in the file', 'No está en el archivo') }}</option>
                  <option v-for="h in headers" :key="h" :value="h">{{ h }}</option>
                </select>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!mappingComplete" role="alert" class="text-sm text-danger-text">{{ t('Choose the column that holds the first name to continue.', 'Elige la columna que tiene el nombre para continuar.') }}</p>

      <div>
        <label :for="`${fieldId}-targetClinicId`" class="block text-sm font-normal text-ink-700">{{ t('Import into clinic', 'Importar a la clínica') }}</label>
        <select :id="`${fieldId}-targetClinicId`"
          v-model="targetClinicId"
          class="mt-1 w-full max-w-xs h-9 rounded-ctl border border-line-control bg-surface px-3 text-sm text-ink-900 touch:h-11 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
          @change="clinicManuallySet = true"
        >
          <option value="">{{ t('No primary clinic', 'Sin clínica principal') }}</option>
          <option v-for="c in store.clinics" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </div>

      <div>
        <label :for="`${fieldId}-list`" class="block text-sm font-normal text-ink-700">{{ t('Add everyone in the file to a list', 'Añadir a todos los del archivo a una lista') }}</label>
        <select :id="`${fieldId}-list`"
          v-model="listChoice"
          data-cy="import-list"
          class="mt-1 w-full max-w-xs h-9 rounded-ctl border border-line-control bg-surface px-3 text-sm text-ink-900 touch:h-11 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
        >
          <option value="">{{ t('No list', 'Ninguna lista') }}</option>
          <option v-for="l in manageableLists" :key="l.id" :value="l.id">{{ l.name }}</option>
          <option :value="NEW_LIST">{{ t('New list…', 'Nueva lista…') }}</option>
        </select>
        <input
          v-if="listChoice === NEW_LIST"
          v-model="newListName"
          data-cy="import-new-list-name"
          maxlength="80"
          :aria-label="t('Name of the new list', 'Nombre de la nueva lista')"
          :placeholder="t('Name of the new list', 'Nombre de la nueva lista')"
          class="mt-2 w-full max-w-xs h-9 rounded-ctl border border-line-control bg-surface px-3 text-sm text-ink-900 touch:h-11 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
        />
        <p class="mt-1 text-xs text-ink-muted2">{{ t('Patients already here are matched, not duplicated, and go on the list too.', 'Los pacientes que ya existen se reconocen, no se duplican, y también entran en la lista.') }}</p>
      </div>

      <fieldset class="rounded-card border border-line bg-surface p-4">
        <legend class="px-1 text-sm font-normal text-ink-700">{{ t('Marketing consent', 'Consentimiento de publicidad') }}</legend>
        <p class="text-sm text-ink-muted2">
          {{ t('Tick only if the people in this file agreed to receive marketing from the clinic. It applies to the patients this import creates; anyone already here keeps their own choice.', 'Márcalo solo si las personas de este archivo aceptaron recibir publicidad de la clínica. Se aplica a los pacientes que cree esta importación; quien ya exista conserva su propia elección.') }}
          <template v-if="mapping.marketing">{{ t('Only rows whose consent column says yes get it.', 'Solo lo reciben las filas cuya columna de consentimiento diga sí.') }}</template>
        </p>
        <div class="mt-2 flex flex-wrap gap-4 text-sm text-ink-700">
          <label class="flex items-center gap-2"><input v-model="consentEmail" type="checkbox" data-cy="import-consent-email" class="h-4 w-4 accent-brand" />{{ t('They accepted marketing by email', 'Aceptaron publicidad por correo') }}</label>
          <label class="flex items-center gap-2"><input v-model="consentWhatsapp" type="checkbox" data-cy="import-consent-whatsapp" class="h-4 w-4 accent-brand" />{{ t('They accepted marketing by WhatsApp', 'Aceptaron publicidad por WhatsApp') }}</label>
        </div>
      </fieldset>

      <div class="flex flex-wrap gap-2">
        <UiBtn variant="primary" data-cy="import-continue" :disabled="!mappingComplete || !listChoiceValid" @click="confirmMapping">
          {{ t('Continue', 'Continuar') }}
        </UiBtn>
        <UiBtn variant="ghost" @click="reset">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      </div>
    </div>

    <div v-else-if="stage === 'preview'" class="mt-4 space-y-4">
      <div class="rounded-card border border-line bg-surface p-4">
        <p class="text-sm font-normal text-ink-900">{{ fileName }}</p>
        <dl class="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          <div><dt class="text-ink-muted2">{{ t('Total rows', 'Filas totales') }}</dt><dd class="font-normal text-ink-900">{{ totalRows }}</dd></div>
          <div><dt class="text-ink-muted2">{{ t('Will import', 'Se importarán') }}</dt><dd class="font-normal text-success-text">{{ toImport.length }}</dd></div>
          <div><dt class="text-ink-muted2">{{ t('Will update', 'Se actualizarán') }}</dt><dd class="font-normal text-brand-text">{{ toUpdate.length }}</dd></div>
          <div><dt class="text-ink-muted2">{{ t('Skipped (unchanged or no name)', 'Omitidos (sin cambios o sin nombre)') }}</dt><dd class="font-normal text-ink-900">{{ skippedDuplicate + skippedNoName }}</dd></div>
        </dl>
        <p v-if="listChoice" data-cy="import-list-summary" class="mt-3 text-sm text-ink-700">
          {{ t(`${toImport.length + matchedExistingIds.length} will be on the list “${targetListName}”: ${toImport.length} new and ${matchedExistingIds.length} already here.`, `${toImport.length + matchedExistingIds.length} estarán en la lista «${targetListName}»: ${toImport.length} nuevos y ${matchedExistingIds.length} que ya existían.`) }}
        </p>
        <p v-if="unreadableDates.length > 0" data-cy="import-unreadable-dates" class="mt-1 text-sm text-warning-text">
          {{ t(
            `Some dates of birth are not a real date and will be left blank (${unreadableDates.length}: rows ${unreadableDatesShown}). To keep them, correct them in the file as day-month-year (23-02-1989) and drop it here again.`,
            `Algunas fechas de nacimiento no son una fecha válida y se dejarán en blanco (${unreadableDates.length}: filas ${unreadableDatesShown}). Si quieres conservarlas, corrígelas en el archivo como día-mes-año (23-02-1989) y vuelve a soltarlo aquí.`,
          ) }}
        </p>
        <p v-if="matchedWithoutConsent > 0 && (consentEmail || consentWhatsapp)" data-cy="import-consent-kept" class="mt-1 text-sm text-warning-text">
          {{ t(`${matchedWithoutConsent} of those already here have no marketing consent and keep it that way: campaigns will not reach them.`, `${matchedWithoutConsent} de los que ya existían no tienen consentimiento de publicidad y así siguen: las campañas no les llegarán.`) }}
        </p>
      </div>

      <div class="overflow-hidden rounded-card border border-line bg-surface">
        <table class="w-full text-sm">
          <thead class="border-b border-line bg-surface-subtle text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">
            <tr>
              <th class="px-3 py-2">{{ t('Name', 'Nombre') }}</th>
              <th class="px-3 py-2">{{ t('Email', 'Correo electrónico') }}</th>
              <th class="px-3 py-2">{{ t('City', 'Ciudad') }}</th>
              <th class="px-3 py-2">{{ t('Tags', 'Etiquetas') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <tr v-for="(row, i) in toImport.slice(0, 10)" :key="i">
              <td class="px-3 py-2 text-ink-900">{{ row.patient.first_name }} {{ row.patient.last_name }}</td>
              <td class="px-3 py-2 text-ink-muted2">{{ row.patient.email ?? t('N/A', 'N/D') }}</td>
              <td class="px-3 py-2 text-ink-muted2">{{ row.patient.city ?? t('N/A', 'N/D') }}</td>
              <td class="px-3 py-2 text-ink-muted2">{{ (row.patient.tags ?? []).join(', ') || t('N/A', 'N/D') }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="toImport.length > 10" class="border-t border-line-divider px-3 py-2 text-xs text-ink-faint">
          + {{ toImport.length - 10 }} {{ t('more rows', 'filas más') }}
        </p>
      </div>

      <div v-if="toUpdate.length > 0" class="overflow-hidden rounded-card border border-line bg-surface">
        <div class="border-b border-line-divider px-3 py-2 text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">
          {{ t('Sample of changes to existing patients', 'Muestra de cambios en pacientes existentes') }}
        </div>
        <table class="w-full text-sm">
          <thead class="border-b border-line bg-surface-subtle text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">
            <tr>
              <th class="px-3 py-2">{{ t('Patient', 'Paciente') }}</th>
              <th class="px-3 py-2">{{ t('Field', 'Campo') }}</th>
              <th class="px-3 py-2">{{ t('Now', 'Ahora') }}</th>
              <th class="px-3 py-2">{{ t('After import', 'Tras importar') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <template v-for="(row, i) in toUpdate.slice(0, 5)" :key="i">
              <tr v-for="(d, j) in row.diff" :key="j">
                <td class="px-3 py-2 text-ink-900">{{ j === 0 ? row.label : '' }}</td>
                <td class="px-3 py-2 text-ink-muted2">{{ fieldLabel(d.field) }}</td>
                <td class="px-3 py-2 text-ink-muted2">{{ d.from }}</td>
                <td class="px-3 py-2 text-ink-900">{{ d.to }}</td>
              </tr>
            </template>
          </tbody>
        </table>
        <p v-if="toUpdate.length > 5" class="border-t border-line-divider px-3 py-2 text-xs text-ink-faint">
          + {{ toUpdate.length - 5 }} {{ t('more patients to update', 'pacientes más por actualizar') }}
        </p>
      </div>

      <div class="flex flex-wrap gap-2">
        <UiBtn
          variant="primary"
          data-cy="import-run"
          :disabled="toImport.length === 0 && toUpdate.length === 0 && !(listChoice && matchedExistingIds.length)"
          @click="runImport"
        >
          {{ t(`Import ${toImport.length}, update ${toUpdate.length}`, `Importar ${toImport.length}, actualizar ${toUpdate.length}`) }}
        </UiBtn>
        <UiBtn @click="stage = 'mapping'">{{ t('Back to mapping', 'Volver al mapeo') }}</UiBtn>
        <UiBtn variant="ghost" @click="reset">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      </div>
    </div>

    <div v-else-if="stage === 'importing'" role="status" class="mt-4 flex flex-col items-center gap-3 rounded-card border border-line bg-surface p-8 text-center">
      <svg class="h-5 w-5 animate-spin text-brand" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".2" stroke-width="2.5" />
        <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
      </svg>
      <p class="text-sm tabular-nums text-ink-600">
        {{ t(`Importing… ${importedCount + updatedCount} / ${toImport.length + toUpdate.length}`, `Importando… ${importedCount + updatedCount} / ${toImport.length + toUpdate.length}`) }}
      </p>
    </div>

    <div v-else-if="stage === 'error'" class="mt-4 space-y-4">
      <div role="alert" class="rounded-card border border-danger-border bg-danger-bg p-4 text-sm text-danger-text">
        <p class="font-normal">{{ t('The import stopped before it finished.', 'La importación se detuvo antes de terminar.') }}</p>
        <p class="mt-1">{{ t('Patients written before it stopped are kept. Retry compares the file again and carries on without duplicating them.', 'Los pacientes escritos antes de detenerse se conservan. Reintentar vuelve a comparar el archivo y sigue sin duplicarlos.') }}</p>
        <p class="mt-1 text-[12.5px] opacity-80">{{ runError }}</p>
      </div>
      <UiBtn variant="primary" @click="retryImport">{{ t('Retry', 'Reintentar') }}</UiBtn>
    </div>

    <div v-else-if="stage === 'done'" class="mt-4 space-y-4">
      <div v-if="importErrors.length > 0" data-cy="import-errors" class="rounded-card border border-danger-border bg-danger-bg p-4 text-sm text-danger-text">
        <p class="font-normal">{{ t('Some rows were not saved:', 'Algunas filas no se guardaron:') }}</p>
        <ul class="mt-1 list-disc pl-5">
          <li v-for="(e, i) in importErrors" :key="i">{{ e }}</li>
        </ul>
        <p class="mt-2">
          {{ t(
            'Correct these rows in the file and import it again: anyone already imported is recognised by their record ID, ID number or email and is not duplicated.',
            'Corrige estas filas en el archivo y vuelve a importarlo: quien ya se importó se reconoce por su ID de registro, DNI o correo y no se duplica.',
          ) }}
        </p>
      </div>
      <p v-if="listedId" data-cy="import-listed" class="text-sm text-ink-700">
        {{ t(`${listedCount} added to the list “${targetListName}” (anyone already on it stays as they were).`, `${listedCount} añadidos a la lista «${targetListName}» (quien ya estaba sigue igual).`) }}
      </p>
      <div class="flex flex-wrap gap-2">
        <UiBtn v-if="listedId" variant="primary" data-cy="import-open-list" @click="navigateTo({ path: '/patients', query: { list: listedId, clinic: 'all' } })">
          {{ t('Open the list', 'Abrir la lista') }}
        </UiBtn>
        <UiBtn v-else variant="primary" @click="navigateTo('/patients')">{{ t('View patients', 'Ver pacientes') }}</UiBtn>
        <UiBtn @click="reset">{{ t('Import another file', 'Importar otro archivo') }}</UiBtn>
      </div>
    </div>
  </div>
</template>
