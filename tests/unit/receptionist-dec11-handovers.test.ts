import { describe, expect, it, vi, beforeEach } from 'vitest'
import { addressedToTeamMember, answersWhatAPersonAsked, handoverStillOpen, HANDOVER_STALE_HOURS, onlySaysItWasAMistake, type WordedMessage } from '../../utils/receptionistAutoReply'
import { withoutStaleCorrection } from '../../utils/receptionistHistory'
import { bodyImageSent, conditionNotTreated, introducedAsSomeoneElse } from '../../utils/receptionistFollowThrough'
import { handoverReminderDecision, isRedFlagHandover } from '../../utils/handoverReminder'
import { hoursTheTeamAnswers, teamAnswersOn, withTeamBackOn } from '../../utils/receptionistHandover'
import { formSymptomToHandOver, namesWarningSign, oldInjuryHandOverRefusal } from '../../utils/receptionistLeadOrigin'
import { NEW_PERSON_IN_PAIN } from '../../utils/receptionistBaseRules'
import type { BusinessHours } from '../../utils/businessHours'

// What the reviews of 4-11 Dec 2026 found about handovers, with invented
// people and clinics.

const mocked = vi.hoisted(() => ({ announced: [] as string[] }))
vi.mock('#supabase/server', () => ({ serverSupabaseServiceRole: () => null }))
vi.mock('~/server/utils/receptionist', () => ({ findChiropractor: () => null, loadReceptionistCalendar: async () => ({}), receptionistHandlesNewLeads: async () => true }))
vi.mock('~/server/utils/receptionistSend', () => ({ announceHandover: async (_s: unknown, _a: unknown, _t: unknown, _n: unknown, reason: string) => { mocked.announced.push(reason) } }))
vi.mock('~/server/utils/receptionistPause', () => ({ isAiPaused: async () => false }))

const said = (direction: 'inbound' | 'outbound', at: string, body: string, who: 'person' | 'ai' | 'system' = 'person'): WordedMessage => ({
  direction,
  body,
  createdAt: at,
  sentByAi: direction === 'outbound' && who === 'ai',
  automated: direction === 'outbound' && who === 'system',
})

describe('An answer to what a person from the clinic asked or proposed (7 and 9 Dec)', () => {
  it('is that person\'s: the mobile number the owner asked for', () => {
    expect(answersWhatAPersonAsked([
      said('outbound', '2026-12-07T09:20:00Z', '¿Me pasas tu móvil para el registro?'),
      said('inbound', '2026-12-07T09:53:00Z', '612 000 111'),
    ])).toBe(true)
  })

  it('is that person\'s: a time the owner offered, accepted', () => {
    expect(answersWhatAPersonAsked([
      said('outbound', '2026-12-09T08:45:00Z', 'Hi Lena! If you cannot make 17:30 I can see you at 8pm, would that suit you?'),
      said('inbound', '2026-12-09T08:51:00Z', 'Absolutely yes. Thank you so much'),
    ])).toBe(true)
  })

  it('is not when the last thing before it was the receptionist or a reminder', () => {
    expect(answersWhatAPersonAsked([
      said('outbound', '2026-12-09T08:45:00Z', '¿Te va bien a las 18:00?', 'ai'),
      said('inbound', '2026-12-09T08:51:00Z', 'Sí'),
    ])).toBe(false)
    expect(answersWhatAPersonAsked([
      said('outbound', '2026-12-09T08:45:00Z', 'Recuerda tu cita mañana a las 10:00. ¿Confirmas?', 'system'),
      said('inbound', '2026-12-09T08:51:00Z', 'Confirmar'),
    ])).toBe(false)
  })

  it('is not when the person only said something, asking nothing', () => {
    expect(answersWhatAPersonAsked([
      said('outbound', '2026-12-09T08:45:00Z', 'Listo, te he dejado la factura en la app.'),
      said('inbound', '2026-12-09T08:51:00Z', 'Perfecto, otra cosa: quiero cambiar la cita'),
    ])).toBe(false)
  })

  it('is not a day later', () => {
    expect(answersWhatAPersonAsked([
      said('outbound', '2026-12-07T08:45:00Z', '¿Me pasas tu móvil?'),
      said('inbound', '2026-12-08T09:51:00Z', 'Hola, ¿tenéis hora el lunes?'),
    ])).toBe(false)
  })
})

