// The days a patient did something for themselves at home -- a home exercise
// ticked (patient_exercise_logs) or a habit ticked (habit_checkins) -- read
// once for the staff record (components/exercises/CareConsistency.vue) and
// the patient app's Cuidarme (mobile/composables/useCareProgress.ts), which
// count them with utils/careStreak. Kept apart from careStreak, which is pure.
//
// Read under whoever is signed in: staff see the clinic's patients, a patient
// their own (and the family they can see clinically).
//
// No `~` imports: the staff app auto-imports this directory too.
import { addDaysToDate } from './clinicClock'
import { dayOf, type Day } from './careStreak'

export interface HabitTick {
  habit: string
  doneAt: string
  day: Day
}

/** A year and a bit: enough for "un año cuidándote" and any streak worth showing. */
export const CARE_ACTIVITY_DAYS = 400

/** The patient's active days since `CARE_ACTIVITY_DAYS` ago, and the habit ticks among them. */
export async function readCareActivity(supabase: any, patientId: string, now: Date = new Date()): Promise<{ days: Set<Day>; habitTicks: HabitTick[] }> {
  const since = addDaysToDate(dayOf(now), -CARE_ACTIVITY_DAYS)
  const [ex, hb] = await Promise.all([
    supabase.from('patient_exercise_logs').select('done_on, patient_exercises!inner(patient_id)').eq('patient_exercises.patient_id', patientId).gte('done_on', since),
    supabase.from('habit_checkins').select('habit, done_at').eq('patient_id', patientId).gte('done_at', `${since}T00:00:00Z`),
  ])
  const days = new Set<Day>()
  for (const r of (ex.data ?? []) as { done_on: string }[]) days.add(r.done_on)
  const habitTicks = ((hb.data ?? []) as { habit: string; done_at: string }[]).map((r) => ({ habit: r.habit, doneAt: r.done_at, day: dayOf(new Date(r.done_at)) }))
  for (const tick of habitTicks) days.add(tick.day)
  return { days, habitTicks }
}
