import { describe, expect, it } from 'vitest'
import { asMeta } from '../support/metaFlow'
import { FLOW_ROUTES, calendarFlowJson, readCalendarReply } from '../../server/utils/whatsappCalendarFlow'
import { createFlowKeyPair, decryptFlowRequest, encryptFlowResponse } from '../../server/utils/whatsappFlowCrypto'
import { calendarBonoLine, calendarDoneMessage, calendarFreeTimesLabel, calendarMessage, calendarNoTimesOnDay, calendarWhenWords, calendarWords, withoutAnsweredOtherDay } from '../../utils/whatsappCalendarWords'

const LANGUAGES = ['es', 'en', 'fr'] as const

describe('what Meta sends to the calendar', () => {
  it('is opened with the clinic\'s key and answered under the request\'s own', async () => {
    const { publicKey, privateKey } = await createFlowKeyPair()
    const meta = asMeta({ action: 'ping', version: '3.0' }, publicKey)
    const { request, key } = decryptFlowRequest(meta.envelope, privateKey)
    expect(request).toEqual({ action: 'ping', version: '3.0' })
    expect(meta.read(encryptFlowResponse({ data: { status: 'active' } }, key))).toEqual({ data: { status: 'active' } })
  })

  it('is refused when it was made for another key, or altered', async () => {
    const [ours, theirs] = await Promise.all([createFlowKeyPair(), createFlowKeyPair()])
    const { envelope } = asMeta({ action: 'ping' }, ours.publicKey)
    expect(() => decryptFlowRequest(envelope, theirs.privateKey)).toThrow()
    const altered = Buffer.from(envelope.encrypted_flow_data, 'base64')
    altered[0] = altered[0]! ^ 1
    expect(() => decryptFlowRequest({ ...envelope, encrypted_flow_data: altered.toString('base64') }, ours.privateKey)).toThrow()
  })
})

describe('the screens given to Meta', () => {
  const flow = calendarFlowJson('Clínica Quiropráctica Ejemplo de Nombre Muy Largo') as any
  const walk = (node: any, visit: (n: any) => void) => {
    if (Array.isArray(node)) node.forEach((n) => walk(n, visit))
    else if (node && typeof node === 'object') {
      visit(node)
      Object.values(node).forEach((n) => walk(n, visit))
    }
  }

  it('are the ones the routes name, each ending somewhere', () => {
    expect(flow.screens.map((s: any) => s.id).sort()).toEqual(Object.keys(FLOW_ROUTES).sort())
    for (const screen of flow.screens) {
      if (!FLOW_ROUTES[screen.id as keyof typeof FLOW_ROUTES].length) expect(screen.terminal).toBe(true)
      if (JSON.stringify(screen.layout).includes('"name":"complete"')) expect(screen.terminal).toBe(true)
      expect(screen.title.length).toBeLessThanOrEqual(30)
      expect(screen.layout.children.at(-1).type).toBe('Footer')
    }
  })

  it('open only on screens no other one leads to', () => {
    const reached = new Set(Object.values(FLOW_ROUTES).flat())
    for (const entry of ['TYPE', 'DAY', 'NOTICE'] as const) expect(reached.has(entry)).toBe(false)
  })

  // Meta, refusing it for a real clinic: "Following screens are not connected
  // with the rest of the screens: [NOTICE]. All screens should be connected."
  it('are all joined to each other, by no more routes than Meta takes', () => {
    const routes = Object.entries(FLOW_ROUTES).flatMap(([from, to]) => to.map((next) => [from, next] as const))
    expect(routes.length).toBeLessThanOrEqual(10)
    const joined = new Set(['TYPE'])
    for (let size = 0; size !== joined.size; ) {
      size = joined.size
      for (const [a, b] of routes) if (joined.has(a) || joined.has(b)) joined.add(a).add(b)
    }
    expect([...joined].sort()).toEqual(Object.keys(FLOW_ROUTES).sort())
  })

  it('can say no from any screen that asks the server something', () => {
    for (const screen of flow.screens) {
      if (JSON.stringify(screen.layout).includes('"name":"data_exchange"')) expect(FLOW_ROUTES[screen.id as keyof typeof FLOW_ROUTES]).toContain('NOTICE_AFTER')
    }
  })

  it('declare everything they show, with an example of each', () => {
    for (const screen of flow.screens) {
      const used = [...JSON.stringify(screen.layout).matchAll(/\$\{data\.(\w+)\}/g)].map((m) => m[1]!)
      expect(Object.keys(screen.data).sort()).toEqual(expect.arrayContaining([...new Set(used)].sort()))
      for (const [name, value] of Object.entries<any>(screen.data)) expect(value.__example__, `${screen.id}.${name}`).not.toBeUndefined()
      const fields = new Set<string>()
      walk(screen.layout, (n) => n.name && n.type && fields.add(n.name))
      for (const [, field] of JSON.stringify(screen.layout).matchAll(/\$\{form\.(\w+)\}/g)) expect(fields.has(field!)).toBe(true)
    }
  })

  it('keep a dropdown\'s label within Meta\'s 20 characters', () => {
    walk(flow, (n) => n.type === 'Dropdown' && expect(n.label.length).toBeLessThanOrEqual(20))
  })
})

