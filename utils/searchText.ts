// Mirrors the DB's unaccent_lower() generated column (patients.search_name,
// 0074_patient_search_accent_insensitive.sql) so a client-typed search term
// matches it -- "jose" needs to become the same normalized form as "José" on
// the DB side before it's used in an .ilike() filter.
export function normalizeSearchTerm(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

// Filter-syntax characters in PostgREST's .or()/.ilike() filter strings --
// stripped rather than escaped, so a stray "%", "_", "," or paren typed into
// a search box can't wildcard-match more broadly than intended or break the
// filter string's shape. Shared by every patient search box that builds a
// PostgREST .or() clause from raw user input (patient list, appointment
// panels, the command palette).
export function sanitizeSearchToken(s: string): string {
  return s.replace(/[%_,()]/g, '')
}

// The words of a typed search, folded the way patients.search_name is.
export function searchNameWords(term: string): string[] {
  return normalizeSearchTerm(term).split(/\s+/).map(sanitizeSearchToken).filter(Boolean)
}

// A PostgREST filter, for .or(), that every typed word appears somewhere in
// patients.search_name -- first name, surnames and preferred name, accents
// folded on both sides. Word by word rather than the whole string, so
// "garcia jose" finds José García and "Pepe García" finds him by his
// preferred name, which comes after the surname in the column. One word is a
// plain ilike; several are and(...) inside the or, which PostgREST reads as
// "all of these". Nothing typable gives a filter that matches every name.
export function searchNameFilter(term: string): string {
  const words = searchNameWords(term)
  if (words.length === 0) return 'search_name.ilike.%%'
  if (words.length === 1) return `search_name.ilike.%${words[0]}%`
  return `and(${words.map((w) => `search_name.ilike.%${w}%`).join(',')})`
}

// The preferred name worth showing beside a patient's name, or null. Half of
// those PracticeHub imports are the first name again ("Adriana" for Adriana
// Pérez); shown beside the name that is only noise. So it is shown when it
// says something the name does not -- "Toni" for José Antonio -- and searched
// either way.
export function distinctPreferredName(firstName: string | null | undefined, lastName: string | null | undefined, preferredName: string | null | undefined): string | null {
  const preferred = preferredName?.trim()
  if (!preferred) return null
  const nameWords = new Set(searchNameWords(`${firstName ?? ''} ${lastName ?? ''}`))
  return searchNameWords(preferred).every((w) => nameWords.has(w)) ? null : preferred
}
