import { describe, expect, it } from 'vitest'
import { closedTeamDates, teamAnswersOn, withTeamBackOn } from '../../utils/receptionistHandover'
import { handoverReminderDecision, handoverTaskTitle, isDaytime, isVisitSoonHandover, withOwnCancellation } from '../../utils/handoverReminder'
import { isAwayMessage } from '../../utils/receptionistAwayMessage'
import { acceptedProposalTime, declinesProposal, teamProposal } from '../../utils/receptionistTeamTimes'
import { autoReplyHeldBack, closesTheMatter, isSharedPost, needsNoAnswer, personsConversation, sentBySystem, vendorPitch } from '../../utils/receptionistAutoReply'
import { pausedMessageDue } from '../../utils/receptionistPausedUnanswered'
import { bareOnlyClaim, claimCovered } from '../../utils/receptionistFullClaims'
import { daysNamed } from '../../utils/receptionistAskedTimes'

const MADRID = 'Europe/Madrid'
const day: [string, string][] = [['09:00', '20:00']]
const WEEK = { mon: day, tue: day, wed: day, thu: day, fri: [], sat: [], sun: [] }

describe('the day the team answers, with the diary blocked', () => {
  const block = (practitionerId: string | null, starts_at: string, ends_at: string) => ({ practitionerId, starts_at, ends_at })
  it('skips a Christmas closure, and dates a day that far off', () => {
    const closed = closedTeamDates({ from: '2026-12-25', days: 46, timeZone: MADRID, clinicHours: WEEK, members: [{ id: 'a', hours: null }, { id: 'b', hours: null }], blocks: [block('a', '2026-12-23T23:00:00Z', '2027-01-03T23:00:00Z'), block('b', '2026-12-23T23:00:00Z', '2027-01-03T23:00:00Z')] })
    expect(closed.has('2026-12-28')).toBe(true)
    expect(closed.has('2027-01-04')).toBe(false)
    const back = teamAnswersOn(new Date('2026-12-25T15:30:00Z'), MADRID, WEEK, closed)
    expect(back).toEqual({ date: '2027-01-04', spanish: 'el lunes 4 de enero', english: 'on Monday 4 January' })
    expect(withTeamBackOn('Mi compañera lo revisará en breve.', back)).toContain('el lunes 4 de enero')
  })
  it('is open with one of them working, or part of the day free', () => {
    const base = { from: '2026-12-28', days: 1, timeZone: MADRID, clinicHours: WEEK, members: [{ id: 'a', hours: null }, { id: 'b', hours: null }] }
    expect(closedTeamDates({ ...base, blocks: [block('a', '2026-12-27T23:00:00Z', '2026-12-28T23:00:00Z')] }).size).toBe(0)
    expect(closedTeamDates({ ...base, blocks: [block(null, '2026-12-28T08:00:00Z', '2026-12-28T12:00:00Z')] }).size).toBe(0)
    expect(closedTeamDates({ ...base, blocks: [block(null, '2026-12-28T08:00:00Z', '2026-12-28T12:00:00Z'), block(null, '2026-12-28T12:00:00Z', '2026-12-28T19:00:00Z')] }).has('2026-12-28')).toBe(true)
  })
  it('a room out of use closes nothing', () => {
    expect(closedTeamDates({ from: '2026-12-28', days: 1, timeZone: MADRID, clinicHours: WEEK, members: [], blocks: [{ ...block(null, '2026-12-27T23:00:00Z', '2026-12-28T23:00:00Z'), roomId: 'r' }] }).size).toBe(0)
  })
  it('does not call today open when it is closed', () => {
    expect(teamAnswersOn(new Date('2026-12-28T10:00:00Z'), MADRID, WEEK, new Set(['2026-12-28']))?.spanish).toBe('mañana')
  })
})

describe('a handover with a visit within the day', () => {
  const now = new Date('2026-12-21T10:00:00Z')
  it('says it in the title, and is reminded with the clinic closed', () => {
    const title = handoverTaskTitle('Ana', 'La operan y quiere aplazar.', '2026-12-22T17:30:00Z', MADRID, now)
    expect(title).toBe('Responder a Ana (cita mañana a las 18:30): La operan y quiere aplazar.')
    expect(isVisitSoonHandover(title)).toBe(true)
    expect(handoverTaskTitle('Ana', 'x', '2026-12-21T17:30:00Z', MADRID, now)).toContain('(cita hoy a las 18:30)')
    expect(handoverTaskTitle('Ana', 'x', null, MADRID, now)).toBe('Responder a Ana: x')
    expect(isVisitSoonHandover('Responder a Ana: tiene cita mañana')).toBe(false)
    const task = { created_at: '2026-12-21T17:00:00Z', due_at: '2026-12-21T19:00:00Z' }
    expect(handoverReminderDecision(task, null, false, new Date('2026-12-21T19:30:00Z'), true)).toBe('remind')
  })
  it('by day only', () => {
    expect(isDaytime(new Date('2026-12-21T19:30:00Z'), MADRID)).toBe(true)
    expect(isDaytime(new Date('2026-12-21T23:30:00Z'), MADRID)).toBe(false)
  })
  it('owns up to what it cancelled itself', () => {
    expect(withOwnCancellation('La cita ya figuraba cancelada. Quiere reservar en enero.', '2026-12-18T17:00:00Z', MADRID)).toBe('La cita la he cancelado yo, a las 18:00, porque lo pidió. Quiere reservar en enero.')
    expect(withOwnCancellation('La cita ya figuraba cancelada.', null, MADRID)).toBe('La cita ya figuraba cancelada.')
  })
})

