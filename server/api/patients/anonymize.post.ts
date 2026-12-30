import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { leadPhotoFolder } from '~/server/utils/instagramPhoto'
import { patientFileThumbPath } from '~/utils/patientFileStorage'

// Ajustes › Privacidad: anonymise records past their retention period
// (20261017182107_record_retention.sql). The database does the deciding and
// the deleting -- anonymize_patient runs as the caller and refuses anyone
// but an owner, a record still inside its period, or one being kept -- and
// hands back the stored files that belonged to it, which only the service
// role can remove from storage. One patient at a time, so one refusal
// stops nothing else; the answer says which went and which did not.
export default defineEventHandler(async (event) => {
  const body = await readBody<{ patientIds?: string[] }>(event)
  const ids = [...new Set(body?.patientIds ?? [])]
  if (!ids.length || ids.length > 200 || ids.some((id) => typeof id !== 'string')) throw createError({ statusCode: 400, statusMessage: 'patientIds required (1-200)' })
  const { supabase, teamMember } = await requireTeamMember(event)
  const service = serverSupabaseServiceRole<Database>(event)

  const done: string[] = []
  const refused: { id: string; reason: string }[] = []
  for (const id of ids) {
    // The lead they came in as is deleted with the record, and its Instagram
    // photo is named nowhere else: read before, removed after.
    const { data: leads } = await service.from('leads').select('id, photo_storage_path').eq('account_id', teamMember.account_id).eq('patient_id', id).not('photo_storage_path', 'is', null)
    const leadPhotos = (leads ?? []).flatMap((l) => (l.photo_storage_path?.startsWith(leadPhotoFolder(teamMember.account_id, l.id)) ? [l.photo_storage_path] : []))
    const { data, error } = await supabase.rpc('anonymize_patient', { p_patient_id: id })
    if (error) {
      refused.push({ id, reason: error.message })
      continue
    }
    done.push(id)
    const result = (data ?? {}) as { files?: string[]; photo?: string | null }
    try {
      // Each file's thumbnail sits beside it at a path derived from its own;
      // the rows are gone by now, so derived is the only way to know it.
      if (result.files?.length) await service.storage.from('patient-files').remove([...result.files, ...result.files.map(patientFileThumbPath)])
      const photos = [...(result.photo ? [result.photo] : []), ...leadPhotos]
      if (photos.length) await service.storage.from('patient-photos').remove(photos)
    } catch (e) {
      // The record is already anonymised; a file left in storage is unreachable
      // from it (its row is gone) and is logged to be removed by hand.
      console.error('[anonymize] storage cleanup failed', id, e)
    }
  }
  if (!done.length && refused.length) throw createError({ statusCode: 403, statusMessage: refused[0]!.reason })
  return { done, refused }
})
