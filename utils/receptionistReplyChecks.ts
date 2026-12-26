import { clockTimes } from './receptionistHistory'
import { nameIsMale } from './receptionistStyle'
import { slotInWords } from './receptionistOffers'

// Checks on a finished reply, from the reviews of 17 to 25 Dec 2026: the
// slips that came back day after day although the prompt already spoke of
// them. What can be put right without the model is put right here; the rest
// goes back to it once (receptionistModel.ts).
//
// A plain module (no Nuxt auto-imports, no `~`): the unit tests pin it.

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
const capitalise = (s: string) => s.charAt(0).toLocaleUpperCase('es') + s.slice(1)

/** The text as sentences with what separates them, so it goes back together as it was. */
function pieces(text: string): { text: string; sep: string }[] {
  const out: { text: string; sep: string }[] = []
  for (const m of text.matchAll(/([^\n]*?(?:[.!?…]+(?=\s|$)|(?=\n|$)))(\s*)/gu)) {
    if (m[1]!.trim()) out.push({ text: m[1]!, sep: m[2]! })
    else if (out.length) out[out.length - 1]!.sep += m[0]
  }
  return out
}

function join(kept: { text: string; sep: string }[]): string {
  return kept.map((p) => p.text + p.sep).join('').replace(/\n{3,}/g, '\n\n').trim()
}

// --- The same sentence twice -------------------------------------------------

const BULLET = /^\s*(?:[-•*]|\d+[.)])\s/u
/** "Esos dos huecos son con Natacha." */
const WITH_WHOM = /^(?:ambas|ambos|es[ao]s?|est[ao]s?|l[ao]s)(?:\s+dos)?(?:\s+(?:citas|horas|opciones|huecos|horarios))?\s+(?:son|estan|serian)\s+con\s+(\p{L}+)[^?]*\.?$/u

/**
 * The reply without a sentence it has already said, word for word, nor a
 * "Esos dos huecos son con Natacha" once Natacha has been named. Written in
 * two turns, a reply answered a question about the insurance, asked for the
 * times, and answered the insurance again in the same words (25 Dec 2026).
 */
export function withoutRepeats(text: string): string {
  const all = pieces(text)
  const seen = new Set<string>()
  const kept = all.filter((p, i) => {
    const said = fold(p.text).replace(/[^\p{L}\p{N} ]/gu, '').trim()
    if (BULLET.test(p.text)) return true
    if (said.length >= 20 && seen.has(said)) return false
    seen.add(said)
    const whom = WITH_WHOM.exec(fold(p.text))
    if (whom && clockTimes(p.text).size === 0 && all.slice(0, i).some((q) => new RegExp(`(?<!\\p{L})${whom[1]}(?!\\p{L})`, 'u').test(fold(q.text)))) return false
    return true
  })
  return kept.length === all.length || !kept.length ? text : join(kept)
}

// --- "Mi compañera" once -----------------------------------------------------

/**
 * "Se lo paso a mi compañera y mi compañera te escribirá" said once, and
 * "mi compañero, el quiropráctico" beside "mi compañera" left as "el
 * quiropráctico": two colleagues, one of each, read as a slip (17 Dec 2026).
 */
export function oneColleague(text: string): string {
  let out = text
  if (/(?<!\p{L})mi compañera(?!,?\s+(?:la\s+)?\p{Lu}|\s*,\s*la)/iu.test(out)) out = out.replace(/(?<!\p{L})mi compañero,?\s+el\s+quiropr[aá]ctico(?!\p{L})/giu, (found) => (/^M/.test(found) ? 'El quiropráctico' : 'el quiropráctico')).replace(/(?<!\p{L})(a|de) el quiropráctico/gu, (_, p: string) => (p === 'a' ? 'al quiropráctico' : 'del quiropráctico'))
  let first = true
  return out.replace(/(^|[.!?]\s+|\s+y\s+|,\s+)(mi compañera)(\s+(?:te|os|le|lo|la|se)\s)|(?<!\p{L})mi compañera(?!\p{L})/giu, (found: string, before?: string, who?: string, pronoun?: string) => {
    if (first) {
      first = false
      return found
    }
    if (!who || before === undefined || !pronoun) return found
    const rest = pronoun.trimStart()
    return `${before}${/[.!?]\s+$/.test(before) || before === '' ? capitalise(rest) : rest}`
  })
}

// --- "Clinic" ----------------------------------------------------------------

