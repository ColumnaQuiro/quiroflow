// What both note autosaves agree on: the web's useVisitNoteAutosave and the
// app's useVisitNoteDraft write the same visit_notes rows, and decide when a
// save failed, why, and when to try again the same way. What each one saves
// and when (the app's copy on the device, its add-only mode, which note is
// today's) stays in each.
//
// No `~` imports: the staff app auto-imports this directory too.

/** A save runs this long after the last change. */
export const VISIT_NOTE_DEBOUNCE_MS = 800
/** The first retry after a failed save; each later one waits twice as long. */
export const VISIT_NOTE_FIRST_RETRY_MS = 2000
/** The longest wait between retries. */
export const VISIT_NOTE_MAX_RETRY_MS = 30_000

/** The wait after the next failure, given this one's. */
export function nextVisitNoteRetryMs(ms: number): number {
  return Math.min(ms * 2, VISIT_NOTE_MAX_RETRY_MS)
}

/**
 * Why a save failed: offline, refused (42501, a write RLS forbids; PT423, an
 * account that is read-only while unpaid) -- reported, never retried, as it
 * would be refused again -- or anything else.
 */
export function visitNoteFailureKind(err: unknown, online: boolean = typeof navigator === 'undefined' || navigator.onLine !== false): 'offline' | 'refused' | 'failed' {
  if (!online) return 'offline'
  const code = (err as { code?: string } | null)?.code
  if (code === '42501' || code === 'PT423') return 'refused'
  return 'failed'
}

/**
 * Updates note `id` with `patch` and reads it back as `columns`. A write RLS
 * refuses changes no row rather than raising, so no row is checked: `gone`
 * when the note is not there any more (deleted elsewhere -- the text becomes
 * a new note), otherwise the update was refused. Throws what the update
 * throws.
 */
export async function updateVisitNote<T>(supabase: any, id: string, patch: Record<string, unknown>, columns: string): Promise<{ row: T | null; gone: boolean }> {
  const { data, error } = await supabase.from('visit_notes').update(patch).eq('id', id).select(columns)
  if (error) throw error
  const row = ((data as T[] | null) ?? [])[0] ?? null
  if (row) return { row, gone: false }
  const { data: still } = await supabase.from('visit_notes').select('id').eq('id', id).maybeSingle()
  return { row: null, gone: !still }
}
