// The faces in the Inbox, web and app alike: the photo in the patient's file
// and, for someone without one, the copy of their Instagram photo kept on the
// lead they came in as (server/utils/instagramPhoto.ts). WhatsApp gives no
// photo, so there a new contact keeps their initials.
//
// Read beside the list rather than in it: the paths are only needed for the
// rows on screen, and a list whose photos fail to load is still the list.
//
// A plain module (no Nuxt auto-imports): the app imports it by path.
import { ref, watch } from 'vue'

export interface InboxPhotoPerson {
  patientId: string | null
  externalContactId?: string | null
  channel: string
}

const CHUNK = 100

const patientKey = (id: string) => `patient:${id}`
const instagramKey = (id: string) => `instagram:${id}`

function keyOfPerson(p: InboxPhotoPerson): string | null {
  if (p.patientId) return patientKey(p.patientId)
  return p.channel === 'instagram' && p.externalContactId ? instagramKey(p.externalContactId) : null
}

/** The photo of each person asked for, by key; the patient's own before Instagram's. */
export async function fetchInboxPhotos(supabase: any, keys: string[]): Promise<Record<string, string>> {
  const idsOf = (prefix: string) => keys.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))
  const inChunks = async (ids: string[], read: (chunk: string[]) => any): Promise<any[]> => {
    const chunks: string[][] = []
    for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK))
    const answers = await Promise.all(chunks.map(read))
    for (const a of answers) if (a.error) throw a.error
    return answers.flatMap((a) => a.data ?? [])
  }
  const patientIds = idsOf('patient:')
  const [patients, theirLeads, leads] = await Promise.all([
    inChunks(patientIds, (ids) => supabase.from('patients').select('id, photo_storage_path').in('id', ids).not('photo_storage_path', 'is', null)),
    inChunks(patientIds, (ids) => supabase.from('leads').select('patient_id, photo_storage_path').in('patient_id', ids).not('photo_storage_path', 'is', null).is('deleted_at', null)),
    inChunks(idsOf('instagram:'), (ids) => supabase.from('leads').select('external_id, photo_storage_path').eq('external_source', 'instagram').in('external_id', ids).not('photo_storage_path', 'is', null).is('deleted_at', null)),
  ])
  const found: Record<string, string> = {}
  for (const l of leads) found[instagramKey(l.external_id)] = l.photo_storage_path
  for (const l of theirLeads) found[patientKey(l.patient_id)] = l.photo_storage_path
  // An empty path is no photo.
  for (const p of patients) if (p.photo_storage_path) found[patientKey(p.id)] = p.photo_storage_path
  return found
}

/** `photoOf` answers for whoever `people` lists; each person is asked for once. */
export function useInboxPhotos(supabase: any, people: () => InboxPhotoPerson[]) {
  const photos = ref<Record<string, string>>({})
  const asked = new Set<string>()

  watch(
    () => [...new Set(people().map(keyOfPerson).filter((k): k is string => !!k))].sort().join(' '),
    async (joined) => {
      const missing = joined.split(' ').filter((k) => k && !asked.has(k))
      if (!missing.length) return
      for (const k of missing) asked.add(k)
      try {
        const found = await fetchInboxPhotos(supabase, missing)
        photos.value = { ...photos.value, ...found }
      } catch {
        // Initials until the list next changes, when they are asked for again.
        for (const k of missing) asked.delete(k)
      }
    },
    { immediate: true },
  )

  function photoOf(p: InboxPhotoPerson): string | null {
    const key = keyOfPerson(p)
    return key ? (photos.value[key] ?? null) : null
  }
  return { photoOf }
}
