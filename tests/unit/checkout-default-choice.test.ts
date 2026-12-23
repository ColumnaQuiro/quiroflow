import { describe, it, expect } from 'vitest'
import { checkoutDefaultChoice } from '../../utils/bonoOrder'

// What the visit checkout opens selected. A patient with two bonos (their own
// and a family one shared with them) must not have one picked for them: the
// front desk decides which pays for the visit.
describe('checkoutDefaultChoice', () => {
  it('opens on money when the patient holds no bono', () => {
    expect(checkoutDefaultChoice([], false)).toBe('money')
  })

  it('opens on the bono when the patient holds exactly one', () => {
    expect(checkoutDefaultChoice([{ id: 'own' }], false)).toBe('own')
  })

  it('opens on nothing when the patient holds two or more', () => {
    expect(checkoutDefaultChoice([{ id: 'own' }, { id: 'shared' }], false)).toBe('')
    expect(checkoutDefaultChoice([{ id: 'a' }, { id: 'b' }, { id: 'c' }], false)).toBe('')
  })

  // A review at 0 €: a preselected bono spent a paid session on a free visit.
  it('never opens on a bono when the visit costs nothing', () => {
    expect(checkoutDefaultChoice([], true)).toBe('money')
    expect(checkoutDefaultChoice([{ id: 'own' }], true)).toBe('money')
    expect(checkoutDefaultChoice([{ id: 'own' }, { id: 'shared' }], true)).toBe('money')
  })
})
