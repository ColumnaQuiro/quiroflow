// Who may manage whose app, among two people linked as family. The database
// has the last word (patient_managers_check); these are the same rules, so
// the desk is only offered what it will accept, and is told beforehand what
// linking a child will give the parent.
import type { FamilyRelation } from './familyRelations'
import { patientAge } from './patientAge'

interface Aged {
  id: string
  date_of_birth: string | null
  is_minor?: boolean | null
}

/** in: the relative manages the patient; out: the patient manages the relative. */
export type FamilyAccessDirection = 'in' | 'out'

/** An adult, who may manage somebody. With no date of birth, unless marked a minor. */
export function canManageFamily(p: Aged): boolean {
  return !p.is_minor && (patientAge(p.date_of_birth) ?? 18) >= 18
}

/** Under 16: a parent or guardian may manage them without their own consent. */
export function isGuardianAge(p: Aged): boolean {
  const age = patientAge(p.date_of_birth)
  return age !== null ? age < 16 : Boolean(p.is_minor)
}

/** A parent manages a child; between any others, either way. Only adults manage. */
export function familyAccessDirections(relation: FamilyRelation, self: Aged, related: Aged): FamilyAccessDirection[] {
  const possible: FamilyAccessDirection[] = relation === 'child' ? ['out'] : relation === 'parent' ? ['in'] : ['in', 'out']
  return possible.filter((d) => canManageFamily(d === 'in' ? related : self))
}

/**
 * The guardian access the database will give by itself when this link is
 * saved, or null: an adult's child under 16. `relation` is what `related` is
 * to `self`.
 */
export function automaticGuardian<T extends Aged>(relation: FamilyRelation, self: T, related: T): { parent: T; child: T } | null {
  if (relation !== 'child' && relation !== 'parent') return null
  const [parent, child] = relation === 'child' ? [self, related] : [related, self]
  return isGuardianAge(child) && canManageFamily(parent) ? { parent, child } : null
}
