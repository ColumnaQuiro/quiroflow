import { teamCallNames } from './receptionistClinic'
import { asksWhetherToCancel } from './receptionistFollowThrough'
import { clockTimes } from './receptionistHistory'

// The house style of a receptionist reply, checked in code after the model
// has written it.
//
// Every one of these is already a line in the prompt, and every one of them
// was broken anyway on some day of the first three weeks: an emoji, a
// "¡Perfecto!", "un compañero", "20/10", the ad named, a practitioner called
// by her full name. Another line in the prompt was the fix each time, and
// each time it held until it did not. A check that reads the finished text
// does not drift: what can be fixed by hand is fixed here, and what needs
// rewording goes back to the model once (runReceptionistModel).
//
// A plain module (no Nuxt auto-imports) so the unit tests can pin it.

export type StyleProblem = 'emoji' | 'opener' | 'colleague' | 'numeric_date' | 'ad' | 'surname' | 'price_reason' | 'affection' | 'no_record' | 'type_name' | 'change_question' | 'treatment_promise' | 'self_gender' | 'offer_order' | 'two_questions' | 'markdown' | 'colleague_gender' | 'other_type'

/** What the checks beyond the text itself need to know (styleProblems, fixStyle). */
export interface StyleContext {
  /** The names of the clinic's appointment types, as the diary has them. */
  typeNames?: string[]
  /** The clinic's own knowledge cards, as text: what they say may be said. */
  knowledge?: string
  /** The receptionist's own name ("Alba"). */
  personaName?: string
  /** Their last message. */
  lastInbound?: string
  /** Who the times under the reply are with (their names as the offer has them), when it offers times. */
  offeredWith?: string[]
  /** The type of the visit booked or moved in this reply, as the diary has it (BookedDetails.typeName). */
  visitType?: string
}

/**
 * "No tengo constancia de lo que comentas en tu ficha" to a patient who said
 * she had agreed to come back once she was home (28 Nov 2026): what they say
 * about their own care is not checked against a record and found wanting.
 */
const NO_RECORD = /(?<!\p{L})(?:no tengo constancia|no me consta|no consta en (?:tu|su) ficha|no (?:me )?aparece en (?:tu|su) ficha|no (?:veo|tengo) (?:nada )?(?:apuntado|anotado) (?:sobre|de) (?:eso|lo que)|I have no record)(?!\p{L})/iu

/**
 * To someone who tapped "Cambiar cita": they have said they want to change
 * it. "¿Te va bien cambiarla?" (27 Nov 2026) and "Si quieres cambiarla,
 * dime..." (28 Nov) ask it back.
 */
const CHANGE_QUESTION = /(?<!\p{L})(?:(?:¿\s*)?te (?:va|viene) bien cambiarla|si (?:la )?quieres cambiar(?:la)?|(?:¿\s*)?quieres (?:cambiarla|que (?:te )?la cambie)|si prefieres cambiarla|(?:do you|would you like to) (?:want to )?(?:change|move) it)(?!\p{L})/iu
const CHANGE_BUTTON = /^\s*(?:cambiar cita|change appointment|reprogramar)\s*[.!]?\s*$/iu

/**
 * How a condition will be treated, or what the visit will do for it, said to
 * someone nobody has seen: "se orienta a mejorar la movilidad cervical" for a
 * protrusion (18 Nov 2026), "lo trataremos con cuidado" for plantar
 * fasciitis (19 Nov), "suele usarse para aliviar la rigidez" for arthritis
 * (23 Nov). That is the chiropractor's to say, after assessing them.
 */
const TREATMENT_PROMISE = /(?<!\p{L})(?:l[oa]s? trataremos|l[oa]s? vamos a tratar|se (?:orienta|enfoca) a|suele usarse para|se suele usar para|te (?:va a|vamos a) (?:ayudar|aliviar|mejorar)|te ayudar[aá] (?:con (?:el|la|tu|los|las|esa|ese)|a (?:aliviar|mejorar|reducir|quitar|recuperar))|(?:mejorar[aá]|aliviar[aá]) (?:tu|el|la|los|las)|we will treat|will help (?:with|your)|will relieve)(?!\p{L})/iu

/** A man's words for herself: "yo mismo", "encantado", "estoy seguro". */
const MALE_SELF = /(?<!\p{L})(?:yo mismo|encantado|estoy seguro|estoy convencido|quedo atento)(?!\p{L})/giu
const FEMALE_SELF: Record<string, string> = { 'yo mismo': 'yo misma', encantado: 'encantada', 'estoy seguro': 'estoy segura', 'estoy convencido': 'estoy convencida', 'quedo atento': 'quedo atenta' }
/** Names ending in -a that are men's. */
const MALE_NAMES_IN_A = new Set(['borja', 'luca', 'nicola', 'josema', 'jona', 'garcilasa', 'mattia', 'elia'])

