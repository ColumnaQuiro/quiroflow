import { describe, expect, it } from 'vitest'
import {
  waitlistEntryMatches,
  waitlistTimeFits,
  waitlistTimeFromForm,
  waitlistTimeFromReceptionist,
  waitlistTimeHHMM,
  waitlistTimeLabel,
  waitlistTimeMode,
} from '../../utils/waitlistOffer'

// The hours a waitlisted patient can come (waitlist_entries.preferred_time_*)
// against a freed slot. The server's offer (offerNextWaitlistEntry) and the
// cancel step's "who gets it" both go through waitlistEntryMatches, so these
// pin what both of them do.

const MADRID = 'Europe/Madrid'
// 4 Dec 2026: Madrid is UTC+1. A visit of `minutes` starting at `utc` (HH:MM Z).
const slot = (utc: string, minutes = 30, date = '2026-12-04') => {
  const startsAt = new Date(`${date}T${utc}:00Z`)
  return { startsAt, endsAt: new Date(startsAt.getTime() + minutes * 60000) }
}
const window = (from: string | null, to: string | null) => ({ preferred_time_from: from, preferred_time_to: to })
const t = (en: string, es: string) => (es ? es : en)

describe('waitlistTimeFits', () => {
  it('fits any slot when the entry names no hours, as every entry did before', () => {
    expect(waitlistTimeFits(window(null, null), slot('07:00'), MADRID)).toBe(true)
    expect(waitlistTimeFits({}, slot('20:00'), MADRID)).toBe(true)
  })

  it('"at 11:00" takes only a slot starting at exactly 11:00 on the clinic clock', () => {
    const at11 = window('11:00:00', '11:00:00')
    expect(waitlistTimeFits(at11, slot('10:00'), MADRID)).toBe(true) // 11:00 Madrid
    expect(waitlistTimeFits(at11, slot('10:15'), MADRID)).toBe(false) // 11:15
    expect(waitlistTimeFits(at11, slot('09:45'), MADRID)).toBe(false) // 10:45
    // However long the visit is: the time is when it starts.
    expect(waitlistTimeFits(at11, slot('10:00', 90), MADRID)).toBe(true)
  })

  it('"between 11:00 and 13:00" takes a visit that starts at or after 11:00 and is over by 13:00', () => {
    const range = window('11:00:00', '13:00:00')
    expect(waitlistTimeFits(range, slot('10:00'), MADRID)).toBe(true) // 11:00-11:30, exactly at from
    expect(waitlistTimeFits(range, slot('11:30'), MADRID)).toBe(true) // 12:30-13:00, ends exactly at to
    expect(waitlistTimeFits(range, slot('11:45'), MADRID)).toBe(false) // 12:45-13:15 runs past to
    expect(waitlistTimeFits(range, slot('12:00'), MADRID)).toBe(false) // 13:00-13:30 starts at to
    expect(waitlistTimeFits(range, slot('09:45'), MADRID)).toBe(false) // 10:45-11:15 starts before from
    expect(waitlistTimeFits(range, slot('09:00'), MADRID)).toBe(false) // the 9:00 slot of the brief
  })

  it('reads the hours on the clinic clock, not UTC and not always Madrid', () => {
    const at11 = window('11:00', '11:00')
    // 10:00Z is 11:00 in Madrid in winter, 12:00 in summer, 10:00 in the Canaries.
    expect(waitlistTimeFits(at11, slot('10:00'), MADRID)).toBe(true)
    expect(waitlistTimeFits(at11, slot('10:00', 30, '2026-07-10'), MADRID)).toBe(false)
    expect(waitlistTimeFits(at11, slot('09:00', 30, '2026-07-10'), MADRID)).toBe(true)
    expect(waitlistTimeFits(at11, slot('10:00'), 'Atlantic/Canary')).toBe(false)
    expect(waitlistTimeFits(at11, slot('11:00'), 'Atlantic/Canary')).toBe(true)
    // No zone given: the clinic default (Madrid).
    expect(waitlistTimeFits(at11, slot('10:00'), null)).toBe(true)
  })

  it('stays on the wall clock across the change to summer time', () => {
    // 29 Mar 2026: Madrid goes from UTC+1 to UTC+2 at 01:00Z. 11:00 that day is 09:00Z.
    expect(waitlistTimeFits(window('11:00', '11:00'), slot('09:00', 30, '2026-03-29'), MADRID)).toBe(true)
    expect(waitlistTimeFits(window('11:00', '11:00'), slot('10:00', 30, '2026-03-29'), MADRID)).toBe(false)
  })

  it('does not read a visit running past midnight as an early-morning one', () => {
    // 23:45-00:15 Madrid against "from 22:00 to the end of the day".
    expect(waitlistTimeFits(window('22:00', '23:59'), slot('22:45'), MADRID)).toBe(false)
    expect(waitlistTimeFits(window('22:00', '23:59'), slot('21:00'), MADRID)).toBe(true)
  })
})

