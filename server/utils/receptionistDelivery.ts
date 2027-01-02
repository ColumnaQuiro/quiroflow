import type { H3Event } from 'h3'
import { announceHandover, heldBackBeforeSending, PAST_TIME_REASON, replyChoices, sendAsReceptionist, tellHandedOver, type ReceptionistTarget } from '~/server/utils/receptionistSend'
import { recordReceptionistReply } from '~/server/utils/receptionistUsage'
import { scheduleNudgeAfterOffer } from '~/server/utils/receptionistFollowUps'
import { onlineBookingMeanwhile } from '~/server/utils/receptionistOnlineBooking'
import { keepOffer } from '~/server/utils/receptionistOffers'
import type { ReceptionistRun } from '~/server/utils/receptionistModel'
import type { ReplyOutcome } from '~/server/utils/receptionistTrace'
import { isNoReply, PERSON_ACTIVE_MINUTES, replyActed } from '~/utils/receptionistAutoReply'
import { REFUSED_REASON, saysNothing, sendFailedReason } from '~/utils/receptionistFollowThrough'
import { withTeamBackOn, type TeamBackOn } from '~/utils/receptionistHandover'
import { withoutStaleCorrection } from '~/utils/receptionistHistory'

// The last layer: what happens to a reply once it is written. Recorded, held
// back, sent, handed over -- the same for a lead and for a patient, who
// differ only in where their conversation is kept (leads.ai_draft_* and
// ai_state, or inbox_reply_drafts). That difference is a Desk; everything
// that is a decision is here, once.

/** Where a conversation's waiting reply and its handover are kept. */
export interface Desk {
  /** Who it is with, as the handover names them to the team. */
  name: string
  /** For the log: "patient <id>". */
  label: string
  /** How offers, follow-ups and usage name the conversation. */
  conversationKey: string
  who: { patientId: string | null; leadId: string | null }
  /** Their phone, when it says more than the record: a lead not yet linked to a patient. */
  phone: string | null
  /**
   * Keeps the words as the waiting draft, answered up to their newest
   * message. Throws when it could not: a reply not recorded is not sent, or
   * the next tick would send it again. `handedOver` when a person is to have
   * the conversation with it; `liftsOnReply` when only until they write again.
   */
  saveReply(text: string, handover: { handedOver: boolean; liftsOnReply: boolean }): Promise<void>
  /** No draft waiting any more: sent, or written for a message that is no longer their last. */
  putAway(): Promise<void>
  /** Once a reply has gone out. */
  afterSending?(): Promise<void>
  /** The conversation is a person's from here. */
  handToPerson(why: 'refused' | 'past_time' | 'send_failed' | 'with_reply'): Promise<void>
}

type RecordOutcome = (outcome: ReplyOutcome, run: ReceptionistRun | null, extra?: { handedOver?: boolean; heldUntil?: Date | null }) => Promise<unknown>

export type Delivered =
  | { status: 'drafted'; draft: string }
  | { status: 'sent'; text: string; handedOver: boolean }
  | { status: 'refused' }
  | { status: 'nothing_to_answer' }

interface Base {
  desk: Desk
  /** The client the reply is stored and sent with, and the service role's for what the asker may not see. */
  db: any
  service: any
  accountId: string
  record: RecordOutcome
  /** Where it goes when it is sent from here; null leaves it a draft. */
  send: { event: H3Event; target: ReceptionistTarget } | null
  /** The day the team is back when nobody can answer today (teamAnswersOn). */
  teamBackOn: TeamBackOn | null
  /** The language they write in, when it can be told. */
  theirs: 'es' | 'en' | null
}

/**
 * A conversation handed over in words written in code, no model asked: a
 * voice note nobody could hear, a picture of their body, an answer to a
 * campaign. Behind a draft, the words wait for a person like any other.
 */
