// The example patient a merge field is filled with when there is no real
// one: the email editor's preview (composables/useMergeSamples.ts) and
// "Send test to me" (server/api/automations/send-test.post.ts), which runs
// against the staff member instead of a patient and so has no appointment,
// invoice, review link or last visit behind it.
//
// A test used to send those as empty strings, and Meta refuses a template
// parameter that is empty -- "(#131008) Required parameter is missing" -- so
// the step failed in the test while working fine for a real patient. A
// clinic read that as their automation being broken (22 Nov 2026).

import { appLinksText } from './appLinks'
import { formatMoney, type MoneyCurrency } from './money'

/**
 * The samples that are amounts, in cents. In euros they read as the fixed
 * strings below; for a US clinic they are written in dollars when asked
 * (mergeFieldSample's currency, useMergeSamples), never at import time,
 * which would freeze whichever currency came first.
 */
const MONEY_SAMPLES: Record<string, number> = { invoice_amount_owed: 4500 }

export const MERGE_FIELD_SAMPLES: Record<string, string> = {
  first_name: 'Lucía',
  last_name: 'García',
  email: 'lucia@ejemplo.com',
  next_appointment: 'jueves 16 de octubre, 10:00',
  appointment_date: 'jueves 16 de octubre',
  appointment_time: '10:00',
  google_review_link: 'https://g.page/r/ejemplo/review',
  satisfaction_link: 'https://app.quiroflow.com/valorar/ejemplo',
  video_link: 'https://app.quiroflow.com/v/ejemplo',
  video_code: 'ejemplo',
  form_link: 'https://app.quiroflow.com/doc/ejemplo',
  waitlist_claim_link: 'https://app.quiroflow.com/w/ejemplo',
  waitlist_slot_datetime: 'viernes 17, 18:30',
  earlier_slot_datetime: 'viernes 17, 18:30',
  earlier_visit_datetime: 'jueves 23, 10:00',
  invoice_number: 'F-2026-0142',
  invoice_amount_owed: '45,00 €',
  invoice_pay_link: 'https://app.quiroflow.com/api/pay/ejemplo',
  deposit_visit_datetime: 'jueves 23 de octubre a las 10:00',
  deposit_due_datetime: 'miércoles 22 de octubre a las 18:00',
  practitioner_first_name: 'Ana',
  appointment_practitioner_first_name: 'Ana',
  last_visit_month: 'julio',
  time_since_last_visit: '4 meses',
  usual_practitioner_name: 'Ana Martín',
  last_practitioner_name: 'Ana Martín',
  app_links: appLinksText(),
  referred_first_name: 'Marta',
  clinic_phone: '+34 600 000 000',
}

// Only the ones that are words in a language rather than names or links.
const ENGLISH: Record<string, string> = {
  next_appointment: 'Thursday 16 October, 10:00',
  appointment_date: 'Thursday 16 October',
  waitlist_slot_datetime: 'Friday 17, 18:30',
  earlier_slot_datetime: 'Friday 17, 18:30',
  earlier_visit_datetime: 'Thursday 23, 10:00',
  invoice_amount_owed: '€45.00',
  deposit_visit_datetime: 'Thursday 23 October at 10:00',
  deposit_due_datetime: 'Wednesday 22 October at 18:00',
  last_visit_month: 'July',
  time_since_last_visit: '4 months',
}

/**
 * The example value of a merge field, in the language the message goes out
 * in. Never empty: a field with no example (a lead's answer to a question)
 * reads as its own key in brackets, which is what a preview shows too.
 */
export function mergeFieldSample(source: string, language?: string | null, currency?: MoneyCurrency): string {
  const amount = currency === 'USD' ? MONEY_SAMPLES[source] : undefined
  if (amount !== undefined) return formatMoney(amount, { currency })
  if ((language ?? 'es').toLowerCase().startsWith('en') && ENGLISH[source]) return ENGLISH[source]
  return MERGE_FIELD_SAMPLES[source] ?? `[${source}]`
}