describe('A personal message written to somebody of the team by name (11 Dec)', () => {
  const team = ['Ingrid Sola', 'Tomás Rey']

  it('is theirs', () => {
    expect(addressedToTeamMember(['Hey Ingrid . . . I made this for you: https://example.test/doc', 'Follow the instructions at the top'], team)).toBe('Ingrid Sola')
    expect(addressedToTeamMember(['Hola Tomás! Gracias por todo, eres un sol'], team)).toBe('Tomás Rey')
  })

  it('is still the receptionist\'s when it is about a visit', () => {
    expect(addressedToTeamMember(['Dr. Tomás, buenas noches, la próxima semana la tengo comprometida', '¿Podemos hacer la próxima sesión después de navidad?'], team)).toBeNull()
  })

  it('needs the name to open the message', () => {
    expect(addressedToTeamMember(['Me lo recomendó Ingrid, ¿qué precio tiene?'], team)).toBeNull()
    expect(addressedToTeamMember(['Hola buenas, una pregunta'], team)).toBeNull()
  })
})

describe('A "correction" of a reply from another day (11 Dec)', () => {
  const tz = 'Europe/Madrid'
  const reply = 'I cannot open links, so I have passed your document to my colleague.\n\nI also need to correct my earlier reply. There is no visit for you today, Friday 11 December.'

  it('is dropped when the receptionist has written nothing today', () => {
    expect(withoutStaleCorrection(reply, ['2026-12-09T14:00:00Z'], new Date('2026-12-11T11:54:00Z'), tz)).toBe('I cannot open links, so I have passed your document to my colleague.')
  })

  it('stands when it corrects something written today', () => {
    expect(withoutStaleCorrection(reply, ['2026-12-11T09:00:00Z'], new Date('2026-12-11T11:54:00Z'), tz)).toBe(reply)
    const spanish = 'Antes de reservar, corrijo mi mensaje anterior: la cita del viernes 11 todavía no está reservada.'
    expect(withoutStaleCorrection(spanish, ['2026-12-04T16:00:00Z'], new Date('2026-12-04T16:05:00Z'), tz)).toBe(spanish)
  })

  it('leaves a reply that is nothing but the correction, and one that corrects nothing', () => {
    const only = 'Corrijo mi mensaje anterior: no tienes cita hoy.'
    expect(withoutStaleCorrection(only, ['2026-12-09T14:00:00Z'], new Date('2026-12-11T11:54:00Z'), tz)).toBe(only)
    expect(withoutStaleCorrection('Tu cita es el lunes a las 10:00.', [], new Date('2026-12-11T11:54:00Z'), tz)).toBe('Tu cita es el lunes a las 10:00.')
  })
})

describe('"Soy <name>" from somebody else\'s phone (10 Dec)', () => {
  const owner = { firstName: 'Carmen', lastName: 'Vidal Ruiz' }

  it('is somebody else', () => {
    expect(introducedAsSomeoneElse(['Hola, soy Bruno Ortega, quería una cita para el jueves'], owner)).toBe('Bruno Ortega')
    expect(introducedAsSomeoneElse(['Buenas', 'Me llamo Bruno'], owner)).toBe('Bruno')
  })

  it('is the owner when it is their own name, and nobody when it is not a name', () => {
    expect(introducedAsSomeoneElse(['Hola, soy Carmen'], owner)).toBeNull()
    expect(introducedAsSomeoneElse(['Soy nueva, ¿tenéis hora?'], owner)).toBeNull()
    expect(introducedAsSomeoneElse(['Soy la madre de Bruno'], owner)).toBeNull()
  })
})

