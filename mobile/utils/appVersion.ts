// Store version names ("1.30", "1.30.2") compared as numbers, part by part:
// "1.9" is older than "1.10", which a string comparison gets backwards. A
// missing part counts as 0, so "1.30" and "1.30.0" are the same version.

/** True when `current` is an older version than `minimum`. */
export function isAppVersionBelow(current: string, minimum: string): boolean {
  const a = versionParts(current)
  const b = versionParts(minimum)
  // A version that cannot be read is never held back: a gate that misreads
  // a version must not lock anybody out of the app.
  if (!a || !b) return false
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x < y
  }
  return false
}

function versionParts(version: string): number[] | null {
  const parts = version.trim().split('.')
  if (!parts.length || parts.some(p => !/^\d+$/.test(p))) return null
  return parts.map(Number)
}
