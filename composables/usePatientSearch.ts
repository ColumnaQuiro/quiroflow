import type { Ref } from 'vue'

// A patient search box: what the person types, the patients it finds.
//
// Fourteen screens on the web and four in the app each had their own: a
// watch on the box, a 250 ms wait, a read of patients by search_name
// (searchNameFilter: every typed word somewhere in the accent-folded name),
// and a list. Most did not keep the answer to the newest search -- a slow
// read for "An" landing after the one for "Ana" replaced the right list with
// the wrong one. This keeps only the newest.
//
// It takes the screen's own query ref, so v-model on the box is unchanged,
// and gives back `results` as a plain ref the screen can still clear.
export interface PatientSearchHit {
  id: string
  first_name: string
  last_name: string | null
}

export interface PatientSearchOptions {
  /** Columns to read. Default: id, first_name, last_name. */
  select?: string
  /** How many to show. Default 8. */
  limit?: number
  /** Default first_name; null for the database's order. */
  order?: 'first_name' | 'last_name' | null
  /** Leave out inactive patients. */
  activeOnly?: boolean
  /** Fewer characters than this read nothing. Default 1. */
  minLength?: number
  /** Ids not to offer (the patient being edited, those already chosen). Read when the answer arrives. */
  exclude?: () => Iterable<string | null | undefined>
}

export function usePatientSearch<T extends { id: string } = PatientSearchHit>(query: Ref<string>, options: PatientSearchOptions = {}) {
  const supabase = useSupabaseClient()
  const results = ref<T[]>([]) as Ref<T[]>
  const searching = ref(false)
  const limit = options.limit ?? 8
  let run = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  async function search(term: string, mine: number) {
    const skip = new Set([...(options.exclude?.() ?? [])].filter((id): id is string => !!id))
    let q = supabase.from('patients').select(options.select ?? 'id, first_name, last_name').or(searchNameFilter(term))
    if (options.activeOnly) q = q.eq('status', 'active')
    const order = options.order === undefined ? 'first_name' : options.order
    if (order) q = q.order(order)
    // Read enough that leaving out the excluded still fills the list.
    const { data } = await q.limit(limit + skip.size)
    if (mine !== run) return
    results.value = ((data ?? []) as unknown as T[]).filter((p) => !skip.has(p.id)).slice(0, limit)
    searching.value = false
  }

  watch(query, (value) => {
    clearTimeout(timer)
    const mine = ++run
    const term = (value ?? '').trim()
    if (term.length < (options.minLength ?? 1) || searchNameWords(term).length === 0) {
      results.value = []
      searching.value = false
      return
    }
    searching.value = true
    timer = setTimeout(() => void search(term, mine), 250)
  })

  onScopeDispose(() => clearTimeout(timer))

  return { results, searching }
}
