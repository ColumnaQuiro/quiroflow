import { findPatientIdsByPhone } from '~/server/utils/whatsappOwner'
import { clinicStamp } from '~/utils/clinicClock'
import { bookedOnlineText } from '~/utils/receptionistReplyChecks'

/** They may have booked a moment before the message that is being answered. */
const JUST_BEFORE_MS = 5 * 60_000

/**
 * What to say instead of an offer when the person booked on the clinic's web
 * page while it was being written, or just before they wrote: their visit.
 * Null when they did not, or it cannot be read.
 *
 * A lead's booking makes a patient record of its own, which the lead was not
 * linked to yet: found by the number both have.
 */
export async function onlineBookingMeanwhile(
  service: any,
  accountId: string,
  who: { patientId: string | null; phone: string | null },
  newestInboundAt: string,
  timeZone: string,
  language: 'es' | 'en' | 'fr',
): Promise<string | null> {
  try {
    const { data } = await service
      .from('appointments')
      .select('patient_id, starts_at, team_members(full_name)')
      .eq('account_id', accountId)
      .eq('source', 'online')
      .eq('status', 'booked')
      .is('deleted_at', null)
      .gt('created_at', new Date(Date.parse(newestInboundAt) - JUST_BEFORE_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(20)
    const recent = (data ?? []) as { patient_id: string | null; starts_at: string; team_members: { full_name: string | null } | null }[]
    if (!recent.length) return null
    const ids = new Set([who.patientId, ...(who.phone ? await findPatientIdsByPhone(service, accountId, who.phone) : [])].filter(Boolean))
    const visit = recent.find((a) => a.patient_id && ids.has(a.patient_id))
    if (!visit) return null
    const [date, time] = clinicStamp(visit.starts_at, timeZone).split(' ')
    return bookedOnlineText({ date: date!, time: time! }, visit.team_members?.full_name ?? null, language)
  } catch (err) {
    console.error('[receptionist] could not check for an online booking:', (err as Error)?.message ?? err)
    return null
  }
}