describe("the phone's own messages", () => {
  it('are told apart by when they go out', () => {
    expect(isAwayMessage('"Mensaje automático" En estos momentos estamos cerrados por vacaciones.', 3)).toBe(true)
    expect(isAwayMessage('¡Hola! Gracias por comunicarte con la clínica.', -1.8)).toBe(true)
    expect(isAwayMessage('Gracias por comunicarte con la clínica.', 600)).toBe(false)
    expect(isAwayMessage('ok', 1)).toBe(false)
    expect(isAwayMessage('¡Buenas! Te explico cómo acceder a la consulta para que no tengas problemas al llegar. La entrada está un poco escondida, junto a la zapatería, y el ascensor queda al fondo a la derecha.', 4)).toBe(false)
    expect(isAwayMessage('Felices Fiestas', 9)).toBe(false)
    expect(isAwayMessage('Vale!', 4)).toBe(false)
    expect(isAwayMessage('Estamos cerrados', null)).toBe(false)
  })
  it('are nobody answering', () => {
    expect(sentBySystem({ origin: 'auto_reply' })).toBe(true)
    expect(sentBySystem({ origin: 'business_app' })).toBe(false)
  })
})

describe('what the team proposes by hand', () => {
  const sent = '2026-12-24'
  it('is read when it is one day', () => {
    expect(teamProposal('hola, 28 de diciembre a las 18h?', sent)).toEqual({ date: '2026-12-28', times: ['18:00'] })
    expect(teamProposal('mañana puedes venir mejor a las 16:30h, en vez de 17h?', sent)).toEqual({ date: '2026-12-25', times: ['16:30', '17:00'] })
    expect(teamProposal('el martes a las 16:00h', sent)).toEqual({ date: '2026-12-29', times: ['16:00'] })
    expect(teamProposal('martes 11:45 o 13h?', sent)).toEqual({ date: '2026-12-29', times: ['11:45', '13:00'] })
    expect(teamProposal('Hola Ana, el 28 te va bien a las 17:30?', '2026-12-25')).toEqual({ date: '2026-12-28', times: ['17:30'] })
  })
  it('and not otherwise', () => {
    for (const s of ['Si Lunes 11h y Martes 10h', 'Hola, ¿qué tal?', 'a las 13h no', 'ya no queda nada el lunes a las 17:00', '']) expect(teamProposal(s, sent)).toBeNull()
  })
  it('is accepted by the time, or by a yes to the only one', () => {
    const two = { date: '2026-12-29', times: ['11:45', '13:00'] }
    const one = { date: '2026-12-28', times: ['18:00'] }
    expect(acceptedProposalTime(two, ['11,45'])).toBe('11:45')
    expect(acceptedProposalTime(two, ['Vale'])).toBeNull()
    expect(acceptedProposalTime(one, ['Ok. Perfecto'])).toBe('18:00')
    expect(acceptedProposalTime(one, ['a las 6 perfecto'])).toBe('18:00')
    for (const s of ['No', '¿Puede ser a las 19:00?', 'mejor el martes', 'a las 17:00 sí', 'gracias', 'Intentaré ir, te confirmo mañana']) expect(acceptedProposalTime(one, [s])).toBeNull()
    expect(declinesProposal(['No puedo ese día'])).toBe(true)
  })
  it('an hour beside a weekday is not a date', () => {
    expect(daysNamed('lunes 11h', sent)).toEqual(['2026-12-28'])
    expect(daysNamed('el lunes 11 a las 9:00', sent)).toEqual(['2027-01-11'])
  })
})

