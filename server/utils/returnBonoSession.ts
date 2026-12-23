/**
 * Gives a visit cancelled by the server its bono session back.
 *
 * A session can be drawn on a visit that has not happened yet (the calendar's
 * checkout charges ahead), and the desk's own cancel returns it with
 * return_visit_bono_session (20261203080707). A cancellation nobody at the
 * desk made -- the patient's app, a WhatsApp reply, the AI receptionist, the
 * public API, an unpaid deposit -- has to do the same, or the bono stays one
 * session short for a visit that never took place.
 *
 * Safe on any cancelled visit and safe twice: the function does nothing when
 * no session was drawn. It refuses a session whose own charge has a payment
 * on it; what happens to that money is a person's decision, so it is left
 * as it is and logged.
 *
 * Never throws: the visit is cancelled by the time this runs and stays so. A
 * failure goes to console.error, which reaches Sentry (utils/sentryServerConsole.ts).
 *
 * True when a session went back to its bono.
 */
export async function returnBonoSessionOfCancelledVisit(service: any, appointmentId: string): Promise<boolean> {
  try {
    const { data, error } = await service.rpc('return_visit_bono_session', { p_appointment_id: appointmentId })
    if (error) throw error
    return data?.session_returned === true
  } catch (err) {
    const { message, hint } = (err ?? {}) as { message?: string; hint?: string }
    console.error(`[cancellation] bono session not returned for cancelled appointment ${appointmentId}:`, `${message ?? err}${hint ? ` (${hint})` : ''}`)
    return false
  }
}
