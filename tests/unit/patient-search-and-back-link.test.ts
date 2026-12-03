import { describe, it, expect } from 'vitest'
import { distinctPreferredName, searchNameFilter, searchNameWords } from '../../utils/searchText'
import { calendarDayFromQuery, isPatientBackTarget, patientBackTarget } from '../../utils/patientBackLink'

// patients.search_name is unaccent_lower(first + last + preferred name). Every
// patient search box sends what was typed through searchNameFilter, so the
// folding and the word split here are what decide whether "jose" finds José
// and "Pepe García" finds him by his preferred name.
describe('searchNameFilter', () => {
  it('folds accents and case the way the column does', () => {
    expect(searchNameWords('  José  ÁLVAREZ ')).toEqual(['jose', 'alvarez'])
    expect(searchNameFilter('Jose')).toBe('search_name.ilike.%jose%')
    expect(searchNameFilter('José')).toBe('search_name.ilike.%jose%')
  })

  it('needs every word, in any order', () => {
    expect(searchNameFilter('Pepe García')).toBe('and(search_name.ilike.%pepe%,search_name.ilike.%garcia%)')
  })

  it('strips what would break or widen a PostgREST filter', () => {
    expect(searchNameFilter('an%a, (x)')).toBe('and(search_name.ilike.%ana%,search_name.ilike.%x%)')
    expect(searchNameFilter('%,()')).toBe('search_name.ilike.%%')
  })
})

describe('distinctPreferredName', () => {
  it('is shown when it says something the name does not', () => {
    expect(distinctPreferredName('José Antonio', 'Ibáñez', ' Toni ')).toBe('Toni')
  })

  it('is not shown when it is only the name again', () => {
    expect(distinctPreferredName('Adriana', 'Pérez', 'adriana')).toBeNull()
    expect(distinctPreferredName('María José', 'Ruiz', 'Maria')).toBeNull()
    expect(distinctPreferredName('Ana', null, 'Ana Ruiz')).toBe('Ana Ruiz')
    expect(distinctPreferredName('Ana', 'Ruiz', '  ')).toBeNull()
    expect(distinctPreferredName('Ana', 'Ruiz', null)).toBeNull()
  })
})

describe('patientBackTarget', () => {
  it('goes back to the calendar day it was opened from', () => {
    expect(patientBackTarget('/calendar', '2026-12-10')).toBe('/calendar?date=2026-12-10')
    expect(patientBackTarget('/calendar?appointment=abc', '2026-12-10')).toBe('/calendar?date=2026-12-10')
  })

  it('goes back to the calendar without a day when none was noted', () => {
    expect(patientBackTarget('/calendar', null)).toBe('/calendar')
    expect(patientBackTarget('/calendar', 'not-a-day')).toBe('/calendar')
  })

  it('goes back to the patient list with its search kept', () => {
    expect(patientBackTarget('/patients?q=jose', null)).toBe('/patients?q=jose')
    expect(patientBackTarget('/patients', '2026-12-10')).toBe('/patients')
  })

  it('leaves the default for anywhere else', () => {
    expect(patientBackTarget('/inbox', null)).toBeNull()
    expect(patientBackTarget('/patients/123', null)).toBeNull()
    expect(patientBackTarget('//evil.example/calendar', null)).toBeNull()
    expect(patientBackTarget(null, null)).toBeNull()
  })

  it('accepts a remembered target only if it could have produced it', () => {
    expect(isPatientBackTarget('/calendar?date=2026-12-10')).toBe(true)
    expect(isPatientBackTarget('/patients?q=ana')).toBe(true)
    expect(isPatientBackTarget('/settings')).toBe(false)
    expect(isPatientBackTarget(null)).toBe(false)
  })
})

describe('calendarDayFromQuery', () => {
  it('reads a real day as local midnight', () => {
    const d = calendarDayFromQuery('2026-12-10')!
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 11, 10, 0])
  })

  it('refuses anything that is not one', () => {
    expect(calendarDayFromQuery('2026-02-31')).toBeNull()
    expect(calendarDayFromQuery('10/12/2026')).toBeNull()
    expect(calendarDayFromQuery(['2026-12-10'])).toBeNull()
    expect(calendarDayFromQuery(undefined)).toBeNull()
  })
})
