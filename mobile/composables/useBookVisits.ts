import { typeAsksForDeposit } from '../../utils/depositRelease'
import type { SendChannel } from '../../utils/sendRoutes'

// Writing visits from the app's booking sheet (BookVisitSheet): the web's
// staff booking (NewAppointmentPanel) and its reschedule (pages/calendar.vue
// confirmReschedule), with the same columns, automations and messages.
//
// Through authedFetch, which reaches the deployed API from inside the app (a
// relative /api/ call goes nowhere there), and fire-and-forget: the visit is
// booked whatever happens to them.

export interface VisitToBook {
  start: Date
  durationMin: number
  practitionerId: string | null
  roomId: string | null
}
export interface BookingOf {
  accountId: string
  clinicId: string
  patientId: string
  typeId: string | null
  /** The types that can be booked: a care plan's own type for a date is used when it is one of them. */
  typeIds: string[]
  note: string | null
  /** The confirmation, and the clinic's own "booked" automations with it. */
  confirm: boolean
  /** Nothing messages a minor or a do-not-contact patient. */
  canMessage: boolean
  askDeposit: boolean
  /** The channel picked for both; none leaves it to the patient's own. */
  confirmBy?: SendChannel | null
}

export function useBookVisits() {
  const supabase = useSupabaseClient()
  const authedFetch = useAuthedFetch()
  const post = (url: string, body: Record<string, unknown>) => void authedFetch(url, { method: 'POST', body }).catch(() => {})

  // Which of a series' dates the care plan books as another type (its
  // re-exams), numbered by the database against every visit they have.
  async function planTypes(patientId: string, starts: Date[], typeIds: string[]) {
    const map = new Map<number, string>()
    if (starts.length < 2) return map
    const { data } = await supabase.rpc('care_plan_visit_markers_at', { p_patient_id: patientId, p_starts_at: starts.map((d) => d.toISOString()), p_with_phase_end: true })
    for (const m of (data as { starts_at: string; expected_appointment_type_id: string | null }[] | null) ?? []) {
      if (m.expected_appointment_type_id && typeIds.includes(m.expected_appointment_type_id)) map.set(Date.parse(m.starts_at), m.expected_appointment_type_id)
    }
    return map
  }

  /**
   * Books every visit, then sends one message for the lot: a confirmation for
   * one, the list of dates for several (send-series-confirmation). Stops at
   * the first that fails; `ids` says how many are in.
   */
  async function insertVisits(visits: VisitToBook[], b: BookingOf): Promise<{ ids: string[]; error: string | null; failed: boolean }> {
    const types = await planTypes(b.patientId, visits.map((v) => v.start), b.typeIds)
    const ids: string[] = []
    let error: string | null = null
    let failed = false
    for (const v of visits) {
      const { data, error: e } = await supabase
        .from('appointments')
        .insert({
          account_id: b.accountId,
          clinic_id: b.clinicId,
          patient_id: b.patientId,
          practitioner_id: v.practitionerId,
          appointment_type_id: types.get(v.start.getTime()) ?? b.typeId,
          room_id: v.roomId,
          starts_at: v.start.toISOString(),
          ends_at: new Date(v.start.getTime() + v.durationMin * 60000).toISOString(),
          status: 'booked',
          source: 'staff',
          note: b.note,
        } as never)
        .select('id')
        .single()
      if (e || !data) {
        error = e?.message ?? null
        failed = true
        break
      }
      const id = (data as { id: string }).id
      ids.push(id)
      post('/api/automations/fire', { triggerEvent: 'appointment.booked', patientId: b.patientId, appointmentId: id, quiet: !b.confirm })
    }
    if (ids.length && b.confirm && b.canMessage) {
      if (ids.length === 1) post('/api/appointments/send-confirmation', { appointmentId: ids[0], channel: b.confirmBy ?? undefined })
      else post('/api/appointments/send-series-confirmation', { appointmentIds: ids, channel: b.confirmBy ?? undefined })
    }
    if (b.askDeposit && ids.length === 1) post('/api/appointments/request-deposit', { appointmentId: ids[0], channel: b.confirmBy ?? undefined })
    return { ids, error, failed }
  }

  /**
   * The web's reschedule: the new time, marked rescheduled, a row in
   * appointment_reschedules, and the patient told only when staff leave that
   * on. The scheduling-policy fee stays a web action -- it raises a numbered
   * invoice. Returns what went wrong, or null.
   */
  async function saveMove(m: {
    appointmentId: string
    patientId: string
    accountId: string
    teamMemberId: string
    from: string
    start: Date
    end: Date
    practitionerId: string | null
    /** Only what changes: the type, the room. */
    changes: { appointment_type_id?: string | null; room_id?: string | null }
    reasonId: string | null
    notify: boolean
  }): Promise<string | null> {
    // Same start, only the type (or practitioner) changed: not a reschedule --
    // no "rescheduled" mark, no reschedule log, nothing sent to the patient.
    const timeMoved = m.start.getTime() !== Date.parse(m.from)
    const { error } = await supabase
      .from('appointments')
      .update({ starts_at: m.start.toISOString(), ends_at: m.end.toISOString(), practitioner_id: m.practitionerId, ...(timeMoved ? { rescheduled: true } : {}), ...m.changes } as never)
      .eq('id', m.appointmentId)
    if (error) return error.message
    if (!timeMoved) return null
    await supabase.from('appointment_reschedules').insert({
      account_id: m.accountId,
      appointment_id: m.appointmentId,
      from_starts_at: m.from,
      to_starts_at: m.start.toISOString(),
      reason_id: m.reasonId,
      note: null,
      fee_applied: false,
      created_by: m.teamMemberId,
    } as never)
    // The time it left, to the waitlist, when the clinic offers freed slots
    // automatically (offer-next decides, against the row just logged).
    post('/api/waitlist/offer-next', { appointmentId: m.appointmentId, movedFrom: m.from })
    if (m.notify) post('/api/automations/fire', { triggerEvent: 'appointment.rescheduled', patientId: m.patientId, appointmentId: m.appointmentId })
    return null
  }

  return { insertVisits, saveMove }
}

/**
 * The deposit a type asks for on every booking (Settings › Appointment types ›
 * payment): the desk can send its link with the booking. Null when
 * it asks for none.
 */
export function useTypeDeposit(typeId: Ref<string>) {
  const supabase = useSupabaseClient()
  const deposit = ref<{ amountCents: number; hoursToPay: number | null } | null>(null)
  watch(typeId, async (id) => {
    deposit.value = null
    if (!id) return
    const { data } = await supabase.from('appointment_types').select('online_payment_required, deposit_on_every_booking, online_deposit_cents, default_price_cents, deposit_hours_to_pay').eq('id', id).maybeSingle()
    if (typeId.value !== id || !data) return
    deposit.value = typeAsksForDeposit(data, 'staff') ? { amountCents: data.online_deposit_cents ?? data.default_price_cents ?? 0, hoursToPay: data.deposit_hours_to_pay } : null
  }, { immediate: true })
  return deposit
}
