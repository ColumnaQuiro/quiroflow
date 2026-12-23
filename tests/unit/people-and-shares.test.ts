import { describe, it, expect } from 'vitest'
import { fullNameOf, nameInitials } from '../../utils/people'
import { formatEur, formatPercent, percentDone } from '../../utils/billing'

describe('A person\'s name from a row', () => {
  it('joins first name and surname, and leaves out what is missing', () => {
    expect(fullNameOf({ first_name: 'Ana', last_name: 'García López' })).toBe('Ana García López')
    expect(fullNameOf({ first_name: 'Ana', last_name: null })).toBe('Ana')
    expect(fullNameOf({ first_name: ' Ana ', last_name: '' })).toBe('Ana')
    expect(fullNameOf(null)).toBe('')
  })
})

describe('Initials', () => {
  it('takes the first name and the surname from a row', () => {
    expect(nameInitials({ first_name: 'Ana María', last_name: 'García' })).toBe('AG')
    expect(nameInitials({ first_name: 'ana', last_name: null })).toBe('A')
    expect(nameInitials({ first_name: 'Íñigo', last_name: 'Ñúñez' })).toBe('ÍÑ')
  })

  it('takes the first two words of a name given whole', () => {
    expect(nameInitials('Ana María García')).toBe('AM')
    expect(nameInitials('  ')).toBe('')
    expect(nameInitials(undefined)).toBe('')
  })
})

describe('Shares and whole euros', () => {
  it('rounds a share to a whole percentage', () => {
    expect(formatPercent(42.4)).toBe('42%')
    expect(formatPercent(1, 3)).toBe('33%')
    expect(formatPercent(0.425, 1)).toBe('43%')
  })

  it('shows a dash when there is nothing to take a share of', () => {
    expect(formatPercent(null)).toBe('—')
    expect(formatPercent(3, 0)).toBe('—')
    expect(formatPercent(Number.NaN)).toBe('—')
  })

  it('rounds euros to the euro when asked', () => {
    expect(formatEur(127_449, { whole: true }).replace(/\s/g, ' ')).toBe('1274 €')
    expect(formatEur(127_450, { whole: true }).replace(/\s/g, ' ')).toBe('1275 €')
    expect(formatEur(127_449).replace(/\s/g, ' ')).toBe('1274,49 €')
  })
})

describe('How far along something is', () => {
  it('is a whole number from 0 to 100, and 0 with nothing to do', () => {
    expect(percentDone(1, 3)).toBe(33)
    expect(percentDone(3, 3)).toBe(100)
    expect(percentDone(5, 3)).toBe(100)
    expect(percentDone(0, 0)).toBe(0)
  })
})
