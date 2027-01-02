import { ANSWER_PREFIX } from './automationFields'

// "Enviar una prueba": whose details the test goes out with. The message
// always reaches the person who asked for it; these are only the words that
// fill its gaps.

export type TestSendWho = 'example' | 'real' | 'manual'

/** The longest value a hand-written field keeps: more than any name or date needs. */
export const TEST_VALUE_MAX = 200

const capital = (s: string) => (s ? s[0]!.toLocaleUpperCase('es') + s.slice(1) : s)

/** Next Monday's date, from the calendar day it is now where `now` was made. Never today. */
export function nextMonday(now: Date): Date {
  const day = now.getDay()
  const ahead = ((1 - day + 7) % 7) || 7
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, 12)
}

/** The example patient: Lucía, with a visit next Monday at 10:30. */
export function exampleTestValues(now: Date, language = 'es'): Record<string, string> {
  const en = language.toLowerCase().startsWith('en')
  const date = nextMonday(now).toLocaleDateString(en ? 'en-GB' : 'es-ES', { weekday: 'long', day: 'numeric', month: 'long' })
  return {
    first_name: 'Lucía',
    last_name: 'García',
    appointment_date: date,
    appointment_time: '10:30',
    next_appointment: `${date}, 10:30`,
    practitioner_first_name: 'Marta',
    appointment_practitioner_first_name: 'Marta',
  }
}

/** Filled in by the clinic's own record or made when the message goes out: nothing to type. */
const NOT_TYPED = new Set(['text', 'doc', 'phone', 'email', 'clinic_name', 'clinic_phone', 'clinic_address', 'app_links', 'video_code'])

/** The merge fields these messages use that a person could type by hand, in the order they appear. */
export function testFieldsUsed(steps: { action_type: string; config: Record<string, any> }[]): string[] {
  const found: string[] = []
  const add = (key: unknown) => {
    if (typeof key !== 'string' || !key || found.includes(key)) return
    if (NOT_TYPED.has(key) || key.endsWith('_link')) return
    found.push(key)
  }
  for (const s of steps) {
    // The fallback email goes out only when the WhatsApp cannot: not in a test.
    const { fallback_email: _fallback, ...config } = s.config ?? {}
    if (Array.isArray(config.variables)) for (const v of config.variables) add(v?.source)
    for (const m of JSON.stringify(config).matchAll(/\{\{(\w+)\}\}/g)) if (!/^\d+$/.test(m[1]!)) add(m[1])
  }
  return found
}

/** What the browser sent, as a message can carry it: known keys, one line, not endless. */
export function cleanTestValues(input: unknown, known: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  if (!input || typeof input !== 'object') return out
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    if (typeof raw !== 'string' || !(known.includes(key) || key.startsWith(ANSWER_PREFIX))) continue
    const value = raw.replace(/\s+/g, ' ').trim().slice(0, TEST_VALUE_MAX)
    if (value) out[key] = value
  }
  return out
}

/** The same words as a field's first value in the dialog: «Lunes 22 de diciembre». */
export const asTyped = (value: string) => capital(value)