/** Whether the receptionist's name is a woman's, read the way Spanish reads one. */
export function personaIsFemale(name: string | null | undefined): boolean {
  const first = (name ?? '').trim().split(/\s+/)[0]?.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() ?? ''
  return first.length > 1 && first.endsWith('a') && !MALE_NAMES_IN_A.has(first)
}

/** An appointment type called by its name in the diary, capitals and all: "Ajuste Quiropractico" (27 Nov 2026). */
function typeNamesUsed(text: string, typeNames: string[]): string[] {
  return typeNames.filter((name) => {
    const words = name.trim().split(/\s+/)
    // "Ajuste 30" in a list of sessions and prices (4 Dec 2026): a name
    // with a number in it is the diary's, whatever its capitals.
    const internal = words.filter((w) => /^\p{Lu}/u.test(w)).length >= 2 || (/^\p{Lu}/u.test(words[0] ?? '') && words.some((w) => /\d/.test(w)))
    if (words.length < 2 || !internal) return false
    return new RegExp(`(?<!\\p{L})${escape(name.trim())}(?!\\p{L})`, 'u').test(text)
  })
}

function plainText(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]\u{FE0F}?/gu

/** "¡Perfecto!", "Genial,", "¡Claro que sí!" at the very start. */
const OPENER = /^\s*¡?\s*(?:perfecto|perfecta|genial|estupendo|estupenda|fenomenal|excelente|claro que s[ií]|claro|por supuesto|great|perfect|awesome|sure)\s*[!¡.,:]*\s*/iu

/** A greeting that shouts: "¡Hola, María!", "¡Buenas tardes!". */
const EXCLAIMED_GREETING = /^\s*¡\s*((?:hola|buenas|buenos)[^!]*)!\s*/iu

/** Somebody in the clinic spoken of as a stranger in a queue. */
const STRANGER = /(?<!\p{L})(?:un compañero|una compañera|un miembro del equipo|alguien del equipo|a colleague|a team member)(?!\p{L})/iu

/** 20/10, 20-10-2026, 2026-10-20: dates go in words. */
const NUMERIC_DATE = /(?<![\d:.,])(?:\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|20\d\d-\d\d-\d\d)(?![\d:])/u

/** The ad named to the person: the offer is the clinic's, never "because you came from our ad". */
const AD = /(?<!\p{L})(?:anuncio|anuncios|publicidad|our ad|the ad)(?!\p{L})/iu

/**
 * A price explained instead of given: "a precio estándar", "como no es
 * paciente nuestro". The price is the price. On 13 Nov 2026 a new patient
 * recommended by someone from another clinic was told "como [quien te recomendó] no es
 * paciente de nuestro centro, te reservo la primera visita a precio estándar
 * (70 €)" -- which says who is and is not a patient here, and makes 70 €
 * sound like the price for those who do not qualify.
 */
const PRICE_REASON = /(?<!\p{L})(?:precio|tarifa)s? (?:est[aá]ndar|normal|habitual|completo|completa|general|base)(?!\p{L})|(?<!\p{L})(?:standard|regular|normal|full) (?:price|rate|fee)s?(?!\p{L})|(?<!\p{L})no (?:es|era|sea) (?:un |una )?paciente(?!\p{L})|(?<!\p{L})(?:is not|isn['’]t|was not|wasn['’]t) (?:a )?patient(?!\p{L})/iu

/**
 * A sign-off a friend would write: "¡Un beso!", "Un abrazo fuerte", "Besos",
 * "te quiero".
 * A patient who ends with "un beso" got "¡Un beso!" back, twice, the second
 * time under a message telling him his visit was not today (19 Nov 2026).
 */
const AFFECTION_WORDS = '(?:(?:un|muchos|mil)\\s+)?(?:fuerte\\s+)?(?:besos?|besitos?|besazos?|abrazos?|abracitos?|abrazotes?)(?:\\s+(?:muy\\s+)?(?:fuertes?|grandes?|enormes?))?|(?:big\\s+)?(?:hugs?|kiss(?:es)?)(?:\\s+and\\s+(?:hugs?|kiss(?:es)?))?|te\\s+quiero(?:\\s+mucho)?|os\\s+quiero(?:\\s+mucho)?'
const AFFECTION = new RegExp(`(?<!\\p{L})(?:${AFFECTION_WORDS})(?!\\p{L})`, 'iu')
/** One of those as a sentence of its own, with the space before it. */
const AFFECTION_SENTENCE = new RegExp(`(^|[.!?…\\n])[ \\t]*[¡(]?[ \\t]*(?:y[ \\t]+)?(?:${AFFECTION_WORDS})[ \\t]*(?:[.!)]+|(?=\\n|$))`, 'giu')
/** ...or hung on the end of one: "Hasta el jueves, un beso." */
const AFFECTION_TAIL = new RegExp(`[ \\t]*,[ \\t]*(?:y[ \\t]+)?(?:${AFFECTION_WORDS})[ \\t]*(?=[.!]|\\n|$)`, 'giu')
/**
 * A pet name, where it is one: called to them after a comma or to open the
 * reply ("Gracias, guapa.", "Cariño, tu cita..."). "El corazón" or "con
 * cariño" in a sentence is not.
 */
