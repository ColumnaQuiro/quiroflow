import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { notifyExerciseUpdated } from '~/server/utils/exerciseReminders'

// After a practitioner changes the note or the dose of an exercise a patient
// already has (useStaffExercises.update): the patient's "Ejercicio
// actualizado" push. The change itself is a plain update under RLS; this only
// tells the patient. The read below runs as the staff member, so it only
// finds an assignment they could see -- nobody can push to a patient outside
// their account or their patient scope. notifyExerciseUpdated then sends only
// if the database stamped a change to the note or dose in the last few
// minutes, so the endpoint cannot be used to push about an untouched exercise.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ patientExerciseId?: string }>(event)
  const id = body?.patientExerciseId
  if (!id || typeof id !== 'string') throw createError({ statusCode: 400, statusMessage: 'patientExerciseId required' })

  const { supabase } = await requireTeamMember(event)
  const { data } = await supabase.from('patient_exercises').select('id').eq('id', id).maybeSingle()
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Not found' })

  const sent = await notifyExerciseUpdated(serverSupabaseServiceRole<Database>(event), id)
  return { ok: true, sent }
})
