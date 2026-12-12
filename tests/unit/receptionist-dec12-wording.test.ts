import { describe, expect, it, vi } from 'vitest'
import { draftBookingClaim, fixStyle, nameIsMale, styleNote, styleProblems, tidyOffer, withoutDraftClaim, FIXED_IN_CODE } from '../../utils/receptionistStyle'
import { confirmationInWords, type BookedDetails } from '../../utils/receptionistOffers'

vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
vi.mock('~/server/utils/receptionist', () => ({ findChiropractor: () => null, loadReceptionistCalendar: async () => ({}) }))
const { runReceptionistModel } = await import('../../server/utils/receptionistModel')

// How replies were worded in the first eleven days of December 2026, with
// invented people and clinics:
// - offers that asked "¿Cuál te viene mejor?" twice, asked it before the
//   times, opened with "Ambas citas son con …", asked for the details twice
//   or before the times, or asked two different questions;
// - confirmations written in code naming the diary's type ("Reservado:
//   Oferta Primera visita", "Reservado: Ajuste 30"), lists in **bold**, and a
//   moved visit called by another type than its own;
// - "mi compañera, la quiropráctica" beside times with a man;
// - drafts (no book_appointment) saying "te lo dejo reservado".

const TEAM = ['Bruno Ferrer', 'Lidia Campos']

describe('one question, after the times', () => {
  it('drops a bare "which" question asked before the times when another follows them', () => {
    const text = 'La parada más cercana es Plaza Norte, a cinco minutos andando. ¿Cuál te viene mejor?\n\nTengo el miércoles 16 de diciembre a las 15:00 o el jueves 17 de diciembre a las 16:30, con Lidia. ¿Cuál prefieres?'
    expect(tidyOffer(text)).toBe('La parada más cercana es Plaza Norte, a cinco minutos andando.\n\nTengo el miércoles 16 de diciembre a las 15:00 o el jueves 17 de diciembre a las 16:30, con Lidia. ¿Cuál prefieres?')
    expect(styleProblems(text, TEAM)).toContain('offer_order')
    expect(FIXED_IN_CODE).toContain('offer_order')
  })

  it('keeps the question that names the times and drops the bare one', () => {
    const text = 'Gracias por contarlo. ¿Cuál te viene mejor?\n\nAmbas citas son con Lidia. ¿Cuál prefieres, el lunes 21 de diciembre a las 16:30 o el martes 22 de diciembre a las 10:00?'
    expect(fixStyle(text, TEAM)).toBe('Gracias por contarlo.\n\nTengo estas dos horas con Lidia. ¿Cuál prefieres, el lunes 21 de diciembre a las 16:30 o el martes 22 de diciembre a las 10:00?')
  })

  it('moves a lone question asked before a list of times to after it', () => {
    const text = '¿Cuál te viene mejor?\n\nLas dos opciones son con Lidia, la quiropráctica:\n- Viernes 18 de diciembre a las 13:00\n- Martes 22 de diciembre a las 12:30'
    expect(tidyOffer(text)).toBe('Las dos opciones son con Lidia, la quiropráctica:\n- Viernes 18 de diciembre a las 13:00\n- Martes 22 de diciembre a las 12:30\n\n¿Cuál te viene mejor?')
  })

  it('asks for the details once, after the question, not before the times', () => {
    const text = '¿Cuál te viene mejor? Para reservarla necesito tu nombre y apellidos y tu email.\n\nAmbas citas son con Bruno, el quiropráctico. ¿Cuál prefieres: el lunes 14 de diciembre a las 9:30 o el martes 15 de diciembre a las 17:00? Cuando me lo indiques, necesito también tu nombre y apellidos y tu email.'
    expect(tidyOffer(text)).toBe('Tengo estas dos horas con Bruno, el quiropráctico. ¿Cuál prefieres: el lunes 14 de diciembre a las 9:30 o el martes 15 de diciembre a las 17:00? Cuando me lo indiques, necesito también tu nombre y apellidos y tu email.')
  })

  it('puts "Ambas citas son con …" after the times when a statement names them', () => {
    const text = 'Ambas citas son con Bruno, el quiropráctico. Para la primera visita tengo el lunes 14 de diciembre a las 9:30 o el martes 15 de diciembre a las 16:00. ¿Cuál te viene mejor?'
    expect(tidyOffer(text)).toBe('Para la primera visita tengo el lunes 14 de diciembre a las 9:30 o el martes 15 de diciembre a las 16:00. Ambas citas son con Bruno, el quiropráctico. ¿Cuál te viene mejor?')
  })

  it('keeps the cancel-meanwhile question after the times, and the first "which" after them', () => {
    const text = 'Tu cita es el lunes 14 de diciembre a las 18:00, con Lidia. Tengo:\n\n- Miércoles 16 de diciembre a las 19:40\n- Lunes 21 de diciembre a las 18:00\n\n¿Cuál te viene mejor? Mientras tanto, ¿te quito la cita del lunes 14 de diciembre a las 18:00?\n\nLas dos opciones son con Lidia. ¿Cuál prefieres?'
    const tidied = tidyOffer(text)
    expect(tidied).toBe('Tu cita es el lunes 14 de diciembre a las 18:00, con Lidia. Tengo:\n\n- Miércoles 16 de diciembre a las 19:40\n- Lunes 21 de diciembre a las 18:00\n\n¿Cuál te viene mejor? Mientras tanto, ¿te quito la cita del lunes 14 de diciembre a las 18:00?\n\nLas dos opciones son con Lidia.')
    expect(styleProblems(tidied, TEAM)).not.toContain('two_questions')
  })

  it('sends back a reply asking two questions, unless the second is the cancel-meanwhile one', () => {
    const two = 'El martes 15 a las 15:30 no hay hueco. Tengo ese día a las 18:00 o a las 18:30, con Bruno. ¿Cuál te viene mejor? ¿Te lo cambio y mientras tanto cancelo la cita del lunes 14 a las 15:30?'
    expect(styleProblems(two, TEAM)).toContain('two_questions')
    expect(FIXED_IN_CODE).not.toContain('two_questions')
    expect(styleNote(['two_questions'])).toMatch(/Ask one, at the end/)
    const allowed = 'Tengo el lunes 21 a las 15:45 o el martes 22 a las 16:30, con Bruno. ¿Cuál te viene mejor? ¿Te quito mientras tanto la cita del lunes 14 a las 16:00?'
    expect(styleProblems(allowed, TEAM)).not.toContain('two_questions')
  })

  it('leaves a well-ordered offer untouched', () => {
    const text = 'Tengo el miércoles 9 de diciembre a las 17:30 o el miércoles 16 de diciembre a las 17:15, con Lidia. ¿Cuál te viene mejor?'
    expect(tidyOffer(text)).toBe(text)
    expect(styleProblems(text, TEAM)).toEqual([])
  })
})

