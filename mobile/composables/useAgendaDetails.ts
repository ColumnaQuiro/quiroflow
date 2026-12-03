import { bonoForVisit, type VisitPayment } from '../../utils/visitPayment'
import { visitPaymentsFromRows, type VisitPaymentRows } from '../../composables/useVisitPayments'

// What the agenda's tiles draw beyond the visit itself -- what the patient
// owes, the bono the visit draws (or will), whether anything is booked after
// it, how each visit was paid -- read the way the web calendar reads it: one
// call to calendar_range_details for the range on screen, under the caller's
// own policies (pages/calendar.vue loadRangeDetails). So a tile on the phone
// and the same visit on the web carry the same flags, and "Sin procesar"
// counts the same visits.
//
// It is detail on tiles that are already right without it, so the agenda
// draws first and this lands after; until it does, nothing is flagged rather
// than everything (hasFuture answers "yes" for a patient not asked about yet).

type RangePackage = { patient_id: string; package_name: string; sessions_total: number; sessions_used: number; is_closed: boolean; purchased_at: string | null }
interface RangeDetails {
  visit_payments: VisitPaymentRows
  package_purchases: RangePackage[]
  shared_package_purchases: RangePackage[]
  balances: { patient_id: string | null; outstanding_cents: number | null }[]
  future_appointments: { id: string; patient_id: string }[]
}

export function useAgendaDetails() {
  const supabase = useSupabaseClient()
  const payments = ref<Record<string, VisitPayment>>({})
  const packagesByPatient = ref<Record<string, RangePackage[]>>({})
  const outstanding = ref<Record<string, number>>({})
  const futureByPatient = ref<Record<string, Set<string>>>({})
  const checkedPatients = ref<Set<string>>(new Set())
  let run = 0

  /** Reads the range's details. False when the read failed (what was there stays). */
  async function load(q: { clinicId: string; accountId: string; from: string; to: string; appointmentIds: string[]; patientIds: string[] }): Promise<boolean> {
    const mine = ++run
    const { data, error } = await supabase.rpc(
      'calendar_range_details' as never,
      {
        p_clinic_id: q.clinicId,
        p_account_id: q.accountId,
        p_from: q.from,
        p_to: q.to,
        p_appointment_ids: q.appointmentIds,
        p_patient_ids: q.patientIds,
        p_with_phase_end: false,
      } as never,
    )
    if (mine !== run) return true
    if (error) return false
    const d = (data ?? {}) as unknown as Partial<RangeDetails>
    payments.value = visitPaymentsFromRows(q.appointmentIds, d.visit_payments)
    const byPatient: Record<string, RangePackage[]> = {}
    for (const p of [...(d.package_purchases ?? []), ...(d.shared_package_purchases ?? [])]) (byPatient[p.patient_id] ??= []).push(p)
    packagesByPatient.value = byPatient
    const owed: Record<string, number> = {}
    for (const b of d.balances ?? []) if (b.patient_id) owed[b.patient_id] = b.outstanding_cents ?? 0
    outstanding.value = owed
    const future: Record<string, Set<string>> = {}
    for (const a of d.future_appointments ?? []) (future[a.patient_id] ??= new Set()).add(a.id)
    futureByPatient.value = future
    checkedPatients.value = new Set(q.patientIds)
    return true
  }

  /** patient_live_balances.outstanding_cents: only the owing side is drawn. */
  const owesCents = (patientId: string) => Math.max(0, outstanding.value[patientId] ?? 0)
  /** How the visit was paid; undefined until the details have arrived. */
  const paymentOf = (appointmentId: string): VisitPayment | undefined => payments.value[appointmentId]
  /** Whether its charge is recorded (a receipt or a bono session); null until known. */
  function chargedOf(appointmentId: string): boolean | null {
    const p = payments.value[appointmentId]
    if (!p) return null
    return p.kind !== 'none' && p.kind !== 'void'
  }
  const bonoOf = (appointmentId: string, patientId: string) => bonoForVisit(payments.value[appointmentId] ?? { kind: 'none' }, packagesByPatient.value[patientId])
  /** Something else is booked after this visit; true while not known, so nothing is flagged early. */
  function hasFuture(appointmentId: string, patientId: string) {
    if (!checkedPatients.value.has(patientId)) return true
    const ids = futureByPatient.value[patientId]
    if (!ids) return false
    return ids.size > 1 || !ids.has(appointmentId)
  }

  return { load, owesCents, paymentOf, chargedOf, bonoOf, hasFuture }
}
