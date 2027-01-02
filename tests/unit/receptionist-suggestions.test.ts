import { describe, expect, it } from 'vitest'
import {
  HANDOVER_NOTE_PREFIX,
  applySuggestion,
  cleanSuggestions,
  draftReplacedEpisode,
  handoverEpisode,
  suggestionsUserMessage,
  systemSent,
  teamAfterEpisode,
  type SuggestionCard,
  type SuggestionEpisode,
  type SuggestionSourceMessage,
} from '../../utils/receptionistSuggestions'

// "Mejoras sugeridas" (20261202093000_receptionist_suggestions.sql): what
// the team answered after a handover, turned into changes to the cards the
// clinic approves. These pin which messages make an episode, what of the
// model's answer is kept, and what approving one does to the cards.

const at = (hhmm: string, day = '2026-11-30') => `${day}T${hhmm}:00.000Z`
const msg = (hhmm: string, who: 'patient' | 'ai' | 'team' | 'auto', text: string): SuggestionSourceMessage => ({
  inbound: who === 'patient',
  text,
  at: at(hhmm),
  byAi: who === 'ai',
  automated: who === 'auto',
})

const cards: SuggestionCard[] = [
  { id: 'c1', title: 'Pagos y seguros', lines: ['Se puede pagar con tarjeta o en efectivo.'] },
  { id: 'c2', title: 'La primera visita', lines: ['Incluye historial y el primer ajuste.', 'Dura unos 45 minutos.'] },
]

describe('handoverEpisode', () => {
  const note = { body: `${HANDOVER_NOTE_PREFIX}Pregunta si hay aparcamiento cerca.`, at: at('10:05') }

  it('takes what was asked before the handover and what the team answered after', () => {
    const e = handoverEpisode('p1', note, [
      msg('09:00', 'auto', 'Recordatorio de tu cita'),
      msg('10:00', 'patient', '¿Hay sitio para aparcar?'),
      msg('10:05', 'ai', 'Se lo paso a mi compañera.'),
      msg('11:30', 'team', 'Hay zona azul en la misma calle.'),
    ])
    expect(e?.reason).toBe('Pregunta si hay aparcamiento cerca.')
    expect(e?.messages.map((m) => m.from)).toEqual(['patient', 'receptionist', 'team'])
    // An automation's reminder is neither the patient nor a person.
    expect(e?.messages.some((m) => m.text.includes('Recordatorio'))).toBe(false)
  })

  it('is nothing when nobody from the clinic answered: there is no fact to learn', () => {
    expect(handoverEpisode('p1', note, [msg('10:00', 'patient', '¿Hay parking?'), msg('10:05', 'ai', 'Se lo paso.'), msg('12:00', 'patient', '¿Hola?')])).toBeNull()
  })
})

describe('teamAfterEpisode', () => {
  it('finds a person writing soon after the receptionist', () => {
    const e = teamAfterEpisode('p2', [
      msg('09:00', 'patient', '¿Cuánto dura la primera?'),
      msg('09:01', 'ai', 'Dura unos 45 minutos.'),
      msg('09:30', 'team', 'Cuenta con una hora, que la primera es más larga.'),
    ])
    expect(e?.kind).toBe('team_after')
    expect(e?.messages.map((m) => m.from)).toEqual(['patient', 'receptionist', 'team'])
  })

  it('ignores a person writing hours later, about something else', () => {
    expect(teamAfterEpisode('p2', [msg('09:00', 'patient', 'Hola'), msg('09:01', 'ai', 'Hola, ¿en qué te ayudo?'), msg('15:00', 'team', 'Te esperamos el lunes')])).toBeNull()
  })
})

