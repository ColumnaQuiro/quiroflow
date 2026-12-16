import { describe, it, expect } from 'vitest'
import { clinicDateOf, clinicDaysAgo, clinicToday, localDay, nextDate, startOfLocalDate, wallClock, zoneOffsetMinutes } from '../../utils/clinicClock'

// The same-day automation runs at 9:00 where each clinic is, over that
// clinic's own day (server/api/automations/same-day-cron.post.ts).
describe('A clinic\'s own local time', () => {
  const now = new Date('2026-07-15T07:10:00Z')

  it('reads the wall clock in the clinic\'s zone', () => {
    expect(wallClock(now, 'Europe/Madrid')).toMatchObject({ hour: 9, minute: 10 })
    expect(wallClock(now, 'Atlantic/Canary')).toMatchObject({ hour: 8, minute: 10 })
    expect(wallClock(now, 'America/Bogota')).toMatchObject({ hour: 2, minute: 10 })
  })

  it('gives each clinic its own today', () => {
    const madrid = localDay(now, 'Europe/Madrid')
    expect(madrid.start.toISOString()).toBe('2026-07-14T22:00:00.000Z')
    expect(madrid.end.toISOString()).toBe('2026-07-15T22:00:00.000Z')
    expect(localDay(now, 'Atlantic/Canary').start.toISOString()).toBe('2026-07-14T23:00:00.000Z')
    expect(localDay(now, 'America/Bogota').start.toISOString()).toBe('2026-07-15T05:00:00.000Z')
  })

  it('stays right in winter, after the clocks change', () => {
    expect(localDay(new Date('2026-01-15T10:00:00Z'), 'Europe/Madrid').start.toISOString()).toBe('2026-01-14T23:00:00.000Z')
  })

  it('falls back to Madrid when a clinic has no zone', () => {
    expect(wallClock(now, '')).toMatchObject({ hour: 9 })
  })
})

// Settings -> Clinics -> Cierres y festivos stores a closure as whole local
// days: from the first day's midnight to the midnight after the last.
describe('Whole days at a clinic, as instants', () => {
  it('starts a date at local midnight, summer or winter', () => {
    expect(startOfLocalDate('2026-08-15', 'Europe/Madrid').toISOString()).toBe('2026-08-14T22:00:00.000Z')
    expect(startOfLocalDate('2026-12-25', 'Europe/Madrid').toISOString()).toBe('2026-12-24T23:00:00.000Z')
    expect(startOfLocalDate('2026-12-25', 'Atlantic/Canary').toISOString()).toBe('2026-12-25T00:00:00.000Z')
    expect(startOfLocalDate('2026-12-25', 'America/Mexico_City').toISOString()).toBe('2026-12-25T06:00:00.000Z')
  })
  it('gets the day the clocks go forward right', () => {
    // 29 Mar 2026: Madrid goes from +1 to +2 at 02:00; midnight is still +1.
    expect(startOfLocalDate('2026-03-29', 'Europe/Madrid').toISOString()).toBe('2026-03-28T23:00:00.000Z')
    expect(startOfLocalDate('2026-03-30', 'Europe/Madrid').toISOString()).toBe('2026-03-29T22:00:00.000Z')
  })
  it('steps to the next date across month and year ends', () => {
    expect(nextDate('2026-12-31')).toBe('2027-01-01')
    expect(nextDate('2026-02-28')).toBe('2026-03-01')
  })
  it('knows a zone\'s offset', () => {
    expect(zoneOffsetMinutes(new Date('2026-07-01T12:00:00Z'), 'Europe/Madrid')).toBe(120)
    expect(zoneOffsetMinutes(new Date('2026-07-01T12:00:00Z'), 'America/Bogota')).toBe(-300)
  })
})

// The formatters behind these are built once per zone and kept: rebuilding
// one per call was most of a large clinic's import plan, and ran its slices
// past the function's 60 s (Horizon, 2 Dec 2026).
describe('Kept formatters', () => {
  it('give each zone its own date, whichever zone was asked first', () => {
    const lateEvening = new Date('2026-07-15T23:30:00Z')
    expect(clinicDateOf(lateEvening, 'Europe/Madrid')).toBe('2026-07-16')
    expect(clinicDateOf(lateEvening, 'America/Bogota')).toBe('2026-07-15')
    expect(clinicDateOf(lateEvening, 'Europe/Madrid')).toBe('2026-07-16')
    expect(clinicDateOf(lateEvening, '')).toBe('2026-07-16')
  })

  it('do not mix a date formatter up with a clock or offset one for the same zone', () => {
    const at = new Date('2026-01-10T08:05:00Z')
    expect(clinicDateOf(at, 'Europe/Madrid')).toBe('2026-01-10')
    expect(wallClock(at, 'Europe/Madrid')).toMatchObject({ hour: 9, minute: 5 })
    expect(zoneOffsetMinutes(at, 'Europe/Madrid')).toBe(60)
    expect(clinicDateOf(at, 'Europe/Madrid')).toBe('2026-01-10')
  })

  it('date ten thousand appointments in a fraction of the time rebuilding them took', () => {
    const started = performance.now()
    for (let i = 0; i < 10_000; i++) clinicDateOf(new Date(1_700_000_000_000 + i * 3_600_000), 'Europe/Madrid')
    // Rebuilt per call this was ~0.9 s on a laptop; kept, ~0.03 s.
    expect(performance.now() - started).toBeLessThan(400)
  })
})

// toISOString() is today in UTC: in Spain that is still yesterday until 01:00
// (02:00 in summer), which is the hour these exist for.
describe('Today at the clinic', () => {
  const justAfterMidnight = new Date('2026-12-01T23:30:00Z') // 00:30 on 2 Dec in Madrid

  it('is the clinic\'s date, not UTC\'s', () => {
    expect(justAfterMidnight.toISOString().slice(0, 10)).toBe('2026-12-01')
    expect(clinicToday('Europe/Madrid', justAfterMidnight)).toBe('2026-12-02')
    expect(clinicToday('Atlantic/Canary', justAfterMidnight)).toBe('2026-12-01')
  })

  it('reads Madrid when no zone is given', () => {
    expect(clinicToday(undefined, justAfterMidnight)).toBe('2026-12-02')
  })

  it('counts days back from the clinic\'s today, across a month', () => {
    expect(clinicDaysAgo(8, 'Europe/Madrid', justAfterMidnight)).toBe('2026-11-24')
    expect(clinicDaysAgo(2, 'Europe/Madrid', justAfterMidnight)).toBe('2026-11-30')
    expect(clinicDaysAgo(-30, 'Europe/Madrid', justAfterMidnight)).toBe('2027-01-01')
  })
})