const PET_NAMES = '(?:mi\\s+)?(?:cari(?:ñ[oa])?|guap[oa]|guap[ií]sim[oa]|cielo|coraz[oó]n|bonit[oa]|precios[oa]|rein[ao]|rey|tesoro|amor|maj[oa]|nen[ae]|chiquill[oa]|bombón|love|honey|darling|sweetie|dear)'
const PET_NAME_CALLED = new RegExp(`[ \\t]*,[ \\t]*(?:${PET_NAMES})(?=[ \\t]*(?:[.!?,:;]|\\n|$))`, 'giu')
const PET_NAME_OPENING = new RegExp(`^\\s*¡?\\s*(?:(?:hola|buenas|buenos d[ií]as|buenas tardes|gracias)[ \\t]*,?[ \\t]+)?(?:${PET_NAMES})[ \\t]*[,:!.][ \\t]*`, 'iu')

/**
 * What is wrong with a reply, in the order the rewrite note lists it.
 * `teamNames`: the practitioners' full names (loadTeamNames).
 */
export function styleProblems(text: string, teamNames: string[] = [], context: StyleContext = {}): StyleProblem[] {
  const found: StyleProblem[] = []
  if (new RegExp(EMOJI.source, 'u').test(text)) found.push('emoji')
  if (OPENER.test(text) || EXCLAIMED_GREETING.test(text)) found.push('opener')
  if (STRANGER.test(text)) found.push('colleague')
  if (NUMERIC_DATE.test(text)) found.push('numeric_date')
  if (AD.test(text)) found.push('ad')
  if (surnamesUsed(text, teamNames).length) found.push('surname')
  if (PRICE_REASON.test(text)) found.push('price_reason')
  if (AFFECTION.test(text) || new RegExp(PET_NAME_CALLED.source, 'iu').test(text) || PET_NAME_OPENING.test(text)) found.push('affection')
  if (NO_RECORD.test(text)) found.push('no_record')
  if (context.typeNames?.length && typeNamesUsed(text, context.typeNames).length) found.push('type_name')
  if (context.lastInbound && CHANGE_BUTTON.test(context.lastInbound) && CHANGE_QUESTION.test(text)) found.push('change_question')
  const promise = TREATMENT_PROMISE.exec(text)
  if (promise && !(context.knowledge && plainText(context.knowledge).includes(plainText(promise[0])))) found.push('treatment_promise')
  if (personaIsFemale(context.personaName) && new RegExp(MALE_SELF.source, 'iu').test(text)) found.push('self_gender')
  if (MARKDOWN_BOLD.test(text)) found.push('markdown')
  const tidied = tidyOffer(text.replace(MARKDOWN_BOLD_ALL, unbold))
  if (tidied !== text.replace(MARKDOWN_BOLD_ALL, unbold)) found.push('offer_order')
  if (questionsBesideTimes(tidied) > 1) found.push('two_questions')
  if (maleColleagueFor(text, teamNames, context)) found.push('colleague_gender')
  if (context.visitType && otherTypeNamed(text, context.visitType)) found.push('other_type')
  return found
}

/** The ones fixStyle mends by itself, without asking the model again. */
export const FIXED_IN_CODE: StyleProblem[] = ['emoji', 'opener', 'surname', 'affection', 'self_gender', 'offer_order', 'markdown', 'colleague_gender', 'other_type']

