import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { automaticGuardian, canManageFamily, familyAccessDirections, isGuardianAge } from '../../utils/familyAppAccess'

// Who may manage whose app (utils/familyAppAccess.ts): what the desk is
// offered must be what patient_managers_check accepts.
const adult = { id: 'adult', date_of_birth: '1985-04-10' }
const child = { id: 'child', date_of_birth: '2015-04-10' }

describe('family app access', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-15T10:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('only an adult manages; with no date of birth, unless marked a minor', () => {
    expect(canManageFamily(adult)).toBe(true)
    expect(canManageFamily({ id: 'a', date_of_birth: '2009-01-01' })).toBe(false)
    expect(canManageFamily({ id: 'a', date_of_birth: null })).toBe(true)
    expect(canManageFamily({ id: 'a', date_of_birth: null, is_minor: true })).toBe(false)
  })

  it('a guardian needs no consent until the day the child turns 16', () => {
    expect(isGuardianAge({ id: 'c', date_of_birth: '2010-06-16' })).toBe(true)
    expect(isGuardianAge({ id: 'c', date_of_birth: '2010-06-15' })).toBe(false)
    expect(isGuardianAge({ id: 'c', date_of_birth: null, is_minor: true })).toBe(true)
    expect(isGuardianAge({ id: 'c', date_of_birth: null })).toBe(false)
  })

  it('a parent manages a child and never the other way round', () => {
    expect(familyAccessDirections('child', adult, child)).toEqual(['out'])
    expect(familyAccessDirections('parent', child, adult)).toEqual(['in'])
    // The "parent" is a minor: nobody to manage.
    expect(familyAccessDirections('parent', child, { id: 'x', date_of_birth: '2012-01-01' })).toEqual([])
  })

  it('between other relatives either adult manages the other', () => {
    const other = { id: 'other', date_of_birth: '1950-01-01' }
    expect(familyAccessDirections('partner', adult, other)).toEqual(['in', 'out'])
    expect(familyAccessDirections('sibling', adult, child)).toEqual(['out'])
  })

  it('announces the access that linking a child under 16 will give by itself', () => {
    expect(automaticGuardian('child', adult, child)).toEqual({ parent: adult, child })
    expect(automaticGuardian('parent', child, adult)).toEqual({ parent: adult, child })
    expect(automaticGuardian('sibling', adult, child)).toBeNull()
    expect(automaticGuardian('child', adult, { id: 'teen', date_of_birth: '2009-01-01' })).toBeNull()
  })
})
