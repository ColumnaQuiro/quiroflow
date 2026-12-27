import { describe, expect, it } from 'vitest'
import {
  countPatientFilters,
  emptyFilterForm,
  filtersFromQuery,
  filtersToForm,
  filtersToQuery,
  formToFilters,
  normalizeFilters,
  queryHasFilters,
  sameFilters,
} from '../../utils/patientFilters'

// The patient list's filters (utils/patientFilters.ts): one object for the
// toolbar, the URL, a saved segment and patients_matching.
describe('patient filters', () => {
  it('an untouched toolbar filters nothing, and active is the default status', () => {
    expect(formToFilters(emptyFilterForm())).toEqual({})
    expect(formToFilters({ ...emptyFilterForm(), status: 'any' })).toEqual({ status: 'any' })
  })

  it('round-trips through the URL', () => {
    const filters = normalizeFilters({
      status: 'inactive',
      q: 'ana 612',
      tags: ['vip', 'bono'],
      futureAppointment: 'no',
      bono: 'active',
      bonoSessionsMax: 2,
      balance: 'owing',
      createdFrom: '2026-10-01',
      createdTo: '2026-10-31',
      birthdayThisMonth: true,
      doNotContact: true,
    })
    const query = filtersToQuery(filters)
    expect(query).toMatchObject({ tags: 'bono,vip', bonoSessionsMax: '2', birthdayThisMonth: '1', doNotContact: '1' })
    expect(filtersFromQuery(query)).toEqual(filters)
    expect(formToFilters(filtersToForm(filters))).toEqual(filters)
  })

  it('drops what the database could not read', () => {
    expect(
      filtersFromQuery({
        practitioner: 'not-a-uuid',
        lastVisitFrom: '1 Oct',
        bono: 'maybe',
        app: ['yes', 'no'],
        clinic: 'all',
      }),
    ).toEqual({ app: 'yes', clinic: 'all' })
  })

  it('keeps a session cap only with a live bono', () => {
    expect(normalizeFilters({ bono: 'none', bonoSessionsMax: '2' })).toEqual({ bono: 'none' })
    expect(normalizeFilters({ bono: 'active', bonoSessionsMax: '-1' })).toEqual({ bono: 'active' })
    expect(normalizeFilters({ bono: 'active', bonoSessionsMax: '0' })).toEqual({ bono: 'active', bonoSessionsMax: 0 })
  })

  it('compares regardless of key and tag order', () => {
    expect(sameFilters({ tags: ['b', 'a'], balance: 'owing' }, { balance: 'owing', tags: ['a', 'b'] })).toBe(true)
    expect(sameFilters({ balance: 'owing' }, { balance: 'credit' })).toBe(false)
  })

  it('a bare segment link names no filters', () => {
    expect(queryHasFilters({ segment: 'abc' })).toBe(false)
    expect(queryHasFilters({ segment: 'abc', minors: '1' })).toBe(true)
  })

  // Conditions saved from an automation (filters.rules): kept through the
  // form and the URL, so opening the segment, reloading or sharing the link
  // shows the same patients; dropped when they ask for nothing.
  it('keeps a segment\'s conditions through the form and the URL', () => {
    const rules = { all: [{ field: 'tags', op: 'contains', value: 'vip' }], never: [{ field: 'tags', op: 'contains', value: 'baja' }] }
    const f = normalizeFilters({ clinic: 'all', rules })
    expect(f.rules?.all).toEqual(rules.all)
    expect(f.rules?.never).toEqual(rules.never)
    const query = filtersToQuery(f)
    expect(typeof query.rules).toBe('string')
    expect(sameFilters(filtersFromQuery(query), f)).toBe(true)
    expect(sameFilters(formToFilters(filtersToForm(f)), f)).toBe(true)
    expect(queryHasFilters({ rules: query.rules })).toBe(true)
  })

  it('drops conditions that are empty or do not parse', () => {
    expect(normalizeFilters({ rules: { all: [] } }).rules).toBeUndefined()
    expect(normalizeFilters({ rules: '{not json' }).rules).toBeUndefined()
    expect(emptyFilterForm().rules).toBeNull()
  })

  it('counts what is on for the button, leaving out what the list already shows', () => {
    expect(countPatientFilters({})).toBe(0)
    expect(countPatientFilters({ q: 'ana', status: 'inactive', clinic: 'all' })).toBe(0)
    expect(countPatientFilters({ tags: ['vip', 'new'], practitioner: '3f0c8a52-6d0e-4b7f-9a43-0d6a3a1b2c3d' })).toBe(3)
    // A range is one filter, and so is a bono with a number of sessions.
    expect(countPatientFilters({ lastVisitFrom: '2026-01-01', lastVisitTo: '2026-02-01', bono: 'active', bonoSessionsMax: 2 })).toBe(2)
  })
})
