// "Lo que sabe": what the AI receptionist knows about the clinic that is not
// in its settings, as a sheet of fixed sections rather than free cards
// (canvas EG4StKzRvWMjR34mVGNXQX, option A). Each section asks for the few
// things a patient actually asks about it -- the first visit in one day or
// two, how long each lasts and what happens in it, what to bring -- so a
// clinic can see what is missing instead of having to know what to write.
//
// What the clinic's settings already say (the address, each practitioner's
// hours, the prices of its types and bonos) is not asked again: the prompt
// reads those from where they live (utils/receptionistClinic.ts,
// utils/receptionistTypes.ts).
//
// The model is still given cards. `sheetCards` turns the sheet into the same
// { title, lines } the prompt took from the free cards, one card per section
// with something in it, so the prompt, the drafts and the weekly "mejoras
// sugeridas" work unchanged. A clinic's old cards are read into a sheet by
// `sheetFromCards` -- each one into the section it is about, the rest under
// "Otras preguntas" as they were -- so nothing it wrote is lost, and the
// sheet is only stored once someone saves it.
//
// A plain module (no Nuxt auto-imports): the server, the page and the unit
// tests all import it.

export interface KnowledgePoint {
  title: string
  text: string
}

export interface FirstVisitDay {
  /** About how long it lasts; null when not said. */
  minutes: number | null
  points: KnowledgePoint[]
}

export interface OtherCard {
  id: string
  title: string
  lines: string[]
}

export type YesNo = 'yes' | 'no' | null

export interface KnowledgeSheet {
  version: 1
  clinic: { about: string; team: string; extra: string[] }
  treat: { conditions: string; techniques: string; notDone: string; extra: string[] }
  firstVisit: { days: 1 | 2 | null; day1: FirstVisitDay; day2: FirstVisitDay; bring: string; together: YesNo; extra: string[] }
  followUp: { sessions: string; plans: string; extra: string[] }
  payments: { methods: string[]; insurers: string; invoice: string; extra: string[] }
  gettingThere: { directions: string; parking: string; access: string; extra: string[] }
  kidsPregnancy: { children: YesNo; childrenNote: string; pregnancy: YesNo; pregnancyNote: string; extra: string[] }
  other: { cards: OtherCard[] }
  /**
   * Old card ids and the section their lines went to, for a suggestion
   * written against a card before the sheet existed (resolveCardId).
   */
  aliases?: Record<string, string>
}

/** The sections that hold facts, in the order the page lists them. */
export const KNOWLEDGE_FACT_SECTIONS = ['clinic', 'treat', 'firstVisit', 'followUp', 'payments', 'gettingThere', 'kidsPregnancy', 'other'] as const
export type FactSection = (typeof KNOWLEDGE_FACT_SECTIONS)[number]

/**
 * Every section the page lists. "Idiomas y tono" is the persona -- name,
 * tone, languages, what it never says -- which lives in its own columns and
 * is saved as it always was; it is here so the sheet is the one place a
 * clinic goes to tell the receptionist about itself.
 */
export const KNOWLEDGE_SECTIONS = [...KNOWLEDGE_FACT_SECTIONS, 'voice'] as const
export type SheetSection = (typeof KNOWLEDGE_SECTIONS)[number]

export const KNOWLEDGE_SECTION_NAMES: Record<SheetSection, { en: string; es: string }> = {
  clinic: { en: 'The clinic', es: 'La clínica' },
  treat: { en: 'What we treat', es: 'Qué tratamos' },
  firstVisit: { en: 'First visit', es: 'Primera visita' },
  followUp: { en: 'Follow-up and plans', es: 'Seguimiento y planes' },
  payments: { en: 'Payment and insurers', es: 'Pagos y mutuas' },
  gettingThere: { en: 'Getting here and parking', es: 'Cómo llegar y aparcar' },
  kidsPregnancy: { en: 'Children and pregnancy', es: 'Niños y embarazo' },
  other: { en: 'Other questions', es: 'Otras preguntas' },
  voice: { en: 'Languages and tone', es: 'Idiomas y tono' },
}