/** The note the model gets back when a reply has to be reworded. */
export function styleNote(problems: StyleProblem[], language: 'es' | 'en' | 'fr' = 'es'): string {
  const lines: Record<StyleProblem, string> = {
    emoji: 'It uses an emoji: write it without any.',
    opener: 'It opens with an exclamation or filler ("¡Perfecto!", "¡Claro!", "¡Hola, María!"): start with the substance.',
    colleague: 'It speaks of "un compañero", "una compañera" or "un miembro del equipo": say "mi compañera" or "mi compañero" (or "my colleague"), as someone you work with.',
    numeric_date: 'It writes a date in figures ("20/10", "2026-10-20"): write it in words, with the weekday ("el martes 20 de octubre").',
    ad: 'It mentions the ad or advertising: never speak of an ad to them. The offer is simply an offer the clinic has right now.',
    surname: 'It calls a practitioner by their full name: use their first name only.',
    affection: 'It sends a kiss or a hug ("un beso", "un abrazo") or calls them by a pet name ("guapa", "cariño"): take that out, even though they wrote that way. End on the substance, or with a plain "Un saludo".',
    no_record: 'It tells them you have no record of what they say ("no tengo constancia", "no me consta"). Never say that: take what they say about their own care as true and answer it -- if they say they agreed to come back later, ask when they are back and offer to write to them then.',
    type_name: 'It calls a visit by its name in the diary, capitals and all ("Ajuste Quiropractico"). Say what it is in plain words, in lower case: "tu ajuste", "tu revisión", "tu primera visita".',
    change_question: 'They tapped "Cambiar cita": they have already said they want to change it. Do not ask whether they want to ("¿Te va bien cambiarla?", "Si quieres cambiarla"): offer the two new times straight away.',
    treatment_promise: 'It says how a condition will be treated or what the visit will do for it ("lo trataremos", "suele usarse para", "te ayudará a"). Do not explain or promise any of that: say the chiropractor will assess it at the first visit and tell them what can be done.',
    self_gender: 'It speaks of yourself in the masculine: you are a woman ("yo misma", "encantada").',
    offer_order: 'It asks which time suits them more than once, or before the times: name the times first and ask once, at the end.',
    two_questions: 'It asks more than one question. Ask one, at the end, after the times: which of them suits them ("¿Cuál te viene mejor?"). Say anything else as a statement before the times. The only second question allowed is, when they cannot come to the visit they have, "¿Te quito mientras tanto la cita del <día> a las <hora>?", exactly so.',
    markdown: 'It uses Markdown (**bold**): WhatsApp shows the asterisks. Write plain text.',
    colleague_gender: 'It speaks of "mi compañera, la quiropráctica" while the times are with a man: name him ("Matteo, el quiropráctico").',
    other_type: 'It calls their visit by another type than the one it is: call it "tu cita", or by its own type.',
    price_reason: 'It explains a price ("precio estándar", "precio normal", "como no es paciente") or says whether someone is a patient of the clinic: give the price alone ("La primera visita son 70 €"), with no label and no reason, and never say whether anyone is or is not a patient.',
  }
  return `Rewrite your reply. ${problems.map((p) => lines[p]).join(' ')} Keep everything else exactly as it was, and do not call any tool again.${language === 'es' ? '' : ` The whole reply stays in ${language === 'en' ? 'English' : 'French'}: the Spanish words quoted here only show what is meant, so say them in that language.`}`
}

/**
 * Mends what needs no rewording: emojis out, an opening "¡Perfecto!" or
 * "¡Hola, María!" taken off (the next word capitalised), and a
 * practitioner's full name cut to the name the receptionist calls them by.
 */
export function fixStyle(text: string, teamNames: string[] = [], context: StyleContext = {}): string {
  let out = text.replace(EMOJI, '').replace(MARKDOWN_BOLD_ALL, unbold)
  // Alba is a woman: "te lo reservo yo mismo" (13 Nov 2026).
  if (personaIsFemale(context.personaName)) out = out.replace(MALE_SELF, (found) => matchCase(found, FEMALE_SELF[found.toLowerCase()] ?? found)).replace(/[ \t]+([.,;:!?])/g, '$1').replace(/[ \t]{2,}/g, ' ')
  // A kiss or a hug as a sentence of its own, or hung on the end of one,
  // goes; never the whole reply.
  const plain = out.replace(PET_NAME_CALLED, '').replace(AFFECTION_TAIL, '').replace(AFFECTION_SENTENCE, '$1')
  if (plain.trim()) out = plain
  const petName = out.match(PET_NAME_OPENING)
  if (petName && out.slice(petName[0].length).trim()) out = capitalise(out.slice(petName[0].length))
  const greeting = out.match(EXCLAIMED_GREETING)
  if (greeting) out = `${greeting[1]!.trim()}. ${out.slice(greeting[0].length)}`
  const opener = out.match(OPENER)
  if (opener && out.slice(opener[0].length).trim()) out = capitalise(out.slice(opener[0].length))
  if (context.lastInbound) out = withoutStrayNo(out, context.lastInbound)
  for (const [full, called] of teamCallNames(teamNames)) {
    if (full !== called) out = out.replace(new RegExp(`(?<!\\p{L})${escape(full)}(?!\\p{L})`, 'gu'), called)
  }
  const him = maleColleagueFor(out, teamNames, context)
  if (him) out = out.replace(FEMALE_COLLEAGUE, () => `${him}, el quiropráctico`)
  if (context.visitType) out = withOwnType(out, context.visitType)
  out = tidyOffer(out)
  return out.split('\n').map((line) => line.trimEnd()).join('\n').trim()
}

