import { describe, expect, it } from 'vitest'
import { patientGoalItems } from '../../utils/patientGoals'

describe('a patient\'s goals as chips', () => {
  it('splits on the separators people type', () => {
    expect(patientGoalItems('Dormir mejor; Volver a correr, Coger a su hijo\nTrabajar sin dolor')).toEqual([
      'Dormir mejor', 'Volver a correr', 'Coger a su hijo', 'Trabajar sin dolor',
    ])
  })

  // PracticeHub's Flags panel is often written as a list, one item per line.
  it('drops a line\'s bullet rather than showing it in the chip', () => {
    expect(patientGoalItems('- Dormir mejor\n-  Volver a correr\n• Coger a su hijo\n* Trabajar sin dolor\n\n')).toEqual([
      'Dormir mejor', 'Volver a correr', 'Coger a su hijo', 'Trabajar sin dolor',
    ])
  })

  it('keeps a hyphen that is part of the goal', () => {
    expect(patientGoalItems('-5 kg\nauto-cuidado')).toEqual(['-5 kg', 'auto-cuidado'])
  })

  it('is empty for nothing', () => {
    expect(patientGoalItems(null)).toEqual([])
    expect(patientGoalItems(' \n - ')).toEqual([])
  })
})
