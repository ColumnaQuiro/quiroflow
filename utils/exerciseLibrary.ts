import { exerciseLanguages, readExerciseTranslations } from './exerciseTranslations'
import { videoEmbedUrl } from './learn'
import { normalizeSearchTerm } from './searchText'

// The clinic's exercise library as its list reads it
// (components/exercises/Library.vue): the row, and what its funnel filters.

export interface LibraryExercise {
  id: string
  name: string
  instructions: string | null
  media_url: string | null
  media_path: string | null
  starter_key: string | null
  region: string | null
  equipment: string | null
  level: string | null
  language: string | null
  translations: unknown
  archived_at: string | null
  /** Patients doing it now, and ever. */
  current: { count: number }[]
  ever: { count: number }[]
  in_programs: { count: number }[]
}

export interface LibraryFilters {
  region: string
  equipment: string
  level: string
  /** '', or the language it is missing. */
  missing: string
  video: '' | 'with' | 'without'
  use: '' | 'now' | 'nobody' | 'never'
  /** In use, or the archive. */
  state: 'active' | 'archived'
}

export const emptyLibraryFilters = (): LibraryFilters => ({ region: '', equipment: '', level: '', missing: '', video: '', use: '', state: 'active' })

export const libraryFilterCount = (f: LibraryFilters): number => [f.region, f.equipment, f.level, f.missing, f.video, f.use].filter(Boolean).length + (f.state === 'archived' ? 1 : 0)

export const exerciseNowCount = (e: Pick<LibraryExercise, 'current'>): number => e.current?.[0]?.count ?? 0
export const exerciseEverCount = (e: Pick<LibraryExercise, 'ever'>): number => e.ever?.[0]?.count ?? 0

/** Something to watch in the app, as useExerciseMedia's exerciseMediaSource decides it: a link to another site is not. */
const hasVideo = (e: LibraryExercise) => !!(e.media_path || e.starter_key || videoEmbedUrl(e.media_url))

/**
 * The exercises the funnel and the search leave. The search is accent-blind,
 * over the name and the instructions in every language: "rotacion" finds
 * "Rotación torácica", "ponte" finds its Portuguese name.
 */
export function filterLibrary(all: LibraryExercise[], f: LibraryFilters, query: string, viewerLanguage: string): LibraryExercise[] {
  const q = normalizeSearchTerm(query.trim())
  return all.filter((e) => {
    if (!!e.archived_at !== (f.state === 'archived')) return false
    if (f.region && e.region !== f.region) return false
    if (f.equipment && e.equipment !== f.equipment) return false
    if (f.level && e.level !== f.level) return false
    if (f.missing && exerciseLanguages(e, viewerLanguage).includes(f.missing)) return false
    if (f.video && hasVideo(e) !== (f.video === 'with')) return false
    if (f.use === 'now' && exerciseNowCount(e) === 0) return false
    if (f.use === 'nobody' && exerciseNowCount(e) > 0) return false
    if (f.use === 'never' && exerciseEverCount(e) > 0) return false
    if (!q) return true
    const words = [e.name, e.instructions ?? '', ...Object.values(readExerciseTranslations(e.translations)).flatMap((tr) => [tr.name, tr.instructions ?? ''])]
    return normalizeSearchTerm(words.join(' ')).includes(q)
  })
}

/** "Plancha (copia)", and "Plancha (copia 2)" once that is taken. */
export function copyName(name: string, taken: string[], word: string): string {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()))
  for (let i = 1; ; i++) {
    const candidate = `${name} (${word}${i > 1 ? ` ${i}` : ''})`
    if (!used.has(candidate.toLowerCase())) return candidate
  }
}

/** What a list to pick an exercise from needs of one. */
export type PickableExercise = Pick<LibraryExercise, 'id' | 'name'> & Partial<Pick<LibraryExercise, 'archived_at' | 'media_path' | 'starter_key' | 'media_url' | 'translations'>>