describe('waitlistEntryMatches', () => {
  const at = slot('10:00') // 11:00-11:30 Madrid
  const base = { appointmentTypeId: 'aj', practitionerId: 'marta', ...at, timeZone: MADRID }

  it('still matches type and practitioner as before when no hours are named', () => {
    expect(waitlistEntryMatches({ appointment_type_id: null, practitioner_id: null }, base)).toBe(true)
    expect(waitlistEntryMatches({ appointment_type_id: 'pv', practitioner_id: null }, base)).toBe(false)
    expect(waitlistEntryMatches({ appointment_type_id: null, practitioner_id: 'javier' }, base)).toBe(false)
  })

  it('needs the hours to fit as well as the type and practitioner', () => {
    expect(waitlistEntryMatches({ appointment_type_id: 'aj', practitioner_id: null, ...window('11:00:00', '13:00:00') }, base)).toBe(true)
    expect(waitlistEntryMatches({ appointment_type_id: 'aj', practitioner_id: null, ...window('16:00:00', '19:00:00') }, base)).toBe(false)
    expect(waitlistEntryMatches({ appointment_type_id: 'pv', practitioner_id: null, ...window('11:00:00', '13:00:00') }, base)).toBe(false)
  })
})

describe('the staff form', () => {
  it('turns each choice into the two columns', () => {
    expect(waitlistTimeFromForm('any', '11:00', '13:00')).toEqual({ preferred_time_from: null, preferred_time_to: null })
    expect(waitlistTimeFromForm('at', '11:00', '')).toEqual({ preferred_time_from: '11:00', preferred_time_to: '11:00' })
    expect(waitlistTimeFromForm('between', '11:00', '13:00')).toEqual({ preferred_time_from: '11:00', preferred_time_to: '13:00' })
  })

  it('refuses a missing or backwards time', () => {
    expect(waitlistTimeFromForm('at', '', '')).toEqual({ error: 'missing' })
    expect(waitlistTimeFromForm('between', '11:00', '')).toEqual({ error: 'missing' })
    expect(waitlistTimeFromForm('between', '13:00', '11:00')).toEqual({ error: 'order' })
  })

  it('reads a stored window back into the form', () => {
    expect(waitlistTimeMode(window(null, null))).toBe('any')
    expect(waitlistTimeMode(window('11:00:00', '11:00:00'))).toBe('at')
    expect(waitlistTimeMode(window('11:00:00', '13:00:00'))).toBe('between')
    expect(waitlistTimeHHMM('09:05:00')).toBe('09:05')
    expect(waitlistTimeHHMM(null)).toBe('')
  })

  it('labels it for the lists', () => {
    expect(waitlistTimeLabel(window(null, null), t)).toBe(null)
    expect(waitlistTimeLabel(window('11:00:00', '11:00:00'), t)).toBe('a las 11:00')
    expect(waitlistTimeLabel(window('11:00:00', '11:00:00'), (en) => en)).toBe('at 11:00')
    expect(waitlistTimeLabel(window('11:00:00', '13:00:00'), t)).toBe('11:00–13:00')
  })
})

describe('the receptionist', () => {
  it('reads "a partir de", "antes de", "de ... a" and an exact time', () => {
    expect(waitlistTimeFromReceptionist('11:00', undefined)).toEqual({ preferred_time_from: '11:00', preferred_time_to: '23:59' })
    expect(waitlistTimeFromReceptionist(undefined, '13:00')).toEqual({ preferred_time_from: '00:00', preferred_time_to: '13:00' })
    expect(waitlistTimeFromReceptionist('11:00', '13:00')).toEqual({ preferred_time_from: '11:00', preferred_time_to: '13:00' })
    expect(waitlistTimeFromReceptionist('9:30', '9:30')).toEqual({ preferred_time_from: '09:30', preferred_time_to: '09:30' })
  })

  it('leaves the window empty when no hours were given', () => {
    expect(waitlistTimeFromReceptionist(undefined, undefined)).toEqual({ preferred_time_from: null, preferred_time_to: null })
    expect(waitlistTimeFromReceptionist('', ' ')).toEqual({ preferred_time_from: null, preferred_time_to: null })
  })

  it('sends a malformed or backwards time back to the model', () => {
    expect(waitlistTimeFromReceptionist('las 11', undefined)).toHaveProperty('error')
    expect(waitlistTimeFromReceptionist('25:00', undefined)).toHaveProperty('error')
    expect(waitlistTimeFromReceptionist('13:00', '11:00')).toHaveProperty('error')
  })
})