describe('what waits for nobody', () => {
  it('is a goodbye, a greeting, a reel, a tap on Confirmar', () => {
    for (const s of ['Felices Fiestas!!🩷😘', 'Hasta el jueves', 'Confirmar', 'Muchas gracias, que tengáis buen día', '(story_mention)', 'https://www.instagram.com/reel/abc/', 'Igualmente, feliz Navidad a todos, disfrutad el día', '👍']) expect(needsNoAnswer([s]), s).toBe(true)
  })
  it('and not anything that asks', () => {
    for (const s of ['Felices fiestas, ¿a qué hora era?', 'Hasta el jueves no puedo', 'Feliz navidad, quiero cambiar la cita', 'No', 'No gracias', 'El jueves', 'Me duele mucho', 'Igualmente, mañana vendrá él, para que lo tengas en cuenta', 'Necesito que respondáis']) expect(needsNoAnswer([s]), s).toBe(false)
    expect(needsNoAnswer([])).toBe(false)
  })
  it('opens no task in a paused conversation', () => {
    const at = (m: number) => new Date(Date.parse('2026-12-25T13:00:00Z') - m * 60_000).toISOString()
    const now = new Date('2026-12-25T13:00:00Z')
    expect(pausedMessageDue([{ direction: 'inbound', body: 'Confirmar', createdAt: at(70) }], null, now)).toBe(false)
    expect(pausedMessageDue([{ direction: 'inbound', body: '¿Tenéis hueco?', createdAt: at(70) }], null, now)).toBe(true)
  })
})

describe('whose answer it is', () => {
  const now = new Date('2026-12-17T14:00:00Z')
  const ago = (m: number) => new Date(now.getTime() - m * 60_000).toISOString()
  const person = (body: string, m: number) => ({ direction: 'outbound', sentByAi: false, automated: false, createdAt: ago(m), body })
  const theirs = (body: string, m: number) => ({ direction: 'inbound', sentByAi: false, createdAt: ago(m), body })
  it("is not a colleague's when they had closed the matter hours before", () => {
    expect(autoReplyHeldBack([person('Hecho, te apunto el jueves a las 17:00', 180), theirs('¿Me puedes buscar otra hora?', 1)], now)).toBeNull()
    expect(autoReplyHeldBack([person('¿Podemos cambiar tu cita a las 14:30?', 160), theirs('Sí', 1)], now)).toBe('person')
    expect(autoReplyHeldBack([person('Hecho', 20), theirs('Otra cosa', 1)], now)).toBe('person')
    // Not known what it said: as before.
    expect(autoReplyHeldBack([{ ...person('', 180), body: undefined }, theirs('Hola', 1)], now)).toBe('person')
  })
  it('reads a proposal as open', () => {
    expect(closesTheMatter('A las 20:00 puedo')).toBe(false)
    expect(closesTheMatter('Perfecto, apuntada')).toBe(true)
  })
  it("is the team's own conversation when they are having it and it is about something else", () => {
    const chat = [person('Necesitarás un cuarzo', 300), person('Te digo cuál', 299), person('Mándame fotos', 298)]
    expect(personsConversation([...chat, theirs('¿Este vale o más grande?', 1)])).toBe(true)
    expect(personsConversation([...chat, theirs('¿Tenéis hora el martes?', 1)])).toBe(false)
    expect(personsConversation([chat[0]!, theirs('¿Este vale?', 1)])).toBe(false)
  })
})

it('knows a vendor and a shared post', () => {
  expect(vendorPitch(['Hola! Ayudamos a clínicas como la tuya a conseguir más clientes'])).toBe(true)
  expect(vendorPitch(['Me duele la espalda, vi vuestro negocio en el mapa'])).toBe(false)
  expect(vendorPitch(['Me ha gustado mucho tu perfil. ¿Podrías recomendarme a alguien en Madrid?'])).toBe(false)
  expect(isSharedPost('(ig_reel)')).toBe(true)
  expect(isSharedPost('Mira esto (ig_reel)')).toBe(false)
})

describe('claims about days nobody looked at', () => {
  const source = (from: string, to: string) => ({ from, to, groups: [] })
  it('are told from those somebody did', () => {
    expect(claimCovered({ from: '2026-12-29', to: '2026-12-30' }, [source('2026-12-25', '2027-01-07')])).toBe(true)
    expect(claimCovered({ from: '2026-12-29', to: '2027-01-20' }, [source('2026-12-25', '2027-01-07')])).toBe(false)
    expect(claimCovered({ from: '2026-12-29', to: '2027-01-20' }, [source('2027-01-08', '2027-02-07'), source('2026-12-25', '2027-01-07')])).toBe(true)
  })
  it('reads "el único hueco" with no dates to it', () => {
    expect(bareOnlyClaim('Es el único hueco libre por ahora: el martes 5 a las 9:00.', '2026-12-23', '2027-02-06')?.named).toEqual(['09:00'])
    expect(bareOnlyClaim('Tengo el martes 5 a las 9:00.', '2026-12-23', '2027-02-06')).toBeNull()
  })
})