/** "La política de cancelación del clinic", "al clinic": the one English word that kept slipping in (15-18 Dec 2026). A clinic's own name keeps its capital. */
export function withoutClinicWord(text: string): string {
  return text
    .replace(/(?<!\p{L})([Dd])el cl[ií]nica?(?!\p{L})/gu, (_, d: string) => `${d}e la clínica`)
    .replace(/(?<!\p{L})([Aa])l cl[ií]nica?(?!\p{L})/gu, (_, a: string) => `${a} la clínica`)
    .replace(/(?<!\p{L})([Ee])l cl[ií]nica?(?!\p{L})/gu, (_, e: string) => (e === 'E' ? 'La clínica' : 'la clínica'))
    .replace(/(?<!\p{L})([Uu])n clinic(?!\p{L})/gu, (_, u: string) => `${u}na clínica`)
    .replace(/(?<!\p{L})clinic(?!\p{L})/gu, 'clínica')
}

// --- El quiropráctico o la quiropráctica ---------------------------------------

/** Women's names that end in neither -a nor anything telling. */
const FEMALE_NAMES = new Set(['marion', 'carmen', 'isabel', 'raquel', 'beatriz', 'ines', 'pilar', 'mercedes', 'dolores', 'ester', 'esther', 'ruth', 'miriam', 'noemi', 'judith', 'montserrat', 'montse', 'rocio', 'consuelo', 'amparo', 'nuria', 'alice', 'claire', 'camille', 'sophie', 'julie', 'marie', 'anne', 'chloe', 'zoe', 'elisabeth', 'susan', 'sarah', 'emily', 'jennifer', 'yolanda', 'belen', 'araceli', 'irene', 'abigail'])

/**
 * Whether everybody who sees patients is a man, or a woman: from what the
 * clinic wrote about them ("Un quiropráctico: Emmanuel (Manou)") and their
 * names. Null with both, or when one name says nothing either way.
 */
export function teamGender(teamNames: string[], knowledge = ''): 'male' | 'female' | null {
  if (!teamNames.length) return null
  const cards = fold(knowledge)
  const genders = teamNames.map((full) => {
    const first = fold(full).split(' ').find((word) => !/^(?:dr|dra|doctor|doctora)\.?$/.test(word)) ?? ''
    if (first.length < 2) return null
    const near = (word: string) => new RegExp(`(?:${word})(?!\\p{L})[^.\\n"]{0,40}(?<!\\p{L})${first.replace(/[^\p{L}]/gu, '')}(?!\\p{L})|(?<!\\p{L})${first.replace(/[^\p{L}]/gu, '')}(?!\\p{L})[^.\\n"]{0,30}(?:${word})(?!\\p{L})`, 'u').test(cards)
    const him = near('(?:un|el) quiropractico')
    const her = near('(?:una|la) quiropractica')
    if (him !== her) return him ? 'male' as const : 'female' as const
    if (nameIsMale(first)) return 'male' as const
    return first.endsWith('a') || FEMALE_NAMES.has(first) ? 'female' as const : null
  })
  return genders.every((g) => g === 'male') ? 'male' : genders.every((g) => g === 'female') ? 'female' : null
}

/** What "la quiropráctica" does when she is a person: chiropractic itself does none of it. */
const ACTS = String.raw`te\s+(?!ayud|pued)\p{L}+|(?:lo|la|los|las|le|os)\s+\p{L}+|se\s+(?:lo|la|pondr|encargar)\p{L}*|valor\p{L}*|ver[aá]|revis\p{L}*|decid\p{L}*|dir[aá]|atiende|atender[aá]`

/**
 * "Mi compañera, la quiropráctica" at a clinic whose only chiropractor is a
 * man, day after day (18-24 Dec 2026), and "la quiropractora", which nobody
 * says. Only for a team that is all men or all women; the profession, "la
 * quiropráctica", is left alone.
 */