describe('types and Markdown', () => {
  const details: BookedDetails = { moved: false, typeName: 'Oferta Primera visita', slot: { date: '2027-01-07', time: '16:00' }, practitionerName: 'Lidia Campos', quiet: false, address: 'Calle Inventada 3, Valencia', near: [], earlierOffer: false, noticeRuleMayApply: false, forSomeoneElse: false }

  it('a confirmation written in code says "tu primera visita" or "tu cita", never the diary\'s name', () => {
    expect(confirmationInWords(details, 'es')).toBe('Reservado: tu primera visita el jueves 7 de enero a las 16:00, con Lidia. Estamos en Calle Inventada 3, Valencia. Te llegará también la confirmación.')
    const regular = { ...details, typeName: 'Ajuste 30', address: null, slot: { date: '2027-01-11', time: '17:00' } }
    expect(confirmationInWords(regular, 'es')).toBe('Reservado: tu cita el lunes 11 de enero a las 17:00, con Lidia. Te llegará también la confirmación.')
    expect(confirmationInWords(regular, 'en')).toMatch(/^Booked: your visit on Monday 11 January at 17:00/)
    expect(confirmationInWords({ ...details, address: null }, 'fr')).toMatch(/^C'est réservé : votre première visite le/)
  })

  it('takes the asterisks of Markdown bold out', () => {
    const text = 'Tienes dos citas:\n\n- __Jueves 10 de diciembre a las 18:30__, con Lidia.\n- **Martes 15 de diciembre a las 11:00**, con Bruno.'
    expect(styleProblems(text, TEAM)).toContain('markdown')
    expect(fixStyle(text, TEAM)).toBe('Tienes dos citas:\n\n- Jueves 10 de diciembre a las 18:30, con Lidia.\n- Martes 15 de diciembre a las 11:00, con Bruno.')
  })

  it('sends back a type name with a number in it, as the diary has it', () => {
    expect(styleProblems('- Ajuste 30: 30 minutos, 50 € por sesión.', TEAM, { typeNames: ['Ajuste 30', 'Primera visita'] })).toContain('type_name')
  })

  it('calls a moved visit "tu cita" when the reply names another type than its own', () => {
    const text = 'Hecho: tu cita de revisión queda cambiada al jueves 17 de diciembre a las 12:30, con Lidia.'
    expect(styleProblems(text, TEAM, { visitType: 'Mantenimiento' })).toContain('other_type')
    expect(fixStyle(text, TEAM, { visitType: 'Mantenimiento' })).toBe('Hecho: tu cita queda cambiada al jueves 17 de diciembre a las 12:30, con Lidia.')
    expect(fixStyle('Tu sesión de mantenimiento queda el jueves a las 12:30.', TEAM, { visitType: 'Mantenimiento' })).toBe('Tu sesión de mantenimiento queda el jueves a las 12:30.')
  })
})

describe('"mi compañera, la quiropráctica" beside times with a man', () => {
  it('names him instead', () => {
    const text = 'La primera visita dura 60 minutos. Mi compañera, la quiropráctica, valorará tu lumbalgia en esa visita. Tengo el viernes 11 de diciembre a las 16:00 o el lunes 14 de diciembre a las 9:30, con Bruno. ¿Cuál te viene mejor?'
    expect(styleProblems(text, TEAM)).toContain('colleague_gender')
    expect(fixStyle(text, TEAM)).toBe('La primera visita dura 60 minutos. Bruno, el quiropráctico, valorará tu lumbalgia en esa visita. Tengo el viernes 11 de diciembre a las 16:00 o el lunes 14 de diciembre a las 9:30, con Bruno. ¿Cuál te viene mejor?')
  })

  it('reads who the times are with from the offer when given', () => {
    const text = 'Mi compañera, la quiropráctica, lo valorará. Tengo el viernes 11 a las 16:00 o el lunes 14 a las 9:30. ¿Cuál te viene mejor?'
    expect(fixStyle(text, TEAM, { offeredWith: ['Bruno Ferrer'] })).toMatch(/^Bruno, el quiropráctico, lo valorará\./)
    expect(fixStyle(text, TEAM, { offeredWith: ['Lidia Campos'] })).toBe(text)
  })

  it('leaves it for a woman, a handover with no times, and names it cannot tell', () => {
    expect(fixStyle('Mi compañera, la quiropráctica, te escribirá en breve.', TEAM)).toBe('Mi compañera, la quiropráctica, te escribirá en breve.')
    expect(nameIsMale('Bruno')).toBe(true)
    expect(nameIsMale('Raúl')).toBe(true)
    expect(nameIsMale('Marion')).toBe(false)
    expect(nameIsMale('Rocío')).toBe(false)
    expect(nameIsMale('Lidia')).toBe(false)
  })
})

describe('a draft that says it booked', () => {
  it('is a sentence stating a booking at a time nothing booked', () => {
    expect(draftBookingClaim('El martes 15 a las 9:00 te lo dejo reservado.', new Set(), new Set())).toBe('El martes 15 a las 9:00 te lo dejo reservado.')
    expect(draftBookingClaim('Te confirmo el lunes 14 a las 16:30. Mi compañera te escribirá para confirmarlo.', new Set(), new Set())).toBe('Te confirmo el lunes 14 a las 16:30.')
    // An offer, a condition, or the visit they already have, restated.
    expect(draftBookingClaim('¿Te reservo el martes 15 a las 9:00?', new Set(), new Set())).toBeNull()
    expect(draftBookingClaim('Si te encaja, te lo reservo el martes 15 a las 9:00.', new Set(), new Set())).toBeNull()
    expect(draftBookingClaim('Te confirmo tu cita del jueves 17 a las 15:00.', new Set(), new Set(['15:00']))).toBeNull()
  })

  it('is turned into a proposal when it says so again', () => {
    expect(withoutDraftClaim('Te confirmo el lunes 14 a las 16:30. Mi compañera te escribirá para confirmarlo.', new Set(), new Set())).toBe('Te propongo el lunes 14 a las 16:30. Mi compañera te escribirá para confirmarlo.')
    expect(withoutDraftClaim('El martes 15 a las 9:00 te lo dejo reservado.', new Set(), new Set())).toBe('El martes 15 a las 9:00 se lo paso a mi compañera para que te lo confirme.')
  })

  type Turn = { stop_reason: string; content: unknown[] }
  const fake = (turns: Turn[]) => ({ messages: { create: vi.fn(async () => ({ ...turns.shift()!, usage: { input_tokens: 1, output_tokens: 1 } })) } }) as any
  const says = (text: string): Turn => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] })
  const base = { model: 'm', maxTokens: 100, system: { clinic: 'C', role: 'R', conversation: '' } as any, messages: [{ role: 'user' as const, content: 'El martes a las 9 me va bien' }], internalNotes: [], logLabel: 'test' }

  it('goes back once to the model with no book tool, and is mended the second time', async () => {
    const client = fake([says('El martes 15 a las 9:00 te lo dejo reservado.'), says('Te confirmo el martes 15 a las 9:00.')])
    const run = await runReceptionistModel(client, base)
    expect(run.checks).toEqual(['draft_claim_rewritten', 'draft_claim_mended'])
    expect(run.text).toBe('Te propongo el martes 15 a las 9:00.')
    expect(JSON.stringify(client.messages.create.mock.calls[1][0].messages.at(-1).content)).toMatch(/you cannot book/)
  })

  it('is not checked when it can book: unbookedClaim is', async () => {
    const client = fake([says('Perfecto, te espero el martes.')])
    const run = await runReceptionistModel(client, { ...base, book: async () => ({ content: 'Booked.', isError: false }) })
    expect(run.checks).not.toContain('draft_claim_rewritten')
  })
})
