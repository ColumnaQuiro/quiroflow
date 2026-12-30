// A cell somebody else typed (a lead's name from a form, a patient's surname)
// that starts with = + - or @ is run as a formula by Excel and Sheets when the
// CSV is opened. An apostrophe in front makes it text. Figures and phone
// numbers start with those signs too and are left as they are.
const PLAIN_NUMBER = /^[+-]?[\d\s.,()/-]+%?$/

export function csvSafe<T>(value: T): T | string {
  if (typeof value !== 'string' || !/^[=+\-@\t\r]/.test(value)) return value
  return PLAIN_NUMBER.test(value) ? value : `'${value}`
}

/** Every cell of every row, for Papa.unparse. */
export function csvSafeRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, csvSafe(v)])))
}