export function withTeamGender(text: string, gender: 'male' | 'female' | null, onlyName: string | null = null): string {
  let out = text.replace(/(?<!\p{L})(l|un)a quiropractora(?!\p{L})/giu, (_, d: string) => `${d}a quiropráctica`)
  if (gender === 'male') {
    const him = onlyName ? `${onlyName}, el quiropráctico` : 'el quiropráctico'
    out = out
      .replace(/(?<!\p{L})(m)i compañera,?\s+la quiropr[aá]ctica(?!\p{L})/giu, (_, m: string) => (m === 'M' ? capitalise(him) : him))
      .replace(/(?<!\p{L})a el quiropráctico/gu, 'al quiropráctico')
      .replace(/(?<!\p{L})paso a la quiropr[aá]ctica(?!\p{L})/giu, 'paso al quiropráctico')
      .replace(new RegExp(String.raw`(?<!\p{L})(l)a quiropr[aá]ctica(?=,?\s+(?:${ACTS})(?!\p{L}))`, 'giu'), (_, l: string) => (l === 'L' ? 'El quiropráctico' : 'el quiropráctico'))
  } else if (gender === 'female') {
    out = out
      .replace(/(?<!\p{L})(m)i compañero,?\s+el quiropr[aá]ctico(?!\p{L})/giu, (_, m: string) => `${m}i compañera, la quiropráctica`)
      .replace(/(?<!\p{L})(a|de)l quiropr[aá]ctico(?!\p{L})/giu, (_, p: string) => `${p} la quiropráctica`)
      .replace(/(?<!\p{L})(e)l quiropr[aá]ctico(?!\p{L})/giu, (_, e: string) => (e === 'E' ? 'La quiropráctica' : 'la quiropráctica'))
  }
  return out
}

// --- After booking, only whose visit it is ----------------------------------------

/**
 * Whoever else of the team the confirmation names, called by the name of the
 * one the visit is with. A lead was booked with Matteo and told, in the same
 * message, that Marion would assess her migraines (24 Dec 2026). Not when the
 * visit moved from one to the other, nor for somebody they named themselves.
 */
export function onlyTheirPractitioner(text: string, bookedWith: string | null | undefined, teamNames: string[], theirWords = ''): string {
  const first = (name: string) => name.trim().split(/\s+/)[0] ?? ''
  const own = first(bookedWith ?? '')
  if (!own) return text
  let out = text
  for (const other of new Set(teamNames.map(first))) {
    if (other.length < 2 || fold(other) === fold(own) || new RegExp(`(?<!\\p{L})${fold(other)}(?!\\p{L})`, 'u').test(fold(theirWords))) continue
    const role = nameIsMale(own) ? 'el quiropráctico' : 'la quiropráctica'
    out = out.replace(new RegExp(`(?<!\\p{L})${other}(,\\s+(?:la|el)\\s+quiropr[aá]ctic[oa])?(?!\\p{L})`, 'gu'), (_, title?: string) => `${own}${title ? `, ${role}` : ''}`)
  }
  return out
}

// --- What was not for them --------------------------------------------------------

/**
 * Sentences that are the receptionist talking to itself: an instruction it
 * was given ("Las dos opciones se ofrecen con quién las atiende:"), a word
 * taken back in full view ("La quiropráctica no; el quiropráctico Manou",
 * "Perdón, no lo digo:"), a tool by its name, or the desk spoken to ("Tu
 * compañera lo dejará grabado"). All of them went out between 12 and 21 Dec
 * 2026.
 */
const NOT_FOR_THEM = /se ofrecen? con qui[eé]n|(?<!\p{L})no lo digo(?!\p{L})|(?:la|el) quiropr[aá]ctic[oa] no\s*[;:,]|^\s*(?:nota(?: interna)?|instrucci[oó]n(?:es)?|borrador|respuesta)\s*:|seg[uú]n (?:mis|las) instrucciones|(?<!\p{L})tu compañer[oa] (?:te |lo |la |se )|(?:offer_times|book_appointment|cancel_appointment|find_free_times|write_back_on|hand_over_to_colleague|NO_REPLY)/iu

/** The first such sentence of a reply, or null. */
export function noteToSelf(text: string): string | null {
  return pieces(text).find((p) => NOT_FOR_THEM.test(p.text))?.text.trim() ?? null
}

/** The reply without them; the reply itself when nothing else would be left. */
export function withoutNotesToSelf(text: string): string {
  const kept = pieces(text).filter((p) => !NOT_FOR_THEM.test(p.text))
  return kept.length ? join(kept) : text
}

export function noteToSelfNote(sentence: string): string {
  return `Your reply contains "${sentence.slice(0, 160)}", which is you thinking aloud, taking a word back, or an instruction of yours: nothing they should read. Write the reply again without it, as if it had come out right the first time.`
}

// --- Times announced and not given ----------------------------------------------------

