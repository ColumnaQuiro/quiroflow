// Where an appointment type is offered (appointment_types.clinic_ids), and
// where the AI receptionist works (receptionist_config.clinic_ids): a list of
// clinic ids, empty or absent for every clinic. Shared by the settings, the
// booking page, the patient app, the public API and the receptionist. No `~`
// imports: the app bundles it too.

export function offeredAtClinic(clinicIds: readonly string[] | null | undefined, clinicId: string | null | undefined): boolean {
  return !clinicIds?.length || (!!clinicId && clinicIds.includes(clinicId))
}

/**
 * The list to save after switching one clinic on or off, of the ones that
 * exist now. Every clinic on is stored as none, so a clinic opened later is
 * included too; the last one cannot be switched off, since none would read
 * back as all of them.
 */
export function toggledClinics(clinicIds: readonly string[], allClinicIds: readonly string[], clinicId: string, on: boolean): string[] {
  const now = allClinicIds.filter((id) => offeredAtClinic(clinicIds, id))
  const next = allClinicIds.filter((id) => (id === clinicId ? on : now.includes(id)))
  if (next.length === 0) return [...clinicIds]
  return next.length === allClinicIds.length ? [] : next
}

const folded = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * The clinic somebody named, among an account's: its whole name, or a part of
 * it only one of them has ("la de Norte"). Null when none matches,
 * 'ambiguous' when several do.
 */
export function matchClinicName<T extends { name: string }>(clinics: readonly T[], named: string): T | 'ambiguous' | null {
  const wanted = folded(named)
  if (!wanted) return null
  const exact = clinics.filter((c) => folded(c.name) === wanted)
  if (exact.length) return exact.length === 1 ? exact[0]! : 'ambiguous'
  const partly = clinics.filter((c) => ` ${folded(c.name)} `.includes(` ${wanted} `) || ` ${wanted} `.includes(` ${folded(c.name)} `))
  return partly.length === 1 ? partly[0]! : partly.length ? 'ambiguous' : null
}
