/**
 * Mark a visit completed, as one compare-and-set, and say whether THIS call
 * is the one that completed it.
 *
 * A visit can be completed from several places: paying it in full and drawing
 * it from a bono (both in composables/useVisitCharging.ts), "Done" on the
 * web's appointment panel, and "Finish visit" in the staff app. Each wrote
 * status = 'completed' unconditionally and then fired 'appointment.completed'
 * -- so a visit finished in the app and paid at the desk afterwards fired the
 * event twice, and an automation hanging off it (a review request, a
 * follow-up message) reached the patient twice.
 *
 * The update only matches a row that is not completed yet. Fire the event
 * when `completedNow` is true and not otherwise. The status ends up
 * 'completed' either way, exactly as before.
 *
 * `.select()` is what makes the answer trustworthy: an update with no select
 * returns no rows, so a refused write and a no-op look the same as success.
 */
export async function completeVisit(supabase: any, appointmentId: string): Promise<{ completedNow: boolean; error: string | null }> {
  const { data, error } = await supabase
    .from('appointments')
    .update({ status: 'completed' })
    .eq('id', appointmentId)
    .neq('status', 'completed')
    .select('id, starts_at, ends_at, checked_in_at')
  if (error) return { completedNow: false, error: error.message as string }
  const rows = (data as { id: string; starts_at: string; ends_at: string; checked_in_at: string | null }[] | null) ?? []
  // Charged or finished with nobody having marked the arrival: the patient
  // came -- that is what taking their money says -- so the visit gets an
  // arrival too, instead of a completed visit with no "Llegó" in its history
  // and in the reports that count arrivals. Many clinics do not mark arrival
  // at all (calendar settings > De la clínica > steps), and none should have
  // to just to say the patient was there. Stamped now while the visit is on;
  // processed after it ended, it gets its booked start, not the evening hour
  // someone caught up with it. Paid ahead of the visit (the patient app's
  // payments complete a visit too): nothing, since nobody has arrived yet.
  // Best effort: the completion stands whether or not this lands, and
  // `.is(null)` never overwrites a real arrival.
  const row = rows[0]
  if (row && !row.checked_in_at && Date.now() >= new Date(row.starts_at).getTime()) {
    const now = Date.now()
    const arrivedAt = now <= new Date(row.ends_at).getTime() ? new Date(now).toISOString() : row.starts_at
    await supabase.from('appointments').update({ checked_in_at: arrivedAt }).eq('id', appointmentId).is('checked_in_at', null)
  }
  return { completedNow: rows.length > 0, error: null }
}
