// A person's name and initials from a database row (patients, leads, anyone
// with first_name / last_name). 35 components wrote their own
// `patientName` / `fullName` / `nameOf` for this and 39 their own initials,
// in four ways: some left a trailing space when there was no surname, some
// printed "undefined", some took the second word of a compound first name.
//
// For the camelCase people of the patient app (useFamily), personName and
// personInitials do the same.

type NamedRow = { first_name?: string | null; last_name?: string | null } | null | undefined

/** "Ana García", "Ana" without a surname, "" for nobody. */
export function fullNameOf(row: NamedRow): string {
  return [row?.first_name?.trim(), row?.last_name?.trim()].filter(Boolean).join(' ')
}

/**
 * Up to two capital letters: the first of the first name and of the surname
 * ("Ana García" -> "AG"), or of the first two words of a full name given as
 * one string ("Ana María" -> "AM"). "" for nobody.
 */
export function nameInitials(who: NamedRow | string): string {
  const words = typeof who === 'string'
    ? who.trim().split(/\s+/)
    : [who?.first_name?.trim().split(/\s+/)[0], who?.last_name?.trim()]
  return words
    .filter((w): w is string => !!w)
    .slice(0, 2)
    .map((w) => w[0]!.toLocaleUpperCase('es-ES'))
    .join('')
}
