// "Quiere cambiar": the patient cannot make this time and has no new one yet
// (appointments.confirmation_status = 'reschedule_requested'). Set by their
// WhatsApp reply (server/api/whatsapp/webhook.post.ts) or by hand at the desk.
// While it is on, the visit gets no reminder, does not hold the cash close,
// and has a task in Mi día until it moves or the mark comes off
// (appointment_change_request_task in the database).
//
// No `~` imports: the staff app auto-imports this directory too.

export const CHANGE_REQUESTED = 'reschedule_requested'

/** PostgREST `or`: every visit but the marked ones. A plain neq would drop the null ones too. */
export const NOT_CHANGE_REQUESTED = `confirmation_status.is.null,confirmation_status.neq.${CHANGE_REQUESTED}`

/** What a visit goes back to when the mark comes off: still waiting for an answer if it was asked, never asked otherwise. */
export function statusWithoutChangeRequest(a: { confirmation_sent_at?: string | null; reminder_sent_at?: string | null }): 'pending' | null {
  return a.confirmation_sent_at || a.reminder_sent_at ? 'pending' : null
}

/** Marked, and they did not turn up after all: someone in the building has arrived, whatever they asked. */
export function awaitsNewDate(a: {
  status: string
  confirmation_status?: string | null
  checked_in_at?: string | null
  flow_with_practitioner_at?: string | null
  flow_checkout_at?: string | null
}): boolean {
  return a.status === 'booked' && a.confirmation_status === CHANGE_REQUESTED && !a.checked_in_at && !a.flow_with_practitioner_at && !a.flow_checkout_at
}

/** Puts the mark on, or takes it off, from a screen that does not hold what was sent. False when nothing was saved. */
export async function saveChangeRequest(supabase: any, appointmentId: string, marked: boolean): Promise<boolean> {
  let status: string | null = CHANGE_REQUESTED
  if (!marked) {
    const { data: sent, error } = await supabase.from('appointments').select('confirmation_sent_at, reminder_sent_at').eq('id', appointmentId).maybeSingle()
    if (error || !sent) return false
    status = statusWithoutChangeRequest(sent)
  }
  const { data, error } = await supabase.from('appointments').update({ confirmation_status: status }).eq('id', appointmentId).eq('status', 'booked').select('id')
  return !error && !!data?.length
}
