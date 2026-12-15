import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { ruleFiltersMatch, type AutomationFilters } from '~/server/utils/evaluateAutomationFilters'
import { automationEvent, dispatchPatientRule } from '~/server/utils/automationEngine'
import { fireReferredVisitTrigger } from '~/server/utils/automationTriggers'
import { triggerTagMatches, triggerTypeMatches } from '~/utils/automationTriggerMatch'
import { rulesForRaisedEvent } from '~/server/utils/automationAtomRules'

// Fires every enabled automation_rule matching a trigger event -- called
// from the client right after the underlying action already happened (a
// patient checked in, an appointment saved as completed, an invoice paid),
// same pattern as the best-effort invoice-email send elsewhere in the app:
// a failed automation shouldn't undo or block the action that triggered it,
// so every action here is best-effort and never throws back to the caller.
// Action-sending logic itself lives in server/utils/runAutomationActions.ts,
// shared with the one-off send-now.post.ts endpoint. A rule that waits or
// branches starts a run instead (server/utils/automationEngine.ts), and the
// event itself is also offered to runs already in flight: one waiting for it,
// or one whose rule exits on it.
interface FireBody {
  triggerEvent: string
  patientId: string
  appointmentId?: string
  invoiceId?: string
  membershipId?: string
  /** patient.tag_added / patient.tag_removed: which tag. */
  tag?: string
  /** patient.type_added / patient.type_removed: which type. Raised by /api/patient-types/assign itself; accepted here too. */
  typeId?: string
  /**
   * appointment.booked only: the desk unticked "Enviar confirmación por
   * WhatsApp", which means nothing goes to the patient because of this
   * booking -- so no "Reserva una cita" rule starts. Runs already in flight
   * still hear the event (a drip that stops once they book must stop).
   * The box used to hold back only the confirmation itself.
   */
  quiet?: boolean
}

export default defineEventHandler(async (event) => {
  const body = await readBody<FireBody>(event)
  if (!body?.triggerEvent || !body?.patientId) {
    throw createError({ statusCode: 400, statusMessage: 'triggerEvent and patientId are required' })
  }

  const { supabase, teamMember } = await requireTeamMember(event)
  const accountId = teamMember.account_id
  const service = serverSupabaseServiceRole<Database>(event)
  const origin = getRequestURL(event).origin

  // The visit's practitioner hears about it on their phone when someone
  // else checked their patient in, cancelled or moved it (server/utils/
  // staffPush.ts) -- whether or not any automation rule fires on it.
  const pushEvent = ({ 'appointment.checked_in': 'checked_in', 'appointment.cancelled': 'cancelled', 'appointment.rescheduled': 'rescheduled' } as const)[body.triggerEvent as 'appointment.checked_in']
  if (pushEvent && body.appointmentId) {
    const { data: own } = await supabase.from('appointments').select('id').eq('id', body.appointmentId).eq('account_id', accountId).maybeSingle()
    if (own) await pushAppointmentEvent(service, body.appointmentId, pushEvent, teamMember.id)
  }

  // Runs already in flight hear about the event whether or not any rule
  // fires on it -- so this happens before the early returns below. Only for
  // a patient of the caller's own account.
  const { data: inAccount } = await supabase.from('patients').select('id').eq('id', body.patientId).eq('account_id', accountId).maybeSingle()
  if (inAccount) await automationEvent(service, accountId, { patientId: body.patientId }, body.triggerEvent, origin)

  // A referred patient's visit also thanks whoever referred them, by their
  // own rules (referral.visit_completed) -- before the early return below,
  // which is about this event's rules only.
  if (inAccount && body.triggerEvent === 'appointment.completed' && body.appointmentId) {
    await fireReferredVisitTrigger(service, accountId, body.appointmentId, origin)
  }

  if (body.quiet === true && body.triggerEvent === 'appointment.booked') return { fired: 0 }

  const rules = await rulesForRaisedEvent(supabase, accountId, body.triggerEvent)

  if (!rules || rules.length === 0) return { fired: 0 }

  const { data: patient } = await supabase
    .from('patients')
    .select('id, first_name, last_name, email, is_minor, do_not_contact, marketing_channels, date_of_birth, address, city, postal_code, country, national_id, occupation, gender, emergency_contact, preferred_language')
    .eq('id', body.patientId)
    .maybeSingle()
  if (!patient) return { fired: 0 }

  let fired = 0
  const isTagEvent = body.triggerEvent === 'patient.tag_added' || body.triggerEvent === 'patient.tag_removed'
  const isTypeEvent = body.triggerEvent === 'patient.type_added' || body.triggerEvent === 'patient.type_removed'
  for (const rule of rules) {
    if (isTagEvent && !triggerTagMatches(rule.atom.options, String(body.tag ?? ''))) continue
    if (isTypeEvent && !triggerTypeMatches(rule.atom.options, String(body.typeId ?? ''))) continue
    if (!(await ruleFiltersMatch(supabase, patient.id, rule.filters as AutomationFilters, body.appointmentId))) continue
    await dispatchPatientRule(supabase, service, accountId, rule.id, patient, origin, body.appointmentId, body)
    fired += 1
  }

  return { fired }
})
