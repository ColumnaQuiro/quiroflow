// Merging two records of the same person: what each one holds, and the
// merge itself. merge_patients (0160) moves everything onto the survivor and
// deletes the other record, and nothing undoes it, so both screens that offer
// it -- the web's MergePatientModal and the app's -- count both sides first
// through here and refuse to go on without the two counts.

// What each side is actually holding. The whole point of the preview is that
// "the empty duplicate" often isn't -- on this account the record that looked
// blank was the one carrying a Bono 12 and 176,00 of credit -- so the counts
// are shown before anything moves, for both records, side by side.
export interface PatientHoldings {
  appointments: number
  invoices: number
  bonos: number
  docs: number
  files: number
  creditCents: number
  /** They sign in to the app with this record. */
  hasApp: boolean
}

export function usePatientMerge() {
  const supabase = useSupabaseClient()
  const t = useT()

  // A count that could not be read is not a zero: "0 bonos" on the record about
  // to be deleted is exactly what this preview is here to rule out.
  /** What a record holds, or null when any of it could not be read. */
  async function holdingsFor(patientId: string): Promise<PatientHoldings | null> {
    let failed = false
    const countOf = async (table: 'appointments' | 'invoices' | 'package_purchases' | 'patient_docs' | 'patient_files') => {
      const { count, error: countError } = await supabase.from(table).select('id', { count: 'exact', head: true }).eq('patient_id', patientId)
      if (countError) failed = true
      return count ?? 0
    }
    const [appointments, invoices, bonos, docs, files, credits, patient] = await Promise.all([
      countOf('appointments'),
      countOf('invoices'),
      countOf('package_purchases'),
      countOf('patient_docs'),
      countOf('patient_files'),
      supabase.from('account_credits').select('amount_cents').eq('patient_id', patientId),
      supabase.from('patients').select('user_id').eq('id', patientId).maybeSingle(),
    ])
    if (failed || credits.error || patient.error) return null
    const creditCents = (credits.data ?? []).reduce((sum, row) => sum + (row.amount_cents ?? 0), 0)
    return { appointments, invoices, bonos, docs, files, creditCents, hasApp: !!patient.data?.user_id }
  }

  /** Null once merged, or why it was not. */
  async function merge(survivorId: string, duplicateId: string): Promise<string | null> {
    // merge_patients keeps the survivor's photo when it has one, and the
    // duplicate's row -- the only thing naming the duplicate's photo -- is
    // deleted. Read both before, to remove that file after.
    const { data: photos } = await supabase.from('patients').select('id, photo_storage_path').in('id', [survivorId, duplicateId])
    const photoOf = (id: string) => photos?.find((p) => p.id === id)?.photo_storage_path || null
    const { error } = await supabase.rpc('merge_patients', { p_survivor_id: survivorId, p_duplicate_id: duplicateId })
    if (error) return `${t('The records were not merged. Nothing was moved or deleted.', 'No se han fusionado las fichas. No se ha movido ni eliminado nada.')} (${error.message})`
    // When the survivor had none, it took the duplicate's path and the file
    // is still in use: nothing to remove.
    const orphaned = photoOf(duplicateId)
    if (orphaned && photoOf(survivorId) && orphaned !== photoOf(survivorId)) await supabase.storage.from('patient-photos').remove([orphaned])
    return null
  }

  // A record has one login. With one on each side the survivor's stays, and
  // whoever signed in with the other finds no record behind it.
  /** What to say when both records are used in the app, or null. */
  function appLoginWarning(a: PatientHoldings | null, b: PatientHoldings | null): string | null {
    if (!a?.hasApp || !b?.hasApp) return null
    return t(
      'Both records are used in the app. Only the login of the record that stays keeps working: tell the patient which one to use.',
      'Las dos fichas tienen acceso a la app. Solo seguirá funcionando el de la ficha que se queda: dile al paciente cuál tiene que usar.',
    )
  }

  return { holdingsFor, merge, appLoginWarning }
}
