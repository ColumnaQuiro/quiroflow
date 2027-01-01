import { describe, expect, it } from 'vitest'
import {
  KNOWLEDGE_LIMITS,
  cleanSheet,
  effectiveSheet,
  emptySheet,
  mergeFound,
  resolveCardId,
  sectionState,
  sheetCards,
  sheetFromCards,
  sheetFromChangedCards,
  sheetIsEmpty,
  type KnowledgeSheet,
} from '../../utils/receptionistKnowledge'
import { applySuggestion } from '../../utils/receptionistSuggestions'
import { applyQuickReply, applyVerbatim, clinicWebsiteUrl, nextInterviewQuestion } from '../../utils/receptionistKnowledgeInterview'

// "Lo que sabe" as a sheet of sections (utils/receptionistKnowledge.ts): what
// is stored, what the prompt is given, how an old clinic's cards are read
// into it, and how an approved suggestion lands back in it. Invented clinic.

function twoDayVisit(): KnowledgeSheet {
  const s = emptySheet()
  s.firstVisit.days = 2
  s.firstVisit.day1 = { minutes: 40, points: [{ title: 'Evaluación completa', text: 'Historial y exploración.' }] }
  s.firstVisit.day2 = { minutes: 20, points: [{ title: 'Informe', text: 'Lo que vimos y el plan.' }] }
  s.firstVisit.bring = 'Ropa cómoda.'
  s.firstVisit.together = 'yes'
  return s
}

describe('cleanSheet', () => {
  it('drops what it does not know and clips what it does', () => {
    const sheet = cleanSheet({ clinic: { about: `  Clínica Ejemplo  `, team: 42, rogue: 'x' }, payments: { methods: ['card', 'crypto', 'card'] }, evil: true })
    expect(sheet.clinic).toEqual({ about: 'Clínica Ejemplo', team: '', extra: [] })
    expect(sheet.payments.methods).toEqual(['card'])
    expect('evil' in sheet).toBe(false)
  })

  it('keeps no second day on a one-day first visit', () => {
    const s = twoDayVisit()
    s.firstVisit.days = 1
    expect(cleanSheet(s).firstVisit.day2).toEqual({ minutes: null, points: [] })
  })

  it('drops blank lines and empty questions', () => {
    const sheet = cleanSheet({ treat: { extra: ['', '  ', 'Ciática'] }, other: { cards: [{ id: 'a', title: '', lines: [''] }, { id: 'b', title: '¿Abrís en agosto?', lines: ['No.', ''] }] } })
    expect(sheet.treat.extra).toEqual(['Ciática'])
    expect(sheet.other.cards).toEqual([{ id: 'b', title: '¿Abrís en agosto?', lines: ['No.'] }])
  })

  it('keeps a text up to the limit the form stops at', () => {
    const about = 'a'.repeat(KNOWLEDGE_LIMITS.text)
    const extra = Array.from({ length: KNOWLEDGE_LIMITS.lines }, (_, i) => `${i} `.padEnd(KNOWLEDGE_LIMITS.line, 'x'))
    const sheet = cleanSheet({ clinic: { about, extra } })
    expect(sheet.clinic.about).toBe(about)
    expect(sheet.clinic.extra).toEqual(extra)
  })

  // The sheet saves on its own while the draft differs from what is stored:
  // a stored sheet that cleaned into something else would be saved for ever.
  it('cleans to the same thing twice, whatever order the database gives the keys in', () => {
    const cut = `${'a'.repeat(KNOWLEDGE_LIMITS.text - 1)} b`
    const once = cleanSheet({ clinic: { about: cut }, other: { cards: [{ id: 'a', title: '', lines: [`${'b'.repeat(59)} c`] }] }, aliases: { zz: 'treat', b: 'clinic' } })
    expect(JSON.stringify(cleanSheet(once))).toBe(JSON.stringify(once))
    expect(JSON.stringify(cleanSheet({ ...once, aliases: { b: 'clinic', zz: 'treat' } }))).toBe(JSON.stringify(once))
  })
})

