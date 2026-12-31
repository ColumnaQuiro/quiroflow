import { fetchAllRows } from './useFetchAllRows'
import { tallyVisits, type TypedVisit, type VisitTally } from '../utils/visitTypeCounts'

// The visits of a stretch of time, counted by type (utils/visitTypeCounts):
// "Hoy en la clínica" on the calendar and the Panel's "Visitas por tipo", so
// the two cannot disagree. Each visit comes with its charges and bono session,
// which is what tells a free adjustment from any other; a role that cannot
// read them sees every adjustment as one.
export function useVisitsByType() {
  const supabase = useSupabaseClient()
  /** From `from`, up to but not including `until`. */
  return async function visitsByType(range: { from: Date; until: Date; clinicId?: string | null; practitionerId?: string | null }): Promise<VisitTally> {
    const rows = await fetchAllRows<TypedVisit>((first, last) => {
      let query = supabase
        .from('appointments')
        .select('id, status, appointment_types(stage), invoices!invoices_appointment_id_fkey(status, total_cents), package_sessions!package_sessions_appointment_id_fkey(id)')
        .is('deleted_at', null)
        .in('status', ['completed', 'no_show'])
        .gte('starts_at', range.from.toISOString())
        .lt('starts_at', range.until.toISOString())
      if (range.clinicId) query = query.eq('clinic_id', range.clinicId)
      if (range.practitionerId) query = query.eq('practitioner_id', range.practitionerId)
      return query.order('id').range(first, last) as unknown as PromiseLike<{ data: TypedVisit[] | null; error: unknown }>
    })
    return tallyVisits(rows)
  }
}
