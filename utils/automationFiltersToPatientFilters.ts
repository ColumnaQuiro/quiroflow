import { filtersInUse, type FilterKey, type Pair } from '~/utils/automationCatalog'
import { normalizeFilters, type PatientFilters } from '~/utils/patientFilters'

// Between an automation's "Pacientes que…" (AutomationFilters: the keys
// FilterEditor writes, read by segmentAudience) and a saved segment's filters
// (PatientFilters, read by patients_matching), for "Guardar como segmento"
// and "Cargar un segmento › Copiar sus condiciones".
//
// The two vocabularies were written for different screens and overlap only
// in part, and where they look alike they do not always mean the same thing:
//
//  - "Última visita hace más de 90 días" rolls forward every day, while the
//    list's lastVisitFrom/To are calendar dates. Saving one as the other
//    would freeze the segment at today's date.
//  - "Etiqueta" in an automation is a substring of any tag
//    ("vip" finds "VIP-2025"); the list's tags are whole tags.
//
// So only what means exactly the same on both sides is converted, and
// everything else is reported back by name rather than approximated: the
// screen says «Esta condición aún no se puede guardar como segmento» and
// the person decides. One evaluator for both (phase 3 of the builder
// redesign) will make most of these convertible; this file is what it
// replaces.
//
// Who may be contacted -- minors, "do not contact", marketing consent -- is
// never part of either: every send applies those itself, so a segment saved
// from an automation carries none of them, and a segment that asks for them
// cannot be copied into one.

/** A saved segment's filters key, as the list's filter chips name it. */
export const PATIENT_FILTER_LABELS: Record<keyof PatientFilters, Pair> = {
  status: ['Status', 'Estado'],
  activity: ['Active or inactive', 'Activo o inactivo'],
  rules: ['Conditions', 'Condiciones'],
  q: ['Search', 'Búsqueda'],
  tags: ['Tags', 'Etiquetas'],
  types: ['Patient type', 'Tipo de paciente'],
  practitioner: ['Usual practitioner', 'Profesional habitual'],
  clinic: ['Location', 'Sede'],
  lastVisitFrom: ['Last visit from', 'Última visita desde'],
  lastVisitTo: ['Last visit until', 'Última visita hasta'],
  futureAppointment: ['Future appointment', 'Cita futura'],
  bono: ['Bono', 'Bono'],
  bonoSessionsMax: ['Bono sessions left', 'Sesiones de bono restantes'],
  balance: ['Balance', 'Saldo'],
  createdFrom: ['Created from', 'Creado desde'],
  createdTo: ['Created until', 'Creado hasta'],
  app: ['Uses the app', 'Usa la app'],
  birthdayThisMonth: ['Birthday this month', 'Cumpleaños este mes'],
  carePlan: ['Care plan', 'Plan de cuidado'],
  missingContact: ['Missing contact details', 'Le faltan datos de contacto'],
  doNotContact: ['Do not contact', 'No contactar'],
  minors: ['Minors', 'Menores'],
  list: ['On a list', 'En una lista'],
  notList: ['Not on a list', 'Fuera de una lista'],
  family: ['Family', 'Familia'],
  familyBono: ['Shares a bono', 'Comparte bono'],
  marketing: ['Marketing consent', 'Consentimiento de marketing'],
}

export interface ToPatientFilters {
  filters: PatientFilters
  /** The automation's filter rows that have no equal in a segment, in the order the editor shows them. */
  unsupported: FilterKey[]
}

export interface ToAutomationFilters {
  filters: Record<string, unknown>
  /** The segment's keys that have no equal among an automation's group filters. */
  unsupported: (keyof PatientFilters)[]
}

const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

/** An automation group's filters as a saved segment's, and what could not go. */
export function automationFiltersToPatientFilters(input: Record<string, unknown> | null | undefined): ToPatientFilters {
  const f = input ?? {}
  const out: Record<string, unknown> = {}
  const unsupported: FilterKey[] = []

  for (const key of filtersInUse(f)) {
    switch (key) {
      case 'has_future_appointment':
        // The same test on both sides: a booked, undeleted visit still ahead.
        if (typeof f.has_future_appointment === 'boolean') out.futureAppointment = f.has_future_appointment ? 'yes' : 'no'
        else unsupported.push(key)
        break
      case 'balance':
        // Both read patient_live_balances: owing from the invoices, credit from the balance.
        if (f.balance === 'debit') out.balance = 'owing'
        else if (f.balance === 'credit') out.balance = 'credit'
        else unsupported.push(key)
        break
      case 'clinics': {
        const ids = Array.isArray(f.clinic_ids) ? f.clinic_ids.filter(isUuid) : []
        // Empty is "any location", which is what the segment says by default below.
        if (ids.length === 1) out.clinic = ids[0]
        else if (ids.length > 1) unsupported.push(key)
        break
      }
      // A row just added and still empty filters nobody out: nothing to save.
      case 'tag_contains':
        if (typeof f.tag_contains === 'string' && f.tag_contains.trim()) unsupported.push(key)
        break
      case 'visit_types':
        if (Array.isArray(f.visit_type_ids) && f.visit_type_ids.length) unsupported.push(key)
        break
      default:
        unsupported.push(key)
    }
  }

  // An automation with no location filter reaches every location. A segment
  // without `clinic` is read for the sidebar's clinic on the Patients page,
  // so it says "all" outright and means the same on both screens.
  if (out.clinic === undefined) out.clinic = 'all'
  return { filters: normalizeFilters(out), unsupported }
}

/** A saved segment's filters as an automation group's, and what could not come. */
export function patientFiltersToAutomationFilters(input: PatientFilters | Record<string, unknown> | null | undefined): ToAutomationFilters {
  const f = normalizeFilters({ ...(input ?? {}) })
  const out: Record<string, unknown> = {}
  const unsupported: (keyof PatientFilters)[] = []

  for (const key of Object.keys(f) as (keyof PatientFilters)[]) {
    switch (key) {
      case 'futureAppointment':
        out.has_future_appointment = f.futureAppointment === 'yes'
        break
      case 'balance':
        out.balance = f.balance === 'owing' ? 'debit' : 'credit'
        break
      case 'clinic':
        // 'all' is what an automation with no location filter already does.
        if (f.clinic && f.clinic !== 'all') out.clinic_ids = [f.clinic]
        break
      default:
        unsupported.push(key)
    }
  }
  return { filters: out, unsupported }
}