describe('book_appointment for somebody who is not the record\'s owner, or for a condition the clinic does not list', () => {
  const ctx = (extra: Record<string, unknown>) =>
    ({
      event: {},
      service: {},
      accountId: 'a1',
      timeZone: 'Europe/Madrid',
      types: [{ id: 't1', name: 'Primera visita', stage: 'first' }],
      booked: { appointments: [], types: [] },
      person: { kind: 'patient', patientId: 'p1' },
      onBooked: async () => {},
      ...extra,
    }) as never

  it('books nothing in the phone owner\'s record for them', async () => {
    const { bookingTool } = await import('../../server/utils/receptionistBooking')
    const result = await bookingTool(ctx({ writerIsSomeoneElse: 'Bruno Ortega' }))({ appointment_type: 'Primera visita', date: '2099-12-17', time: '10:00' })
    expect(result.isError).toBe(true)
    expect(result.content).toMatch(/they said they are Bruno Ortega/)
    expect(result.content).toMatch(/hand_over_to_colleague/)
  })

  it('books no first visit for a condition the clinic does not list', async () => {
    const { bookingTool } = await import('../../server/utils/receptionistBooking')
    const result = await bookingTool(ctx({ untreatedCondition: 'escoliosis' }))({ appointment_type: 'Primera visita', date: '2099-12-17', time: '10:00' })
    expect(result.isError).toBe(true)
    expect(result.content).toMatch(/escoliosis, which is not on the clinic's own list/)
  })
})

describe('A clinic\'s list of what it treats (9 Dec)', () => {
  const card = {
    title: 'Qué tratamos',
    lines: [
      '- Motivos de consulta habituales: dolor de espalda, cuello, ciática, dolores de cabeza, hombros, rodillas, hernias discales, lumbalgia, cervicalgia',
      '- Si el motivo NO aparece en la lista o tienes dudas, no lo afirmes ni lo descartes y deja responder al quiropráctico',
    ],
  }

  it('sends lumbar scoliosis, which is not on it, to the chiropractor', () => {
    expect(conditionNotTreated([card], [], ['Hola, ¿tratáis la escoliosis lumbar?'])).toBe('escoliosis')
  })

  it('books what is on it, and pain however it is put', () => {
    expect(conditionNotTreated([card], [], ['Tengo una hernia discal y ciática'])).toBeNull()
    expect(conditionNotTreated([card], [], ['Tengo migrañas'])).toBeNull()
    expect(conditionNotTreated([card], [], ['Me duele mucho la espalda desde hace semanas'])).toBeNull()
  })

  it('does nothing at a clinic whose own rule does not say so, or that keeps no list', () => {
    expect(conditionNotTreated([{ title: 'Qué tratamos', lines: [card.lines[0]!] }], [], ['¿Tratáis la escoliosis?'])).toBeNull()
    expect(conditionNotTreated([{ title: 'Qué tratamos', lines: ['Trabajamos todo tipo de problemas', card.lines[1]!] }], [], ['¿Tratáis la escoliosis?'])).toBeNull()
  })

  it('reads the rule from the clinic\'s escalation rules too', () => {
    const rules = [{ rule: 'Si el motivo de consulta NO aparece en la lista', action: 'pásalo a un quiropráctico' }]
    expect(conditionNotTreated([{ title: 'Qué tratamos', lines: [card.lines[0]!] }], rules, ['Do you treat scoliosis?'])).toBe('escoliosis')
  })

  it('is said in the base rules', () => {
    expect(NEW_PERSON_IN_PAIN).toMatch(/named condition the clinic's own list of what it treats leaves out/)
  })
})

describe('A handover for a warning sign (red flag)', () => {
  it('is recognised from the reason in the task', () => {
    expect(isRedFlagHandover('Responder a Nadia: Dice que tiene hormigueo en el brazo izquierdo desde ayer.')).toBe(true)
    expect(isRedFlagHandover('Responder a Nadia: Problemas para controlar la vejiga desde el lunes.')).toBe(true)
    expect(isRedFlagHandover('Responder a Nadia: Pide una devolución del bono.')).toBe(false)
    expect(isRedFlagHandover('Responder a Nadia: Quiere que la llamen por la tarde.')).toBe(false)
  })

  it('is reminded even with the clinic closed, two hours on', () => {
    const task = { created_at: '2026-12-11T18:00:00Z', due_at: '2026-12-11T20:00:00Z' }
    const now = new Date('2026-12-11T20:05:00Z')
    expect(handoverReminderDecision(task, null, false, now)).toBe('wait')
    expect(handoverReminderDecision(task, null, false, now, true)).toBe('remind')
    expect(handoverReminderDecision(task, null, false, new Date('2026-12-11T19:00:00Z'), true)).toBe('wait')
    expect(handoverReminderDecision(task, '2026-12-11T19:30:00Z', false, now, true)).toBe('answered')
  })
})

describe('A handover nobody picked up, a week later (11 Dec)', () => {
  const handedOverAt = '2026-12-04T16:17:00Z'
  const them = (at: string) => ({ direction: 'inbound', sentByAi: false, createdAt: at })

  it('no longer keeps the receptionist out once they write about something new', () => {
    expect(handoverStillOpen([them('2026-12-04T16:18:00Z'), them('2026-12-11T06:24:00Z')], { handedOverAt, liftsOnReply: false })).toBe(false)
  })

  it('still does within the day', () => {
    expect(handoverStillOpen([them('2026-12-04T16:18:00Z'), them(new Date(Date.parse(handedOverAt) + (HANDOVER_STALE_HOURS - 1) * 3600_000).toISOString())], { handedOverAt, liftsOnReply: false })).toBe(true)
  })
})

describe('When the team answers a handover (11 Dec)', () => {
  const clinic: BusinessHours = { mon: [['09:00', '13:00'], ['16:00', '20:00']], tue: [['09:00', '13:00'], ['16:00', '20:00']], wed: [['09:00', '13:00'], ['16:00', '20:00']], thu: [['09:00', '13:00'], ['16:00', '20:00']], fri: [['09:00', '14:00']], sat: [], sun: [] }
  const chiropractorA: BusinessHours = { mon: [['15:00', '20:00']], tue: [['09:00', '14:00']], wed: [['15:00', '20:00']], thu: [['15:00', '20:00']], fri: [], sat: [], sun: [] }
  const chiropractorB: BusinessHours = { mon: [], tue: [['09:30', '13:00']], wed: [['09:30', '13:00']], thu: [['09:30', '13:00']], fri: [], sat: [], sun: [] }
  // Friday 11 Dec 2026, 13:18 in Madrid.
  const fridayLunch = new Date('2026-12-11T12:18:00Z')

  it('is Monday, on a Friday nobody sees patients', () => {
    const hours = hoursTheTeamAnswers(clinic, [chiropractorA, chiropractorB])
    expect(hours?.fri).toEqual([])
    const back = teamAnswersOn(fridayLunch, 'Europe/Madrid', hours)
    expect(back?.spanish).toBe('el lunes')
    expect(withTeamBackOn('Mi compañera se pondrá en contacto contigo en breve.', back)).toBe('Mi compañera se pondrá en contacto contigo el lunes.')
  })

  it('follows the clinic when somebody has no hours of their own, or nobody is listed', () => {
    expect(hoursTheTeamAnswers(clinic, [chiropractorA, null])).toBe(clinic)
    expect(hoursTheTeamAnswers(clinic, [])).toBe(clinic)
    expect(teamAnswersOn(fridayLunch, 'Europe/Madrid', clinic)).toBeNull()
  })
})

describe('Only saying it was a mistake (11 Dec)', () => {
  it('wants no answer', () => {
    expect(onlySaysItWasAMistake(['Ostras perdón, me he equivocado 🤣'])).toBe(true)
    expect(onlySaysItWasAMistake(['Ostras!! Pues me he equivocado de nombre'])).toBe(true)
    expect(onlySaysItWasAMistake(['Sorry, wrong chat', 'jajaja'])).toBe(true)
  })

  it('is still a question, or a change, when it says one', () => {
    expect(onlySaysItWasAMistake(['Me he equivocado de día, ¿puedo cambiarla?'])).toBe(false)
    expect(onlySaysItWasAMistake(['Me he equivocado, no puedo ir el martes'])).toBe(false)
    expect(onlySaysItWasAMistake(['Gracias'])).toBe(false)
  })
})

describe('An old accident is no warning sign for someone new (4 Dec)', () => {
  it('books the neck pain since an accident years ago', () => {
    expect(namesWarningSign('las cervicales me duelen desde que tuve un accidente')).toBe(false)
    expect(namesWarningSign('Tuve un accidente de coche hace 6 años y desde entonces me duele el cuello')).toBe(false)
    expect(formSymptomToHandOver([{ question: 'Motivo', answer: 'Dolor de cuello desde un accidente hace años' }])).toBeNull()
  })

  it('still sends a recent one, a fracture, or a warning sign to the chiropractor', () => {
    expect(namesWarningSign('Tuve un accidente la semana pasada y me duele el cuello')).toBe(true)
    expect(namesWarningSign('Tengo una fractura en una vértebra')).toBe(true)
    expect(namesWarningSign('Desde el accidente se me duerme la mano')).toBe(true)
  })

  it('refuses the handover the model makes for it, and only that one', () => {
    const words = ['Las cervicales me duelen desde que tuve un accidente', 'Me gustaría hora para la primera visita']
    expect(oldInjuryHandOverRefusal('Menciona un accidente: que la quiropráctica lo valore antes de darle cita.', words)).toMatch(/^Not handed over/)
    expect(oldInjuryHandOverRefusal('Quiere que la llamen por teléfono esta tarde.', words)).toBeNull()
    expect(oldInjuryHandOverRefusal('Menciona un accidente reciente.', ['Me caí ayer por las escaleras'])).toBeNull()
  })
})

describe('A picture of their body or of a medical test (7 Dec)', () => {
  const turn = (direction: 'inbound' | 'outbound', at: string, body: string | null, extra: { mediaType?: string; sentByAi?: boolean; automated?: boolean } = {}) => ({ direction, body, createdAt: at, ...extra })

  it('goes to the chiropractor when they say it is them, the receptionist\'s own replies in between', () => {
    expect(bodyImageSent([
      turn('inbound', '2026-12-07T20:48:00Z', 'Hola buenas'),
      turn('inbound', '2026-12-07T20:49:00Z', '(image)'),
      turn('outbound', '2026-12-07T20:50:00Z', '¿En qué puedo ayudarte?', { sentByAi: true }),
      turn('inbound', '2026-12-07T20:50:10Z', 'Buenas noches esto es mi situacion, tengo dolores'),
    ])).toBe(true)
    expect(bodyImageSent([turn('inbound', '2026-12-07T20:49:00Z', 'Mi resonancia', { mediaType: 'image' })])).toBe(true)
  })

  it('is not a screenshot, nor a picture a person has already answered', () => {
    expect(bodyImageSent([turn('inbound', '2026-12-07T20:49:00Z', 'Me aparece esto al intentar reservar', { mediaType: 'image' })])).toBe(false)
    expect(bodyImageSent([
      turn('inbound', '2026-12-07T20:49:00Z', 'Mi espalda', { mediaType: 'image' }),
      turn('outbound', '2026-12-07T21:00:00Z', 'Gracias, lo vemos el lunes'),
      turn('inbound', '2026-12-07T21:05:00Z', 'Vale, ¿y el precio?'),
    ])).toBe(false)
  })
})

// The hold of 7 and 9 Dec, picked up again by the fifteen-minute job.
describe('A reply held while the owner was talking to them, picked up again', () => {
  const announced = mocked.announced
  const dispatched: unknown[] = []
  let messages: { direction: string; body_preview: string; created_at: string; sent_by_ai: boolean; template_name?: string | null }[] = []
  let clinicHours: BusinessHours = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }

  beforeEach(() => {
    announced.length = 0
    dispatched.length = 0
  })

  const supabase = (now: Date) => {
    const heldRow = { id: 'r1', account_id: 'acc', conversation_key: 'pat-1', kind: 'patient', outcome: 'held_person', answers_through: messages.filter((m) => m.direction === 'inbound').at(-1)!.created_at, created_at: new Date(now.getTime() - 2 * 3600_000).toISOString() }
    const from = (table: string) => {
      const state: { select?: string; filters: [string, string, unknown][]; update?: boolean; single?: boolean } = { filters: [] }
      const result = () => {
        const has = (op: string, col: string) => state.filters.some(([o, c]) => o === op && c === col)
        if (table === 'receptionist_reply_traces') {
          if (state.update) return { data: [{ id: 'r1' }], error: null }
          const outcomes = state.filters.find(([o, c]) => o === 'in' && c === 'outcome')?.[2] as string[]
          return { data: outcomes?.includes('held_person') ? [heldRow] : [], error: null }
        }
        if (table === 'clinics') return { data: [{ account_id: 'acc', timezone: 'Europe/Madrid', business_hours: clinicHours, created_at: '2026-01-01' }], error: null }
        if (table === 'receptionist_config') return { data: [{ account_id: 'acc', after_hours: true, answer_during_hours: true }], error: null }
        if (table === 'inbox_reply_drafts') return { data: null, error: null }
        if (table === 'patients') return { data: { first_name: 'Lena' }, error: null }
        if (table === 'whatsapp_messages') {
          if (has('gt', 'created_at')) return { data: [], error: null }
          if (state.single) return { data: { created_at: messages.at(-1)!.created_at }, error: null }
          if (state.select?.includes('body_preview')) return { data: [...messages].reverse(), error: null }
          return { data: [], error: null }
        }
        return { data: state.single ? null : [], error: null }
      }
      const chain: any = {
        select: (columns: string) => { state.select = columns; return chain },
        update: () => { state.update = true; return chain },
        eq: (c: string, v: unknown) => { state.filters.push(['eq', c, v]); return chain },
        neq: () => chain,
        in: (c: string, v: unknown) => { state.filters.push(['in', c, v]); return chain },
        is: (c: string, v: unknown) => { state.filters.push(['is', c, v]); return chain },
        or: () => chain,
        gt: (c: string, v: unknown) => { state.filters.push(['gt', c, v]); return chain },
        lte: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => { state.single = true; return chain },
        then: (resolve: (value: unknown) => void) => resolve(result()),
      }
      return chain
    }
    return { from, rpc: async (_name: string, args: unknown) => { dispatched.push(args); return { error: null } } }
  }

  it('is left to the team at a clinic with no hours set, not answered by the receptionist', async () => {
    const { resumeHeldReplies, UNANSWERED_AFTER_HOLD_REASON } = await import('../../server/utils/receptionistHeld')
    const now = new Date('2026-12-07T12:00:00Z')
    messages = [
      { direction: 'outbound', body_preview: '¿Me pasas tu móvil?', created_at: '2026-12-07T09:20:00Z', sent_by_ai: false },
      { direction: 'inbound', body_preview: '612 000 111', created_at: '2026-12-07T09:53:00Z', sent_by_ai: false },
    ]
    const done = await resumeHeldReplies(supabase(now), { url: 'https://example.test', secret: 's', now })
    expect(done).toEqual([{ key: 'pat-1', outcome: 'handed_over' }])
    expect(announced).toEqual([UNANSWERED_AFTER_HOLD_REASON])
    expect(dispatched).toEqual([])
  })

  it('is put away when all they wrote is that they made a mistake', async () => {
    const { resumeHeldReplies } = await import('../../server/utils/receptionistHeld')
    const now = new Date('2026-12-11T11:30:00Z')
    messages = [
      { direction: 'outbound', body_preview: 'Aquí no trabaja nadie con ese nombre', created_at: '2026-12-11T09:12:00Z', sent_by_ai: false },
      { direction: 'inbound', body_preview: 'Ostras!! Pues me he equivocado de nombre', created_at: '2026-12-11T09:26:00Z', sent_by_ai: false },
    ]
    clinicHours = { mon: [['09:00', '20:00']], tue: [['09:00', '20:00']], wed: [['09:00', '20:00']], thu: [['09:00', '20:00']], fri: [['09:00', '14:00']], sat: [], sun: [] }
    const done = await resumeHeldReplies(supabase(now), { url: 'https://example.test', secret: 's', now })
    expect(done).toEqual([{ key: 'pat-1', outcome: 'dismissed' }])
    expect(announced).toEqual([])
  })

  it('is still answered out of hours when the person asked nothing', async () => {
    const { resumeHeldReplies } = await import('../../server/utils/receptionistHeld')
    // Thursday 10 Dec 2026, 22:30 in Madrid: closed.
    const now = new Date('2026-12-10T21:30:00Z')
    messages = [
      { direction: 'outbound', body_preview: 'Te he dejado la factura en la app.', created_at: '2026-12-10T19:00:00Z', sent_by_ai: false },
      { direction: 'inbound', body_preview: 'Otra cosa: el martes no puedo ir', created_at: '2026-12-10T19:20:00Z', sent_by_ai: false },
    ]
    const done = await resumeHeldReplies(supabase(now), { url: 'https://example.test', secret: 's', now })
    expect(done).toEqual([{ key: 'pat-1', outcome: 'resent' }])
    expect(dispatched).toHaveLength(1)
  })

  it('is left to the team out of hours when it answers what the person proposed', async () => {
    const { resumeHeldReplies } = await import('../../server/utils/receptionistHeld')
    const now = new Date('2026-12-10T21:30:00Z')
    messages = [
      { direction: 'outbound', body_preview: 'Si no puedes a las 17:30, te veo a las 20:00, ¿te va bien?', created_at: '2026-12-10T19:00:00Z', sent_by_ai: false },
      { direction: 'inbound', body_preview: 'Sí, perfecto, gracias', created_at: '2026-12-10T19:20:00Z', sent_by_ai: false },
    ]
    const done = await resumeHeldReplies(supabase(now), { url: 'https://example.test', secret: 's', now })
    expect(done).toEqual([{ key: 'pat-1', outcome: 'handed_over' }])
    expect(dispatched).toEqual([])
  })
})
