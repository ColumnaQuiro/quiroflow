import type { NotePhrase, PhraseSection } from '../utils/notePhrases'

// The clinic's quick text (note_phrases), read once per account and shared by
// every note on the page: My Day's note, Calendar › Notes and the app's visit
// screen each show it. Settings › Quick text calls invalidateNotePhrases()
// after a change, so the next note reads the new set.

const phrases = ref<NotePhrase[]>([])
// A ref, not a plain variable: the computed below reads it first, and a
// plain one would leave that computed blind to the load finishing.
const loadedFor = ref<string | null>(null)
let loadedAt = 0
let pending: Promise<void> | null = null
const MAX_AGE_MS = 5 * 60 * 1000

export function invalidateNotePhrases() {
  loadedAt = 0
}

export function useNotePhrases(accountId: () => string | null | undefined) {
  const supabase = useSupabaseClient()

  async function load(force = false) {
    const id = accountId()
    if (!id) return
    if (!force && loadedFor.value === id && Date.now() - loadedAt < MAX_AGE_MS) return
    if (pending) return pending
    pending = (async () => {
      const { data, error } = await supabase.from('note_phrases').select('id, name, body, section, appointment_type_ids').eq('account_id', id).order('name')
      // A failed read keeps what was there: quick text is a convenience, and an
      // empty bar is better than an error over the note.
      if (!error) {
        phrases.value = ((data ?? []) as { id: string; name: string; body: string; section: string | null; appointment_type_ids: string[] | null }[]).map((p) => ({
          ...p,
          section: (p.section as PhraseSection | null) ?? null,
          appointment_type_ids: p.appointment_type_ids ?? [],
        }))
        loadedFor.value = id
        loadedAt = Date.now()
      }
    })().finally(() => {
      pending = null
    })
    return pending
  }

  watch(accountId, () => void load(), { immediate: true })
  return { phrases: computed(() => (loadedFor.value === accountId() ? phrases.value : [])), reload: () => load(true) }
}
