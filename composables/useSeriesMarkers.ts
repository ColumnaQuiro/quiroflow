// Re-exam visits in the dates being booked (NewAppointmentPanel).
//
// Which of the dates being booked land on one of the plan's re-exam visits
// (utils/carePlanVisitMarkers.ts), numbered by the database against every
// visit the patient already has. A single booking keeps the type the desk
// picked and says so when it is not the plan's; a series ("repeat as the
// plan") books each re-exam date as the plan's type itself. The last visit
// of a phase before a change of cadence comes back the same way, with
// next_phase set and no type: a highlight that says what comes after.
export interface BookingMarker {
  starts_at: string
  visit_number: number
  label: string | null
  expected_appointment_type_id: string | null
  expected_type_name: string | null
  next_phase?: unknown
}

export function useSeriesMarkers(opts: {
  bookable: (typeId: string) => boolean
  /** Minutes a visit of this type lasts, with the practitioner chosen. */
  durationOf: (typeId: string) => number
  /** Minutes the series' own type lasts. */
  duration: () => number
}) {
  const supabase = useSupabaseClient()

  async function markersFor(patientId: string, starts: Date[]): Promise<BookingMarker[]> {
    const { data, error: e } = await supabase.rpc('care_plan_visit_markers_at', { p_patient_id: patientId, p_starts_at: starts.map((d) => d.toISOString()), p_with_phase_end: true })
    if (e) {
      console.error('booking: re-exam visits failed', e)
      return []
    }
    return (data as BookingMarker[] | null) ?? []
  }

  /**
   * The visits of a series the plan marks as another type, by their start.
   * Each lasts what ITS type lasts (lengthAt), not the series': a 60-minute
   * review inside a series of 30 used to be saved as half an hour, and the
   * other half offered to somebody else.
   */
  async function seriesTypes(patientId: string | null, starts: Date[]): Promise<Map<number, string>> {
    const types = new Map<number, string>()
    // Someone new has no plan yet, so nothing marked.
    if (!patientId || starts.length < 2) return types
    for (const m of await markersFor(patientId, starts)) {
      if (m.expected_appointment_type_id && opts.bookable(m.expected_appointment_type_id)) types.set(new Date(m.starts_at).getTime(), m.expected_appointment_type_id)
    }
    return types
  }
  function lengthAt(types: Map<number, string>, at: Date): number {
    const typeId = types.get(at.getTime())
    return typeId ? opts.durationOf(typeId) : opts.duration()
  }

  return { markersFor, seriesTypes, lengthAt }
}
