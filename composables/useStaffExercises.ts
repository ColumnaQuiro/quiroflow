// Home exercises from the clinic's side (web patient record and the staff
// app): what this patient has been given, how this week has gone, and
// assigning another -- from the clinic's library or new. Plain table reads
// and writes under RLS (staff manage patient_exercises within their patient
// scope; see the home_exercises migration).
import { exerciseInstructionsChanged, type ExerciseInstructions } from '../utils/exerciseInstructions'

export interface ExerciseRow {
  id: string
  name: string
  instructions: string | null
  media_url: string | null
  media_path?: string | null
  /** Copied from QuiroFlow's catalogue: its demonstration video plays (useExerciseCatalog). */
  starter_key?: string | null
  /** The language name and instructions are in; translations holds others (utils/exerciseTranslations.ts). */
  region?: string | null
  language?: string | null
  translations?: unknown
}

export interface AssignedExercise {
  id: string
  sets: number | null
  reps: string | null
  frequency: string | null
  notes: string | null
  /** No fixed sets or reps: the patient builds up as they can. */
  progressive: boolean
  created_at: string
  /** When the clinic last changed its note or dose after giving it (a trigger sets it); the patient's card says "Actualizado". */
  instructions_updated_at?: string | null
  /** Given by the patient's schedule by visit (ExercisesPatientSchedule), not by hand. */
  patient_schedule_id?: string | null
  /** Given by a patient type (usePatientTypes): its name says where it came from. */
  source_type_id?: string | null
  patient_types?: { name: string } | null
  assigned_by?: string | null
  team_members?: { full_name: string } | null
  exercises: ExerciseRow | null
  patient_exercise_logs: { done_on: string }[]
}

/** One that ended, and on how many days it was ticked. */
export type PastExercise = Pick<AssignedExercise, 'id' | 'sets' | 'reps' | 'frequency' | 'progressive' | 'created_at' | 'exercises'> & { ended_at: string; days: number }

export interface NewAssignment {
  exerciseId: string | null
  /** When exerciseId is null: a new exercise, saved to the library too. */
  newExercise?: { name: string; instructions: string | null; media_url: string | null; media_path?: string | null }
  sets: number | null
  reps: string | null
  frequency: string | null
  notes: string | null
  progressive?: boolean
}

