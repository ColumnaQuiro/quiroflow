/**
 * The bono session a visit took, with what that bono has left. The session
 * names its bono, not its id, so the count is only given when exactly one of
 * the patient's bonos has that name; a used-up bono is not among them.
 */
export function visitSessionTaken(
  coverage: { packageName: string } | null,
  bonos: { package_name: string; sessions_used: number; sessions_total: number }[],
): { packageName: string; left: { remaining: number; total: number } | null } | null {
  if (!coverage) return null
  const named = bonos.filter((b) => b.package_name === coverage.packageName)
  const one = named.length === 1 ? named[0]! : null
  return { packageName: coverage.packageName, left: one ? { remaining: one.sessions_total - one.sessions_used, total: one.sessions_total } : null }
}
