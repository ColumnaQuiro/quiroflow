import { describe, expect, it } from 'vitest'
import { calendarDays, calendarWeekdays, dateFieldLabel, datePlaceholder, isWholeTypedDate, parseTypedDate, parseTypedMonth } from '../../utils/dateField'
import { toDateKey } from '../../utils/localDates'

const today = new Date(2026, 11, 31)
const es = { lang: 'es', region: 'eu', today } as const
const us = { lang: 'en', region: 'us', today } as const

describe('parseTypedDate', () => {
  it.each([
    ['15/01/2027', '2027-01-15'], ['15/1/27', '2027-01-15'], ['15-1-2027', '2027-01-15'], ['15.01.2027', '2027-01-15'], ['15 1 2027', '2027-01-15'],
    ['15012027', '2027-01-15'], ['150127', '2027-01-15'], ['15/1', '2026-01-15'], ['2027-01-15', '2027-01-15'], ['29/02/2028', '2028-02-29'], ['', ''],
  ])('reads %s as %s', (typed, date) => expect(parseTypedDate(typed, es)).toBe(date))

  it.each(['31/02/2027', '29/02/2027', '15/13/2027', '0/1/2027', '15/01/202', '15', 'abc', '2027-13-01', '15/01/0027'])('refuses %s', (typed) => expect(parseTypedDate(typed, es)).toBeNull())

  it('reads the month first in the United States', () => {
    expect(parseTypedDate('01/15/2027', us)).toBe('2027-01-15')
    expect(parseTypedDate('15/01/2027', us)).toBeNull()
  })

  it('takes a two-digit year as a birth year when it is one', () => {
    expect(parseTypedDate('9/3/84', es)).toBe('1984-03-09')
    expect(parseTypedDate('9/3/40', es)).toBe('2040-03-09')
    expect(parseTypedDate('9/3/40', { ...es, past: true })).toBe('1940-03-09')
    expect(parseTypedDate('9/3/20', { ...es, past: true })).toBe('2020-03-09')
  })
})

describe('parseTypedMonth', () => {
  it.each([['12/2026', '2026-12'], ['2026-12', '2026-12'], ['Diciembre 2026', '2026-12'], ['dic 26', '2026-12'], ['marzo de 2027', '2027-03'], ['', '']])('reads %s as %s', (typed, month) => expect(parseTypedMonth(typed, es)).toBe(month))
  it.each(['13/2026', 'xyz 2026', '2026'])('refuses %s', (typed) => expect(parseTypedMonth(typed, es)).toBeNull())
  it('reads back the name it shows, in every language', () => {
    for (const lang of ['es', 'en', 'pt', 'de'] as const) {
      for (let m = 1; m <= 12; m++) {
        const value = `2027-${String(m).padStart(2, '0')}`
        expect(parseTypedMonth(dateFieldLabel(value, lang, 'eu'), { lang, region: 'eu', today })).toBe(value)
      }
    }
  })
})

describe('what the field shows', () => {
  it('writes a date as the language and the region do', () => {
    expect(dateFieldLabel('2027-01-15', 'es', 'eu')).toBe('15/01/2027')
    expect(dateFieldLabel('2027-01-15', 'de', 'eu')).toBe('15.01.2027')
    expect(dateFieldLabel('2027-01-15', 'en', 'us')).toBe('01/15/2027')
    expect(dateFieldLabel('2027-01', 'es', 'eu')).toBe('Enero 2027')
    expect(dateFieldLabel('', 'es', 'eu')).toBe('')
    expect([datePlaceholder('es', 'eu'), datePlaceholder('de', 'eu'), datePlaceholder('en', 'us')]).toEqual(['dd/mm/aaaa', 'TT.MM.JJJJ', 'mm/dd/yyyy'])
  })

  it('does not take a date still being typed', () => {
    expect(['1', '15/0', '15/01/20', '2027-01-1', '150127'].filter((s) => isWholeTypedDate(s))).toEqual([])
    expect(['15/01/2027', '15012027', '2027-01-15'].every((s) => isWholeTypedDate(s))).toBe(true)
  })

  it('draws six whole weeks, from Monday or from Sunday', () => {
    const keys = (sunday: boolean) => calendarDays(2027, 0, sunday).map(toDateKey)
    expect([keys(false)[0], keys(false)[41], keys(true)[0]]).toEqual(['2026-12-28', '2027-02-07', '2026-12-27'])
    expect(calendarWeekdays('es').join('')).toBe('LMXJVSD')
  })
})