describe('draftReplacedEpisode', () => {
  const draft = { body: 'Mi compañera te confirmará si hay aparcamiento.', at: at('10:01') }
  const asked = msg('10:00', 'patient', '¿Hay sitio para aparcar?')

  it('takes the draft and what a person sent instead of it', () => {
    const e = draftReplacedEpisode('p1', draft, [asked, msg('10:20', 'team', 'Sí, hay zona azul en la misma calle.')])
    expect(e?.kind).toBe('draft_replaced')
    expect(e?.messages).toEqual([
      { from: 'patient', text: '¿Hay sitio para aparcar?' },
      { from: 'receptionist', text: draft.body },
      { from: 'team', text: 'Sí, hay zona azul en la misma calle.' },
    ])
  })

  it('is nothing when the draft was sent as written, accents and punctuation aside', () => {
    expect(draftReplacedEpisode('p1', draft, [asked, msg('10:20', 'team', 'mi companera te confirmara si hay aparcamiento')])).toBeNull()
  })

  it('is nothing when nobody answered, or the receptionist did in the end', () => {
    expect(draftReplacedEpisode('p1', draft, [asked])).toBeNull()
    expect(draftReplacedEpisode('p1', draft, [asked, msg('11:30', 'ai', 'Hola, te cuento.'), msg('11:40', 'team', 'Hay zona azul.')])).toBeNull()
  })

  it('is nothing for the mark left when there was nothing to answer', () => {
    expect(draftReplacedEpisode('p1', { ...draft, body: '-' }, [asked, msg('10:20', 'team', 'Hay zona azul.')])).toBeNull()
  })
})

describe('systemSent', () => {
  it('reads what a person wrote as theirs: it is stored with purpose "other"', () => {
    expect(systemSent({ purpose: 'other', origin: 'business_app' })).toBe(false)
    expect(systemSent({ purpose: 'other' })).toBe(false)
    expect(systemSent({ purpose: null })).toBe(false)
  })

  it('still leaves out reminders, campaigns and the phone\'s own away message', () => {
    expect(systemSent({ purpose: 'confirmation' })).toBe(true)
    expect(systemSent({ purpose: 'other', template_name: 'recordatorio' })).toBe(true)
    expect(systemSent({ purpose: 'other', rule_id: 'r1' })).toBe(true)
    expect(systemSent({ purpose: 'other', origin: 'auto_reply' })).toBe(true)
  })
})

describe('cleanSuggestions', () => {
  const episodes: SuggestionEpisode[] = [
    { key: 'p1', kind: 'handover', messages: [] },
    { key: 'lead:9', kind: 'handover', messages: [] },
    { key: 'p2', kind: 'team_after', messages: [] },
  ]
  const raw = (s: Record<string, unknown>) => ({ kind: 'new_card', card_id: '', title: '', add_lines: [], remove_lines: [], asked: [], team_said: '', ai_said: '', episodes: [], ...s })

  it('keeps a new card and counts its conversations', () => {
    const [s] = cleanSuggestions({ suggestions: [raw({ title: 'Aparcamiento', add_lines: ['Hay zona azul en la misma calle.'], episodes: [1, 2, 2, 7] })] }, { cards, episodes, known: [] })
    expect(s).toMatchObject({ kind: 'new_card', cardId: null, title: 'Aparcamiento', times: 2, conversationKeys: ['p1', 'lead:9'] })
  })

  it('drops a correction of a line the card does not have', () => {
    const out = cleanSuggestions({ suggestions: [raw({ kind: 'correct_line', card_id: 'c2', title: 'x', remove_lines: ['Dura media hora.'], add_lines: ['Dura una hora.'] })] }, { cards, episodes, known: [] })
    expect(out).toEqual([])
  })

  it('keeps a correction of a line the card has, under the card title', () => {
    const [s] = cleanSuggestions({ suggestions: [raw({ kind: 'correct_line', card_id: 'c2', title: 'Primera', remove_lines: ['dura unos 45 minutos'], add_lines: ['Dura alrededor de una hora.'], ai_said: 'Dijo 45 minutos', episodes: [3] })] }, { cards, episodes, known: [] })
    expect(s).toMatchObject({ kind: 'correct_line', cardId: 'c2', title: 'La primera visita', aiSaid: 'Dijo 45 minutos' })
  })

  it('turns a "new card" on a topic a card already has into lines for that card, and drops lines it already says', () => {
    const [s] = cleanSuggestions({ suggestions: [raw({ title: 'pagos y seguros', add_lines: ['Se puede pagar con tarjeta o en efectivo', 'También se puede pagar con Bizum.'] })] }, { cards, episodes, known: [] })
    expect(s).toMatchObject({ kind: 'add_lines', cardId: 'c1', title: 'Pagos y seguros', addLines: ['También se puede pagar con Bizum.'] })
  })

  it('does not suggest again what was dismissed', () => {
    const known = [{ kind: 'new_card' as const, cardId: null, title: 'Aparcamiento', addLines: ['Hay zona azul en la misma calle.'] }]
    expect(cleanSuggestions({ suggestions: [raw({ title: 'Aparcamiento', add_lines: ['Hay zona azul en la misma calle'] })] }, { cards, episodes, known })).toEqual([])
  })

  it('never keeps a line with a blank left in', () => {
    expect(cleanSuggestions({ suggestions: [raw({ title: 'Parking', add_lines: ['El parking está en ___.'] })] }, { cards, episodes, known: [] })).toEqual([])
  })
})

