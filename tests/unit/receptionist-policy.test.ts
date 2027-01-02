import { describe, expect, it } from 'vitest'
import { staffNoteInEnglish } from '../../utils/receptionistStaffNotesEn'
import { bookingRefusal, complaintIn, policyFor, refundIn, warningSignIn } from '../../utils/receptionistPolicy'

// What goes to a person whatever the model thinks (utils/receptionistPolicy.ts).
// It may only be surer than the model, never jumpier: the lists of what it
// must leave alone are the longer half on purpose.

describe('warningSignIn', () => {
  it.each([
    'Desde ayer me hormiguea todo el brazo derecho',
    'Mañana no llego. Además se me duerme la pierna izquierda.',
    'Me caí la semana pasada y me duele mucho la cadera',
    'Tengo mareos cada vez que giro el cuello',
    'No tengo fiebre pero se me duerme la mano',
    'He perdido fuerza en la mano',
    'I have tingling in my left hand since Monday',
  ])('hands over: %s', (text) => {
    expect(warningSignIn([text])).toBe(text)
  })

  it.each([
    // Pain, however strong, is the reason they come (NEW_PERSON_IN_PAIN).
    'Me duele muchísimo la espalda, cada vez más',
    'Sufro de migraña cada vez más intensa',
    'Tuve un accidente hace 6 años y desde entonces me duele el cuello',
    // Denied, or over.
    'No tengo mareos ni nada de eso',
    'Ya no se me duerme la mano, gracias',
    'Se me ha quitado el hormigueo, estoy mucho mejor',
    'I don\'t have any numbness',
    // Asking what the clinic treats.
    '¿Tratáis el vértigo?',
    '¿Esto sirve para los mareos?',
    // An illness given as the reason not to come (REASON_NOT_TO_COME).
    'Estoy con fiebre y no voy a poder ir mañana',
    'Mi hijo tiene fiebre, ¿podemos cambiar la cita?',
    'I have a fever, can we reschedule?',
    'Tengo dentista a esa hora y no llego',
    'Hola, quería pedir cita para el jueves',
  ])('leaves to the model: %s', (text) => {
    expect(warningSignIn([text])).toBeNull()
  })

  it('reads a fever with its reason in another message', () => {
    expect(warningSignIn(['Tengo fiebre', '¿Me puedes cancelar la cita de hoy?'])).toBeNull()
  })
})

describe('complaints and refunds', () => {
  it.each(['Quiero poner una queja por el trato', '¿Tenéis hoja de reclamaciones?', 'I want to complain about my last visit'])('a complaint: %s', (text) => expect(complaintIn([text])).toBe(text))
  it.each(['No me quejo, estoy muy contenta', 'Tengo quejas del vecino, llego tarde', 'La última sesión no me sirvió de nada'])('not one in so many words: %s', (text) => expect(complaintIn([text])).toBeNull())

  it.each(['Quiero que me devolváis el dinero', '¿Cuándo me llega el reembolso?', 'Necesito la devolución del importe del bono', 'I want a refund'])('a refund: %s', (text) => expect(refundIn([text])).toBe(text))
  it.each([
    '¿Y si no me gusta me devolvéis el dinero?',
    '¿Me podéis devolver la llamada?',
    'Os devuelvo el formulario firmado',
    'If I cancel, do I get a refund?',
  ])('not somebody asking for theirs: %s', (text) => expect(refundIn([text])).toBeNull())
})

describe('policyFor', () => {
  const turns = [{ direction: 'outbound', automated: true }, { direction: 'inbound', automated: false }]
  const form = { answers: [{ question: 'Motivo', answer: 'Se me duerme la mano derecha' }], turns }

  it('decides nothing for an ordinary message', () => {
    expect(policyFor({ theirs: ['Hola, ¿cuánto cuesta la primera visita?', null] })).toBeNull()
  })

  it('takes the strictest when two apply', () => {
    expect(policyFor({ theirs: ['Quiero que me devolváis el dinero', 'y se me duerme la pierna'] })?.topic).toBe('warning_sign')
  })

  it('reads the form only while nobody has answered them', () => {
    expect(policyFor({ theirs: ['Hola'], form })?.check).toBe('form_handed_over')
    expect(policyFor({ theirs: ['Hola'], form: { ...form, turns: [...turns, { direction: 'outbound', automated: false }] } })).toBeNull()
  })

  it('quotes what they wrote to the team', () => {
    expect(policyFor({ theirs: ['Se me duerme la pierna'] })?.reason).toContain('«Se me duerme la pierna»')
  })

  it.each(['My hand is numb and tingling since Monday', 'I want to complain', 'I want a refund'])('has its note in English for a US clinic: %s', (text) => {
    const reason = policyFor({ theirs: [text] })!.reason
    expect(staffNoteInEnglish(reason)).toContain(`"${text}"`)
    expect(staffNoteInEnglish(reason)).not.toMatch(/Ha escrito|Quiere|Pide/)
  })

  it('holds a new booking for a warning sign, and still moves a visit they have', () => {
    const sign = policyFor({ theirs: ['Se me duerme la pierna'] })
    expect(bookingRefusal(sign, { date: '2026-11-24', time: '10:00' })).toContain('goes to the chiropractor first')
    expect(bookingRefusal(sign, { date: '2026-11-24', time: '10:00', move_visit_on: '2026-11-20 10:00' })).toBeNull()
  })

  it('does not hold a booking for a complaint or a refund', () => {
    expect(bookingRefusal(policyFor({ theirs: ['Quiero un reembolso'] }), {})).toBeNull()
    expect(bookingRefusal(null, {})).toBeNull()
  })
})
