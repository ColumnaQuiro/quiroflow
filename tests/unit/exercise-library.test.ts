import { describe, expect, it } from 'vitest'
import { copyName, emptyLibraryFilters, filterLibrary, libraryFilterCount, type LibraryExercise } from '../../utils/exerciseLibrary'

const row = (over: Partial<LibraryExercise>): LibraryExercise => ({
  id: over.name ?? 'x',
  name: 'Plancha',
  instructions: null,
  media_url: null,
  media_path: null,
  starter_key: null,
  region: null,
  equipment: null,
  level: null,
  language: 'es',
  translations: {},
  archived_at: null,
  current: [{ count: 0 }],
  ever: [{ count: 0 }],
  in_programs: [{ count: 0 }],
  ...over,
})
const rows = [
  row({ name: 'Rotación torácica', region: 'back', current: [{ count: 2 }], ever: [{ count: 3 }], starter_key: 'x' }),
  row({ name: 'Puente de glúteo', translations: { pt: { name: 'Ponte de glúteos' } }, ever: [{ count: 1 }] }),
  row({ name: 'Plancha' }),
  row({ name: 'Zancada', archived_at: '2026-12-01' }),
]
const names = (f: Partial<ReturnType<typeof emptyLibraryFilters>>, q = '') => filterLibrary(rows, { ...emptyLibraryFilters(), ...f }, q, 'es').map((e) => e.name)

describe('filterLibrary', () => {
  it('leaves the archive out unless asked for, and then shows only it', () => {
    expect(names({})).toEqual(['Rotación torácica', 'Puente de glúteo', 'Plancha'])
    expect(names({ state: 'archived' })).toEqual(['Zancada'])
  })
  it('tells nobody now from never assigned', () => {
    expect(names({ use: 'now' })).toEqual(['Rotación torácica'])
    expect(names({ use: 'nobody' })).toEqual(['Puente de glúteo', 'Plancha'])
    expect(names({ use: 'never' })).toEqual(['Plancha'])
  })
  it('finds without accents and in any language', () => {
    expect(names({}, 'rotacion')).toEqual(['Rotación torácica'])
    expect(names({}, 'ponte de')).toEqual(['Puente de glúteo'])
  })
  it('filters by video and by a missing language', () => {
    expect(names({ video: 'with' })).toEqual(['Rotación torácica'])
    expect(names({ missing: 'pt' })).toEqual(['Rotación torácica', 'Plancha'])
  })
  it('counts what is on', () => {
    expect(libraryFilterCount(emptyLibraryFilters())).toBe(0)
    expect(libraryFilterCount({ ...emptyLibraryFilters(), region: 'neck', state: 'archived' })).toBe(2)
  })
})

describe('copyName', () => {
  it('numbers a second copy', () => {
    expect(copyName('Plancha', ['Plancha'], 'copia')).toBe('Plancha (copia)')
    expect(copyName('Plancha', ['plancha (Copia)'], 'copia')).toBe('Plancha (copia 2)')
  })
})