const ANNOUNCES = /(?:est[ao]s son|aqu[ií] (?:tienes|van)|te (?:paso|dejo|propongo|ofrezco)|tengo|tenemos|puedo ofrecerte|l[ao]s) [^.!?\n]{0,60}(?:citas?|horas?|horarios?|huecos?|opciones)[^.!?\n]{0,60}:\s*(?=\n|$)/iu

/**
 * The words that announce times in a reply that then gives none, or null:
 * "Estas son las citas más próximas:" and the message ended there, to a lead
 * who never wrote again (24 Dec 2026).
 */
export function announcesNoTimes(text: string): string | null {
  return clockTimes(text).size ? null : (ANNOUNCES.exec(text)?.[0].trim() ?? null)
}

export const ANNOUNCES_NO_TIMES_NOTE = 'Your reply announces times and gives none: they would read a colon and nothing after it. Look up the free times (find_free_times when the Booking list does not have them), call offer_times with the ones you offer, and write the reply with those times in it. If there is nothing to offer, do not announce any: ask which days suit them.'

/** The same reply with a question where the times should have been, when a second try gave none either. */
export function withoutEmptyAnnouncement(text: string, language: string): string {
  return text.replace(ANNOUNCES, language === 'es' ? '¿Qué días y a qué hora te vendría bien?' : 'Which days and what time of day suit you?')
}

// --- The question asked, answered ------------------------------------------------------

/**
 * What they asked and the reply leaves without a word, or null: the price,
 * or where the clinic is. Offered two times instead of an answer, people
 * asked again or stopped writing (13, 15 and 20 Dec 2026).
 */
export function unansweredQuestion(theirs: string, reply: string): 'price' | 'place' | null {
  const q = fold(theirs)
  const r = fold(reply)
  if (/\b(?:que precio|cuanto (?:cuesta|vale|cobrais|seria|es|sale|cuestan|valen)|precios?\b|que coste|tarifas?|how much|price)/.test(q) && !/\d\s*(?:€|euros?)|[$]\s?\d|\b(?:preci|cuesta|coste|tarifa|gratuit|gratis|importe|bono|price|cost|free)/.test(r)) return 'price'
  if (/\b(?:donde (?:estais|esta|os encontrais|queda|teneis)|en que (?:calle|zona|direccion)|(?:cual es )?(?:la|vuestra) (?:direccion|ubicacion)|ubicacion\b|where are you|address)/.test(q) && !/\b(?:calle|c\/|avenida|avda|av\.|plaza|paseo|carrer|ronda|carretera|estamos (?:en|al|junto|cerca)|direccion|ubicacion|street|we are (?:at|in))/.test(r)) return 'place'
  return null
}

export function unansweredQuestionNote(what: 'price' | 'place'): string {
  return `They asked ${what === 'price' ? 'the price' : 'where the clinic is'}, and your reply does not answer it. Answer that first, in one sentence, from what you know (if you do not know it, say your colleague will tell them), and then the rest of your reply as it was, times included.`
}

// --- A closed day and nothing else -------------------------------------------------------

const CLOSED_THAT_DAY = /\b(?:no (?:atiende|atendemos|abrimos|abre|trabajamos|pasa(?:mos)? consulta|hay consulta|tenemos consulta|tengo consulta)|(?:esta|estamos) cerrad[oa]s?|cerramos)\b/

/**
 * Whether a reply says the only day they can come is one the clinic does not
 * see patients and leaves it there: no other day, no question. "Los viernes
 * la clínica no atiende, así que no podemos reservar el 15 de enero", to a
 * lead who worked nights and had offered that one day (25 Dec 2026).
 */
export function closedDayAndNothingElse(reply: string, theirs: string): boolean {
  if (reply.includes('?') || clockTimes(reply).size || !CLOSED_THAT_DAY.test(fold(reply))) return false
  return /\b(?:lunes|martes|miercoles|jueves|viernes|sabados?|domingos?|dia \d|el \d{1,2}|fin(?:es)? de semana|finde)\b/.test(fold(theirs))
}

export const CLOSED_DAY_NOTE = 'You tell them the clinic does not see patients on the day they can come, and stop there. Say it in a few words and, in the same reply, give them a way to come: offer the nearest free times on the days the clinic does see patients (call offer_times with them), or, if they have said they can come on no other day, ask which other day they might manage, first thing or last thing. Do not hand it over for that.'

// --- "La semana que viene" --------------------------------------------------------------------

function endOfWeek(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7))
  return d.toISOString().slice(0, 10)
}

