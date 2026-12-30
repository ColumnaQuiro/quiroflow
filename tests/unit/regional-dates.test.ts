import { describe, expect, it } from 'vitest'
import { clockLabel } from '../../utils/uiLanguage'
import { clockHourOptions } from '../../utils/regionalClock'
import { templateDateParts } from '../../utils/templateDate'
import { depositWhen } from '../../utils/depositRelease'
import { earlierVisitWhen } from '../../utils/earlierVisitOffer'
import { automationFieldValue } from '../../utils/automationFields'
import { attendanceCertificateText } from '../../utils/attendanceCertificate'
import { onlineBookingAlert } from '../../utils/onlineBookingAlert'

// What a patient of a clinic in the United States (accounts.region = 'us')
// reads: month first, a 12-hour clock. Spain's output is pinned by each
// helper's own tests and must not move; the 'eu' lines here only say so again.
// 14:30 UTC on 17 Dec 2026 is 08:30 in Chicago (CST) and 15:30 in Madrid.
const AT = '2026-12-17T14:30:00Z'
const CHICAGO = 'America/Chicago'
const MADRID = 'Europe/Madrid'

describe('times written by hand', () => {
  it('stay as they are in Europe and go to a 12-hour clock in the US', () => {
    expect(clockLabel('14:30', 'eu')).toBe('14:30')
    expect(clockLabel('14:30', 'us')).toBe('2:30 PM')
    expect(clockLabel('00:15', 'us')).toBe('12:15 AM')
    expect(clockLabel('12:00', 'us')).toBe('12:00 PM')
  })

  it('and through Intl, without the leading zero en-US would add', () => {
    const time = (region: 'eu' | 'us', locale: string) => new Date(AT).toLocaleTimeString(locale, { ...clockHourOptions(region), minute: '2-digit', timeZone: CHICAGO })
    expect(time('eu', 'es-ES')).toBe('08:30')
    expect(time('us', 'en-US')).toBe('8:30 AM')
  })
})

describe('server-written dates for a US clinic', () => {
  it('fill a WhatsApp template month first, on a 12-hour clock', () => {
    expect(templateDateParts(AT, 'en', CHICAGO, 'us')).toMatchObject({ date: 'December 17, 2026', time: '8:30 AM' })
    expect(templateDateParts(AT, 'en', MADRID)).toMatchObject({ date: '17 December 2026', time: '15:30' })
  })

  it('say the deposit and earlier-visit times the US way', () => {
    expect(depositWhen(AT, CHICAGO, 'en', 'us')).toBe('Thursday December 17 at 8:30 AM')
    expect(depositWhen(AT, MADRID, 'en')).toBe('Thursday 17 December at 15:30')
    expect(earlierVisitWhen(AT, CHICAGO, 'en', 'us')).toBe('Thursday December 17 at 8:30 AM')
  })

  it('fill the appointment merge fields with a 12-hour time', () => {
    const who = { firstName: 'Ana', lastName: null, email: null }
    expect(automationFieldValue(who, 'appointment_time', { nextAppointmentAt: AT, clinicTimezone: CHICAGO, region: 'us' })).toMatch(/^8:30\sa\.\s?m\.$/)
    expect(automationFieldValue(who, 'appointment_time', { nextAppointmentAt: AT, clinicTimezone: MADRID })).toBe('15:30')
  })

  it('date a certificate of attendance without the Spanish "h"', () => {
    const base = { patientName: 'Ana Ruiz', nationalId: null, clinicName: 'Clínica', startsAt: AT, endsAt: '2026-12-17T15:00:00Z', timeZone: CHICAGO, practitionerName: null, issuedAt: new Date(AT) }
    expect(attendanceCertificateText({ ...base, language: 'en', region: 'us' }).body).toContain('from 8:30 AM to 9:00 AM')
    expect(attendanceCertificateText({ ...base, language: 'es', region: 'us' }).body).not.toMatch(/ h\.$/)
    expect(attendanceCertificateText({ ...base, language: 'es' }).body).toMatch(/de 08:30 a 09:00 h\.$/)
  })

  it('tell the clinic of an online booking in its own clock', () => {
    const alert = onlineBookingAlert({ patientFirstName: 'Ana', patientLastName: null, patientPhone: null, practitionerName: 'Dr. Lee', appointmentTypeName: '', startsAt: AT, timeZone: CHICAGO, region: 'us' })
    expect(alert.subject).toMatch(/8:30\sa\.\s?m\./)
  })
})
