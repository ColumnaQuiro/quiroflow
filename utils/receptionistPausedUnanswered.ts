// A conversation taken off the receptionist -- a lead paused (ai_state =
// 'paused'), a patient's "Tomar el control" (inbox_ai_pauses) -- is a
// person's, and the receptionist writes nothing there. A new message in it
// that nobody answers is then nobody's: on 12 Dec 2026 a paused Instagram
// contact of Columnaquiro asked about a discount and had no answer and no
// task all day. This decides when such a message becomes a task.
//
// A plain module (no Nuxt auto-imports) so the unit tests can pin it.

import { campaignNeedsNoAnswer, onlySaysItWasAMistake } from './receptionistAutoReply'

/** How long a message in a paused conversation waits for a person before it becomes a task. */
export const PAUSED_UNANSWERED_MINUTES = 60
/** Older than this, WhatsApp's 24-hour window is closing: the task would come too late to help. */
export const PAUSED_UNANSWERED_MAX_HOURS = 20

/** The reason the task and the push give. */
export const PAUSED_UNANSWERED_REASON = 'Ha escrito en una conversación que tienes en pausa para la recepcionista y nadie le ha contestado en una hora. Contéstale tú.'

export interface PausedMessage {
  direction: string
  body: string
  createdAt: string
}

/**
 * Whether a paused conversation's newest message is due a task: it is theirs,
 * it has waited PAUSED_UNANSWERED_MINUTES with nobody writing after it, it is
 * not older than PAUSED_UNANSWERED_MAX_HOURS, it says something that wants an
 * answer (not "Gracias", a reaction or "me he equivocado"), and no handover
 * task has been opened for it already (`taskSince`, the newest one's
 * created_at).
 */
export function pausedMessageDue(messages: PausedMessage[], taskSince: string | null, now: Date): boolean {
  const sorted = [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const last = sorted[sorted.length - 1]
  if (!last || last.direction !== 'inbound') return false
  const waited = now.getTime() - new Date(last.createdAt).getTime()
  if (waited < PAUSED_UNANSWERED_MINUTES * 60_000 || waited > PAUSED_UNANSWERED_MAX_HOURS * 3600_000) return false
  // Everything they wrote since the clinic last did.
  const since: PausedMessage[] = []
  for (let i = sorted.length - 1; i >= 0 && sorted[i]!.direction === 'inbound'; i--) since.unshift(sorted[i]!)
  if (taskSince && taskSince >= since[0]!.createdAt) return false
  const texts = since.map((m) => m.body)
  return !campaignNeedsNoAnswer(texts) && !onlySaysItWasAMistake(texts)
}