describe('sectionState', () => {
  it('counts what a section is missing', () => {
    const s = twoDayVisit()
    expect(sectionState(s, 'firstVisit')).toEqual({ kind: 'complete' })
    s.firstVisit.day2.points = []
    expect(sectionState(s, 'firstVisit')).toEqual({ kind: 'missing', count: 1 })
    expect(sectionState(emptySheet(), 'firstVisit')).toEqual({ kind: 'empty' })
  })

  it('does not call a section with lines from an old card empty', () => {
    const s = emptySheet()
    s.payments.extra = ['Aceptamos Bizum.']
    expect(sectionState(s, 'payments')).toEqual({ kind: 'missing', count: 2 })
  })
})

describe('sheetCards: what the prompt reads', () => {
  it('writes each section as a card of plain sentences, one day at a time', () => {
    expect(sheetCards(twoDayVisit())).toEqual([
      {
        id: 'firstVisit',
        title: 'Primera visita',
        lines: [
          'La primera visita se hace en dos días: el segundo es otra cita, en otro día.',
          'El primer día dura unos 40 minutos.',
          'El primer día: Evaluación completa: Historial y exploración.',
          'El segundo día dura unos 20 minutos.',
          'El segundo día: Informe: Lo que vimos y el plan.',
          'Qué traer y cómo venir: Ropa cómoda.',
          'Pueden venir dos personas juntas a la primera visita: se les buscan dos horas seguidas.',
        ],
      },
    ])
  })

  it('has nothing for an empty sheet', () => {
    expect(sheetCards(emptySheet())).toEqual([])
    expect(sheetIsEmpty(emptySheet())).toBe(true)
  })
})

describe('an old clinic\'s cards', () => {
  const OLD = [
    { id: 'c1', title: 'Pagos y seguros', lines: ['Se puede pagar con tarjeta.'] },
    { id: 'c2', title: 'Aparcamiento', lines: ['Zona azul en la calle.'] },
    { id: 'c3', title: 'Cancelaciones', lines: ['Avisar con 24 horas.'] },
  ]

  it('go into the section each is about, and the rest stay questions of their own', () => {
    const sheet = sheetFromCards(OLD)
    expect(sheet.payments.extra).toEqual(['Se puede pagar con tarjeta.'])
    expect(sheet.gettingThere.parking).toBe('Zona azul en la calle.')
    expect(sheet.other.cards).toEqual([{ id: 'c3', title: 'Cancelaciones', lines: ['Avisar con 24 horas.'] }])
    expect(resolveCardId(sheet, 'c1')).toBe('payments')
    expect(resolveCardId(sheet, 'c3')).toBe('c3')
  })

  it('lose no line the receptionist used to say', () => {
    const said = sheetCards(sheetFromCards(OLD)).flatMap((c) => c.lines).join('\n')
    for (const card of OLD) for (const line of card.lines) expect(said).toContain(line)
  })

  it('are only read while no sheet is saved', () => {
    expect(effectiveSheet(null, OLD).payments.extra).toEqual(['Se puede pagar con tarjeta.'])
    expect(effectiveSheet(emptySheet(), OLD).payments.extra).toEqual([])
  })
})

