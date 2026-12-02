import { describe, it, expect } from 'vitest'
import { fullWeek, normalizeHours, hoursProblems, dayRangesText, copyMondayToWeekdays } from '../../utils/clinicHours'
import { utcOffsetLabel, zoneFromId, searchZones, FREQUENT_ZONES, clinicZoneForCountry, countryForZone, zoneInCountry } from '../../utils/timeZones'
import { COUNTRIES } from '../../utils/countries'

// Settings -> Clinics edits clinics.business_hours in place. The calendar,
// the booking page, the public API and practitionerWindowsForDay read that
// same object, so the editor must hand back exactly its shape.
describe('A clinic\'s opening hours in the editor', () => {
  it('fills in every day and keeps each day\'s ranges in order', () => {
    const out = normalizeHours({ mon: [['16:00', '20:00'], ['09:00', '14:00']] })
    expect(Object.keys(out)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])
    expect(out.mon).toEqual([['09:00', '14:00'], ['16:00', '20:00']])
    expect(out.sun).toEqual([])
  })

  it('treats a stored null as all days closed rather than crashing', () => {
    expect(normalizeHours(null).wed).toEqual([])
  })

  // Typing 15 over 16:00 passes through 01:00. If the editor's week were
  // sorted, that range would jump ahead of the morning mid-keystroke and the
  // 5 would be typed into the wrong range.
  it('shows the editor every day without moving a range that is being typed', () => {
    const out = fullWeek({ mon: [['09:00', '13:00'], ['01:00', '20:00']] })
    expect(Object.keys(out)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])
    expect(out.mon).toEqual([['09:00', '13:00'], ['01:00', '20:00']])
    expect(fullWeek(null).wed).toEqual([])
  })

  it('refuses a range that ends before it starts, and ranges that overlap', () => {
    const hours = normalizeHours({ mon: [['14:00', '09:00']], tue: [['09:00', '14:00'], ['13:00', '18:00']], wed: [['09:00', '14:00'], ['14:00', '18:00']] })
    const problems = hoursProblems(hours)
    expect(problems.mon).toBe('backwards')
    expect(problems.tue).toBe('overlap')
    // Touching is not overlapping: 9-14 then 14-18 is one long day.
    expect(problems.wed).toBeUndefined()
  })

  it('refuses a half-typed time', () => {
    expect(hoursProblems(normalizeHours({ fri: [['09:00', '']] })).fri).toBe('incomplete')
  })

  it('reads a day back the way the clinic list shows it', () => {
    const hours = normalizeHours({ mon: [['09:00', '14:00'], ['16:00', '20:00']] })
    expect(dayRangesText(hours, 'mon', 'y')).toBe('9:00–14:00 y 16:00–20:00')
    expect(dayRangesText(hours, 'sun', 'y')).toBeNull()
  })

  it('copies Monday onto Tuesday to Friday without sharing the arrays', () => {
    const hours = copyMondayToWeekdays(normalizeHours({ mon: [['09:00', '14:00']], sat: [['10:00', '13:00']] }))
    expect(hours.fri).toEqual([['09:00', '14:00']])
    expect(hours.sat).toEqual([['10:00', '13:00']])
    hours.tue[0][1] = '15:00'
    expect(hours.mon[0][1]).toBe('14:00')
  })
})

describe('Time zones for a clinic anywhere', () => {
  it('names the offset at the moment asked, summer time included', () => {
    expect(utcOffsetLabel('Europe/Madrid', new Date('2026-07-01T12:00:00Z'))).toBe('UTC+2')
    expect(utcOffsetLabel('Europe/Madrid', new Date('2026-01-15T12:00:00Z'))).toBe('UTC+1')
    expect(utcOffsetLabel('Atlantic/Canary', new Date('2026-01-15T12:00:00Z'))).toBe('UTC')
    expect(utcOffsetLabel('America/Bogota', new Date('2026-01-15T12:00:00Z'))).toBe('UTC−5')
    expect(utcOffsetLabel('Asia/Kolkata', new Date('2026-01-15T12:00:00Z'))).toBe('UTC+5:30')
  })

  it('makes a readable name out of any zone id', () => {
    expect(zoneFromId('America/Argentina/Buenos_Aires').city).toBe('Buenos Aires')
    expect(zoneFromId('Asia/Ho_Chi_Minh')).toEqual({ id: 'Asia/Ho_Chi_Minh', city: 'Ho Chi Minh', region: 'Asia' })
  })

  it('finds a zone however it is typed, accents or not', () => {
    expect(searchZones(FREQUENT_ZONES, 'bogota').map((z) => z.id)).toEqual(['America/Bogota'])
    expect(searchZones(FREQUENT_ZONES, 'CANARIAS').map((z) => z.id)).toEqual(['Atlantic/Canary'])
    expect(searchZones(FREQUENT_ZONES, '').length).toBe(FREQUENT_ZONES.length)
  })
})

// Onboarding creates the first clinic in the zone worked out here. It was
// Europe/Madrid for every clinic, wherever it was.
describe('A new clinic\'s time zone, from its country', () => {
  it('believes the browser only when it is in one of the country\'s zones', () => {
    expect(clinicZoneForCountry('ES', 'Atlantic/Canary')).toBe('Atlantic/Canary')
    expect(clinicZoneForCountry('ES', 'America/New_York')).toBe('Europe/Madrid')
    expect(clinicZoneForCountry('PT', 'Europe/Madrid')).toBe('Europe/Lisbon')
    expect(clinicZoneForCountry('PT', null)).toBe('Europe/Lisbon')
    expect(clinicZoneForCountry('MX', 'America/Cancun')).toBe('America/Cancun')
  })

  it('keeps the old default for a country it does not know, rather than the browser\'s', () => {
    expect(clinicZoneForCountry('XX', 'Asia/Tokyo')).toBe('Europe/Madrid')
    expect(zoneInCountry('Asia/Tokyo', 'XX')).toBe(false)
  })

  // Where the clock is set beats the browser's language: an en-GB browser
  // in Valencia is a Spanish clinic.
  it('finds the country a browser zone belongs to', () => {
    expect(countryForZone('Europe/Madrid')).toBe('ES')
    expect(countryForZone('Atlantic/Canary')).toBe('ES')
    expect(countryForZone('Europe/Lisbon')).toBe('PT')
    expect(countryForZone('Asia/Calcutta')).toBe('IN')
    expect(countryForZone('Etc/UTC')).toBeNull()
    expect(countryForZone(null)).toBeNull()
  })

  // A typo here would create clinics in a zone nothing can compute with.
  it('has a real zone for every country onboarding offers', () => {
    for (const c of COUNTRIES) {
      const zone = clinicZoneForCountry(c.code)
      expect(zoneInCountry(zone, c.code), c.code).toBe(true)
      expect(() => new Intl.DateTimeFormat('en', { timeZone: zone }), `${c.code} ${zone}`).not.toThrow()
    }
  })
})
