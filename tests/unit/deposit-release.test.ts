import { describe, expect, it } from 'vitest'
import {
  DEPOSIT_TEMPLATE_BODIES,
  depositAmount,
  depositAskText,
  depositConsentRefusal,
  depositDueAt,
  depositLanguage,
  depositLinkText,
  depositNeedsConsent,
  depositOfferNote,
  depositPaidText,
  depositReleasedText,
  depositReminderText,
  depositRemindAt,
  depositStep,
  depositWhen,
  mentionsDeposit,
  typeAsksForDeposit,
  type DepositVisit,
} from '~/utils/depositRelease'
import { automationFieldValue } from '~/utils/automationFields'
import { confirmationInWords, type BookedDetails } from '~/utils/receptionistOffers'

const at = (iso: string) => new Date(iso)

describe('depositDueAt', () => {
  const booked = at('2026-12-10T09:00:00Z')

  it('is the hours to pay after booking', () => {
    expect(depositDueAt(booked, at('2026-12-15T09:00:00Z'), 24)?.toISOString()).toBe('2026-12-11T09:00:00.000Z')
  })

  it('is never later than two hours before the visit', () => {
    expect(depositDueAt(booked, at('2026-12-10T20:00:00Z'), 24)?.toISOString()).toBe('2026-12-10T18:00:00.000Z')
  })

  it('is none when that leaves under an hour to pay', () => {
    expect(depositDueAt(booked, at('2026-12-10T11:30:00Z'), 24)).toBeNull()
  })

  it('is none for a type that does not release', () => {
    expect(depositDueAt(booked, at('2026-12-15T09:00:00Z'), null)).toBeNull()
    expect(depositDueAt(booked, at('2026-12-15T09:00:00Z'), 0)).toBeNull()
  })
})

describe('depositRemindAt', () => {
  const booked = at('2026-12-10T09:00:00Z')
  const due = at('2026-12-11T09:00:00Z')

  it('is the reminder hours before the deadline', () => {
    expect(depositRemindAt(booked, due, 6)?.toISOString()).toBe('2026-12-11T03:00:00.000Z')
  })

  it('is none when it would land within an hour of booking, or is turned off', () => {
    expect(depositRemindAt(booked, at('2026-12-10T15:00:00Z'), 6)).toBeNull()
    expect(depositRemindAt(booked, due, 0)).toBeNull()
    expect(depositRemindAt(booked, due, null)).toBeNull()
  })
})

describe('depositStep', () => {
  const visit = (over: Partial<DepositVisit> = {}): DepositVisit => ({
    status: 'booked',
    deletedAt: null,
    checkedInAt: null,
    createdAt: '2026-12-10T09:00:00Z',
    dueAt: '2026-12-11T09:00:00Z',
    remindedAt: null,
    invoiceStatus: 'unpaid',
    paidCents: 0,
    reminderHours: 6,
    ...over,
  })

  it('waits until the reminder is due', () => {
    expect(depositStep(visit(), at('2026-12-10T20:00:00Z'))).toBe('wait')
  })

  it('reminds once, at the reminder time', () => {
    expect(depositStep(visit(), at('2026-12-11T03:00:00Z'))).toBe('remind')
    expect(depositStep(visit({ remindedAt: '2026-12-11T03:00:00Z' }), at('2026-12-11T05:00:00Z'))).toBe('wait')
  })

  it('releases at the deadline, reminded or not', () => {
    expect(depositStep(visit({ remindedAt: '2026-12-11T03:00:00Z' }), at('2026-12-11T09:00:00Z'))).toBe('release')
    expect(depositStep(visit({ reminderHours: 0 }), at('2026-12-11T10:00:00Z'))).toBe('release')
  })

  it('is paid once any money is on the invoice, even after the deadline', () => {
    expect(depositStep(visit({ paidCents: 500 }), at('2026-12-11T10:00:00Z'))).toBe('paid')
    expect(depositStep(visit({ invoiceStatus: 'paid' }), at('2026-12-10T10:00:00Z'))).toBe('paid')
  })

  it('lets go of a visit a person already dealt with', () => {
    expect(depositStep(visit({ status: 'cancelled' }), at('2026-12-11T10:00:00Z'))).toBe('gone')
    expect(depositStep(visit({ deletedAt: '2026-12-10T12:00:00Z' }), at('2026-12-11T10:00:00Z'))).toBe('gone')
    expect(depositStep(visit({ checkedInAt: '2026-12-11T08:00:00Z' }), at('2026-12-11T10:00:00Z'))).toBe('gone')
    expect(depositStep(visit({ invoiceStatus: 'void' }), at('2026-12-11T10:00:00Z'))).toBe('gone')
  })
})