const ACCEPTS = /^\s*(?:ok(?:ey|ay)?|vale|s[ií]|perfecto|genial|de acuerdo|yes|fine)(?!\p{L})/iu
const STRAY_NO = /^\s*No\s*[:,.]\s*(?=(?:el|la|los|para|te|on|for|your)\s[^.?!]*\d{1,2}[:.]\d{2})/u

/**
 * "No: el miércoles 23 a las 09:00 con...", to someone who had just written
 * "ok el miercoles" (22 Dec 2026). What follows is the time they accepted,
 * so the "No" answers nothing. Only then: to a question it is an answer.
 */
export function withoutStrayNo(text: string, lastInbound: string): string {
  if (!ACCEPTS.test(lastInbound) || lastInbound.includes('?')) return text
  // "No, el miércoles a las 09:00 ya no está libre": that one is a no.
  const sentence = text.split(/(?<=[.?!])\s/)[0] ?? ''
  if (/(?<!\p{L})(?:no|not|ya|ocupad[oa]|taken)(?!\p{L})/iu.test(sentence.replace(/^\s*No/, ''))) return text
  return capitalise(text.replace(STRAY_NO, ''))
}

function surnamesUsed(text: string, teamNames: string[]): string[] {
  return [...teamCallNames(teamNames)].filter(([full, called]) => full !== called && new RegExp(`(?<!\\p{L})${escape(full)}(?!\\p{L})`, 'u').test(text)).map(([full]) => full)
}

function matchCase(found: string, replacement: string): string {
  return /^\p{Lu}/u.test(found) ? capitalise(replacement) : replacement
}

function capitalise(text: string): string {
  return text.charAt(0).toLocaleUpperCase('es') + text.slice(1)
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** "**miércoles 16 de diciembre a las 09:00**": WhatsApp shows the asterisks (4 and 9 Dec 2026). */
const MARKDOWN_BOLD = /\*\*([^*\n]+?)\*\*|__([^_\n]+?)__/u
const MARKDOWN_BOLD_ALL = /\*\*([^*\n]+?)\*\*|__([^_\n]+?)__/gu
const unbold = (_: string, starred?: string, underlined?: string) => starred ?? underlined ?? ''

// ---------------------------------------------------------------------------
// One question, after the times.
//
// A reply that offers times was written in two turns (withOfferLead): what
// the model wrote beside offer_times, then the reply after it. Both asked.
// In the first ten days of December 2026 offers went out with "¿Cuál te
// viene mejor?" after the answer to what they asked AND "¿Cuál prefieres?"
// after the times; with the question in front of the times; with the
// details asked for twice, once before the times; and opening with "Ambas
// citas son con Matteo." before any time was named. Each is mended here, by
// moving or dropping whole sentences -- never rewording one.
// ---------------------------------------------------------------------------

interface Piece { text: string; sep: string }

const BULLET = /^\s*(?:[-•*]|\d+[.)])\s+/u
/** "¿Cuál te viene mejor?", "¿Cuál prefieres, el lunes … o el martes …?", "Dime cuál prefieres: …". */
const WHICH = /^(?:y\s+)?(?:¿\s*)?(?:cu[aá]l|qu[eé]\s+(?:hora|opci[oó]n|d[ií]a))\s+(?:de\s+(?:las\s+dos|los\s+dos|ellas|ellos|estas|estos)\s+)?(?:te\s+(?:viene|va|encaja|cuadra)\s+mejor|prefieres|eliges)(?!\p{L})[^?]*\?$|^(?:dime|cu[eé]ntame|av[ií]same|ind[ií]came)\s+cu[aá]l\s+(?:prefieres|te\s+viene\s+mejor)(?!\p{L})|^which\b[^?]*\?$|^(?:lequel|laquelle)\b[^?]*\?$/iu
/** "Para reservarla necesito tu nombre y apellidos y tu email." */
const DETAILS_WHAT = /(?<!\p{L})(?:nombre\s+y\s+apellidos?|tu\s+(?:e-?mail|correo)|tu\s+(?:n[uú]mero\s+de\s+)?m[oó]vil)(?!\p{L})/iu
const DETAILS_ASK = /(?<!\p{L})(?:necesito|dime|d[ií]me|ind[ií]came|p[aá]same|env[ií]ame|me\s+(?:das|dices|pasas|indicas))(?!\p{L})/iu
/** "Ambas citas son con Matteo, el quiropráctico." -- who, before any time. */
const BOTH_WITH = /^(?:ambas|ambos|los\s+dos|las\s+dos)(?:\s+(?:citas|horas|opciones|huecos|horarios))?\s+(?:son|ser[ií]an|est[aá]n)\s+con\s+(.+?)\.$/iu

