// The type a new booking for a known patient starts on: the one they are
// usually booked as. A clinic that charges some patients a different price
// does it with a type per price ("Ajuste" 65 €, "Ajuste 60" 60 €), and the
// panel used to open every booking on the first type in the list, so the
// desk re-picked the patient's own price on every single booking. The app's
// booking sheet already started on the last visit's type.
//
// "Usually" is the newest visit, kept or still to come, whose type can be
// booked again. A first visit or a report of findings happens once, so it
// says nothing about the next one: a patient whose only visit was their first
// visit starts on the clinic's default as before. The same three stages are
// the ones the checkout's "book the next one" refuses to carry over.
const ONCE_ONLY_STAGES = new Set(['first_visit', 'first_visit_offer', 'report'])

export interface VisitForUsualType {
  appointment_type_id: string | null
  /** The type's stage (appointment_types.stage), null when the clinic never set one. */
  stage: string | null
}

/**
 * @param visits the patient's visits, newest first: completed and booked, not
 *               cancelled, no-show or deleted.
 * @param bookableTypeIds the types the panel offers; an archived type is not
 *               one of them and is passed over.
 */
export function usualAppointmentTypeId(visits: VisitForUsualType[], bookableTypeIds: string[]): string | null {
  const bookable = new Set(bookableTypeIds)
  for (const v of visits) {
    if (!v.appointment_type_id || !bookable.has(v.appointment_type_id)) continue
    if (v.stage && ONCE_ONLY_STAGES.has(v.stage)) continue
    return v.appointment_type_id
  }
  return null
}