describe('typeAsksForDeposit', () => {
  const type = { online_payment_required: true, deposit_on_every_booking: false, online_deposit_cents: 500, default_price_cents: 5000 }

  it('asks online whenever payment is taken when booking', () => {
    expect(typeAsksForDeposit(type, 'online')).toBe(true)
    expect(typeAsksForDeposit({ ...type, online_payment_required: false }, 'online')).toBe(false)
  })

  it('asks the receptionist and the desk only when the type says every booking', () => {
    expect(typeAsksForDeposit(type, 'receptionist')).toBe(false)
    expect(typeAsksForDeposit(type, 'staff')).toBe(false)
    expect(typeAsksForDeposit({ ...type, deposit_on_every_booking: true }, 'receptionist')).toBe(true)
    expect(typeAsksForDeposit({ ...type, deposit_on_every_booking: true }, 'staff')).toBe(true)
  })

  it('asks for nothing when there is nothing to charge', () => {
    expect(typeAsksForDeposit({ ...type, deposit_on_every_booking: true, online_deposit_cents: null, default_price_cents: 0 }, 'staff')).toBe(false)
  })
})

describe('consent before the receptionist books', () => {
  const deposit = { amountCents: 500, hoursToPay: 24 }

  it('knows a deposit was mentioned, in Spanish or English', () => {
    expect(mentionsDeposit('Para reservarla hay que pagar un depósito de 5 €')).toBe(true)
    expect(mentionsDeposit('Se paga una señal de 5 €')).toBe(true)
    expect(mentionsDeposit('There is a €5 deposit')).toBe(true)
    expect(mentionsDeposit('Te va bien el martes a las 10:00?')).toBe(false)
    expect(mentionsDeposit(null)).toBe(false)
  })

  it('needs it unless the clinic or they have spoken of the deposit', () => {
    expect(depositNeedsConsent(deposit, '¿El martes a las 10:00 o el jueves a las 17:00?', ['El martes'])).toBe(true)
    expect(depositNeedsConsent(deposit, `Tengo el martes a las 10:00. ${depositOfferNote({ ...deposit, language: 'es' })}`, ['El martes'])).toBe(false)
    expect(depositNeedsConsent(deposit, null, ['Vale, pago el depósito'])).toBe(false)
    expect(depositNeedsConsent(null, null, [])).toBe(false)
  })

  it('asks with the amount, that it comes off the price, the time to pay, and a question', () => {
    expect(depositAskText({ ...deposit, language: 'es' })).toBe('Para reservarla hay que pagar un depósito de 5 € por un enlace, que se descuenta del precio de la visita. Tienes 24 horas para pagarlo; si no, la hora se libera. ¿Te la reservo?')
    expect(depositAskText({ ...deposit, language: 'en' })).toMatch(/€5 deposit.*Shall I book it\?$/)
    expect(depositConsentRefusal('Primera visita', '2026-11-17', '10:00', deposit)).toContain('Do not book it')
  })
})