/** The ways to pay a clinic ticks, as their keys and as the prompt says them. */
export const KNOWLEDGE_PAYMENT_METHODS: Record<string, { en: string; es: string }> = {
  card: { en: 'Card', es: 'Tarjeta' },
  cash: { en: 'Cash', es: 'Efectivo' },
  bizum: { en: 'Bizum', es: 'Bizum' },
  transfer: { en: 'Bank transfer', es: 'Transferencia' },
  direct_debit: { en: 'Direct debit', es: 'Domiciliación' },
}

/**
 * How much fits. The form stops at the same numbers and says so: they were
 * once applied only here, so a longer text was cut off on saving unseen.
 */
export const KNOWLEDGE_LIMITS = { text: 4000, line: 600, title: 120, lines: 60, point: 600, points: 12, cards: 40 } as const
const { text: TEXT_MAX, line: LINE_MAX, title: TITLE_MAX, lines: LIST_MAX } = KNOWLEDGE_LIMITS

/**
 * The two days of a first visit, by key. Written out of an object so the
 * translation extractor does not read the two keys as an English/Spanish pair.
 */
export const VISIT_DAY_KEYS = Object.keys({ day1: true, day2: true }) as readonly ('day1' | 'day2')[]

export function emptyVisitDay(): FirstVisitDay {
  return { minutes: null, points: [] }
}

export function emptySheet(): KnowledgeSheet {
  return {
    version: 1,
    clinic: { about: '', team: '', extra: [] },
    treat: { conditions: '', techniques: '', notDone: '', extra: [] },
    firstVisit: { days: null, day1: emptyVisitDay(), day2: emptyVisitDay(), bring: '', together: null, extra: [] },
    followUp: { sessions: '', plans: '', extra: [] },
    payments: { methods: [], insurers: '', invoice: '', extra: [] },
    gettingThere: { directions: '', parking: '', access: '', extra: [] },
    kidsPregnancy: { children: null, childrenNote: '', pregnancy: null, pregnancyNote: '', extra: [] },
    other: { cards: [] },
  }
}

// ---------------------------------------------------------------------------
// Cleaning: anything that reaches the database or the prompt goes through
// here, so a hand-made request cannot store a shape the page cannot open.

function text(value: unknown, max: number = TEXT_MAX): string {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max).trim() : ''
}

function lines(value: unknown, max: number = LIST_MAX): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const v of value) {
    const line = text(v, LINE_MAX).replace(/\s*\n\s*/g, ' ')
    if (line && !out.includes(line)) out.push(line)
    if (out.length >= max) break
  }
  return out
}

function yesNo(value: unknown): YesNo {
  return value === 'yes' || value === 'no' ? value : null
}

function minutes(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(600, Math.round(n)) : null
}

function points(value: unknown): KnowledgePoint[] {
  if (!Array.isArray(value)) return []
  const out: KnowledgePoint[] = []
  for (const p of value) {
    const title = text((p as KnowledgePoint | null)?.title, TITLE_MAX).replace(/\s*\n\s*/g, ' ')
    const body = text((p as KnowledgePoint | null)?.text, KNOWLEDGE_LIMITS.point)
    if (title || body) out.push({ title, text: body })
    if (out.length >= KNOWLEDGE_LIMITS.points) break
  }
  return out
}

function day(value: unknown): FirstVisitDay {
  const d = (value ?? {}) as Partial<FirstVisitDay>
  return { minutes: minutes(d.minutes), points: points(d.points) }
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function randomId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `k${Math.random().toString(36).slice(2, 12)}`
}

