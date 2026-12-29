import { describe, expect, it } from 'vitest'
import { samePerson } from '../../composables/usePatientDuplicates'

const known = { id: 'p', first_name: 'José', last_name: 'García López', email: 'jose@example.test', date_of_birth: null, phone_search: '34600111222 600111222' }

describe('whether a new patient is already on file', () => {
  it('is the same whole name, accents, capitals and spaces aside', () => {
    expect(samePerson({ firstName: ' jose', lastName: 'GARCIA  lopez' }, known)).toBe(true)
  })
  it('is the same first name with the same phone or email', () => {
    expect(samePerson({ firstName: 'José', lastName: 'García', phone: '+34 600 111 222' }, known)).toBe(true)
    expect(samePerson({ firstName: 'José', lastName: null, email: 'JOSE@example.test' }, known)).toBe(true)
  })
  it('is not a relative sharing the phone and the email', () => {
    expect(samePerson({ firstName: 'Ana', lastName: 'García López', phone: '600111222', email: 'jose@example.test' }, known)).toBe(false)
  })
  it('is not somebody else with the same first name', () => {
    expect(samePerson({ firstName: 'José', lastName: 'Pérez', phone: '600999888' }, known)).toBe(false)
    expect(samePerson({ firstName: 'José', lastName: 'Pérez' }, { ...known, email: null, phone_search: null })).toBe(false)
  })
})