describe('a suggestion approved on the sheet', () => {
  it('corrects a duration by clearing the field it came from', () => {
    const sheet = twoDayVisit()
    const result = applySuggestion(sheetCards(sheet), { kind: 'correct_line', cardId: 'firstVisit', title: 'Primera visita', addLines: ['El primer día dura una hora.'], removeLines: ['El primer día dura unos 40 minutos.'] })
    if (!('cards' in result)) throw new Error(result.error)
    const next = sheetFromChangedCards(sheet, result.cards)
    expect(next.firstVisit.day1.minutes).toBeNull()
    expect(next.firstVisit.extra).toEqual(['El primer día dura una hora.'])
    expect(sectionState(next, 'firstVisit')).toEqual({ kind: 'missing', count: 1 })
  })

  it('puts a new card about parking in its section, and one about nothing under other questions', () => {
    const sheet = emptySheet()
    const parking = applySuggestion(sheetCards(sheet), { kind: 'new_card', cardId: null, title: 'Aparcamiento', addLines: ['Zona azul.'], removeLines: [] }, {}, () => 'n1')
    if (!('cards' in parking)) throw new Error(parking.error)
    let next = sheetFromChangedCards(sheet, parking.cards)
    expect(next.gettingThere.extra).toEqual(['Zona azul.'])
    const august = applySuggestion(sheetCards(next), { kind: 'new_card', cardId: null, title: 'Agosto', addLines: ['Cerramos en agosto.'], removeLines: [] }, {}, () => 'n2')
    if (!('cards' in august)) throw new Error(august.error)
    next = sheetFromChangedCards(next, august.cards)
    expect(next.other.cards).toEqual([{ id: 'n2', title: 'Agosto', lines: ['Cerramos en agosto.'] }])
  })

  it('adds lines to a question of its own', () => {
    const sheet = cleanSheet({ other: { cards: [{ id: 'q1', title: 'Agosto', lines: ['Cerramos en agosto.'] }] } })
    const result = applySuggestion(sheetCards(sheet), { kind: 'add_lines', cardId: 'q1', title: 'Agosto', addLines: ['Volvemos el 1 de septiembre.'], removeLines: [] })
    if (!('cards' in result)) throw new Error(result.error)
    expect(sheetFromChangedCards(sheet, result.cards).other.cards[0]!.lines).toEqual(['Cerramos en agosto.', 'Volvemos el 1 de septiembre.'])
  })
})

describe('mergeFound: what the website or an answer said', () => {
  it('fills empty fields only, unless the answer is about that section', () => {
    const sheet = emptySheet()
    sheet.treat.conditions = 'Espalda.'
    const found = { treat: { conditions: 'Espalda, cuello y ciática.', techniques: 'Ajustes manuales.', notDone: '' }, payments: { methods: ['card'], insurers: '', invoice: '' } }
    const web = mergeFound(sheet, found)
    expect(web.sheet.treat.conditions).toBe('Espalda.')
    expect(web.sheet.treat.techniques).toBe('Ajustes manuales.')
    expect(web.sections).toEqual(['treat', 'payments'])
    expect(mergeFound(sheet, found, { overwrite: ['treat'] }).sheet.treat.conditions).toBe('Espalda, cuello y ciática.')
  })
})

describe('the interview', () => {
  it('asks only what the sheet does not say yet, and moves on past what was skipped', () => {
    const sheet = emptySheet()
    expect(nextInterviewQuestion(sheet, [])!.key).toBe('firstVisitDays')
    const after = applyQuickReply(sheet, 'firstVisitDays', 1)
    expect(after.firstVisit.days).toBe(2)
    expect(nextInterviewQuestion(after, [])!.key).toBe('firstVisitContent')
    expect(nextInterviewQuestion(after, ['firstVisitContent'])!.key).toBe('bring')
  })

  it('keeps a written answer as written where no model can place it', () => {
    expect(applyVerbatim(emptySheet(), 'bring', 'Ropa cómoda.').firstVisit.bring).toBe('Ropa cómoda.')
  })

  it('reads a website as typed, and refuses what is not a public site', () => {
    expect(clinicWebsiteUrl('www.clinicaejemplo.es')?.href).toBe('https://www.clinicaejemplo.es/')
    expect(clinicWebsiteUrl('http://localhost:3000')).toBeNull()
    expect(clinicWebsiteUrl('192.168.1.10')).toBeNull()
    expect(clinicWebsiteUrl('no es una web')).toBeNull()
  })
})
