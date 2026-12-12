import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { sendPushToPatients } from '~/server/utils/pushNotifications'

// "Enviar al paciente" on a saved Pizarra (components/whiteboard/Launcher.vue):
// shares the file with the patient -- visibility 'custom', which is what puts
// it in their Documentos (usePatientDocuments, through the "patients view own
// custom patient_files" policy) -- keeps the note that goes with it, and tells
// their phone.
//
// The update is made as the staff member, so the patient_files policies decide
// whether they may; the push then goes out on the service role, as for a
// posture comparison (server/api/posture/comparisons.post.ts). A push only
// when the file was not already shared, so editing the note does not buzz
// the patient again.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ fileId?: unknown; note?: unknown }>(event)
  if (typeof body?.fileId !== 'string') throw createError({ statusCode: 400, statusMessage: 'fileId is required' })
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 2000) : ''

  const { supabase, teamMember } = await requireActiveAccount(event)
  const { data: file } = await supabase
    .from('patient_files')
    .select('id, patient_id, storage_path, visibility')
    .eq('id', body.fileId)
    .eq('account_id', teamMember.account_id)
    .maybeSingle()
  if (!file || !file.storage_path || !file.patient_id) throw createError({ statusCode: 404, statusMessage: 'File not found' })
  await requirePatientAccess(event, file.patient_id)

  const { error } = await supabase
    .from('patient_files')
    .update({ visibility: 'custom', patient_note: note || null })
    .eq('id', file.id)
  if (error) throw createError({ statusCode: error.code === '42501' ? 403 : 400, statusMessage: error.message })

  let notified = false
  if ((file as { visibility?: string }).visibility !== 'custom') {
    try {
      const push = await sendPushToPatients(serverSupabaseServiceRole<Database>(event), teamMember.account_id, [file.patient_id], {
        title: 'Tu clínica te ha enviado un dibujo',
        body: note ? note.slice(0, 140) : 'Lo tienes en Documentos, en la app.',
        data: { type: 'patient_document', fileId: file.id },
      })
      notified = push.delivered > 0
    } catch (e) {
      // It is in their Documentos either way; the push is the courtesy.
      console.error('[patient-file-share] push failed', file.id, e)
    }
  }
  return { id: file.id, notified }
})
