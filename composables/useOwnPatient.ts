// «Paciente propio»: a patient the practitioner brought, not the clinic
// (patient_own_claims). Read under RLS; written only through set_own_patient
// and decide_own_patient, which hold the rule: an owner's word is the
// approval, anybody else's waits for it.
export interface OwnClaim {
  patient_id: string
  team_member_id: string
  status: 'pending' | 'approved' | 'rejected'
  note: string | null
  requested_at: string
  decided_at: string | null
}

export function useOwnPatient() {
  const supabase = useSupabaseClient()

  async function read(patientId: string): Promise<OwnClaim | null> {
    const { data, error } = await supabase.from('patient_own_claims').select('patient_id, team_member_id, status, note, requested_at, decided_at').eq('patient_id', patientId).maybeSingle()
    if (error) throw error
    return data as OwnClaim | null
  }
  /** Whose the patient is; null: the clinic's. Returns the error, or null. */
  async function set(patientId: string, teamMemberId: string | null, note?: string) {
    // The function takes null for "the clinic's"; the generated types say string.
    const { error } = await supabase.rpc('set_own_patient', { p_patient_id: patientId, p_team_member_id: teamMemberId as string, ...(note?.trim() ? { p_note: note.trim() } : {}) })
    return error
  }
  async function decide(patientId: string, approve: boolean) {
    const { error } = await supabase.rpc('decide_own_patient', { p_patient_id: patientId, p_approve: approve })
    return error
  }
  return { read, set, decide }
}