/** The sheet as stored, from anything: unknown keys dropped, every value clipped. */
export function cleanSheet(value: unknown): KnowledgeSheet {
  const v = obj(value)
  const clinic = obj(v.clinic)
  const treat = obj(v.treat)
  const fv = obj(v.firstVisit)
  const fu = obj(v.followUp)
  const pay = obj(v.payments)
  const gt = obj(v.gettingThere)
  const kp = obj(v.kidsPregnancy)
  const other = obj(v.other)
  const cards: OtherCard[] = []
  for (const raw of Array.isArray(other.cards) ? other.cards : []) {
    const c = obj(raw)
    const title = text(c.title, TITLE_MAX).replace(/\s*\n\s*/g, ' ')
    const cardLines = lines(c.lines)
    if (!title && !cardLines.length) continue
    const id = typeof c.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 64) : randomId()
    if (cards.some((x) => x.id === id)) continue
    cards.push({ id, title: title || cardLines[0]!.slice(0, 60).trim(), lines: cardLines })
    if (cards.length >= KNOWLEDGE_LIMITS.cards) break
  }
  const aliases: Record<string, string> = {}
  // Sorted: jsonb gives keys back in its own order, and two equal sheets must
  // compare equal, or an auto-saved one never looks saved.
  for (const [k, target] of Object.entries(obj(v.aliases)).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (typeof target === 'string' && (KNOWLEDGE_FACT_SECTIONS as readonly string[]).includes(target)) aliases[k.slice(0, 64)] = target
  }
  const days = fv.days === 1 || fv.days === 2 ? fv.days : null
  const sheet: KnowledgeSheet = {
    version: 1,
    clinic: { about: text(clinic.about), team: text(clinic.team), extra: lines(clinic.extra) },
    treat: { conditions: text(treat.conditions), techniques: text(treat.techniques), notDone: text(treat.notDone), extra: lines(treat.extra) },
    firstVisit: {
      days,
      day1: day(fv.day1),
      // A one-day visit has no second day: kept out rather than repeated to a patient.
      day2: days === 1 ? emptyVisitDay() : day(fv.day2),
      bring: text(fv.bring),
      together: yesNo(fv.together),
      extra: lines(fv.extra),
    },
    followUp: { sessions: text(fu.sessions), plans: text(fu.plans), extra: lines(fu.extra) },
    payments: {
      methods: Array.isArray(pay.methods) ? [...new Set(pay.methods.filter((m): m is string => typeof m === 'string' && m in KNOWLEDGE_PAYMENT_METHODS))] : [],
      insurers: text(pay.insurers),
      invoice: text(pay.invoice),
      extra: lines(pay.extra),
    },
    gettingThere: { directions: text(gt.directions), parking: text(gt.parking), access: text(gt.access), extra: lines(gt.extra) },
    kidsPregnancy: { children: yesNo(kp.children), childrenNote: text(kp.childrenNote), pregnancy: yesNo(kp.pregnancy), pregnancyNote: text(kp.pregnancyNote), extra: lines(kp.extra) },
    other: { cards },
  }
  if (Object.keys(aliases).length) sheet.aliases = aliases
  return sheet
}

/** Whether the blank "___" of an old card template is anywhere in it. */
export function sheetHasBlank(sheet: KnowledgeSheet): boolean {
  return JSON.stringify(sheet).includes('___')
}

// ---------------------------------------------------------------------------
// How complete each section is, for the list on the left and the bar above it.

export type SectionState = { kind: 'complete' } | { kind: 'missing'; count: number } | { kind: 'empty' }

const filled = (s: string) => s.trim().length > 0

/** What each fact section asks for, as filled-or-not, in the order the form shows them. */
export function sectionChecks(sheet: KnowledgeSheet, section: FactSection): boolean[] {
  switch (section) {
    case 'clinic':
      return [filled(sheet.clinic.about), filled(sheet.clinic.team)]
    case 'treat':
      return [filled(sheet.treat.conditions), filled(sheet.treat.techniques)]
    case 'firstVisit': {
      const fv = sheet.firstVisit
      const dayChecks = (d: FirstVisitDay) => [d.minutes !== null, d.points.length > 0]
      return [fv.days !== null, ...dayChecks(fv.day1), ...(fv.days === 2 ? dayChecks(fv.day2) : []), filled(fv.bring), fv.together !== null]
    }
    case 'followUp':
      return [filled(sheet.followUp.sessions), filled(sheet.followUp.plans)]
    case 'payments':
      return [sheet.payments.methods.length > 0, filled(sheet.payments.insurers)]
    case 'gettingThere':
      return [filled(sheet.gettingThere.directions), filled(sheet.gettingThere.parking)]
    case 'kidsPregnancy':
      return [sheet.kidsPregnancy.children !== null, sheet.kidsPregnancy.pregnancy !== null]
    case 'other':
      return [sheet.other.cards.length > 0]
  }
}