export async function handOverInWords(given: Base & { text: string; reason: string; outcome: { drafted: ReplyOutcome; sent: ReplyOutcome } }): Promise<Delivered> {
  const { desk, db, accountId, record, send, text, reason } = given
  await desk.saveReply(text, { handedOver: send !== null, liftsOnReply: false })
  if (!send) {
    await record(given.outcome.drafted, null)
    return { status: 'drafted', draft: text }
  }
  await record(given.outcome.sent, null, { handedOver: true })
  await desk.handToPerson('with_reply')
  try {
    await sendAsReceptionist(send.event, db, accountId, send.target, withTeamBackOn(text, given.teamBackOn, given.theirs === 'en' ? 'en' : 'es'))
  } catch (err) {
    console.error(`[receptionist] could not send to ${desk.label}:`, (err as Error)?.message ?? err)
    await announceHandover(db, accountId, send.target, desk.name, `${reason} ${sendFailedReason(err)}`)
    return { status: 'drafted', draft: text }
  }
  await desk.putAway()
  await announceHandover(db, accountId, send.target, desk.name, reason)
  return { status: 'sent', text, handedOver: true }
}

/** What the run wrote, as it can still be said now: no correction of another day's reply, and their own online booking rather than more times. */
async function asItStands(given: Parameters<typeof deliverReply>[0]): Promise<{ text: string | null; bookedMeanwhile: boolean }> {
  const { run, desk } = given
  // A "correction" of a reply from another day is not one (withoutStaleCorrection).
  const text = run.text ? withoutStaleCorrection(run.text, given.ownSentAt, new Date(), given.timeZone) : run.text
  if (text !== run.text) run.checks.push('stale_correction_dropped')
  // They booked on the web while this was being written: their visit is said,
  // not two other times. A lead was offered two, later than her own, a minute
  // after booking (15 Dec 2026).
  const booked = !run.refused && text && run.choices === 'times' && given.newestInboundAt
    ? await onlineBookingMeanwhile(given.service, given.accountId, { patientId: desk.who.patientId, phone: desk.phone }, given.newestInboundAt, given.timeZone, given.language)
    : null
  if (!booked) return { text, bookedMeanwhile: false }
  run.choices = null
  run.offer = null
  run.checks.push('booked_online_meanwhile')
  return { text: booked, bookedMeanwhile: true }
}

