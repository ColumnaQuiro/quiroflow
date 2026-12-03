import { teamCallNames } from './receptionistClinic'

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

export type StyleProblem = 'emoji' | 'opener' | 'colleague' | 'numeric_date' | 'ad' | 'surname' | 'price_reason' | 'affection' | 'no_record' | 'type_name' | 'change_question' | 'treatment_promise' | 'self_gender'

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
    if (words.length < 2 || words.filter((w) => /^\p{Lu}/u.test(w)).length < 2) return false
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
  return found
}

/** The ones fixStyle mends by itself, without asking the model again. */
export const FIXED_IN_CODE: StyleProblem[] = ['emoji', 'opener', 'surname', 'affection', 'self_gender']

/** The note the model gets back when a reply has to be reworded. */
export function styleNote(problems: StyleProblem[]): string {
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
    price_reason: 'It explains a price ("precio estándar", "precio normal", "como no es paciente") or says whether someone is a patient of the clinic: give the price alone ("La primera visita son 70 €"), with no label and no reason, and never say whether anyone is or is not a patient.',
  }
  return `Rewrite your reply. ${problems.map((p) => lines[p]).join(' ')} Keep everything else exactly as it was, and do not call any tool again.`
}

/**
 * Mends what needs no rewording: emojis out, an opening "¡Perfecto!" or
 * "¡Hola, María!" taken off (the next word capitalised), and a
 * practitioner's full name cut to the name the receptionist calls them by.
 */
export function fixStyle(text: string, teamNames: string[] = [], context: StyleContext = {}): string {
  let out = text.replace(EMOJI, '')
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
  for (const [full, called] of teamCallNames(teamNames)) {
    if (full !== called) out = out.replace(new RegExp(`(?<!\\p{L})${escape(full)}(?!\\p{L})`, 'gu'), called)
  }
  return out.split('\n').map((line) => line.trimEnd()).join('\n').trim()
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
