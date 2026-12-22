// A clinic that asks before it gives (receptionist_config.questions_first).
//
// Its questions normally wait until the person's own request has been dealt
// with. Some clinics want the opposite with someone new: a greeting, then
// where they live and who recommended them, and only then prices and the
// diary. Without it, "quiero saber precios" got the price list with no
// greeting, and "hola quiero una visita" got two times (22 Dec 2026).
//
// The prompt says it (questionsFirstSection), and the model loop holds the
// reply that should ask to it once in code (givesBeforeAsking).

import { AUTOMATED_MARK, clockTimes } from './receptionistHistory'
import { cameFromAd, type LeadOrigin } from './receptionistLeadOrigin'
import type { ReceptionistAudience } from './receptionistTypes'

/** As many as one message carries before it reads as a form. */
const PER_REPLY = 2

/** "¿Cómo nos conociste?", "¿Te recomendó alguien?": answered already for a lead from an ad. */
const HOW_THEY_FOUND_US = /conoci(?:ste|do|ó)|nos (?:encontr|conoc)|encontraste|has encontrado|recomend|referid|hear(?:d)? (?:about|of)|f(?:i|ou)nd us|referr?ed|recommend/iu

export interface QuestionsFirst {
  /** What this reply asks, at most PER_REPLY; empty when all have been asked. */
  ask: string[]
  /** Whether it is the first reply they get, the one that greets. */
  opening: boolean
}

/**
 * What to ask someone new before anything else, or null where the clinic does
 * not work like that, or has nothing to ask this person.
 *
 * Which have been asked is counted, not judged: two a reply, from the first
 * reply on. Left to the model, someone who passed over the questions was
 * asked them again, 3 times in 3, and a lead from an ad was asked how they
 * found the clinic (eval, 22 Dec 2026). So a conversation already under way
 * is not interrupted by them either.
 */
export function questionsFirst(
  config: { questionsFirst?: boolean; qualificationQuestions: string[] },
  audience: ReceptionistAudience | undefined,
  turns: { role: string; content: string }[],
  origin?: LeadOrigin | null,
): QuestionsFirst | null {
  if (!config.questionsFirst || audience === 'existing') return null
  const known = audience === 'new_from_ad' || Boolean(origin && cameFromAd(origin))
  const questions = known ? config.qualificationQuestions.filter((q) => !HOW_THEY_FOUND_US.test(q)) : config.qualificationQuestions
  if (!questions.length) return null
  const replies = turns.filter((turn) => turn.role === 'assistant' && !turn.content.includes(AUTOMATED_MARK)).length
  return { ask: questions.slice(replies * PER_REPLY, (replies + 1) * PER_REPLY), opening: replies === 0 }
}

/** What comes first, for a clinic that asks first: in place of "book them in this same reply". */
export function questionsFirstSection(personaName: string, { ask, opening }: QuestionsFirst): string {
  return [
    '# What comes first',
    'This clinic wants to know someone new a little before it talks about prices or the diary, and wants them to feel there is a person answering, however short their message is.',
    opening
      ? `So in this reply, the first they get: greet them calmly and say who you are ("Hola, soy ${personaName}, de" and the clinic's name), take up what they wrote in one warm, specific sentence (you will help them with the visit or the price they asked for), and ask this, in this order and in your own words:`
      : 'So in this reply, thank them in a few words for what they have told you and ask this, in this order and in your own words:',
    ask.map((q, i) => `${i + 1}. ${q}`).join('\n'),
    'Leave out any that the conversation, their form or "What you already know about this person" already answers. The clinic has decided to ask these: where another section says not to ask how they found the clinic, it means beyond this, and never to work out a price.',
    'In this reply give no price and offer no times, and do not call offer_times: if they ask for either, say you will tell them right after. Anything else they ask (the address, the opening hours, whether you treat something) you answer in this same reply, before the questions.',
    'If all of them are already answered, or a rule under "Stop and hand over to a person when" applies, leave the questions out altogether.',
  ].join('\n')
}

/** Beside the usual "What comes first", once the questions have been asked. */
export const QUESTIONS_ASKED_LINE = 'The clinic\'s questions for someone new have already been asked in this conversation. Do not ask them again, even if they answered only some or passed over them. If they have just answered, thank them in a few words, and in this same reply give what they came for: the price they asked about, or times for their visit.'

const PRICE = /\d+(?:[.,]\d{1,2})?\s*(?:€|euros?(?!\p{L}))|[$£]\s?\d/iu

// "De 9:00 a 14:00", "09:00-14:00": the opening hours, which it may give.
const HOURS_RANGE = /\d{1,2}[:.]\d{2}\s*(?:h\s*)?(?:a|to|until|hasta(?: las)?|-|–)\s*(?:las\s*)?\d{1,2}[:.]\d{2}/giu

/** Whether a reply already gives a price or a time for a visit. */
export function givesBeforeAsking(text: string): boolean {
  return PRICE.test(text) || clockTimes(text.replace(HOURS_RANGE, '')).size > 0
}

/** What goes back to the model, once, when a reply that should ask gives instead. */
export const QUESTIONS_FIRST_NOTE = 'This clinic asks someone new its questions before any price or time. Write this reply as "What comes first" says, asking the questions that are not already answered, with no price and no times. If every one of them is already answered, or this has to go to a person, write what you were going to write.'