function piecesOf(text: string): Piece[] {
  const pieces: Piece[] = []
  const lines = text.split(/(\n+)/)
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i] ?? ''
    const after = lines[i + 1] ?? ''
    if (!line.trim()) {
      if (pieces.length) pieces[pieces.length - 1]!.sep += after
      continue
    }
    const parts = BULLET.test(line) ? [line] : line.split(/(?<=[.!?])[ \t]+/)
    parts.forEach((part, k) => pieces.push({ text: part, sep: k < parts.length - 1 ? ' ' : after }))
  }
  return pieces
}

const newlines = (sep: string) => (sep.match(/\n/g) ?? []).length

function removePiece(pieces: Piece[], i: number): Piece {
  const [gone] = pieces.splice(i, 1)
  const before = pieces[i - 1]
  if (before && newlines(gone!.sep) > newlines(before.sep)) before.sep = gone!.sep
  return gone!
}

function insertAfter(pieces: Piece[], j: number, piece: Piece): void {
  let at = j
  while (BULLET.test(pieces[at]!.text) && pieces[at + 1] && BULLET.test(pieces[at + 1]!.text)) at++
  const target = pieces[at]!
  piece.sep = target.sep
  target.sep = BULLET.test(target.text) ? '\n\n' : ' '
  pieces.splice(at + 1, 0, piece)
}

const isWhich = (p: Piece) => WHICH.test(p.text.trim())
const isDetails = (p: Piece) => DETAILS_WHAT.test(p.text) && DETAILS_ASK.test(p.text) && clockTimes(p.text).size === 0
/** A piece naming an offered time: not the visit they are asked about cancelling. */
const offersAClock = (p: Piece) => clockTimes(p.text).size > 0 && !asksWhetherToCancel(p.text)

/**
 * The reply with one "which suits you" question, after the times; the
 * details asked for once, after that; and "Ambas citas son con …" after
 * the times it is about. The text itself when there was nothing to do.
 */
export function tidyOffer(text: string): string {
  const pieces = piecesOf(text)
  let changed = false
  const lastOffered = () => pieces.reduce((last, p, i) => (offersAClock(p) ? i : last), -1)

  // Asked which more than once: one stays -- the one naming the times, else
  // the first after them, else the last -- and the bare others go.
  const which = pieces.filter(isWhich)
  if (which.length > 1) {
    const withTimes = which.filter((p) => clockTimes(p.text).size > 0)
    const after = which.filter((p) => pieces.indexOf(p) > lastOffered())
    const keep = withTimes.length ? withTimes[withTimes.length - 1]! : after.length ? after[0]! : which[which.length - 1]!
    for (const p of which) if (p !== keep && clockTimes(p.text).size === 0) {
      removePiece(pieces, pieces.indexOf(p))
      changed = true
    }
  }
  // The details asked for twice: the last stays.
  const details = pieces.filter(isDetails)
  for (const p of details.slice(0, -1)) {
    removePiece(pieces, pieces.indexOf(p))
    changed = true
  }
  // A bare question before the times goes after them, and the details after it.
  const question = pieces.find((p) => isWhich(p) && clockTimes(p.text).size === 0)
  if (question && lastOffered() > pieces.indexOf(question)) {
    const moved = removePiece(pieces, pieces.indexOf(question))
    insertAfter(pieces, lastOffered(), moved)
    changed = true
  }
  const ask = pieces.find(isDetails)
  const asked = pieces.find(isWhich)
  const anchor = asked && pieces.indexOf(asked) > lastOffered() ? pieces.indexOf(asked) : lastOffered()
  if (ask && anchor >= 0 && pieces.indexOf(ask) < anchor) {
    const moved = removePiece(pieces, pieces.indexOf(ask))
    insertAfter(pieces, asked && pieces.indexOf(asked) > lastOffered() ? pieces.indexOf(asked) : lastOffered(), moved)
    changed = true
  }
  // "Ambas citas son con Matteo." before the times: followed by the question
  // naming them, it says so in front of it; otherwise it goes after them.
  const firstOffered = pieces.findIndex(offersAClock)
  const both = pieces.findIndex((p, i) => i < firstOffered && clockTimes(p.text).size === 0 && BOTH_WITH.test(p.text.trim()))
  if (both >= 0) {
    const who = pieces[both]!.text.trim().match(BOTH_WITH)![1]!
    if (both + 1 === firstOffered && isWhich(pieces[firstOffered]!)) {
      pieces[both]!.text = `Tengo estas dos horas con ${who}.`
      changed = true
    } else if (!BULLET.test(pieces[firstOffered]!.text)) {
      const moved = removePiece(pieces, both)
      insertAfter(pieces, firstOffered - 1, moved)
      changed = true
    }
  }
  if (!changed) return text
  return pieces.map((p) => p.text + p.sep).join('').trim()
}

