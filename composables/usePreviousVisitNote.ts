import { NOTE_SECTIONS, parseVisitNote, type NoteSection } from '../utils/visitNote'
import type { Listings } from '../utils/spinalListings'

// The patient's previous visit, for the grey "last time" line under each
// field of today's note on Mi Día: the last visit before this one with a
// note or a listing, its note split into sections. Read exactly as
// AppointmentsPreviousVisit reads it (which the staff app still shows as a
// card), under the same RLS. Reference only: nothing is copied from it.
export interface PreviousVisitNote {
  startsAt: string
  /** Each section's text; a note written as free text is all under Subjective. */
  sections: Partial<Record<NoteSection, string>>
  listings: Listings | null
}

export function usePreviousVisitNote(appointmentId: () => string) {
  const supabase = useSupabaseClient()
  const previous = ref<PreviousVisitNote | null>(null)
  const loading = ref(true)

  async function load() {
    const id = appointmentId()
    loading.value = true
    previous.value = null
    const { data: me } = await supabase.from('appointments').select('patient_id, starts_at').eq('id', id).maybeSingle()
    const cur = me as { patient_id: string | null; starts_at: string } | null
    if (cur?.patient_id) {
      const { data: before } = await supabase
        .from('appointments')
        .select('id, starts_at')
        .eq('patient_id', cur.patient_id)
        .lt('starts_at', cur.starts_at)
        .neq('status', 'cancelled')
        .is('deleted_at', null)
        .order('starts_at', { ascending: false })
        .limit(20)
      const appts = (before as { id: string; starts_at: string }[] | null) ?? []
      const ids = appts.map((a) => a.id)
      if (ids.length) {
        const [{ data: notes }, { data: lists }] = await Promise.all([
          supabase.from('visit_notes').select('appointment_id, body, created_at').in('appointment_id', ids).order('created_at', { ascending: false }),
          supabase.from('visit_listings').select('appointment_id, listings').in('appointment_id', ids),
        ])
        const noteBy = new Map<string, string>()
        for (const n of (notes as { appointment_id: string; body: string }[] | null) ?? []) if (!noteBy.has(n.appointment_id) && n.body?.trim()) noteBy.set(n.appointment_id, n.body)
        const listBy = new Map(((lists as { appointment_id: string; listings: Listings }[] | null) ?? []).filter((l) => Object.keys(l.listings ?? {}).length).map((l) => [l.appointment_id, l.listings]))
        const hit = appts.find((a) => noteBy.has(a.id) || listBy.has(a.id))
        if (hit && id === appointmentId()) {
          const body = noteBy.get(hit.id) ?? ''
          const parsed = parseVisitNote(body)
          const sections: Partial<Record<NoteSection, string>> = {}
          if (parsed.structured) {
            for (const label of NOTE_SECTIONS) {
              const text = parsed.sections.find((s) => s.label === label)?.text?.trim()
              if (text) sections[label] = text
            }
            if (parsed.preamble) sections.Subjective = [parsed.preamble, sections.Subjective].filter(Boolean).join('\n')
          } else if (body.trim()) {
            sections.Subjective = body.trim()
          }
          previous.value = { startsAt: hit.starts_at, sections, listings: listBy.get(hit.id) ?? null }
        }
      }
    }
    loading.value = false
  }
  watch(appointmentId, () => void load(), { immediate: true })
  return { previous, loading }
}
