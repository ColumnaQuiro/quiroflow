// Any signed-in staff member can generate one of these -- it's a low-stakes
// convenience action ("let me use my phone's camera instead"), not a
// sensitive operation that needs a specific permission gate. It ends in a
// write, so a read-only account is refused here, with the 423 that explains it.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ patientId: string }>(event)
  if (!body?.patientId) {
    throw createError({ statusCode: 400, statusMessage: 'patientId is required' })
  }

  const { supabase, teamMember } = await requireActiveAccount(event)

  // The token opens that patient's upload page to whoever holds it, and the
  // insert below runs as the service role: the patient has to be this clinic's.
  const { data: patient, error: patientError } = await supabase
    .from('patients')
    .select('id')
    .eq('id', body.patientId)
    .eq('account_id', teamMember.account_id)
    .maybeSingle()
  if (patientError) throw createError({ statusCode: 500, statusMessage: patientError.message })
  if (!patient) throw createError({ statusCode: 404, statusMessage: 'Patient not found' })

  const { data, error } = await supabase
    .from('photo_upload_tokens')
    .insert({ account_id: teamMember.account_id, patient_id: body.patientId })
    .select('token')
    .single()
  if (error || !data) {
    throw createError({ statusCode: 500, statusMessage: error?.message ?? 'Failed to create token' })
  }

  return { token: data.token }
})