/** How many questions a reply that names a time asks (the cancel-meanwhile one counts once, with the rest). */
function questionsBesideTimes(text: string): number {
  if (!clockTimes(text).size) return 0
  const asked = piecesOf(text).filter((p) => p.text.trim().endsWith('?'))
  // "¿Te quito mientras tanto la cita del martes 10 a las 9:30?" is the
  // second question the base rules ask for when they cannot come to it.
  return asked.filter((p) => !asksWhetherToCancel(p.text)).length
}

// ---------------------------------------------------------------------------
// "Mi compañera, la quiropráctica" for a man.
//
// Offered two times with Matteo, a lead was told "Mi compañera, la
// quiropráctica, valorará tu lumbalgia" in the sentence before (6 Dec 2026).
// "Mi compañera" is the team that answers messages; the chiropractor the
// times are with is named.
// ---------------------------------------------------------------------------

const FEMALE_COLLEAGUE = /(?<!\p{L})mi compañera,?\s+la quiropr[aá]ctica(?!\p{L})/giu
/** Women's names that end in -o. */
const FEMALE_NAMES_IN_O = new Set(['rocio', 'consuelo', 'rosario', 'amparo', 'socorro', 'carmo', 'mayo'])
/** Men's names that end in neither -o nor -a. */
const MALE_NAMES = new Set(['raul', 'daniel', 'javier', 'miguel', 'jose', 'manuel', 'andres', 'jorge', 'ivan', 'david', 'ruben', 'oscar', 'luis', 'enrique', 'jesus', 'angel', 'adrian', 'martin', 'joel', 'marc', 'jordi', 'pau', 'alex', 'victor', 'samuel', 'gabriel', 'nicolas', 'tomas', 'josep', 'xavier', 'carles', 'felipe', 'vicente', 'elliot', 'jean', 'pierre', 'michel', 'thomas', 'james', 'john', 'peter', 'paul', 'mark', 'sergi', 'oriol', 'albert', 'robert', 'rafael', 'ismael', 'aitor', 'unai', 'inaki', 'ander', 'eneko', 'mikel', 'iker', 'gorka', 'xabier', 'cesar', 'ruy', 'nil', 'biel'])

/** Whether a first name is a man's, read the way Spanish reads one; false when it cannot tell. */
export function nameIsMale(name: string | null | undefined): boolean {
  const first = (name ?? '').trim().split(/\s+/)[0]?.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase() ?? ''
  if (first.length < 2) return false
  if (MALE_NAMES_IN_A.has(first) || MALE_NAMES.has(first)) return true
  return first.endsWith('o') && !FEMALE_NAMES_IN_O.has(first)
}

/** The man the times are with, when a reply offering them speaks of "mi compañera, la quiropráctica". */
function maleColleagueFor(text: string, teamNames: string[], context: StyleContext): string | null {
  if (!new RegExp(FEMALE_COLLEAGUE.source, 'iu').test(text) || !clockTimes(text).size) return null
  const firstOf = (name: string) => name.trim().split(/\s+/)[0] ?? ''
  const named = context.offeredWith?.length
    ? context.offeredWith.map(firstOf)
    : [...teamCallNames(teamNames).values()].map(firstOf).filter((name) => name.length > 1 && new RegExp(`(?<!\\p{L})${escape(name)}(?!\\p{L})`, 'u').test(text))
  const whom = [...new Set(named.filter(Boolean))]
  return whom.length === 1 && nameIsMale(whom[0]) ? whom[0]! : null
}

// ---------------------------------------------------------------------------
// The visit called by its own type.
//
// A "Mantenimiento" visit, moved, was called "tu cita de revisión" in the
// confirmation (11 Dec 2026): a different type, so a different length and
// price to the person reading it. After a booking or a move, a type word the
// visit's own type does not have becomes "tu cita".
// ---------------------------------------------------------------------------

const TYPE_WORD = /(?<!\p{L})(tu|su)\s+(?:(?:cita|sesi[oó]n|visita)\s+de\s+)?(revisi[oó]n|ajuste|mantenimiento|primera\s+visita|informe|valoraci[oó]n|seguimiento|reevaluaci[oó]n)(?!\p{L})/giu

function otherTypeNamed(text: string, visitType: string): boolean {
  const own = plainText(visitType)
  return [...text.matchAll(TYPE_WORD)].some((m) => !own.includes(plainText(m[2]!).replace(/\s+/g, ' ')))
}

