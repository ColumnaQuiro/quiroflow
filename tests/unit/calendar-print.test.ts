import { describe, it, expect } from 'vitest'
import { printDayLines, printDaySheets, printLegend, printPeople, printShortName, printWeekRows, type PrintVisit } from '../../utils/calendarPrint'
import { toDateKey } from '../../utils/localDates'

// The calendar on paper (canvas XtMqJBHB): who gets a sheet, the long gaps
// written into a day, and the week's row per practitioner. The patients are
// invented.

function at(day: number, hh: number, mm = 0): string {
  return new Date(2026, 11, day, hh, mm).toISOString()
}
function visit(over: Partial<PrintVisit> & { id: string; startsAt: string }): PrintVisit {
  return {
    endsAt: new Date(new Date(over.startsAt).getTime() + 15 * 60_000).toISOString(),
    practitionerId: 'tomas',
    practitionerName: 'Tomás Ibarra',
    patientName: 'Lucía Ferrer Llop',
    shortName: 'Lucía Ferrer',
    typeName: 'Ajuste',
    typeColor: '#3b82f6',
    note: null,
    patientNote: null,
    age: null,
    phone: null,
    bono: null,
    owesCents: 0,
    ...over,
  }
}
const members = [
  { id: 'gabriela', full_name: 'Gabriela Costa' },
  { id: 'natalia', full_name: 'Natalia Rey' },
  { id: 'tomas', full_name: 'Tomás Ibarra' },
]

describe('printShortName', () => {
  it('keeps the first surname only', () => {
    expect(printShortName('Lucía', 'Ferrer Llop')).toBe('Lucía Ferrer')
    expect(printShortName('Pablo', null)).toBe('Pablo')
    expect(printShortName(' Ana María ', ' García ')).toBe('Ana María García')
  })
})

describe('printPeople', () => {
  const visits = [visit({ id: '1', startsAt: at(15, 10) }), visit({ id: '2', startsAt: at(15, 11), practitionerId: 'natalia' })]

  it('on the whole clinic, only the people with something booked, in the picker order', () => {
    expect(printPeople(visits, members, null).map((p) => p.id)).toEqual(['natalia', 'tomas'])
  })

  it('on one practitioner, that practitioner, even with nothing booked', () => {
    expect(printPeople([], members, { id: 'gabriela', name: 'Gabriela Costa' })).toEqual([{ id: 'gabriela', name: 'Gabriela Costa' }])
  })

  it('adds the visits with nobody last, and anyone the picker does not list under the name the visit carries', () => {
    const more = [...visits, visit({ id: '3', startsAt: at(15, 12), practitionerId: null }), visit({ id: '4', startsAt: at(15, 9), practitionerId: 'gone', practitionerName: 'Elena Mas' })]
    expect(printPeople(more, members, null)).toEqual([
      { id: 'natalia', name: 'Natalia Rey' },
      { id: 'tomas', name: 'Tomás Ibarra' },
      { id: 'gone', name: 'Elena Mas' },
      { id: null, name: '' },
    ])
  })
})

describe('printDayLines', () => {
  it('sorts by time and writes in a gap of an hour and a half or more', () => {
    const lines = printDayLines([
      visit({ id: 'pm', startsAt: at(15, 16, 30) }),
      visit({ id: 'am1', startsAt: at(15, 10), endsAt: at(15, 11) }),
      visit({ id: 'am2', startsAt: at(15, 10, 30), endsAt: at(15, 12, 30) }),
    ])
    expect(lines.map((l) => (l.kind === 'visit' ? l.visit.id : 'gap'))).toEqual(['am1', 'am2', 'gap', 'pm'])
    const gap = lines[2]
    expect(gap.kind === 'gap' && [gap.from, gap.to]).toEqual([at(15, 12, 30), at(15, 16, 30)])
  })

  it('measures the gap from the latest end so far, not the last visit', () => {
    const lines = printDayLines([
      visit({ id: 'long', startsAt: at(15, 10), endsAt: at(15, 13) }),
      visit({ id: 'short', startsAt: at(15, 10, 15), endsAt: at(15, 10, 30) }),
      visit({ id: 'after', startsAt: at(15, 13, 30) }),
    ])
    expect(lines.some((l) => l.kind === 'gap')).toBe(false)
  })
})

describe('printDaySheets', () => {
  it('one sheet per person, with the morning and the afternoon counted', () => {
    const visits = [
      visit({ id: '1', startsAt: at(15, 10) }),
      visit({ id: '2', startsAt: at(15, 13, 45) }),
      visit({ id: '3', startsAt: at(15, 16) }),
      visit({ id: '4', startsAt: at(15, 10), practitionerId: 'natalia' }),
    ]
    const sheets = printDaySheets(visits, printPeople(visits, members, null))
    expect(sheets.map((s) => [s.person.id, s.count, s.morning, s.afternoon])).toEqual([
      ['natalia', 1, 1, 0],
      ['tomas', 3, 2, 1],
    ])
  })
})

describe('printWeekRows', () => {
  const days = [14, 15, 16].map((d) => new Date(2026, 11, d))

  it('a row per person, a cell per day, visits by time, nothing outside the days shown', () => {
    const visits = [
      visit({ id: 'b', startsAt: at(15, 11) }),
      visit({ id: 'a', startsAt: at(15, 10) }),
      visit({ id: 'sat', startsAt: at(19, 10) }),
      visit({ id: 'n', startsAt: at(14, 9), practitionerId: 'natalia' }),
    ]
    const rows = printWeekRows(visits, printPeople(visits, members, null), days)
    expect(rows.map((r) => [r.person.id, r.count])).toEqual([
      ['natalia', 1],
      ['tomas', 2],
    ])
    const tomas = rows[1]
    expect(tomas.days[toDateKey(days[1])].map((v) => v.id)).toEqual(['a', 'b'])
    expect(tomas.days[toDateKey(days[0])]).toEqual([])
  })
})

describe('printLegend', () => {
  it('each type once, by name, leaving out the ones with no colour', () => {
    const legend = printLegend([
      visit({ id: '1', startsAt: at(15, 10), typeName: 'Refuerzo', typeColor: '#f97316' }),
      visit({ id: '2', startsAt: at(15, 11) }),
      visit({ id: '3', startsAt: at(15, 12) }),
      visit({ id: '4', startsAt: at(15, 13), typeName: 'Sin color', typeColor: null }),
    ])
    expect(legend).toEqual([
      { name: 'Ajuste', color: '#3b82f6' },
      { name: 'Refuerzo', color: '#f97316' },
    ])
  })
})
