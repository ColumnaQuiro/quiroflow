import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { completeVisit } from '~/utils/completeVisit'
import { fireVisitRules } from '~/server/utils/appPayments'
import { fireReferredVisitTrigger } from '~/server/utils/automationTriggers'

// A visit charged on arrival, in a clinic that marks «En consulta», is left
// open so the patient keeps their place in «Hoy en la clínica»
// (utils/visitCharging chargeLeavesVisitOpen); «Terminar» closes it after the
// session, and so does the cash close. This closes the ones nobody did,
// FINISH_AFTER_END_MS after their booked end, so a clinic that marks the
// arrival but rarely the session (most of its visits never go "into
// session") still has them completed, and their 'appointment.completed'
// automations -- a review request, a follow-up -- still go out, the same day.
//
// Rides on same-day-cron (every 15 minutes) rather than a cron of its own:
// a new endpoint is a pg_cron job to create by hand in production.

/** Late enough that a session running over is not closed under the desk. */
export const FINISH_AFTER_END_MS = 60 * 60 * 1000
/** Further back than this was never charged on arrival under this rule. */
const LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000

export async function finishPaidOpenVisits(service: SupabaseClient<Database>, origin: string, now: Date = new Date()): Promise<number> {
  try {
    const { data: accounts, error: accountsError } = await service.from('accounts').select('id').contains('calendar_flow_steps', ['withp'])
    if (accountsError || !accounts?.length) return 0
    const { data: visits, error } = await service
      .from('appointments')
      .select('id, account_id, patient_id')
      .in('account_id', accounts.map((a) => a.id))
      .eq('status', 'booked')
      .not('checked_in_at', 'is', null)
      .is('flow_with_practitioner_at', null)
      .is('deleted_at', null)
      .is('class_session_id', null)
      .lt('ends_at', new Date(now.getTime() - FINISH_AFTER_END_MS).toISOString())
      .gt('ends_at', new Date(now.getTime() - LOOKBACK_MS).toISOString())
      .limit(500)
    if (error || !visits?.length) return 0

    // Paid: a receipt for the visit that is paid, or a bono session drawn on it.
    const ids = visits.map((v) => v.id)
    const [{ data: invoices }, { data: sessions }] = await Promise.all([
      service.from('invoices').select('appointment_id').in('appointment_id', ids).eq('status', 'paid'),
      service.from('package_sessions').select('appointment_id').in('appointment_id', ids),
    ])
    const paid = new Set([...(invoices ?? []), ...(sessions ?? [])].map((r) => r.appointment_id).filter(Boolean))

    let finished = 0
    for (const v of visits) {
      if (!paid.has(v.id)) continue
      const { completedNow, error: completeError } = await completeVisit(service, v.id)
      if (completeError) {
        console.error(`[finish-paid-open] ${v.id}`, completeError)
        continue
      }
      if (!completedNow) continue
      finished++
      await fireVisitRules(service, v.account_id, v.id, v.patient_id, 'appointment.completed', origin)
      await fireReferredVisitTrigger(service, v.account_id, v.id, origin)
    }
    return finished
  } catch (err) {
    console.error('[finish-paid-open] failed', err)
    return 0
  }
}
