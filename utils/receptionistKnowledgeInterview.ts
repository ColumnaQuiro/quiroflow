// "Preparar a Alba" (canvas EG4StKzRvWMjR34mVGNXQX, option C): the first time
// a clinic opens "Lo que sabe" with nothing in it, the receptionist reads the
// clinic's website and then asks what is still missing, one thing at a time,
// with quick answers and "Saltar". At the end the sheet (A) opens to be
// reviewed and saved; nothing reaches a patient before that save.
//
// Which question comes next is decided here, from the sheet, not by a model:
// a question is asked only while what it fills is still empty, so what the
// website already said is not asked again. A model is used for two things
// only, both in server/utils/receptionistKnowledgeModel.ts: reading the
// website, and putting a free-text answer into the fields it belongs to.
// Without one, an answer is kept as it was written, in the field the question
// is mainly about (`verbatim`), so the interview still works.
//
// A plain module (no Nuxt auto-imports).

import { cleanSheet, sectionChecks, type FactSection, type KnowledgeSheet } from './receptionistKnowledge'

type Words = { en: string; es: string }

export interface InterviewQuickReply {
  label: Words
  apply: (sheet: KnowledgeSheet) => void
}

export interface InterviewQuestion {
  key: string
  section: FactSection
  ask: (sheet: KnowledgeSheet) => Words
  quick: InterviewQuickReply[]
  /** Whether what it asks for is already in the sheet. */
  answered: (sheet: KnowledgeSheet) => boolean
  /** Where a written answer goes when no model can place it. */
  verbatim: (sheet: KnowledgeSheet, text: string) => void
}

const has = (s: string) => s.trim().length > 0

