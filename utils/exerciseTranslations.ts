// An exercise in more than one language, and the facets the library filters
// by (the exercise_languages_and_facets migration, canvas
// N2KV4a5iDDypWeriN97jZo).
//
// The row's own name, instructions and media are the exercise in its
// principal `language`; `translations` holds the others. A patient sees the
// one in their language when there is one, and the principal otherwise.
// A translation that has no media of its own shows the principal's.

import { LANGUAGES } from './languages'

export interface ExerciseText {
  name: string
  instructions: string | null
  media_url: string | null
  media_path: string | null
}

export type ExerciseTranslations = Record<string, ExerciseText>

export type ExerciseRegion = 'neck' | 'shoulder' | 'back' | 'hip' | 'leg' | 'breathing' | 'reflexes' | 'sleep'
export type ExerciseEquipment = 'none' | 'mat' | 'band' | 'ball' | 'chair' | 'weights' | 'roller'
export type ExerciseLevel = 'easy' | 'medium' | 'hard'

/** The library's zones: the catalogue's, plus sleep. Same order as the catalogue. */
export const EXERCISE_REGION_OPTIONS: { key: ExerciseRegion; label: [string, string] }[] = [
  { key: 'neck', label: ['Neck', 'Cuello'] },
  { key: 'shoulder', label: ['Shoulder and upper back', 'Hombro y espalda alta'] },
  { key: 'back', label: ['Low back and core', 'Zona lumbar y core'] },
  { key: 'hip', label: ['Hip', 'Cadera'] },
  { key: 'leg', label: ['Knee, ankle and balance', 'Rodilla, tobillo y equilibrio'] },
  { key: 'breathing', label: ['Breathing and relaxation', 'Respiración y relajación'] },
  { key: 'reflexes', label: ['Primitive reflexes', 'Reflejos primitivos'] },
  { key: 'sleep', label: ['Sleep and rest', 'Sueño y descanso'] },
]

export const EXERCISE_EQUIPMENT_OPTIONS: { key: ExerciseEquipment; label: [string, string] }[] = [
  { key: 'none', label: ['No equipment', 'Sin material'] },
  { key: 'mat', label: ['Mat', 'Esterilla'] },
  { key: 'band', label: ['Resistance band', 'Banda elástica'] },
  { key: 'ball', label: ['Ball', 'Pelota'] },
  { key: 'chair', label: ['Chair', 'Silla'] },
  { key: 'weights', label: ['Weights', 'Pesas'] },
  { key: 'roller', label: ['Foam roller', 'Rodillo'] },
]

export const EXERCISE_LEVEL_OPTIONS: { key: ExerciseLevel; label: [string, string] }[] = [
  { key: 'easy', label: ['Easy', 'Fácil'] },
  { key: 'medium', label: ['Medium', 'Medio'] },
  { key: 'hard', label: ['Advanced', 'Avanzado'] },
]

/** The language as the viewer calls it: «inglés» for 'en' in Spanish. */
export function exerciseLanguageIn(code: string, locale: string): string {
  return new Intl.DisplayNames(locale, { type: 'language' }).of(code) ?? exerciseLanguageLabel(code)
}

export function exerciseLanguageLabel(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.label ?? code.toUpperCase()
}

function text(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null
}

/**
 * The translations column as something safe to read: anything that is not a
 * two-letter language holding at least a name is left out.
 */
export function readExerciseTranslations(value: unknown): ExerciseTranslations {
  const out: ExerciseTranslations = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  for (const [code, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-z]{2}$/.test(code) || !raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const name = text(r.name)
    if (!name) continue
    out[code] = { name, instructions: text(r.instructions), media_url: text(r.media_url), media_path: text(r.media_path) }
  }
  return out
}

/** The exercise's languages, principal first, then the rest in LANGUAGES order. */
export function exerciseLanguages(e: { language?: string | null; translations?: unknown }, fallback: string): string[] {
  const principal = e.language || fallback
  const others = Object.keys(readExerciseTranslations(e.translations)).filter((c) => c !== principal)
  const order = (c: string) => {
    const i = LANGUAGES.findIndex((l) => l.code === c)
    return i < 0 ? LANGUAGES.length : i
  }
  return [principal, ...others.sort((a, b) => order(a) - order(b))]
}

/**
 * The exercise as someone reading `lang` sees it: the translation's words,
 * and its media when it has its own, over the principal's. Every other field
 * passes through, so callers keep their own shape.
 */
export function localizeExercise<T extends { name: string; instructions: string | null; media_url: string | null; media_path?: string | null; language?: string | null; translations?: unknown }>(e: T, lang: string): T {
  if (!lang || e.language === lang) return e
  const tr = readExerciseTranslations(e.translations)[lang]
  if (!tr) return e
  const ownMedia = !!(tr.media_url || tr.media_path)
  return {
    ...e,
    name: tr.name,
    instructions: tr.instructions,
    media_url: ownMedia ? tr.media_url : e.media_url,
    media_path: ownMedia ? tr.media_path : e.media_path,
  }
}

/** Every upload an exercise holds, in any language: what to clean up after it. */
export function exerciseMediaPaths(e: { media_path?: string | null; translations?: unknown }): string[] {
  const paths = [e.media_path, ...Object.values(readExerciseTranslations(e.translations)).map((t) => t.media_path)]
  return paths.filter((p): p is string => !!p)
}
