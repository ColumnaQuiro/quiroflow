// The filters and columns of Ejercicios › Pacientes
// (components/exercises/Overview.vue, canvas «Ejercicios», 1 Jan 2027).
//
// The form is what the panel binds to: every key present, '' or [] meaning
// "not filtering". exerciseOverviewFilters turns it into the keys
// patients_matching reads (20270101182000_patients_matching_exercise_filters).

export interface ExerciseOverviewForm {
  types: string[]
  practitioner: string
  app: '' | 'yes' | 'no'
  /** How many of the last seven days were ticked: 6-7, 4-5 or fewer. */
  done: '' | 'high' | 'mid' | 'low'
  silentDays: '' | '3' | '7' | '14'
  sinceVisit: '' | 'yes' | 'no'
  program: string
  regions: string[]
  schedule: '' | 'yes' | 'no'
  assignedBy: string
  lastVisitFrom: string
  lastVisitTo: string
  futureAppointment: '' | 'yes' | 'no'
}

/** The group beside the search, plus "without", which lives in the panel. */
export type ExerciseOverviewShow = '' | 'yes' | 'no' | 'low'

export function emptyExerciseOverviewForm(): ExerciseOverviewForm {
  return {
    types: [],
    practitioner: '',
    app: '',
    done: '',
    silentDays: '',
    sinceVisit: '',
    program: '',
    regions: [],
    schedule: '',
    assignedBy: '',
    lastVisitFrom: '',
    lastVisitTo: '',
    futureAppointment: '',
  }
}

const KEYS: Record<Exclude<keyof ExerciseOverviewForm, 'types' | 'regions'>, string> = {
  practitioner: 'practitioner',
  app: 'app',
  done: 'exerciseDone',
  silentDays: 'exerciseSilentDays',
  sinceVisit: 'exerciseSinceVisit',
  program: 'exerciseProgram',
  schedule: 'exerciseSchedule',
  assignedBy: 'exerciseAssignedBy',
  lastVisitFrom: 'lastVisitFrom',
  lastVisitTo: 'lastVisitTo',
  futureAppointment: 'futureAppointment',
}

/** What patients_matching is asked: active patients, and only the keys that filter. */
export function exerciseOverviewFilters(form: ExerciseOverviewForm, q = ''): Record<string, unknown> {
  const out: Record<string, unknown> = { status: 'active' }
  if (q.trim()) out.q = q.trim()
  if (form.types.length) out.types = [...form.types]
  if (form.regions.length) out.exerciseRegions = [...form.regions]
  for (const [key, name] of Object.entries(KEYS) as [keyof typeof KEYS, string][]) {
    if (form[key]) out[name] = form[key]
  }
  return out
}

/** How many filters are on, for the funnel. A date range is one. */
export function exerciseOverviewCount(form: ExerciseOverviewForm): number {
  const singles = (Object.keys(KEYS) as (keyof typeof KEYS)[]).filter((k) => k !== 'lastVisitFrom' && k !== 'lastVisitTo' && form[k]).length
  return form.types.length + form.regions.length + singles + (form.lastVisitFrom || form.lastVisitTo ? 1 : 0)
}

/** The table's optional columns; the patient's own is always there. */
export const EXERCISE_OVERVIEW_COLUMNS = ['type', 'exercises', 'week', 'lastVisit'] as const
export type ExerciseOverviewColumn = (typeof EXERCISE_OVERVIEW_COLUMNS)[number]

export function parseExerciseOverviewColumns(raw: string | null): ExerciseOverviewColumn[] {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (Array.isArray(parsed)) return EXERCISE_OVERVIEW_COLUMNS.filter((k) => parsed.includes(k))
  } catch {
    // Unreadable: the defaults.
  }
  return [...EXERCISE_OVERVIEW_COLUMNS]
}