describe('what the patient is told', () => {
  const base = { firstName: 'Lucía Gómez', amountCents: 500, link: 'https://app.example/api/pay/tok', visitAt: '2026-12-15T09:00:00Z', dueAt: '2026-12-11T09:00:00Z', timeZone: 'Europe/Madrid' }

  it('writes amounts and times the way each language does', () => {
    expect(depositAmount(500, 'es')).toBe('5 €')
    expect(depositAmount(5250, 'es')).toBe('52,50 €')
    expect(depositAmount(500, 'en')).toBe('€5')
    expect(depositWhen('2026-12-15T09:00:00Z', 'Europe/Madrid', 'es')).toBe('martes 15 de diciembre a las 10:00')
    expect(depositWhen('2026-12-15T09:00:00Z', 'Europe/Madrid', 'en')).toBe('Tuesday 15 December at 10:00')
  })

  it('follows the record: English for English, Spanish otherwise', () => {
    expect(depositLanguage('en')).toBe('en')
    expect(depositLanguage('en-GB')).toBe('en')
    expect(depositLanguage('fr')).toBe('es')
    expect(depositLanguage(null)).toBe('es')
  })

  it('gives the link and the deadline', () => {
    const text = depositLinkText({ amountCents: 500, link: base.link, dueAt: base.dueAt, timeZone: base.timeZone, language: 'es' })
    expect(text).toContain(base.link)
    expect(text).toContain('viernes 11 de diciembre a las 10:00')
  })

  it('reminds, releases and thanks by first name', () => {
    expect(depositReminderText({ ...base, language: 'es' })).toMatch(/^Hola Lucía, aún no hemos recibido el depósito de 5 €/)
    expect(depositReminderText({ ...base, language: 'es' })).toContain(base.link)
    expect(depositReleasedText({ ...base, language: 'es' })).toContain('hemos tenido que liberar la hora')
    expect(depositReleasedText({ ...base, language: 'en' })).toContain('release the time')
    expect(depositPaidText({ ...base, language: 'es' })).toBe('¡Perfecto, Lucía! Hemos recibido tu pago. Tu cita del martes 15 de diciembre a las 10:00 está confirmada.')
  })

  it('fills each template variable from a source the automation runner knows', () => {
    const recipient = { firstName: 'Lucía', lastName: null, email: null }
    const context = { invoiceAmountOwed: '5,00 €', invoicePayLink: base.link, depositVisitAt: base.visitAt, depositDueAt: base.dueAt, clinicTimezone: base.timeZone, language: 'es' }
    const filled = DEPOSIT_TEMPLATE_BODIES.pending.sources.map((source) => automationFieldValue(recipient, source, context))
    expect(filled).toEqual(['Lucía', 'martes 15 de diciembre a las 10:00', '5,00 €', base.link, 'viernes 11 de diciembre a las 10:00'])
    for (const template of Object.values(DEPOSIT_TEMPLATE_BODIES)) {
      for (const body of [template.body.es, template.body.en]) {
        expect(body.match(/\{\{\d\}\}/g)).toHaveLength(template.sources.length)
      }
    }
  })
})

describe('the receptionist confirmation written from data', () => {
  it('carries the deposit link', () => {
    const details: BookedDetails = {
      moved: false,
      typeName: 'Primera visita',
      slot: { date: '2026-12-15', time: '10:00' },
      practitionerName: 'Marta Ríos',
      quiet: false,
      address: null,
      near: [],
      earlierOffer: false,
      noticeRuleMayApply: false,
      forSomeoneElse: false,
      deposit: { link: 'https://app.example/api/pay/tok', words: { es: 'Para confirmarla, paga el depósito aquí: https://app.example/api/pay/tok', en: 'To confirm it, pay here: https://app.example/api/pay/tok' } },
    }
    expect(confirmationInWords(details, 'es')).toContain('https://app.example/api/pay/tok')
    expect(confirmationInWords(details, 'en')).toContain('To confirm it')
  })
})