export const INTERVIEW_QUESTIONS: InterviewQuestion[] = [
  {
    key: 'firstVisitDays',
    section: 'firstVisit',
    ask: () => ({ en: 'Is the first visit done in one day, or in two?', es: '¿La primera visita es en un solo día o en dos?' }),
    quick: [
      { label: { en: 'One day', es: 'Un día' }, apply: (s) => { s.firstVisit.days = 1 } },
      { label: { en: 'Two days', es: 'Dos días' }, apply: (s) => { s.firstVisit.days = 2 } },
    ],
    answered: (s) => s.firstVisit.days !== null,
    verbatim: (s, text) => { s.firstVisit.extra.push(text) },
  },
  {
    key: 'firstVisitContent',
    section: 'firstVisit',
    ask: (s) => (s.firstVisit.days === 2
      ? { en: 'How long is each day, and what happens on each?', es: '¿Cuánto dura cada día y qué se hace en cada uno?' }
      : { en: 'How long does it last, and what happens in it?', es: '¿Cuánto dura y qué se hace en ella?' }),
    quick: [],
    answered: (s) => s.firstVisit.day1.points.length > 0 && s.firstVisit.day1.minutes !== null,
    verbatim: (s, text) => { s.firstVisit.day1.points.push({ title: '', text }) },
  },
  {
    key: 'bring',
    section: 'firstVisit',
    ask: () => ({ en: 'What should someone coming for the first time bring, or wear?', es: '¿Qué tiene que traer, o cómo tiene que venir, quien viene por primera vez?' }),
    quick: [
      { label: { en: 'Comfortable clothes and any scans', es: 'Ropa cómoda y las pruebas que tenga' }, apply: (s) => { s.firstVisit.bring = 'Ropa cómoda. Si tienes informes o pruebas recientes, tráelos.' } },
    ],
    answered: (s) => has(s.firstVisit.bring),
    verbatim: (s, text) => { s.firstVisit.bring = text },
  },
  {
    key: 'together',
    section: 'firstVisit',
    ask: () => ({ en: 'Can two people come together, a couple for example?', es: '¿Pueden venir dos personas juntas, por ejemplo una pareja?' }),
    quick: [
      { label: { en: 'Yes', es: 'Sí' }, apply: (s) => { s.firstVisit.together = 'yes' } },
      { label: { en: 'No', es: 'No' }, apply: (s) => { s.firstVisit.together = 'no' } },
    ],
    answered: (s) => s.firstVisit.together !== null,
    verbatim: (s, text) => { s.firstVisit.extra.push(text) },
  },
  {
    key: 'treat',
    section: 'treat',
    ask: () => ({ en: 'What do you mostly treat, and with which techniques? If there is something you do not do (massage, physiotherapy...), tell me too.', es: '¿Qué tratáis sobre todo, y con qué técnicas? Si hay algo que no hacéis (masajes, fisioterapia…), dímelo también.' }),
    quick: [],
    answered: (s) => has(s.treat.conditions),
    verbatim: (s, text) => { s.treat.conditions = text },
  },
  {
    key: 'payments',
    section: 'payments',
    ask: () => ({ en: 'How can patients pay? Do you work with any insurer?', es: '¿Cómo se puede pagar? ¿Trabajáis con alguna mutua?' }),
    quick: [
      { label: { en: 'Card and cash, no insurers', es: 'Tarjeta y efectivo, sin mutuas' }, apply: (s) => { s.payments.methods = ['card', 'cash']; s.payments.insurers = 'No trabajamos con mutuas.' } },
    ],
    answered: (s) => s.payments.methods.length > 0 && has(s.payments.insurers),
    verbatim: (s, text) => { s.payments.insurers = text },
  },
  {
    key: 'followUp',
    section: 'followUp',
    ask: () => ({ en: 'After the first visit, how does it go on? Sessions, plans, bonos...', es: 'Después de la primera visita, ¿cómo sigue? Sesiones, planes, bonos…' }),
    quick: [],
    answered: (s) => has(s.followUp.sessions) || has(s.followUp.plans),
    verbatim: (s, text) => { s.followUp.sessions = text },
  },
  {
    key: 'gettingThere',
    section: 'gettingThere',
    ask: () => ({ en: 'How do people get to you, and where can they park?', es: '¿Cómo se llega y dónde se puede aparcar?' }),
    quick: [],
    answered: (s) => has(s.gettingThere.parking) || has(s.gettingThere.directions),
    verbatim: (s, text) => { s.gettingThere.directions = text },
  },
  {
    key: 'kids',
    section: 'kidsPregnancy',
    ask: () => ({ en: 'Do you see children or pregnant women? If so, from what age, or in which cases?', es: '¿Atendéis a niños o a embarazadas? Si es que sí, ¿desde qué edad, o en qué casos?' }),
    quick: [
      { label: { en: 'Adults only', es: 'Solo adultos' }, apply: (s) => { s.kidsPregnancy.children = 'no'; s.kidsPregnancy.pregnancy = 'no' } },
      { label: { en: 'Children and pregnant women', es: 'Niños y embarazadas' }, apply: (s) => { s.kidsPregnancy.children = 'yes'; s.kidsPregnancy.pregnancy = 'yes' } },
    ],
    answered: (s) => s.kidsPregnancy.children !== null && s.kidsPregnancy.pregnancy !== null,
    verbatim: (s, text) => { s.kidsPregnancy.childrenNote = text },
  },
  {
    key: 'clinic',
    section: 'clinic',
    ask: () => ({ en: 'Last one: how would you introduce the clinic to someone who does not know you? Who you are and who sees patients.', es: 'La última: ¿cómo presentarías la clínica a alguien que no os conoce? Quiénes sois y quién atiende.' }),
    quick: [],
    answered: (s) => has(s.clinic.about),
    verbatim: (s, text) => { s.clinic.about = text },
  },
]

/** The next question still worth asking, or null when the interview is done. */
export function nextInterviewQuestion(sheet: KnowledgeSheet, skipped: string[]): InterviewQuestion | null {
  return INTERVIEW_QUESTIONS.find((q) => !skipped.includes(q.key) && !q.answered(sheet)) ?? null
}

export function interviewQuestion(key: string): InterviewQuestion | null {
  return INTERVIEW_QUESTIONS.find((q) => q.key === key) ?? null
}

/** A quick answer, applied to a copy of the sheet. */
export function applyQuickReply(sheet: KnowledgeSheet, questionKey: string, index: number): KnowledgeSheet {
  const next = cleanSheet(JSON.parse(JSON.stringify(sheet)))
  interviewQuestion(questionKey)?.quick[index]?.apply(next)
  return cleanSheet(next)
}

