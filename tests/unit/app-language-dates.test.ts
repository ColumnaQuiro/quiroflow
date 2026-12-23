import { afterEach, describe, it, expect } from 'vitest'
import { ref } from 'vue'
import { dateBlock, formatDateTime, formatLongDate, formatLongWeekdayDate, formatShortDate, formatShortDateYear, formatWeekdayDate } from '../../utils/billing'
import { inboxListTime } from '../../utils/inboxListFormat'
import { coverWarningText } from '../../utils/thirdParties'
import { computeMetric, METRIC_BY_KEY, type ReportData } from '../../utils/reportMetrics'
import { useReportStatistics } from '../../composables/useReportStatistics'

// Dates follow the language chosen in QuiroFlow, not the computer's. Each of
// these used to pass no locale, so a clinic in Spanish on a machine set to
// English read "Dec 23, 2026" (scripts/check-browser-locale.mjs keeps it so).
const en = (a: string, _b: string) => a
const es = (_a: string, b: string) => b

describe('Dates in the language of QuiroFlow', () => {
  it('writes a moment with its day and its time', () => {
    const at = new Date(2026, 11, 23, 15, 30)
    expect(formatDateTime(at, 'es')).toBe('23 dic 2026, 15:30')
    expect(formatDateTime(at, 'en')).toBe('23 Dec 2026, 15:30')
  })

  it('names the weekday, and gives a 24-hour time, on the Inbox’s rows', () => {
    const now = new Date(2026, 11, 23, 18, 0)
    const monday = new Date(2026, 11, 21, 9, 0).toISOString()
    expect(inboxListTime(monday, es, now)).toBe('lunes')
    expect(inboxListTime(monday, en, now)).toBe('Monday')
    expect(inboxListTime(new Date(2026, 11, 23, 15, 5).toISOString(), es, now)).toBe('15:05')
  })

  it('says when an authorisation expired', () => {
    expect(coverWarningText({ kind: 'expired', validUntil: '2026-12-03' }, es)).toBe('La autorización caducó el 3/12/2026.')
    expect(coverWarningText({ kind: 'expired', validUntil: '2026-12-03' }, en)).toBe('Authorisation expired on 03/12/2026.')
  })

  it('labels the months of a report block', () => {
    const data = { appts: [], patients: [], payments: [], invoices: [], lines: [] } as unknown as ReportData
    const ctx = { from: new Date(2026, 0, 1), to: new Date(2026, 1, 28, 23, 59), names: {} }
    const labels = (t: typeof en) => computeMetric(METRIC_BY_KEY.get('visits_completed')!, 'month', data, { ...ctx, t } as never).rows.map((r) => r.label)
    expect(labels(es)).toEqual(['ene 26', 'feb 26'])
    expect(labels(en)).toEqual(['Jan 26', 'Feb 26'])
  })

  it('labels the Statistics report without the caller passing a locale', () => {
    const s = (t: typeof en) => JSON.stringify(useReportStatistics({
      appointments: ref([]), types: ref([]), range: ref({ from: '2026-11-01', to: '2026-11-15' }), practitionerId: ref(''), clinicId: ref(''), t, now: () => new Date(2026, 10, 15),
    }), (_k, v) => (v && typeof v === 'object' && 'value' in v ? v.value : v))
    expect(s(es)).toContain('1 oct')
    expect(s(en)).toContain('1 Oct')
  })
})

// new Date('1990-09-27') is midnight UTC: in New York, still the 26th.
describe('A plain day', () => {
  const machine = process.env.TZ
  afterEach(() => {
    if (machine === undefined) delete process.env.TZ
    else process.env.TZ = machine
  })

  it.each(['America/Los_Angeles', 'America/New_York', 'UTC', 'Europe/Madrid', 'Pacific/Auckland'])('is the same day read in %s', (zone) => {
    process.env.TZ = zone
    expect(new Date(2026, 0, 1).getTimezoneOffset() === 0).toBe(zone === 'UTC')
    expect(formatLongDate('1990-09-27', 'es')).toBe('27 de septiembre de 1990')
    expect(formatShortDate('2026-12-23', 'es')).toBe('23 dic')
    expect(formatShortDateYear('2026-12-23', 'es')).toBe('23 dic 2026')
    expect(formatWeekdayDate('2026-12-23', 'es')).toBe('mié 23 dic')
    expect(formatLongWeekdayDate('2026-12-23', 'es')).toBe('miércoles, 23 dic')
    expect(dateBlock('2026-12-23', 'es')).toEqual({ day: '23', month: 'dic' })
  })
})