export function useStaffExercises(opts: { accountId: () => string | null | undefined; patientId: () => string; teamMemberId: () => string | null | undefined }) {
  const supabase = useSupabaseClient()
  const authedFetch = useAuthedFetch()
  const t = useT()
  const lang = useLang()
  const assigned = ref<AssignedExercise[]>([])
  const library = ref<ExerciseRow[]>([])
  const loading = ref(true)
  const loadError = ref(false)
  const saving = ref(false)
  const error = ref('')

  async function load() {
    loading.value = true
    const weekAgo = clinicDaysAgo(8)
    const [{ data, error: readError }, { data: lib }] = await Promise.all([
      supabase
        .from('patient_exercises')
        .select('id, sets, reps, frequency, notes, progressive, created_at, patient_schedule_id, source_type_id, assigned_by, patient_types!patient_exercises_source_type_id_fkey(name), team_members!patient_exercises_assigned_by_fkey(full_name), exercises(id, name, instructions, media_url, media_path, starter_key), patient_exercise_logs(done_on)')
        .eq('patient_id', opts.patientId())
        .is('ended_at', null)
        .gte('patient_exercise_logs.done_on', weekAgo)
        .order('created_at'),
      supabase.from('exercises').select('id, name, instructions, media_url, media_path, starter_key, region').is('archived_at', null).order('name'),
    ])
    loading.value = false
    loadError.value = !!readError
    if (readError) return
    assigned.value = (data as unknown as AssignedExercise[] | null) ?? []
    library.value = (lib as ExerciseRow[] | null) ?? []
  }

  async function assign(a: NewAssignment): Promise<boolean> {
    const accountId = opts.accountId()
    if (!accountId) return false
    saving.value = true
    error.value = ''
    try {
      let exerciseId = a.exerciseId
      if (!exerciseId && a.newExercise) {
        const { data, error: e } = await supabase
          .from('exercises')
          .insert({ account_id: accountId, name: a.newExercise.name.trim(), instructions: a.newExercise.instructions, media_url: a.newExercise.media_url, media_path: a.newExercise.media_path ?? null, language: lang.preference.value, created_by: opts.teamMemberId() ?? null } as never)
          .select('id')
          .single()
        if (e || !data) throw e ?? new Error('no exercise')
        exerciseId = (data as { id: string }).id
      }
      if (!exerciseId) return false
      const { data: created, error: e } = await supabase.from('patient_exercises').insert({
        account_id: accountId,
        patient_id: opts.patientId(),
        exercise_id: exerciseId,
        sets: a.sets,
        reps: a.reps,
        frequency: a.frequency,
        notes: a.notes,
        progressive: !!a.progressive,
        assigned_by: opts.teamMemberId() ?? null,
      } as never).select('id').single()
      if (e) throw e
      // The patient's push ("Nuevo ejercicio para casa"); never holds this up.
      const createdId = (created as { id: string } | null)?.id
      if (createdId) authedFetch('/api/exercises/notify-assigned', { method: 'POST', body: { patientExerciseId: createdId } }).catch(() => {})
      await load()
      return true
    } catch {
      error.value = t("Couldn't assign it. Try again.", 'No se ha podido asignar. Inténtalo de nuevo.')
      return false
    } finally {
      saving.value = false
    }
  }

  /**
   * Assigns every exercise of a programme, each with the programme's dose, in
   * one insert (all or nothing). One the patient already has is skipped
   * rather than given twice. Returns how many were added and skipped, or null.
   */
  async function assignProgram(items: { exercise_id: string; sets: number | null; reps: string | null; frequency: string | null; notes: string | null; progressive?: boolean }[]): Promise<{ added: number; skipped: number } | null> {
    const accountId = opts.accountId()
    if (!accountId) return null
    const have = new Set(assigned.value.map((a) => a.exercises?.id).filter(Boolean))
    const fresh = items.filter((i, idx) => !have.has(i.exercise_id) && items.findIndex((j) => j.exercise_id === i.exercise_id) === idx)
    const skipped = items.length - fresh.length
    if (!fresh.length) return { added: 0, skipped }
    saving.value = true
    error.value = ''
    try {
      const { data, error: e } = await supabase
        .from('patient_exercises')
        .insert(fresh.map((i) => ({ account_id: accountId, patient_id: opts.patientId(), exercise_id: i.exercise_id, sets: i.sets, reps: i.reps, frequency: i.frequency, notes: i.notes, progressive: !!i.progressive, assigned_by: opts.teamMemberId() ?? null })) as never)
        .select('id')
      if (e) throw e
      // One push for the lot ("Nuevos ejercicios para casa"), not one each.
      const ids = ((data as { id: string }[] | null) ?? []).map((r) => r.id)
      if (ids.length) authedFetch('/api/exercises/notify-assigned', { method: 'POST', body: { patientExerciseIds: ids } }).catch(() => {})
      await load()
      return { added: fresh.length, skipped }
    } catch {
      error.value = t("Couldn't assign it. Try again.", 'No se ha podido asignar. Inténtalo de nuevo.')
      return null
    } finally {
      saving.value = false
    }
  }

  /** Stops an exercise: kept, with its history, but no longer shown to the patient. */
  async function end(id: string) {
    const { error: e } = await supabase.from('patient_exercises').update({ ended_at: new Date().toISOString() } as never).eq('id', id).select('id')
    if (e) {
      error.value = t("Couldn't remove it. Try again.", 'No se ha podido quitar. Inténtalo de nuevo.')
      return
    }
    assigned.value = assigned.value.filter((x) => x.id !== id)
  }

  /** Stops everything they have on. */
  async function endAll(): Promise<boolean> {
    saving.value = true
    error.value = ''
    const ids = assigned.value.map((x) => x.id)
    const { error: e } = await supabase.from('patient_exercises').update({ ended_at: new Date().toISOString() } as never).eq('patient_id', opts.patientId()).in('id', ids)
    saving.value = false
    if (e) {
      error.value = t("Couldn't end them. Try again.", 'No se han podido finalizar. Inténtalo de nuevo.')
      return false
    }
    assigned.value = []
    return true
  }

  /** What they did before: the ones that ended, the latest first. Null if it could not be read. */
  async function loadPast(): Promise<PastExercise[] | null> {
    const { data, error: e } = await supabase
      .from('patient_exercises')
      .select('id, sets, reps, frequency, progressive, created_at, ended_at, exercises(id, name, instructions, media_url, media_path, starter_key), patient_exercise_logs(count)')
      .eq('patient_id', opts.patientId())
      .not('ended_at', 'is', null)
      .order('ended_at', { ascending: false })
      .limit(100)
    if (e) return null
    return ((data ?? []) as unknown as (Omit<PastExercise, 'days'> & { patient_exercise_logs: { count: number }[] })[]).map(({ patient_exercise_logs, ...x }) => ({ ...x, days: patient_exercise_logs[0]?.count ?? 0 }))
  }

  /**
   * Changes the note or the dose of an exercise already given, keeping its
   * ticks (removing and assigning again would lose them: the logs hang off
   * this row). When something did change, the patient gets "Tu fisio ha
   * actualizado las indicaciones". Returns false only on failure.
   */
  async function update(id: string, changes: ExerciseInstructions): Promise<boolean> {
    const before = assigned.value.find((x) => x.id === id)
    if (!before) return false
    const next: ExerciseInstructions = {
      notes: changes.notes?.trim() || null,
      sets: changes.sets,
      reps: changes.reps?.trim() || null,
      frequency: changes.frequency?.trim() || null,
      progressive: !!changes.progressive,
    }
    if (!exerciseInstructionsChanged(before, next)) return true
    saving.value = true
    error.value = ''
    try {
      const { error: e } = await supabase.from('patient_exercises').update(next as never).eq('id', id).select('id')
      if (e) throw e
      Object.assign(before, next)
      // The patient's push; never holds this up. The database stamped the
      // change, which is what the endpoint checks before sending.
      authedFetch('/api/exercises/notify-updated', { method: 'POST', body: { patientExerciseId: id } }).catch(() => {})
      return true
    } catch {
      error.value = t("Couldn't save the changes. Try again.", 'No se han podido guardar los cambios. Inténtalo de nuevo.')
      return false
    } finally {
      saving.value = false
    }
  }

  watch(opts.patientId, (id) => id && load(), { immediate: true })
  // A patient type given or taken on the record's banner (PatientsTypesInline)
  // brings or ends exercises; the list here catches up.
  const bump = useState<number>('patientExercisesBump', () => 0)
  watch(bump, () => opts.patientId() && load())
  return { assigned, library, loading, loadError, saving, error, load, assign, assignProgram, end, endAll, loadPast, update }
}