/** A written answer kept as written, where no model could place it. */
export function applyVerbatim(sheet: KnowledgeSheet, questionKey: string, text: string): KnowledgeSheet {
  const next = cleanSheet(JSON.parse(JSON.stringify(sheet)))
  const answer = text.trim()
  if (answer) interviewQuestion(questionKey)?.verbatim(next, answer)
  return cleanSheet(next)
}

/** Where the page keeps an interview under way, per clinic, until the sheet is saved. */
export function interviewStorageKey(accountId: string | null): string {
  return `quiroflow:receptionist-interview:${accountId ?? 'account'}`
}

/** Where each section's facts came from, for "Lo que va aprendiendo". */
export type LearnedSource = 'web' | 'answered' | 'asking' | 'skipped' | 'pending'

/** How much of a section is filled, 0 to 1: what "6 de 9" counts. */
export function knowledgeSectionFilled(sheet: KnowledgeSheet, section: FactSection): number {
  const checks = sectionChecks(sheet, section)
  return checks.filter(Boolean).length / checks.length
}

// ---------------------------------------------------------------------------
// The two model calls' instructions (server/utils/receptionistKnowledgeModel.ts).

const FIELD_GUIDE = `The sheet's fields:
- clinic.about: who the clinic is, in one to three sentences. clinic.team: who sees patients (names and roles as the clinic gives them).
- treat.conditions: what they mostly treat. treat.techniques: the techniques or methods they use. treat.notDone: what they say they do not do.
- firstVisit.days: 1 or 2 -- whether the first visit is one appointment, or two on different days (the second is usually the results report). day1 / day2: minutes it lasts (a number) and points, each a short title and a sentence of what happens. firstVisit.bring: what to bring or wear. firstVisit.together: "yes" if two people (a couple, a parent and child) can come at the same time, "no" if not.
- followUp.sessions: what the visits after the first are like and how often. followUp.plans: how their plans or bonos work, WITHOUT prices.
- payments.methods: only from card, cash, bizum, transfer, direct_debit. payments.insurers: whether they work with insurers (mutuas) and which. payments.invoice: what they say about invoices.
- gettingThere.directions: how to get there (transport, landmarks). gettingThere.parking: where to park. gettingThere.access: accessibility.
- kidsPregnancy.children / pregnancy: "yes" or "no" when said; the notes say from what age or in which cases.
- otherQuestions: anything else a patient would ask and the clinic answers (cancellations, what chiropractic is, opening times on holidays...), as a short title and lines.`

export const CLINIC_WEBSITE_PROMPT = `You read a chiropractic clinic's website so its AI receptionist can answer patients' questions. Fetch the page you are given, and at most a few pages of the same site linked from it that look useful (services, first visit, about us, FAQ, prices, contact), then fill in the clinic's sheet.

${FIELD_GUIDE}

Rules:
- Only what the website says. Leave a field empty ("" , [] or null) when the site does not say it. Never guess, never fill a field with something general about chiropractic.
- Never write prices, the address, the phone or the opening hours anywhere: the receptionist reads those from the clinic's settings.
- No diagnoses or promises of results; keep the clinic's own wording where it is plain.
- Write in Spanish, as the clinic would say it to a patient, in short sentences.`

export const INTERVIEW_ANSWER_PROMPT = `You help set up a chiropractic clinic's AI receptionist. The receptionist asked the clinic one question about itself; you are given the question and what the clinic answered. Put the answer into the clinic's sheet.

${FIELD_GUIDE}

Rules:
- Only what the answer says. Every field the answer does not speak to stays empty ("", [] or null), even when the question asked about it.
- Keep the clinic's facts and numbers exactly; tidy the wording into short sentences a patient can read.
- Never write prices: the receptionist reads them from the clinic's appointment types.
- Write in the language the clinic answered in.`

export function interviewAnswerMessage(input: { question: string; answer: string }): string {
  return `Question the receptionist asked: ${input.question}\n\nThe clinic's answer: ${input.answer}`
}

/**
 * A website address as typed ("www.clinica.es", "clinica.es/sobre") into one
 * that can be fetched, or null for something that is not a public site.
 */
export function clinicWebsiteUrl(input: string): URL | null {
  const raw = input.trim()
  if (!raw || /\s/.test(raw) || raw.length > 300) return null
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase()
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.localhost') || /^[\d.]+$/.test(host) || host.includes(':')) return null
  url.hash = ''
  return url
}