describe('the words of the calendar', () => {
  it('fit where Meta puts them, in every language', () => {
    for (const language of LANGUAGES) {
      const w = calendarWords(language)
      for (const button of [w.continue, w.seeTimes, w.confirmMove, w.confirmBooking, w.backToChat]) expect(button.length, button).toBeLessThanOrEqual(35)
      for (const heading of [w.whatDoYouNeed, w.chooseDay, w.review, w.noTimesTitle, w.expiredTitle, w.doneTitle, w.goneTitle]) expect(heading.length, heading).toBeLessThanOrEqual(80)
      for (const label of [w.visitType, w.withWhom, w.anyone]) expect(label.length, label).toBeLessThanOrEqual(30)
      expect(w.chooseDay.length).toBeLessThanOrEqual(40)
      expect(calendarNoTimesOnDay(language, 'Marta Soler').length).toBeLessThanOrEqual(80)
      expect(calendarFreeTimesLabel(language, null).length).toBeLessThanOrEqual(30)
      for (const source of ['offer', 'reminder', 'recall'] as const) expect(calendarMessage(language, source).button.length).toBeLessThanOrEqual(30)
    }
  })

  it('say the visit, and nothing of the diary behind it', () => {
    const when = calendarWhenWords('es', '2027-01-07', '10:45')
    expect(when).toBe('jueves, 7 de enero, 10:45')
    expect(calendarDoneMessage('es', { kind: 'move', firstName: 'Lucía', when, visit: 'Seguimiento con Marta Soler', address: 'Calle Mayor 1' })).toBe(
      'Cita cambiada, Lucía.\n\n*jueves, 7 de enero, 10:45*\nSeguimiento con Marta Soler\nCalle Mayor 1\n\nSi necesitas cambiarla, escríbenos por aquí.',
    )
    expect(calendarBonoLine('es', 5)).toBe('Una sesión de tu bono. Te quedarán 4.')
    expect(calendarBonoLine('es', 2)).toBe('Una sesión de tu bono. Te quedará 1.')
  })

  it('lets the receptionist read past «Otro día» once the calendar has answered it', () => {
    const offer = { direction: 'outbound', sent_by_ai: true, body: 'Tengo el jueves a las 10' }
    const said = (body: string) => ({ direction: 'inbound', body })
    const taps = { es: 'Otro día', en: 'Another day', fr: 'Un autre jour' }
    for (const language of LANGUAGES) {
      const calendar = { direction: 'outbound', sent_by_ai: true, body: `${calendarMessage(language, 'offer').body}\n\n• x` }
      const tap = said(taps[language])
      // Nothing left to answer, and a time tapped afterwards still answers her offer.
      expect(withoutAnsweredOtherDay([offer, tap, calendar])).toEqual([offer])
      expect(withoutAnsweredOtherDay([offer, tap, calendar, tap, calendar, said('jueves 7 · 10:00')])).toEqual([offer, said('jueves 7 · 10:00')])
      // A question before it is still hers.
      expect(withoutAnsweredOtherDay([offer, said('¿Cuánto cuesta?'), tap, calendar])).toEqual([offer, said('¿Cuánto cuesta?'), tap])
    }
    // The calendar did not go: she answers.
    expect(withoutAnsweredOtherDay([offer, said('Otro día')])).toEqual([offer, said('Otro día')])
    // The line that went under her times before.
    expect(withoutAnsweredOtherDay([offer, { direction: 'outbound', sent_by_ai: true, body: 'Si no te va bien ninguno, aquí tienes todos los días.\n\n• Ver más horas' }])).toEqual([offer])
  })
})

describe('the message a phone sends as the calendar closes', () => {
  const reply = (answer: unknown) => readCalendarReply({ interactive: { type: 'nfm_reply', nfm_reply: { response_json: typeof answer === 'string' ? answer : JSON.stringify(answer) } } })
  it('is told apart from any other', () => {
    expect(reply({ flow_token: 'abc' })).toEqual({ token: 'abc', closed: false })
    expect(reply({ calendar: 'closed' })).toEqual({ token: null, closed: true })
    expect(reply({ colour: 'blue' })).toBeNull()
    expect(reply('not json')).toBeNull()
    expect(readCalendarReply({})).toBeNull()
  })
})
