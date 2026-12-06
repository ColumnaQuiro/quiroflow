import { describe, expect, it } from 'vitest'
import { birthdayInYear, isBirthdayOn } from '../../utils/birthday'
import { birthdayPeriodSpan, birthdaysInSpan, isMonthDay } from '../../utils/birthdayReport'

const MADRID = 'Europe/Madrid'
// Sunday 6 December 2026, midday in Madrid.
const sunday = new Date('2026-12-06T11:00:00Z')

describe('birthdayInYear', () => {
  it('is the month and day in the year asked for', () => {
    expect(birthdayInYear('1990-12-09', 2026)).toBe('2026-12-09')
    expect(birthdayInYear('1990-01-03T00:00:00', 2027)).toBe('2027-01-03')
  })

  it('puts 29 February on the 28th in a year without one', () => {
    expect(birthdayInYear('1992-02-29', 2027)).toBe('2027-02-28')
    expect(birthdayInYear('1992-02-29', 2028)).toBe('2028-02-29')
    expect(birthdayInYear('1992-02-29', 2100)).toBe('2100-02-28')
    expect(birthdayInYear('1992-02-29', 2000)).toBe('2000-02-29')
  })

  it('has no birthday for a missing or malformed date', () => {
    expect(birthdayInYear(null, 2026)).toBeNull()
    expect(birthdayInYear('', 2026)).toBeNull()
    expect(birthdayInYear('1990-13-01', 2026)).toBeNull()
  })

  it('agrees with the calendar cake', () => {
    for (const dob of ['1992-02-29', '1985-02-28', '1970-03-01', '2001-12-31']) {
      for (const year of [2026, 2027, 2028]) {
        const date = birthdayInYear(dob, year)!
        expect(isBirthdayOn(dob, date)).toBe(true)
      }
    }
  })
})

describe('birthdayPeriodSpan', () => {
  it('reads today at the clinic, not in UTC', () => {
    // 23:30 UTC on 31 Dec is already New Year's Day in Madrid.
    const late = new Date('2026-12-31T23:30:00Z')
    expect(birthdayPeriodSpan('today', { now: late, timeZone: MADRID })).toEqual({ from: '2027-01-01', to: '2027-01-01' })
    expect(birthdayPeriodSpan('today', { now: late, timeZone: 'UTC' })).toEqual({ from: '2026-12-31', to: '2026-12-31' })
    // And a clinic west of UTC is still on the day before.
    expect(birthdayPeriodSpan('today', { now: new Date('2027-01-01T02:00:00Z'), timeZone: 'America/Mexico_City' })).toEqual({ from: '2026-12-31', to: '2026-12-31' })
  })

  it('runs a week from Monday to Sunday', () => {
    expect(birthdayPeriodSpan('week', { now: sunday, timeZone: MADRID })).toEqual({ from: '2026-11-30', to: '2026-12-06' })
    // Wednesday 30 Dec: the week runs into the next year.
    expect(birthdayPeriodSpan('week', { now: new Date('2026-12-30T10:00:00Z'), timeZone: MADRID })).toEqual({ from: '2026-12-28', to: '2027-01-03' })
  })

  it('covers this month and the next, across the new year', () => {
    expect(birthdayPeriodSpan('month', { now: sunday, timeZone: MADRID })).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(birthdayPeriodSpan('next_month', { now: sunday, timeZone: MADRID })).toEqual({ from: '2027-01-01', to: '2027-01-31' })
    expect(birthdayPeriodSpan('month', { now: new Date('2028-02-10T10:00:00Z'), timeZone: MADRID })).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })

  it('takes a custom month-day range the next time it comes round', () => {
    const opts = (from: string, to: string, now = sunday) => ({ now, timeZone: MADRID, custom: { from, to } })
    // Still to come this year.
    expect(birthdayPeriodSpan('custom', opts('12-20', '12-31'))).toEqual({ from: '2026-12-20', to: '2026-12-31' })
    // Already past this year: next year's.
    expect(birthdayPeriodSpan('custom', opts('03-01', '03-31'))).toEqual({ from: '2027-03-01', to: '2027-03-31' })
    // From December into January.
    expect(birthdayPeriodSpan('custom', opts('12-20', '01-10'))).toEqual({ from: '2026-12-20', to: '2027-01-10' })
    // Under way on 5 January: the one that started last December.
    expect(birthdayPeriodSpan('custom', opts('12-20', '01-10', new Date('2027-01-05T10:00:00Z')))).toEqual({ from: '2026-12-20', to: '2027-01-10' })
    // 29 February as an end in a year without one.
    expect(birthdayPeriodSpan('custom', opts('02-01', '02-29'))).toEqual({ from: '2027-02-01', to: '2027-02-28' })
  })

  it('knows a month-day', () => {
    expect(isMonthDay('02-29')).toBe(true)
    expect(isMonthDay('02-30')).toBe(false)
    expect(isMonthDay('04-31')).toBe(false)
    expect(isMonthDay('2026-01-01')).toBe(false)
  })
})

describe('birthdaysInSpan', () => {
  const p = (id: string, dob: string | null) => ({ id, date_of_birth: dob })

  it('lists who has a birthday in the span, by date, with the age they turn', () => {
    const span = birthdayPeriodSpan('week', { now: sunday, timeZone: MADRID })
    const hits = birthdaysInSpan([p('a', '1980-12-06'), p('b', '1990-12-01'), p('c', '1990-12-07'), p('d', null)], span)
    expect(hits.map((h) => [h.patient.id, h.date, h.turns])).toEqual([
      ['b', '2026-12-01', 36],
      ['a', '2026-12-06', 46],
    ])
  })

  it('wraps from December to January and counts the age in the new year', () => {
    const span = { from: '2026-12-28', to: '2027-01-03' }
    const hits = birthdaysInSpan([p('jan', '2000-01-02'), p('dec', '2000-12-30'), p('feb', '2000-02-01')], span)
    expect(hits.map((h) => [h.patient.id, h.date, h.turns])).toEqual([
      ['dec', '2026-12-30', 26],
      ['jan', '2027-01-02', 27],
    ])
  })

  it('has 29 February on the 28th in a year without one, and only once in a leap year', () => {
    const leapling = p('leap', '1992-02-29')
    expect(birthdaysInSpan([leapling], { from: '2027-02-28', to: '2027-02-28' }).map((h) => h.date)).toEqual(['2027-02-28'])
    expect(birthdaysInSpan([leapling], { from: '2028-02-28', to: '2028-02-28' })).toEqual([])
    expect(birthdaysInSpan([leapling], { from: '2028-02-01', to: '2028-02-29' }).map((h) => [h.date, h.turns])).toEqual([['2028-02-29', 36]])
  })

  it('keeps the caller\'s order on the same day, and skips someone not a year old yet', () => {
    const span = { from: '2026-12-01', to: '2026-12-31' }
    const hits = birthdaysInSpan([p('ana', '1990-12-10'), p('bea', '1985-12-10'), p('baby', '2026-12-02')], span)
    expect(hits.map((h) => h.patient.id)).toEqual(['ana', 'bea'])
  })
})
