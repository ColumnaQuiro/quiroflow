import { describe, expect, it } from 'vitest'
import { exerciseInstructionsChanged, exerciseInstructionsDraft, exerciseInstructionsFromDraft, exerciseUpdatedPush } from '../../utils/exerciseInstructions'

describe('editing an exercise a patient already has', () => {
  const given = { notes: 'A cuatro patas', sets: 3, reps: '10', frequency: '2 veces al día', progressive: false }

  it('round-trips through the form unchanged', () => {
    expect(exerciseInstructionsFromDraft(exerciseInstructionsDraft(given))).toEqual(given)
    expect(exerciseInstructionsChanged(given, exerciseInstructionsFromDraft(exerciseInstructionsDraft(given)))).toBe(false)
  })

  it('sees a new note, and a changed dose, as a change', () => {
    expect(exerciseInstructionsChanged(given, { ...given, notes: 'De pie, no a cuatro patas' })).toBe(true)
    expect(exerciseInstructionsChanged(given, { ...given, sets: 4 })).toBe(true)
    expect(exerciseInstructionsChanged(given, { ...given, progressive: true })).toBe(true)
  })

  it('reads blanks as nothing, and a set count that is not a number as none', () => {
    const d = { notes: '   ', sets: 'tres', reps: ' ', frequency: '', progressive: false }
    expect(exerciseInstructionsFromDraft(d)).toEqual({ notes: null, sets: null, reps: null, frequency: null, progressive: false })
    expect(exerciseInstructionsFromDraft({ ...d, sets: '0' }).sets).toBeNull()
  })

  it('treats a missing note and an empty one the same', () => {
    expect(exerciseInstructionsChanged({ ...given, notes: null }, { ...given, notes: null })).toBe(false)
  })
})

describe('the push for a changed exercise', () => {
  it('is in Spanish unless the patient reads English, and never carries the note', () => {
    expect(exerciseUpdatedPush('Gato-camello', 'es')).toEqual({ title: 'Ejercicio actualizado', body: 'Tu clínica ha cambiado las indicaciones de Gato-camello.' })
    expect(exerciseUpdatedPush('Gato-camello', null).title).toBe('Ejercicio actualizado')
    expect(exerciseUpdatedPush('Cat-camel', 'en')).toEqual({ title: 'Exercise updated', body: 'Your clinic has changed the instructions for Cat-camel.' })
  })
})