describe('applySuggestion', () => {
  it('adds a new card', () => {
    const r = applySuggestion(cards, { kind: 'new_card', cardId: null, title: 'Aparcamiento', addLines: ['Hay zona azul.'], removeLines: [] }, {}, () => 'new')
    expect('cards' in r && r.cards.at(-1)).toEqual({ id: 'new', title: 'Aparcamiento', lines: ['Hay zona azul.'] })
  })

  it('adds lines to the card, once', () => {
    const r = applySuggestion(cards, { kind: 'add_lines', cardId: 'c1', title: 'Pagos y seguros', addLines: ['También con Bizum.', 'Se puede pagar con tarjeta o en efectivo.'], removeLines: [] })
    expect('cards' in r && r.cards.find((c) => c.id === 'c1')?.lines).toEqual(['Se puede pagar con tarjeta o en efectivo.', 'También con Bizum.'])
  })

  it('replaces a corrected line where it was', () => {
    const r = applySuggestion(cards, { kind: 'correct_line', cardId: 'c2', title: 'La primera visita', addLines: ['Dura alrededor de una hora.'], removeLines: ['Dura unos 45 minutos.'] })
    expect('cards' in r && r.cards.find((c) => c.id === 'c2')?.lines).toEqual(['Incluye historial y el primer ajuste.', 'Dura alrededor de una hora.'])
  })

  it('refuses a correction whose line was changed by hand since', () => {
    const edited = cards.map((c) => (c.id === 'c2' ? { ...c, lines: ['Dura una hora.'] } : c))
    expect(applySuggestion(edited, { kind: 'correct_line', cardId: 'c2', title: 'La primera visita', addLines: ['Dura alrededor de una hora.'], removeLines: ['Dura unos 45 minutos.'] })).toEqual({ error: 'line_gone' })
  })

  it('follows the edit: other lines, on another card', () => {
    const r = applySuggestion(cards, { kind: 'new_card', cardId: null, title: 'Aparcamiento', addLines: ['Hay zona azul.'], removeLines: [] }, { lines: ['Hay un parking público al lado.'], cardId: 'c2' })
    expect('cards' in r && r.cards.find((c) => c.id === 'c2')?.lines.at(-1)).toBe('Hay un parking público al lado.')
    expect('cards' in r && r.cards.length).toBe(2)
  })

  it('refuses an edit with no lines left', () => {
    expect(applySuggestion(cards, { kind: 'new_card', cardId: null, title: 'X', addLines: ['a'], removeLines: [] }, { lines: ['  '] })).toEqual({ error: 'empty' })
  })
})

describe('suggestionsUserMessage', () => {
  it('numbers the episodes the way the model is asked to cite them, and shows card ids', () => {
    const text = suggestionsUserMessage({
      personaName: 'Alba',
      cards,
      waiting: [],
      dismissed: [],
      episodes: [{ key: 'p1', kind: 'handover', reason: 'Pregunta por el parking', messages: [{ from: 'patient', text: '¿Hay parking?' }, { from: 'team', text: 'Sí, zona azul.' }] }],
    })
    expect(text).toContain('[id: c1] Pagos y seguros')
    expect(text).toContain('## Episode 1 · handed over')
    expect(text).toContain('Team: Sí, zona azul.')
    // The model never sees whose conversation it is.
    expect(text).not.toContain('p1')
  })
})
