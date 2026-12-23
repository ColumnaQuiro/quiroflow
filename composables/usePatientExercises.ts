// Home exercises from the patient's side (app and portal): the ones their
// clinic gave them and still has on, with the last week of ticks, and "Hecho
// hoy" -- set_my_exercise_done, the only write a patient makes here.
//
// Each exercise is shown in the language the patient reads the app in, when
// the clinic has written it in that one (utils/exerciseTranslations.ts), and
// in the clinic's own words otherwise.
import { deviceDay } from '../utils/exerciseWeek'
import { localizeExercise } from '../utils/exerciseTranslations'
import type { AssignedExercise } from './useStaffExercises'

export function usePatientExercises(patientId: () => string) {
  const supabase = useSupabaseClient()
  const t = useT()
  const { preference } = useLang()
  const items = ref<AssignedExercise[]>([])
  const loading = ref(true)
  const loadError = ref(false)
  const busyId = ref<string | null>(null)
  const error = ref('')

  async function load() {
    const id = patientId()
    if (!id) return
    loading.value = true
    const weekAgo = clinicDaysAgo(8)
    const { data, error: readError } = await supabase
      .from('patient_exercises')
      .select('id, sets, reps, frequency, notes, progressive, created_at, instructions_updated_at, exercises(id, name, instructions, media_url, media_path, starter_key, language, translations), patient_exercise_logs(done_on)')
      .eq('patient_id', id)
      .is('ended_at', null)
      .gte('patient_exercise_logs.done_on', weekAgo)
      .order('created_at')
    loading.value = false
    loadError.value = !!readError
    if (readError) return
    const lang = preference.value
    items.value = ((data as unknown as AssignedExercise[] | null) ?? []).map((pe) => (pe.exercises ? { ...pe, exercises: localizeExercise(pe.exercises, lang) } : pe))
  }

  function doneToday(pe: AssignedExercise) {
    const today = deviceDay(new Date())
    return pe.patient_exercise_logs.some((l) => l.done_on === today)
  }

  async function toggleToday(pe: AssignedExercise) {
    const today = deviceDay(new Date())
    const done = !doneToday(pe)
    const before = pe.patient_exercise_logs
    busyId.value = pe.id
    error.value = ''
    // Ticked at once, and taken back if it could not be saved: on a phone the
    // answer can take a second, and a tap that does nothing gets tapped again.
    pe.patient_exercise_logs = done ? [...before, { done_on: today }] : before.filter((l) => l.done_on !== today)
    const { data, error: e } = await supabase.rpc('set_my_exercise_done' as never, { p_patient_exercise_id: pe.id, p_done_on: today, p_done: done } as never)
    busyId.value = null
    if (e || data !== true) {
      pe.patient_exercise_logs = before
      error.value = t("Couldn't save it. Try again.", 'No se ha podido guardar. Inténtalo de nuevo.')
    }
  }

  watch(patientId, (id) => id && load(), { immediate: true })
  // Switching the app's language shows them in the new one.
  watch(preference, () => patientId() && load())
  return { items, loading, loadError, busyId, error, load, doneToday, toggleToday }
}
