import { describe, expect, it } from 'vitest'
import { exerciseLanguages, exerciseMediaPaths, localizeExercise, readExerciseTranslations } from '../../utils/exerciseTranslations'
import { cleanExerciseTranslation, exerciseTranslateUserMessage } from '../../utils/exerciseTranslate'

const bridge = {
  id: 'x',
  name: 'Puente de glúteos',
  instructions: 'Sube la cadera.',
  media_url: null as string | null,
  media_path: 'acc/es.mp4' as string | null,
  starter_key: null,
  language: 'es',
  translations: {
    pt: { name: 'Ponte de glúteos', instructions: 'Eleve o quadril.', media_url: null, media_path: null },
    en: { name: 'Glute bridge', instructions: null, media_url: null, media_path: 'acc/en.mp4' },
  } as unknown,
}

describe('readExerciseTranslations', () => {
  it('keeps two-letter languages with a name, and drops the rest', () => {
    const read = readExerciseTranslations({ pt: { name: 'Ponte' }, xx1: { name: 'no' }, de: { instructions: 'no name' }, fr: 'text' })
    expect(Object.keys(read)).toEqual(['pt'])
    expect(read.pt).toEqual({ name: 'Ponte', instructions: null, media_url: null, media_path: null })
  })
  it('reads anything that is not an object as none', () => {
    expect(readExerciseTranslations(null)).toEqual({})
    expect(readExerciseTranslations([{ name: 'x' }])).toEqual({})
  })
})

describe('exerciseLanguages', () => {
  it('puts the principal first and the rest in the usual order', () => {
    expect(exerciseLanguages(bridge, 'en')).toEqual(['es', 'en', 'pt'])
  })
  it('takes the fallback for a row with no language', () => {
    expect(exerciseLanguages({ language: null, translations: {} }, 'en')).toEqual(['en'])
  })
})

describe('localizeExercise', () => {
  it('shows the translation, with the principal video when it has none of its own', () => {
    const pt = localizeExercise(bridge, 'pt')
    expect(pt.name).toBe('Ponte de glúteos')
    expect(pt.instructions).toBe('Eleve o quadril.')
    expect(pt.media_path).toBe('acc/es.mp4')
    expect(pt.id).toBe('x')
  })
  it('uses a translation’s own video over the principal’s', () => {
    const en = localizeExercise(bridge, 'en')
    expect(en.media_path).toBe('acc/en.mp4')
    expect(en.instructions).toBeNull()
  })
  it('leaves it as written for its own language or one it lacks', () => {
    expect(localizeExercise(bridge, 'es')).toBe(bridge)
    expect(localizeExercise(bridge, 'de')).toBe(bridge)
  })
})

describe('exerciseMediaPaths', () => {
  it('lists every upload in every language', () => {
    expect(exerciseMediaPaths(bridge)).toEqual(['acc/es.mp4', 'acc/en.mp4'])
  })
})

describe('exercise translation', () => {
  it('names both languages to the model', () => {
    const msg = exerciseTranslateUserMessage({ name: 'Puente', instructions: '', from: 'es', to: 'pt' })
    expect(msg).toContain('From: Español (es)')
    expect(msg).toContain('Into: Português (pt)')
    expect(msg).toContain('(none)')
  })
  it('accepts an answer with a name and nothing else', () => {
    expect(cleanExerciseTranslation({ name: ' Ponte ', instructions: ' Eleve. ' })).toEqual({ name: 'Ponte', instructions: 'Eleve.' })
    expect(cleanExerciseTranslation({ name: '', instructions: 'x' })).toBeNull()
    expect(cleanExerciseTranslation('Ponte')).toBeNull()
  })
})