function withOwnType(text: string, visitType: string): string {
  const own = plainText(visitType)
  return text.replace(TYPE_WORD, (found, det: string, word: string) => (own.includes(plainText(word).replace(/\s+/g, ' ')) ? found : `${det} cita`))
}

// ---------------------------------------------------------------------------
// A draft that says it booked.
//
// A clinic whose receptionist only drafts had drafts reading "El martes 15 a
// las 9:00 te lo dejo reservado" and "Te confirmo el lunes 14 a las 16:30.
// Mi compañera te escribirá para confirmarlo" (10 and 11 Dec 2026). With no
// book_appointment nothing was booked, and a person sending the draft as it
// stood would have told them otherwise. A draft proposes; a colleague
// confirms.
// ---------------------------------------------------------------------------

/** A sentence that states a booking. */
const DRAFT_CLAIM = /(?<!\p{L})(?:te\s+confirmo|(?:te\s+)?l[oa]s?\s+dejo\s+(?:reservad|apuntad|confirmad)|te\s+dejo\s+(?:reservad|apuntad)|te\s+(?:l[oa]s?\s+)?reservo|te\s+(?:l[oa]s?\s+)?(?:he\s+)?(?:reservado|apuntado)|he\s+(?:reservado|apuntado)|queda(?:n)?\s+(?:reservad|confirmad|apuntad)|ya\s+est[aá]\s+reservad|reservado\s*:)/iu
/** ...that does even without a time in it. */
const DRAFT_CLAIM_UNTIMED = /(?<!\p{L})(?:(?:te\s+)?l[oa]s?\s+dejo\s+(?:reservad|apuntad)|te\s+(?:l[oa]s?\s+)?(?:he\s+)?reservado|he\s+reservado|queda(?:n)?\s+reservad|ya\s+est[aá]\s+reservad|reservado\s*:)/iu
/** A conditional is an offer: "si te encaja, te lo reservo". */
const CONDITIONAL = /(?<!\p{L})(?:si|cuando|en\s+cuanto|dime|d[ií]melo)(?!\p{L})/iu

function draftSentences(text: string): string[] {
  return text.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim()).filter(Boolean)
}

/**
 * The sentence of a reply written without book_appointment that says a time
 * is booked, or null. `done` and `standing` as for unbookedClaim: times a
 * tool confirmed, and the visits they already have, which may be restated.
 */
export function draftBookingClaim(text: string, done: Set<string>, standing: Set<string>): string | null {
  for (const s of draftSentences(text)) {
    if (s.startsWith('¿') || s.endsWith('?') || !DRAFT_CLAIM.test(s) || CONDITIONAL.test(s)) continue
    const times = clockTimes(s)
    if (!times.size) {
      if (!done.size && DRAFT_CLAIM_UNTIMED.test(s)) return s
      continue
    }
    if ([...times].some((t) => !done.has(t) && !standing.has(t))) return s
  }
  return null
}

/** What is said to the model when a reply it cannot book with says it booked. */
export function draftClaimNote(sentence: string): string {
  return `[Note from the clinic system, not from the patient] Your reply says "${sentence.slice(0, 200)}", but you cannot book: nothing is booked until a colleague does it. Never say a time is booked, reserved or confirmed ("te confirmo", "te lo dejo reservado", "te reservo"). Propose the time ("te propongo el lunes 14 a las 16:30") or say your colleague will book it and confirm it. Write only the message.`
}

/** The words of a booking claim turned into a proposal, when a second try still made one. */
export function withoutDraftClaim(text: string, done: Set<string>, standing: Set<string>): string {
  let out = text
  for (let i = 0; i < 5; i++) {
    const claim = draftBookingClaim(out, done, standing)
    if (!claim) break
    const mended = claim
      .replace(/(?<!\p{L})(t)e\s+confirmo(?!\p{L})/iu, (_, t: string) => `${t}e propongo`)
      .replace(/(?<!\p{L})(?:te\s+)?(l[oa]s?)\s+dejo\s+(?:reservad|apuntad|confirmad)[oa]s?(?!\p{L})/iu, (_, it: string) => `se lo paso a mi compañera para que te ${it.toLowerCase()} confirme`)
      .replace(/(?<!\p{L})te\s+(l[oa]s?)\s+reservo(?!\p{L})/iu, (_, it: string) => `se lo paso a mi compañera para que te ${it.toLowerCase()} reserve`)
      .replace(/(?<!\p{L})te\s+reservo(?!\p{L})/iu, 'le pido a mi compañera que te reserve')
      .replace(/(?<!\p{L})(?:te\s+)?(?:l[oa]s?\s+)?(?:he\s+)?reservado(?!\p{L})/iu, 'le he pedido a mi compañera que te reserve')
    if (mended === claim) break
    out = out.replace(claim, capitalise(mended))
  }
  return out
}
