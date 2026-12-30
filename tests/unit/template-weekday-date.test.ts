import { describe, expect, it } from 'vitest'
import { templateDateParts } from '../../utils/templateDate'

const AT = '2027-01-12T09:30:00Z'

describe('the date with its weekday in a WhatsApp template', () => {
  it('reads as a sentence does, in the language of the template', () => {
    expect(templateDateParts(AT, 'es', 'Europe/Madrid').weekdayDate).toBe('martes 12 de enero')
    expect(templateDateParts(AT, 'en', 'Europe/Madrid').weekdayDate).toBe('Tuesday 12 January')
    expect(templateDateParts(AT, 'ca', 'Europe/Madrid').weekdayDate).toBe('dimarts 12 de gener')
    expect(templateDateParts(AT, 'en_US', 'America/New_York', 'us').weekdayDate).toBe('Tuesday, January 12')
  })

  it('is the clinic’s day, not the server’s', () => {
    expect(templateDateParts('2027-01-11T23:30:00Z', 'es', 'Europe/Madrid').weekdayDate).toBe('martes 12 de enero')
  })

  it('leaves the plain date as it was', () => {
    expect(templateDateParts(AT, 'es', 'Europe/Madrid').date).toBe('12 de enero de 2027')
  })
})
