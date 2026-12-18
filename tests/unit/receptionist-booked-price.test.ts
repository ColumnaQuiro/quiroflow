import { describe, expect, it } from 'vitest'
import { amountsIn, bookedPriceCheck, bookedPriceNote, misstatedBookedPrice, withBookedPrice } from '../../utils/receptionistBookedPrice'
import { buildPatientReplyPrompt } from '../../utils/patientReplyPrompt'
import { receptionistPromptText } from '../../utils/receptionistPrompt'
import { rescheduleSection, type PromptType } from '../../utils/receptionistTypes'

// Booked on the 50 € first-visit offer, asked "¿Precio de la sesión?" and
// told "La primera visita cuesta 70 €" (17 Dec 2026).
const offer: PromptType = { name: 'Oferta Primera visita', durationMinutes: 60, stage: 'first_visit_offer', priceCents: 5000 }
const regular: PromptType = { name: 'Primera visita', durationMinutes: 60, stage: 'first_visit', priceCents: 7000 }
const adjustment: PromptType = { name: 'Ajuste Quiropractico', durationMinutes: 15, stage: 'adjustment', priceCents: 5500 }

describe('bookedPriceCheck', () => {
  it('checks a booked first visit against the other first-visit prices', () => {
    expect(bookedPriceCheck([offer], [regular, offer, adjustment])).toEqual({ booked: [5000], regular: [7000], currency: undefined })
  })

  it('has nothing to check without a booked first visit, or without another first-visit price', () => {
    expect(bookedPriceCheck([adjustment], [regular, offer])).toBeNull()
    expect(bookedPriceCheck([], [regular, offer])).toBeNull()
    expect(bookedPriceCheck([offer], [offer, adjustment])).toBeNull()
    expect(bookedPriceCheck([{ ...offer, priceCents: 0 }], [regular])).toBeNull()
  })
})

describe('misstatedBookedPrice', () => {
  const check = bookedPriceCheck([offer], [regular, offer, adjustment])!

  it('catches the regular price given for a visit booked on the offer', () => {
    expect(misstatedBookedPrice('La primera visita cuesta 70 € y dura 60 minutos.', check)).toBe(7000)
    expect(misstatedBookedPrice('Son 70 euros.', check)).toBe(7000)
  })

  it('lets through a reply that also says the booked price', () => {
    expect(misstatedBookedPrice('Ahora mismo cuesta 50 € en lugar de 70 €.', check)).toBeNull()
    expect(misstatedBookedPrice('Tu primera visita cuesta 50 €.', check)).toBeNull()
  })

  it('lets through the price of the visits after the first, and replies with no price', () => {
    expect(misstatedBookedPrice('Una sesión de ajuste cuesta 55 €; el bono de 6, 288 €.', check)).toBeNull()
    expect(misstatedBookedPrice('Te esperamos el miércoles 23 a las 19:00.', check)).toBeNull()
  })

  it('lets through the regular price when that is what they asked for', () => {
    expect(misstatedBookedPrice('Sin la oferta serían 70 €.', check, '¿Y sin la oferta cuánto sería?')).toBeNull()
    expect(misstatedBookedPrice('El precio habitual es 70 €.', check, '¿Cuál es el precio normal?')).toBeNull()
  })

  it('reads dollars for a clinic in the United States', () => {
    const usd = bookedPriceCheck([{ ...offer, currency: 'USD' }], [{ ...regular, currency: 'USD' }])!
    expect(amountsIn('It is $70, or 70 dollars.', 'USD')).toEqual([7000, 7000])
    expect(misstatedBookedPrice('Your first visit is $70.', usd)).toBe(7000)
    expect(withBookedPrice('Your first visit is $70.', 7000, usd)).toBe('Your first visit is $50.')
  })
})

describe('withBookedPrice and bookedPriceNote', () => {
  const check = bookedPriceCheck([offer], [regular, offer])!

  it('puts the booked price in place of the wrong one, leaving other amounts', () => {
    expect(withBookedPrice('La primera visita cuesta 70 €; luego, 55 € la sesión.', 7000, check)).toBe('La primera visita cuesta 50 €; luego, 55 € la sesión.')
  })

  it('leaves the text alone when two booked first visits cost different amounts', () => {
    expect(withBookedPrice('Cuesta 70 €.', 7000, { ...check, booked: [5000, 6000] })).toBe('Cuesta 70 €.')
  })

  it('tells the model the booked price, without the type name', () => {
    const note = bookedPriceNote(7000, check)
    expect(note).toContain('70 €')
    expect(note).toContain('costs 50 €')
    expect(note).not.toContain('Oferta Primera visita')
  })
})

describe('the booked visit and its price in the prompt', () => {
  it("lists the price beside a lead's booked visit", () => {
    const section = rescheduleSection([{ startsAt: '2026-12-23T18:00:00Z', typeName: 'Oferta Primera visita', priceCents: 5000 }], 'Europe/Madrid', { listVisits: true })
    expect(section).toContain('(Oferta Primera visita, 50 €)')
    expect(section).toContain('give the price beside it')
  })

  it('says nothing about price when the visit has none', () => {
    const section = rescheduleSection([{ startsAt: '2026-12-23T18:00:00Z', typeName: 'Revisión', priceCents: null }], 'Europe/Madrid', { listVisits: true })
    expect(section).toContain('(Revisión)')
    expect(section).not.toContain('give the price beside it')
  })

  it("lists the price beside a patient's next visit", () => {
    const config = { personaName: 'Alba', toneLine: 'Courteous and brief.', languages: ['es'], knowledge: [], escalationRules: [], neverSays: '', slotsPerReply: 2, bookingWindowDays: 14 }
    const facts = { firstName: 'Ana', upcoming: [{ startsAt: '2026-12-23T18:00:00Z', typeName: 'Oferta Primera visita', practitionerName: 'Jordana', priceCents: 5000 }], lastVisitAt: null, plan: null, outstandingCents: null }
    const prompt = receptionistPromptText(buildPatientReplyPrompt(config, { facts, offeredTypes: [], calendar: { now: new Date('2026-12-17T17:00:00Z'), timeZone: 'Europe/Madrid', availability: null }, sendsItself: true, canBook: true }))
    expect(prompt).toContain('(Oferta Primera visita with Jordana, 50 €)')
    expect(prompt).toContain('give the price beside it')
  })
})
