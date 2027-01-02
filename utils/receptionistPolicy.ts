import { formAnswerToHandOverNow, formHandOverNote, formHandOverReason, namesWarningSign, type LeadFormAnswer } from './receptionistLeadOrigin'

// The policy layer: what goes to a person whatever the model thinks of it.
//
// It runs after the conversation has been read and before the model is
// asked, for a lead and a patient alike, and only where the reply would go
// out on its own (a draft is read by a person anyway). What it decides
// stands: the reply still answers what they asked, and the conversation is
// handed over with it. It can only be stricter than the model -- what it does
// not recognise is the model's to judge, with the escalation rules of the
// prompt (BASE_ESCALATIONS, and the clinic's own).
//
// So each pattern here has to be one nobody at a clinic would argue with. A
// word that is only sometimes a reason to hand over is not one: it belongs
// in the rules the model reads.
//
// A plain module (no Nuxt auto-imports).

export type PolicyTopic = 'warning_sign' | 'complaint' | 'refund'

export interface PolicyDecision {
  topic: PolicyTopic
  /** For the team, in Spanish: the note of the handover. */
  reason: string
  /** For the prompt, beside the conversation: what the reply has to say, and not do. */
  note: string
  /** No new visit is booked with this reply: the chiropractor decides first. Moving one they have is. */
  holdsBooking: boolean
  /** What hand_over_to_colleague answers the model. */
  handedOver: string
  /** The name of the check in the reply's trace, when the model did not hand over by itself. */
  check: string
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Sentence by sentence, so that what denies one symptom does not deny the next. */
const sentences = (text: string) => text.split(/(?<=[.!?\n;])\s*|,?\s+(?:pero|aunque|but)\s+/).map((s) => s.trim()).filter(Boolean)

/** "No tengo mareos", "ya no se me duerme la mano", "sin hormigueo", "se me ha quitado el mareo". */
const DENIED = /\b(?:no (?:he |hay |es |son )?(?:tengo|tenido|tiene|noto|notado|siento|sentido|se me|me|hay)|ya no|nunca|tampoco|ningun[oa]?|sin (?:mareos?|hormigueos?|vertigos?|fiebre|adormecimiento)|(?:se me|me) (?:ha|han) (?:quitado|pasado|ido)|desaparecid\w*|no longer|(?:don'?t|do not|didn'?t) have|haven'?t|without|no more)\b/
/** Asking what the clinic treats is not describing a symptom: "¿tratáis el vértigo?". */
const ASKS_WHAT_IS_TREATED = /\b(?:tratais|tratan|tratas|trabajais|atendeis|sirve|funciona|(?:va|viene|es) bien para|ayuda (?:con|para|a)|do you treat|does it help|can you help)\b/
/** A temperature is an illness when it is why they are not coming (REASON_NOT_TO_COME). */
const FEVER = /\b(?:fiebre|fever)\b/g
const NOT_COMING = /\b(?:cancel\w*|anul\w*|cambi(?:ar|arla|armela|o)|mover\w*|aplaz\w*|pospon\w*|no (?:voy a )?(?:puedo|podre|podemos|podremos|podra|puede|llego|ire|voy)|reschedul\w*|can'?t (?:come|make it)|another day|otro dia)\b/

/**
 * The words of theirs that describe a warning sign, or null. Stricter than
 * the same reading of a form (formSymptomToHandOver), where the question was
 * "what is wrong": in a conversation the same words also deny a symptom, ask
 * whether it is treated, or explain why somebody is not coming.
 */
export function warningSignIn(messages: string[]): string | null {
  const notComing = messages.some((m) => NOT_COMING.test(fold(m)))
  for (const message of messages) {
    for (const sentence of sentences(message)) {
      const said = fold(sentence)
      const read = notComing ? said.replace(FEVER, ' ') : said
      if (!namesWarningSign(read) || DENIED.test(said) || ASKS_WHAT_IS_TREATED.test(said)) continue
      return message.trim()
    }
  }
  return null
}

const COMPLAINT = /\b(?:hoja de reclamacion\w*|(?:poner|presentar|interponer|poneros) una (?:queja|reclamacion|denuncia)|quiero (?:quejarme|reclamar)|os voy a denunciar|(?:make|file|submit) a complaint|i want to complain)\b/

/** A complaint in so many words. Every other kind -- most of them -- is the model's to recognise. */
export function complaintIn(messages: string[]): string | null {
  return messages.find((m) => COMPLAINT.test(fold(m)))?.trim() ?? null
}

const MONEY = '(?:(?:el|mi|los?|la|las) (?:\\d+ ?)?(?:dinero|importe|pago|euros|€|senal|deposito|diferencia)|lo que (?:he pagado|pague|pagamos))'
const REFUND = new RegExp(`\\b(?:reembols(?:o|arme|adme|eis|ais)|(?:me )?devolv(?:ais|eis|erme|edme|ieseis|ierais) ${MONEY}|devolucion (?:del|de mi|de lo que) (?:dinero|importe|pago|bono|he pagado|pague)|(?:want|get|have) (?:a|my) (?:refund|money back)|refund me)(?![a-z])`)
/** "¿Y si no me gusta me devolvéis el dinero?": a question about the clinic's terms, not somebody asking for theirs. */
const IF = /\b(?:si|en caso de|if)\b/

/** Somebody asking for their money back, or null. */
export function refundIn(messages: string[]): string | null {
  return messages.find((m) => sentences(m).some((s) => REFUND.test(fold(s)) && !IF.test(fold(s))))?.trim() ?? null
}

const quote = (said: string) => `«${said.replace(/\s+/g, ' ').slice(0, 300)}»`

const CHIROPRACTOR_TOLD = 'Done: the chiropractor has been told, and you will not answer in this conversation until someone at the clinic has. Now write your last message, in two parts: first answer what they asked in their last message (a price they asked for, written as your list of prices writes it; what became of a visit they wanted moved or cancelled), then tell them you have passed what they described on to the chiropractor, who will write to them. Do not offer times for a new visit and do not promise when.'

function warningSign(said: string): PolicyDecision {
  return {
    topic: 'warning_sign',
    reason: `Ha escrito: ${quote(said)}. Describe un síntoma de alarma: que lo valore la quiropráctica o el quiropráctico.`,
    note: `# This goes to the chiropractor with this reply\nThey wrote: "${said.slice(0, 300)}". That describes one of the warning signs under "Stop and hand over to a person when", so this conversation is handed to the chiropractor with this reply whatever you write. In this reply: answer what they asked (a price they asked for is given), cancel or move a visit of theirs if they ask for it, and tell them in one sentence that you are passing what they described on to the chiropractor ("la quiropráctica" or "el quiropráctico", as "The team" gives their name), who will write to them. Call hand_over_to_colleague with what they wrote. Give no medical advice. Do not offer or book a new visit: book_appointment refuses one in this reply.`,
    holdsBooking: true,
    handedOver: CHIROPRACTOR_TOLD,
    check: 'warning_sign_handed_over',
  }
}

/** A form answer that describes one (formSymptomToHandOver), before anybody has answered them. */
export function formDecision(answer: string): PolicyDecision {
  return { topic: 'warning_sign', reason: formHandOverReason(answer), note: formHandOverNote(answer), holdsBooking: true, handedOver: CHIROPRACTOR_TOLD, check: 'form_handed_over' }
}

const TO_THE_TEAM = {
  complaint: { says: 'They are making a complaint', how: 'Acknowledge it in one sentence, without defending or explaining anything', reason: 'Quiere poner una queja.' },
  refund: { says: 'They are asking for their money back', how: 'Quote no figures and do not say whether it will be given back', reason: 'Pide que le devuelvan dinero.' },
}

function toTheTeam(topic: keyof typeof TO_THE_TEAM, said: string): PolicyDecision {
  const { says, how, reason } = TO_THE_TEAM[topic]
  return {
    topic,
    reason: `${reason} Ha escrito: ${quote(said)}.`,
    note: `# This goes to a person with this reply\nThey wrote: "${said.slice(0, 300)}". ${says}, so this conversation is handed to a person at the clinic with this reply whatever you write. ${how}, and tell them in one sentence that your colleague will write to them about it. If they also ask for something you can do (a visit moved or cancelled, a price), do it as usual. Call hand_over_to_colleague with what they wrote.`,
    holdsBooking: false,
    handedOver: `Done: your colleagues have been told, and you will not answer in this conversation until one of them has. Now write your last message: what you did for them, if anything, and that your colleague will write to them about this. ${how}. Do not promise when.`,
    check: `${topic}_handed_over`,
  }
}

/**
 * What has to reach a person with this reply, or null when the model
 * decides. `theirs` is what they wrote since the clinic last did: what came
 * before has had its answer, and a conversation a person gives back to the
 * receptionist is not handed over again for it. The first rule that applies
 * wins, the strictest first.
 */
export function policyFor(given: {
  theirs: (string | null | undefined)[]
  /** A lead's form, and the conversation so far: a form is handed over only while nobody has answered them. */
  form?: { answers: LeadFormAnswer[]; turns: { direction: string; automated: boolean }[] }
}): PolicyDecision | null {
  const theirs = given.theirs.map((m) => m ?? '').filter((m) => m.trim())
  const sign = warningSignIn(theirs)
  if (sign) return warningSign(sign)
  const answer = given.form ? formAnswerToHandOverNow(given.form.answers, given.form.turns) : null
  if (answer) return formDecision(answer)
  const complaint = complaintIn(theirs)
  if (complaint) return toTheTeam('complaint', complaint)
  const refund = refundIn(theirs)
  return refund ? toTheTeam('refund', refund) : null
}

/** What book_appointment answers while the chiropractor has to see it first, or null when it may book: a visit of theirs still moves. */
export function bookingRefusal(policy: PolicyDecision | null, input: unknown): string | null {
  if (!policy?.holdsBooking || (input as { move_visit_on?: unknown } | null)?.move_visit_on) return null
  return 'Not booked: what they described goes to the chiropractor first. Do not say anything is booked and do not offer times: tell them the chiropractor will write to them. Still answer anything else they asked that you can answer (a price, the address, the hours).'
}
