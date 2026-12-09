// A patient's next booked visit, for an Inbox thread's header: "Próxima: lun
// 12 oct · 10:00", or that nothing is booked -- what a reply about a visit
// is usually about. Read again when the patient changes, and on `reload()`
// (the app's Inbox, back from moving or cancelling it); null while there is
// no patient (a number, a lead).
export function useNextVisit(patientId: () => string | null | undefined) {
  const supabase = useSupabaseClient()
  const next = ref<{ id: string; starts_at: string; typeName: string | null } | null>(null)
  const loaded = ref(false)
  let run = 0
  // `quiet`: a re-read of the same patient keeps showing what is there until
  // the answer lands, rather than flashing "Sin cita" first.
  async function read(id: string | null | undefined, quiet = false) {
    const mine = ++run
    if (!quiet) {
      next.value = null
      loaded.value = false
    }
    if (!id) return
    const { data } = await supabase
      .from('appointments')
      .select('id, starts_at, appointment_types(name)')
      .eq('patient_id', id)
      .eq('status', 'booked')
      .is('deleted_at', null)
      .gt('starts_at', new Date().toISOString())
      .order('starts_at')
      .limit(1)
      .maybeSingle()
    if (mine !== run) return
    const row = data as { id: string; starts_at: string; appointment_types: { name: string } | null } | null
    next.value = row ? { id: row.id, starts_at: row.starts_at, typeName: row.appointment_types?.name ?? null } : null
    loaded.value = true
  }
  watch(patientId, (id) => read(id), { immediate: true })
  return { next, loaded, reload: () => read(patientId(), true) }
}