function extraOf(sheet: KnowledgeSheet, section: FactSection): string[] {
  return section === 'other' ? [] : sheet[section].extra
}

export function sectionState(sheet: KnowledgeSheet, section: FactSection): SectionState {
  const checks = sectionChecks(sheet, section)
  const done = checks.filter(Boolean).length
  if (done === checks.length) return { kind: 'complete' }
  // Lines brought over from an old card count as a start: the section is not
  // "empty" when the receptionist already says something from it.
  if (done === 0 && !extraOf(sheet, section).length) return { kind: 'empty' }
  return { kind: 'missing', count: checks.length - done }
}

// ---------------------------------------------------------------------------
// The sheet as cards: what the prompt, the drafts' style check and the
// suggestions read. Written in Spanish, as the clinics' own cards were: it is
// what the receptionist repeats, and the lines a suggestion corrects are
// shown back to the clinic as they are.

/** Where a line of a section's card came from, so a change to the card can be put back in the sheet. */
export type LineSource =
  | { field: string }
  | { point: 'day1' | 'day2'; index: number }
  | { extra: number }
  | { otherCard: string; line: number }

export interface SheetCard {
  id: string
  title: string
  lines: string[]
}

export interface SourcedCard extends SheetCard {
  sources: LineSource[]
}

function join(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`
}

function oneLine(s: string): string {
  return s.replace(/\s*\n+\s*/g, ' ').trim()
}

export function sourcedCards(sheet: KnowledgeSheet): SourcedCard[] {
  const out: SourcedCard[] = []
  type Add = (line: string, source: LineSource) => void
  const section = (id: Exclude<FactSection, 'other'>, build: (add: Add) => void) => {
    const card: SourcedCard = { id, title: KNOWLEDGE_SECTION_NAMES[id].es, lines: [], sources: [] }
    build((line, source) => {
      const l = oneLine(line)
      if (!l) return
      card.lines.push(l)
      card.sources.push(source)
    })
    sheet[id].extra.forEach((line, i) => {
      card.lines.push(line)
      card.sources.push({ extra: i })
    })
    if (card.lines.length) out.push(card)
  }
  const field = (label: string, value: string, name: string, add: Add) => {
    if (filled(value)) add(`${label}: ${value}`, { field: name })
  }

  section('clinic', (add) => {
    field('Quiénes somos', sheet.clinic.about, 'about', add)
    field('El equipo', sheet.clinic.team, 'team', add)
  })
  section('treat', (add) => {
    field('Lo que tratamos', sheet.treat.conditions, 'conditions', add)
    field('Técnicas que usamos', sheet.treat.techniques, 'techniques', add)
    field('Lo que no hacemos', sheet.treat.notDone, 'notDone', add)
  })
  section('firstVisit', (add) => {
    const fv = sheet.firstVisit
    if (fv.days === 1) add('La primera visita se hace en un solo día.', { field: 'days' })
    if (fv.days === 2) add('La primera visita se hace en dos días: el segundo es otra cita, en otro día.', { field: 'days' })
    const dayLines = (key: 'day1' | 'day2', label: string) => {
      const d = fv[key]
      if (d.minutes !== null) add(`${label} dura unos ${d.minutes} minutos.`, { field: `${key}.minutes` })
      d.points.forEach((p, index) => {
        const body = p.title && p.text ? `${p.title}: ${p.text}` : p.title || p.text
        add(`${label}: ${body}`, { point: key, index })
      })
    }
    dayLines('day1', fv.days === 2 ? 'El primer día' : 'La primera visita')
    if (fv.days === 2) dayLines('day2', 'El segundo día')
    field('Qué traer y cómo venir', fv.bring, 'bring', add)
    if (fv.together === 'yes') add('Pueden venir dos personas juntas a la primera visita: se les buscan dos horas seguidas.', { field: 'together' })
    if (fv.together === 'no') add('Cada persona viene a su propia primera visita; no se atiende a dos personas a la vez.', { field: 'together' })
  })
  section('followUp', (add) => {
    field('Las sesiones de seguimiento', sheet.followUp.sessions, 'sessions', add)
    field('Planes y bonos', sheet.followUp.plans, 'plans', add)
  })
  section('payments', (add) => {
    const methods = sheet.payments.methods.map((m) => KNOWLEDGE_PAYMENT_METHODS[m]?.es.toLowerCase()).filter((m): m is string => Boolean(m))
    if (methods.length) add(`Se puede pagar con ${join(methods)}.`, { field: 'methods' })
    field('Mutuas y seguros', sheet.payments.insurers, 'insurers', add)
    field('Facturas', sheet.payments.invoice, 'invoice', add)
  })
  section('gettingThere', (add) => {
    field('Cómo llegar', sheet.gettingThere.directions, 'directions', add)
    field('Aparcamiento', sheet.gettingThere.parking, 'parking', add)
    field('Accesibilidad', sheet.gettingThere.access, 'access', add)
  })
  section('kidsPregnancy', (add) => {
    const kp = sheet.kidsPregnancy
    const note = (s: string) => (filled(s) ? ` ${s}` : '')
    if (kp.children) add(`${kp.children === 'yes' ? 'Atendemos a niños.' : 'No atendemos a niños.'}${note(kp.childrenNote)}`, { field: 'children' })
    else if (filled(kp.childrenNote)) add(`Niños: ${kp.childrenNote}`, { field: 'childrenNote' })
    if (kp.pregnancy) add(`${kp.pregnancy === 'yes' ? 'Atendemos a embarazadas.' : 'No atendemos a embarazadas.'}${note(kp.pregnancyNote)}`, { field: 'pregnancy' })
    else if (filled(kp.pregnancyNote)) add(`Embarazo: ${kp.pregnancyNote}`, { field: 'pregnancyNote' })
  })
  // "Otras preguntas" stay a card each, under their own titles and ids --
  // which is also what keeps an old card's suggestions pointing at it.
  for (const card of sheet.other.cards) {
    if (!card.lines.length) continue
    out.push({ id: card.id, title: card.title, lines: [...card.lines], sources: card.lines.map((_, line) => ({ otherCard: card.id, line })) })
  }
  return out
}

/** The sheet as the prompt reads it: one card per section with anything in it, then each of "Otras preguntas". */
export function sheetCards(sheet: KnowledgeSheet): SheetCard[] {
  return sourcedCards(sheet).map(({ id, title, lines: l }) => ({ id, title, lines: l }))
}

/** Whether anything at all has been written. */
export function sheetIsEmpty(sheet: KnowledgeSheet): boolean {
  return sheetCards(sheet).length === 0
}

// ---------------------------------------------------------------------------
// Old free cards into a sheet. Each card goes, whole, to the section its
// title is about: into the one field it fills when there is one, otherwise as
// lines of the section ("Otros datos"). A card about nothing the sheet asks
// goes to "Otras preguntas" exactly as it was. Nothing is dropped, so the
// receptionist says the same things it said before.

type TopicField = 'treat.conditions' | 'firstVisit.bring' | 'gettingThere.parking'
const TOPICS: { section: Exclude<FactSection, 'other'>; field?: TopicField; words: RegExp }[] = [
  { section: 'firstVisit', field: 'firstVisit.bring', words: /qu[eé] traer|what to bring|ropa|clothes/ },
  { section: 'firstVisit', words: /primera (visita|consulta|cita|sesi[oó]n)|first (visit|appointment|session)|1[ªa]\.? ?visita/ },
  { section: 'treat', field: 'treat.conditions', words: /qu[eé] trat|what we treat|tratamos|tratamientos|conditions|patolog|dolencias/ },
  { section: 'payments', words: /pago|pagar|payment|seguro|mutua|aseguradora|insur|factura|invoice|bizum/ },
  { section: 'gettingThere', field: 'gettingThere.parking', words: /aparca|parking|párking/ },
  { section: 'gettingThere', words: /c[oó]mo llegar|getting here|directions|transporte|metro|autob[uú]s|accesib/ },
  { section: 'kidsPregnancy', words: /niñ|ni[nñ]os|beb[eé]|children|kids|embaraz|pregnan|pedi[aá]tr/ },
  { section: 'followUp', words: /seguimiento|follow|planes|plan de|bonos?\b|sesiones|mantenimiento/ },
  { section: 'clinic', words: /la cl[ií]nica|qui[eé]nes somos|sobre nosotros|about us|el equipo|our team/ },
]

function appendText(current: string, add: string[]): string {
  return [current, ...add].map((s) => s.trim()).filter(Boolean).join('\n').slice(0, TEXT_MAX)
}

export function sheetFromCards(cards: unknown): KnowledgeSheet {
  const sheet = emptySheet()
  const aliases: Record<string, string> = {}
  for (const raw of Array.isArray(cards) ? cards : []) {
    const c = obj(raw)
    const title = text(c.title, TITLE_MAX).replace(/\s*\n\s*/g, ' ')
    const cardLines = lines(c.lines)
    const id = typeof c.id === 'string' && c.id ? c.id.slice(0, 64) : randomId()
    if (!title && !cardLines.length) continue
    const topic = title && cardLines.length ? TOPICS.find((tp) => tp.words.test(title.toLowerCase())) : undefined
    if (!topic) {
      sheet.other.cards.push({ id, title: title || cardLines[0]!.slice(0, 60), lines: cardLines })
      continue
    }
    aliases[id] = topic.section
    if (topic.field === 'treat.conditions') sheet.treat.conditions = appendText(sheet.treat.conditions, cardLines)
    else if (topic.field === 'firstVisit.bring') sheet.firstVisit.bring = appendText(sheet.firstVisit.bring, cardLines)
    else if (topic.field === 'gettingThere.parking') sheet.gettingThere.parking = appendText(sheet.gettingThere.parking, cardLines)
    else {
      const extra = sheet[topic.section].extra
      for (const l of cardLines) if (!extra.includes(l)) extra.push(l)
    }
  }
  if (Object.keys(aliases).length) sheet.aliases = aliases
  return sheet
}

/**
 * The sheet a clinic has: the one it saved, or -- until it saves one -- its
 * old cards read into one. What the receptionist is given either way.
 */
export function effectiveSheet(stored: unknown, legacyCards: unknown): KnowledgeSheet {
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? cleanSheet(stored) : sheetFromCards(legacyCards)
}

/** A card id as the sheet knows it now: an old card's id is the section it went to. */
export function resolveCardId(sheet: KnowledgeSheet, id: string | null): string | null {
  if (!id) return null
  return sheet.aliases?.[id] ?? id
}

// ---------------------------------------------------------------------------
// Changing the sheet through its cards: how an approved suggestion lands.
// The change is worked out on the cards (applySuggestion in
// utils/receptionistSuggestions.ts, unchanged) and then put back:
//   - a line still there keeps its field;
//   - a line no longer there clears the field it came from (a corrected
//     duration leaves "Dura" empty, so the section says "Falta 1");
//   - a new line goes to the section's "Otros datos", or to the card of
//     "Otras preguntas" it was added to;
//   - a new card goes to the section it is about, else under "Otras preguntas".

function clearField(sheet: KnowledgeSheet, section: Exclude<FactSection, 'other'>, name: string) {
  if (name === 'day1.minutes' || name === 'day2.minutes') {
    sheet.firstVisit[name.slice(0, 4) as 'day1' | 'day2'].minutes = null
    return
  }
  const s = sheet[section] as unknown as Record<string, unknown>
  if (name === 'methods') s.methods = []
  else if (name === 'days' || name === 'together' || name === 'children' || name === 'pregnancy') {
    s[name] = null
    if (name === 'children') s.childrenNote = ''
    if (name === 'pregnancy') s.pregnancyNote = ''
  } else if (typeof s[name] === 'string') s[name] = ''
}

export function sheetFromChangedCards(sheet: KnowledgeSheet, after: SheetCard[]): KnowledgeSheet {
  const before = sourcedCards(sheet)
  const next = cleanSheet(JSON.parse(JSON.stringify(sheet)))
  const removedPoints: { key: 'day1' | 'day2'; index: number }[] = []
  for (const card of before) {
    const changed = after.find((c) => c.id === card.id)
    if (!changed) continue
    const kept = new Set<number>()
    const added: string[] = []
    for (const line of changed.lines) {
      const at = card.lines.findIndex((l, i) => !kept.has(i) && l === line)
      if (at >= 0) kept.add(at)
      else added.push(line)
    }
    const other = next.other.cards.find((c) => c.id === card.id)
    if (other) {
      other.lines = lines(changed.lines)
      continue
    }
    const section = card.id as Exclude<FactSection, 'other'>
    if (!(KNOWLEDGE_FACT_SECTIONS as readonly string[]).includes(section)) continue
    const extra: string[] = []
    card.sources.forEach((source, i) => {
      if ('extra' in source) {
        if (kept.has(i)) extra.push(card.lines[i]!)
        return
      }
      if (kept.has(i)) return
      if ('field' in source) clearField(next, section, source.field)
      else if ('point' in source) removedPoints.push({ key: source.point, index: source.index })
    })
    next[section].extra = lines([...extra, ...added])
  }
  // Points come out last-first, so the indexes of the ones before stay right.
  for (const { key, index } of removedPoints.sort((a, b) => b.index - a.index)) next.firstVisit[key].points.splice(index, 1)
  // Cards that were not there before go to the section they are about --
  // one titled as a section with nothing in it yet (whose card did not exist
  // to be added to), or about what one asks, as an old card would be read
  // ("Aparcamiento" to getting here) -- and otherwise under "Otras preguntas".
  for (const card of after) {
    if (before.some((c) => c.id === card.id)) continue
    const title = text(card.title, TITLE_MAX)
    const named = KNOWLEDGE_FACT_SECTIONS.find((s) => s !== 'other' && KNOWLEDGE_SECTION_NAMES[s].es.toLowerCase() === title.toLowerCase()) as Exclude<FactSection, 'other'> | undefined
    const section = named ?? TOPICS.find((tp) => tp.words.test(title.toLowerCase()))?.section
    if (section) next[section].extra = lines([...next[section].extra, ...card.lines])
    else next.other.cards.push({ id: card.id, title, lines: lines(card.lines) })
  }
  return cleanSheet(next)
}

// ---------------------------------------------------------------------------
// What the model may fill from a clinic's website or from an answer in the
// interview (C): the fact sections, plus questions of its own. One schema, so
// the two calls and the page agree on its shape.

const STR = { type: 'string' }
const STRS = { type: 'array', items: STR }
const NULL = { type: 'null' }
const POINT_PROPS = { title: STR, text: STR }
const POINTS = { type: 'array', items: { type: 'object', properties: POINT_PROPS, required: Object.keys(POINT_PROPS), additionalProperties: false } }
const DAY_PROPS = { minutes: { anyOf: [{ type: 'integer' }, NULL] }, points: POINTS }
const DAY = { type: 'object', properties: DAY_PROPS, required: Object.keys(DAY_PROPS), additionalProperties: false }
const YN = { anyOf: [{ type: 'string', enum: ['yes', 'no'] }, NULL] }

function schemaSection(props: Record<string, unknown>) {
  return { type: 'object', properties: props, required: Object.keys(props), additionalProperties: false }
}

export const SHEET_FILL_SCHEMA = {
  type: 'object',
  properties: {
    clinic: schemaSection({ about: STR, team: STR }),
    treat: schemaSection({ conditions: STR, techniques: STR, notDone: STR }),
    firstVisit: schemaSection({ days: { anyOf: [{ type: 'integer', enum: [1, 2] }, NULL] }, day1: DAY, day2: DAY, bring: STR, together: YN }),
    followUp: schemaSection({ sessions: STR, plans: STR }),
    payments: schemaSection({ methods: { type: 'array', items: { type: 'string', enum: Object.keys(KNOWLEDGE_PAYMENT_METHODS) } }, insurers: STR, invoice: STR }),
    gettingThere: schemaSection({ directions: STR, parking: STR, access: STR }),
    kidsPregnancy: schemaSection({ children: YN, childrenNote: STR, pregnancy: YN, pregnancyNote: STR }),
    otherQuestions: { type: 'array', items: schemaSection({ title: STR, lines: STRS }) },
  },
  required: ['clinic', 'treat', 'firstVisit', 'followUp', 'payments', 'gettingThere', 'kidsPregnancy', 'otherQuestions'],
  additionalProperties: false,
}

function isEmptyValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'string') return value.trim() === ''
  return value === null || value === undefined
}

/**
 * What the model found, laid over the sheet. A field it filled replaces an
 * empty one only, unless its section is in `overwrite` (an answer to a
 * question about that section): what the clinic wrote is not overwritten by
 * what a website said. Returns the sheet and the sections it changed.
 */
export function mergeFound(sheet: KnowledgeSheet, found: unknown, opts: { overwrite?: FactSection[] } = {}): { sheet: KnowledgeSheet; sections: FactSection[] } {
  const raw = obj(found)
  const otherQuestions = Array.isArray(raw.otherQuestions) ? raw.otherQuestions : []
  const f = cleanSheet({ ...raw, other: { cards: otherQuestions.map((c) => ({ ...obj(c), id: randomId() })) } })
  const next = cleanSheet(JSON.parse(JSON.stringify(sheet)))
  const touched = new Set<FactSection>()
  const put = (s: FactSection, target: object, source: object, key: string) => {
    const value = (source as Record<string, unknown>)[key]
    if (isEmptyValue(value)) return
    const current = (target as Record<string, unknown>)[key]
    if (!isEmptyValue(current) && !opts.overwrite?.includes(s)) return
    if (JSON.stringify(current) === JSON.stringify(value)) return
    ;(target as Record<string, unknown>)[key] = value
    touched.add(s)
  }
  put('clinic', next.clinic, f.clinic, 'about')
  put('clinic', next.clinic, f.clinic, 'team')
  for (const k of ['conditions', 'techniques', 'notDone']) put('treat', next.treat, f.treat, k)
  for (const k of ['days', 'bring', 'together']) put('firstVisit', next.firstVisit, f.firstVisit, k)
  for (const key of VISIT_DAY_KEYS) {
    put('firstVisit', next.firstVisit[key], f.firstVisit[key], 'minutes')
    put('firstVisit', next.firstVisit[key], f.firstVisit[key], 'points')
  }
  for (const k of ['sessions', 'plans']) put('followUp', next.followUp, f.followUp, k)
  for (const k of ['methods', 'insurers', 'invoice']) put('payments', next.payments, f.payments, k)
  for (const k of ['directions', 'parking', 'access']) put('gettingThere', next.gettingThere, f.gettingThere, k)
  for (const k of ['children', 'childrenNote', 'pregnancy', 'pregnancyNote']) put('kidsPregnancy', next.kidsPregnancy, f.kidsPregnancy, k)
  for (const card of f.other.cards) {
    if (next.other.cards.some((c) => c.title.toLowerCase() === card.title.toLowerCase())) continue
    next.other.cards.push(card)
    touched.add('other')
  }
  return { sheet: cleanSheet(next), sections: KNOWLEDGE_FACT_SECTIONS.filter((s) => touched.has(s)) }
}
