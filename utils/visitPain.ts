// A visit's pain 0-10 (visit_pain_scores), as everything reads it: the
// practitioner's score when there is one, else the patient's from check-in
// (coalesce(practitioner_score, patient_score)). Read here for the record's
// Progress tab and for a plan's renewal (usePlanRenewal, web and app).
//
// No `~` imports: the staff app auto-imports this directory too.

export interface VisitPain {
  score: number
  /** Only the patient scored it (at check-in). */
  byPatient: boolean
}

/** The pain of each of these visits that has one, by appointment id. Read in chunks of 200. */
export async function readVisitPain(supabase: any, appointmentIds: string[]): Promise<Map<string, VisitPain>> {
  const out = new Map<string, VisitPain>()
  for (let i = 0; i < appointmentIds.length; i += 200) {
    const { data } = await supabase.from('visit_pain_scores').select('appointment_id, practitioner_score, patient_score').in('appointment_id', appointmentIds.slice(i, i + 200))
    for (const r of (data ?? []) as { appointment_id: string; practitioner_score: number | null; patient_score: number | null }[]) {
      const score = r.practitioner_score ?? r.patient_score
      if (score === null || score === undefined) continue
      out.set(r.appointment_id, { score, byPatient: r.practitioner_score === null || r.practitioner_score === undefined })
    }
  }
  return out
}