/** What becomes of the reply the model (or acceptOfferedTime) wrote. */
export async function deliverReply(given: Base & {
  run: ReceptionistRun
  timeZone: string
  /** When the conversation was read: anything since then may hold the reply back. */
  readAt: string
  newestInboundAt: string | null
  /** When each of the receptionist's own replies went out. */
  ownSentAt: string[]
  /** What code writes in, and the language of the buttons under the reply. */
  language: Parameters<typeof onlineBookingMeanwhile>[5]
  choicesLanguage: string | null
  /** The words as a person of this clinic reads them (toUsWords at a US one). */
  shown: (text: string) => string
  /** What the monthly allowance counts it as. */
  countedAs: 'sent' | 'draft'
  /** Nothing to say: read up to here, and left. */
  leaveAlone: () => Promise<Delivered>
  /** Stored as a draft: kept, and recorded, by each side with its own reasons. */
  keepDraft: (text: string) => Promise<void>
}): Promise<Delivered> {
  const { desk, db, service, accountId, record, send, run, timeZone, shown } = given
  const { refused, handedOver, toolUses } = run
  const { text: draft, bookedMeanwhile } = await asItStands(given)

  // The model judged that nothing needs saying (a thanks the list missed).
  if (!refused && draft && (isNoReply(draft) || saysNothing(draft))) {
    await record('no_reply', run)
    return given.leaveAlone()
  }

  // Counted for the monthly allowance: every reply it writes, sent or left as
  // a draft -- writing it is what cost money, whatever happens to it next.
  // Not one written in code: no model was paid for.
  if (!refused && draft && !run.inCode) await recordReceptionistReply(db, accountId, desk.conversationKey, given.countedAs)

  // A refusal is the model declining to write this, which is a real answer
  // and not an error -- reported as such rather than saved as a reply.
  if (refused || !draft) {
    await record('refused', run, send ? { handedOver: true } : {})
    if (!send) return { status: 'refused' }
    // Nothing to send: their question goes to a person now, and the
    // receptionist stays quiet here until somebody has answered.
    await desk.handToPerson('refused')
    // And they are told so, unless a person is already writing to them:
    // handed over in silence, a lead who proposed a time at 19:49 heard
    // nothing until 9:27 the next morning (11 Nov 2026).
    const told = await tellHandedOver(send.event, db, accountId, send.target, desk.who, given.readAt, timeZone, given.teamBackOn, given.theirs)
    await announceHandover(db, accountId, send.target, desk.name, told ? REFUSED_REASON : 'La recepcionista no ha podido responder a su último mensaje.')
    return { status: 'refused' }
  }

  if (!send) {
    await given.keepDraft(shown(draft))
    return { status: 'drafted', draft: shown(draft) }
  }

  // Recorded BEFORE it is sent: answered up to here, with the words kept as
  // a waiting draft. Cut off after the send but before the record, the next
  // tick used to answer the same message again; now the worst a cut-off can
  // do is leave this draft for a person to send -- never a second reply.
  // A promise a colleague was told to keep waits on them only until the
  // patient writes again (handoverStillOpen).
  await desk.saveReply(shown(draft), { handedOver: Boolean(handedOver), liftsOnReply: Boolean(handedOver) && run.checks.includes('promise_handed_over') })

  // Read again now: written from a diary or a conversation that has moved
  // on, it stays the waiting draft recorded above rather than going out.
  const holdsBack = await heldBackBeforeSending(service, accountId, desk.who, given.readAt, draft, timeZone, replyActed(toolUses) ? null : given.newestInboundAt)
  // The change to their diary is that booking, and what the reply is about.
  const heldBack = holdsBack === 'diary' && bookedMeanwhile ? null : holdsBack
  // They wrote again meanwhile: answered whole on the next tick, which sees
  // a message newer than this one; this draft is put away.
  if (heldBack === 'newer_message') {
    await record('superseded', run)
    await desk.putAway()
    return { status: 'nothing_to_answer' }
  }
  if (heldBack === 'past_time') {
    await record('held_past_time', run, { handedOver: true })
    await desk.handToPerson('past_time')
    await announceHandover(db, accountId, send.target, desk.name, PAST_TIME_REASON)
  }
  // A person is on it ('person', 'diary'): a draft for them, picked up again
  // once the hold ends if nobody has answered by then (resumeHeldReplies).
  if (heldBack === 'person' || heldBack === 'diary') {
    await record(heldBack === 'person' ? 'held_person' : 'held_diary', run, { heldUntil: new Date(Date.now() + PERSON_ACTIVE_MINUTES * 60_000) })
  }
  if (heldBack) return { status: 'drafted', draft: shown(draft) }

  try {
    await sendAsReceptionist(send.event, db, accountId, send.target, draft, replyChoices(run, given.choicesLanguage, draft))
  } catch (err) {
    // Refused (the window closed, "do not contact"...): it stays a waiting
    // draft, so a person still sees what it would have said -- and is told
    // so. A draft nobody was told about left a patient waiting nine hours
    // for a reply already written (6 Nov 2026).
    console.error(`[receptionist] could not send to ${desk.label}:`, (err as Error)?.message ?? err)
    await record('send_failed', run, { handedOver: true })
    await desk.handToPerson('send_failed')
    await announceHandover(db, accountId, send.target, desk.name, sendFailedReason(err))
    return { status: 'drafted', draft: shown(draft) }
  }
  await record('sent', run)
  // The times it offered, kept as data: one accepted is booked from here.
  if (run.choices === 'times') await keepOffer(service, accountId, desk.conversationKey, run.offer)
  // Times offered and nothing booked: asked about once, the next morning,
  // if they have not answered by then.
  await scheduleNudgeAfterOffer(service, accountId, desk.conversationKey, send.target.channel, { text: draft, offeredTimes: run.choices === 'times', changedDiary: replyActed(toolUses) }, timeZone)
  await desk.putAway()
  await desk.afterSending?.()
  if (handedOver) {
    await desk.handToPerson('with_reply')
    await announceHandover(db, accountId, send.target, desk.name, handedOver)
  }
  return { status: 'sent', text: draft, handedOver: Boolean(handedOver) }
}

/** What only this turn needs to know, after everything the clinics share (which is cached): each note in its own paragraph. */
export function withNotes<P extends { conversation: string }>(prompt: P, notes: (string | null | undefined | false)[]): P {
  return { ...prompt, conversation: [prompt.conversation, ...notes.filter(Boolean)].join('\n\n') }
}