const NEXT_WEEK = /\b(?:la semana que viene|la proxima semana|la semana proxima)\b/
const THIS_WEEK = /\besta (?:misma )?semana\b/
const NONE = /\b(?:no|ni|nada|sin|tampoco|complet[oa]s?|llen[oa]s?)\b/

/**
 * The sentence that puts the times offered in a week they are not in, or
 * null. On Friday 25 December a lead wanting to come as soon as possible was
 * told there was nothing "antes de la semana que viene" and offered the 4th
 * and 5th of January, the week after that one.
 */
export function wrongWeek(text: string, offered: { date: string }[], today: string): string | null {
  if (!offered.length) return null
  const sunday = endOfWeek(today)
  const nextSunday = endOfWeek(new Date(Date.parse(`${sunday}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10))
  const inThis = offered.some((s) => s.date <= sunday)
  const inNext = offered.some((s) => s.date > sunday && s.date <= nextSunday)
  for (const p of pieces(text)) {
    const s = fold(p.text)
    if (s.includes('?') && !clockTimes(p.text).size) continue
    // "Nothing before next week" says there is something in it; "nothing next week" does not.
    if (NEXT_WEEK.test(s) && !inNext && (/\b(?:antes de|hasta) la (?:semana|proxima)/.test(s) || !NONE.test(s))) return p.text.trim()
    if (THIS_WEEK.test(s) && !inThis && !NONE.test(s)) return p.text.trim()
  }
  return null
}

/** "Antes de la semana que viene" put right from the first time offered; the text itself when that is not what it says. */
export function withRightWeek(text: string, offered: { date: string; time: string }[]): string {
  const first = [...offered].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0]
  if (!first) return text
  const day = slotInWords(first, 'es').replace(/ a las .*$/, '')
  return text.replace(/(antes de|hasta) la (?:semana que viene|pr[oó]xima semana|semana pr[oó]xima)/giu, (_, word: string) => (/^a/i.test(word) ? `${word.slice(0, -2)}del ${day}` : `${word} el ${day}`))
}

export function wrongWeekNote(sentence: string, offered: { date: string; time: string }[]): string {
  return `Your reply says "${sentence.slice(0, 160)}", but the times you offer (${offered.map((s) => `${s.date} ${s.time}`).join(', ')}) are not in that week. Write it again without naming a week: say the dates.`
}

// --- "Ya te escribo yo" ---------------------------------------------------------------------------

/**
 * Whether they say they will write themselves: "ya te digo algo", "luego os
 * escribo", "de aquí un rato te escribo". Asked back "¿Te escribo yo el
 * lunes?", some people took it as being pressed (19-25 Dec 2026).
 */
export function saysTheyWillWrite(texts: string[]): boolean {
  const s = fold(texts.join(' \n '))
  if (s.includes('?')) return false
  return /\b(?:ya|luego|manana|despues|cuando \p{L}+|en cuanto \p{L}+|en un rato|de aqui un rato|mas tarde|esta (?:tarde|noche)|yo)\b[^.!\n]{0,40}\b(?:te|os|le|les) (?:aviso|avisare|avisamos|digo|dire|diremos|decimos|escribo|escribire|confirmo|confirmare|comento|cuento|llamo|llamare)\b|\b(?:te|os|le|les) (?:aviso|avisare|digo|dire|escribo|escribire|confirmo|confirmare|comento)\b[^.!\n]{0,30}\b(?:luego|manana|despues|cuando|en cuanto|en un rato|mas tarde|yo|algo)\b|\b(?:i'?ll|i will|we'?ll) (?:let you know|write|text|message|get back|confirm)\b/u.test(s)
}

const OFFERS_TO_WRITE = /¿[^?]*(?<!\p{L})te (?:escribo|escribimos|aviso|recuerdo)(?!\p{L})[^?]*\?|¿[^?]*(?:quieres|prefieres) que te (?:escriba|avise|recuerde)[^?]*\?|(?:shall|should|do you want me to) (?:i )?(?:write|message|text)[^?]*\?/iu

/** Whether a reply offers to write first. */
export function offersToWrite(text: string): boolean {
  return OFFERS_TO_WRITE.test(text)
}

export const THEY_WILL_WRITE_NOTE = 'They said they will write themselves. Take them at their word: say in one short sentence that it is fine and they can write whenever they know. Do not offer to write to them, do not ask on which day, and do not offer times again.'

/** The reply without that question, when a second try still asked it; null when nothing else is left. */
export function withoutOfferToWrite(text: string): string | null {
  const kept = pieces(text).filter((p) => !OFFERS_TO_WRITE.test(p.text))
  return kept.length ? join(kept) : null
}

// --- A visit they missed -------------------------------------------------------------------------------

/** Whether they say they missed a visit: "no pude ir ayer", "se me pasó la cita". */
export function saysTheyMissedIt(texts: string[]): boolean {
  return /\bno (?:pude|he podido|pudimos|hemos podido|llegue a|me fue posible) (?:ir|venir|acudir|asistir|llegar|pasar|avisar)\b|\bse me (?:paso|olvido|ha pasado|ha olvidado|fue el santo)\b|\b(?:falte|he faltado) (?:a|ayer|el|ala)\b|\bi (?:missed|forgot)\b/.test(fold(texts.join(' \n ')))
}

// --- The weekday and the part of the day they asked for -----------------------------------------------------

const DAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']

/**
 * The weekdays they can come, when they speak of them in general -- "lunes o
 * viernes por la mañana", "un martes a partir del mediodía", "los jueves" --
 * as day numbers (0 = Sunday); empty for one date ("el martes 5"), or for one
 * day alone, which may well be this week's.
 */
export function weekdaysAsked(texts: string[]): number[] {
  const s = fold(texts.join(' \n ')).replace(/\b(?:el|del|al) (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo) \d{1,2}\b/g, ' ')
  if (/\bno (?:puedo|me va|me viene|podria|tengo)\b/.test(s)) return []
  const named = DAYS.map((d, i) => (new RegExp(`\\b${d}s?\\b`).test(s) ? i : -1)).filter((i) => i >= 0)
  if (!named.length) return []
  const general = named.length > 1
    || /\b(?:los|un|algun|cualquier|solo|todos los) (?:lunes|martes|miercoles|jueves|viernes|sabados?|domingos?)\b/.test(s)
    || /\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)s? (?:por|a) (?:la|partir)\b/.test(s)
  return general ? named : []
}

/** Whether a time is on one of those weekdays and in the part of the day asked for. */
export function fitsAsked(slot: { date: string; time: string }, weekdays: number[], part: 'morning' | 'afternoon' | null, from = '14:00'): boolean {
  if (weekdays.length && !weekdays.includes(new Date(`${slot.date}T12:00:00Z`).getUTCDay())) return false
  return !part || (part === 'morning' ? slot.time < from : slot.time >= from)
}

// --- A day refused without looking ---------------------------------------------------------------------------

/** Whether a reply turns down a day for the week it falls in: "caen en la semana siguiente; así que no puedo cambiarla". */
export function deniesForTheWeek(text: string): boolean {
  const s = fold(text)
  return /\b(?:caen?|es|son|esta|estan) (?:ya )?(?:en |de )?(?:la|otra) semana (?:siguiente|que viene|proxima|distinta)\b|\botra semana\b/.test(s) && /\bno (?:te )?(?:la )?(?:puedo|podemos|es posible|se puede)\b/.test(s)
}

export const DENIED_FOR_THE_WEEK_NOTE = 'You refuse the days they asked for because of the week they fall in, without looking at the diary. That rule is only about a week in which they already have another visit; a day they name themselves is theirs to ask for. Look those days up now with find_free_times (with move_visit_on for the visit they are moving) and offer what is free on them. Say no only if nothing is.'

// --- Booked on the web meanwhile ---------------------------------------------------------------------------------

/** What is said to somebody who booked online while a reply offering times was being written (15 Dec 2026). */
export function bookedOnlineText(slot: { date: string; time: string }, practitioner: string | null, language: 'es' | 'en' | 'fr'): string {
  const when = slotInWords(slot, language)
  const who = (practitioner ?? '').trim().split(/\s+/)[0] ?? ''
  if (language === 'en') return `I see you have just booked your visit for ${when}${who ? `, with ${who}` : ''}. We look forward to seeing you; if you need another time, tell me and I will change it.`
  if (language === 'fr') return `Je vois que vous venez de réserver votre rendez-vous le ${when}${who ? `, avec ${who}` : ''}. À bientôt ; si vous avez besoin d'un autre horaire, dites-le-moi et je le change.`
  return `Veo que acabas de reservar tu cita para el ${when}${who ? `, con ${who}` : ''}. Te esperamos; si necesitas otra hora, dímelo y te la cambio.`
}
