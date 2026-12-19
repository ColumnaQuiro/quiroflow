import { describe, it, expect } from 'vitest'
import { weekHoursInWords } from '../../utils/weekHoursWords'
import type { BusinessHours } from '../../utils/businessHours'

const en = (english: string) => english
const es = (_english: string, spanish: string) => spanish

const SPLIT: [string, string][] = [
  ['09:00', '14:00'],
  ['16:00', '20:00'],
]

describe('weekHoursInWords', () => {
  it('says a week in one line: the common days in full, Friday by when it ends', () => {
    const hours: BusinessHours = { mon: SPLIT, tue: SPLIT, wed: SPLIT, thu: SPLIT, fri: [['09:00', '14:00'], ['16:00', '19:00']] }
    expect(weekHoursInWords(hours, es, true)).toBe('Lunes a jueves, 9:00–14:00 y 16:00–20:00 · viernes hasta las 19:00')
    expect(weekHoursInWords(hours, en)).toBe('Monday to Thursday, 9:00–14:00 and 16:00–20:00 · Friday until 19:00')
  })

  it('says a later start, and a day that is simply different, in their own words', () => {
    const hours: BusinessHours = { mon: [['09:00', '14:00']], tue: [['09:00', '14:00']], wed: [['11:00', '14:00']], sat: [['10:00', '13:00'], ['15:00', '17:00']] }
    expect(weekHoursInWords(hours, es, true)).toBe('Lunes y martes, 9:00–14:00 · miércoles desde las 11:00 · sábado, 10:00–13:00 y 15:00–17:00')
  })

  it('leaves days off out, and says nothing for a week with no hours', () => {
    expect(weekHoursInWords({ mon: [['09:00', '14:00']], wed: [['16:00', '21:00']] }, en)).toBe('Monday, 9:00–14:00 · Wednesday, 16:00–21:00')
    expect(weekHoursInWords({}, en)).toBe('')
    expect(weekHoursInWords(null, en)).toBe('')
  })
})
