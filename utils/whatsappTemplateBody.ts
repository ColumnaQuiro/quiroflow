// What goes in each {{n}} of an appointment confirmation or reminder, and
// which template carries the same message in another language.
//
// Meta numbers a template's blanks and stores nothing about what they mean.
// QuiroFlow used to fill them in one fixed order -- name, date, time, type,
// practitioner -- which is only right for a template written in that order. A
// clinic's own "your appointment with {{2}} is reserved for {{3}} at {{4}}h"
// read "your appointment with 3 December 2026 is reserved for 10:30 at
// Adjustment h" on every patient's phone. So a clinic can now say, per
// template, what each blank carries (TemplateSendValues.body); a template
// nobody has said anything about is filled in the old order, exactly as before.
//
// A patient's language is picked among the variants Meta keeps under ONE
// template name (resolveTemplateVariant). A clinic that made its English and
// Spanish versions as two templates with two names had no way to say they are
// the same message, so every patient got the one language chosen in Settings.
// TemplateSendValues.translations is that link.
//
// A plain module (no Nuxt auto-imports): read by the senders, the Settings
// page and the unit tests.

import type { Bilingual } from './whatsappTemplateDraft'
import { slotOrder } from './whatsappTemplateSlots'

/** What an appointment message can put in a blank. */
export type AppointmentBodyField = 'first_name' | 'last_name' | 'date' | 'weekday_date' | 'time' | 'appointment_type' | 'practitioner' | 'clinic_name' | 'clinic_address' | 'clinic_phone' | 'video_link'

export const APPOINTMENT_BODY_FIELDS: { key: AppointmentBodyField; label: Bilingual }[] = [
  { key: 'first_name', label: { en: 'First name', es: 'Nombre' } },
  { key: 'last_name', label: { en: 'Last name', es: 'Apellidos' } },
  { key: 'date', label: { en: 'Date', es: 'Fecha' } },
  { key: 'weekday_date', label: { en: 'Day and date', es: 'Día y fecha' } },
  { key: 'time', label: { en: 'Time', es: 'Hora' } },
  { key: 'appointment_type', label: { en: 'Appointment type', es: 'Tipo de cita' } },
  { key: 'practitioner', label: { en: 'Practitioner', es: 'Profesional' } },
  { key: 'clinic_name', label: { en: 'Clinic name', es: 'Nombre de la clínica' } },
  { key: 'clinic_address', label: { en: 'Clinic address', es: 'Dirección de la clínica' } },
  { key: 'clinic_phone', label: { en: 'Clinic phone', es: 'Teléfono de la clínica' } },
  // An online visit's /v/<code>; at the clinic, empty, so the first name.
  { key: 'video_link', label: { en: 'Video call link', es: 'Enlace de la videoconsulta' } },
]

/** The order every appointment template was filled in before a clinic could say otherwise. */
export const DEFAULT_APPOINTMENT_BODY: AppointmentBodyField[] = ['first_name', 'date', 'time', 'appointment_type', 'practitioner']

const FIELD_KEYS = new Set<string>(APPOINTMENT_BODY_FIELDS.map((f) => f.key))
export const isAppointmentBodyField = (value: unknown): value is AppointmentBodyField => typeof value === 'string' && FIELD_KEYS.has(value)

/** How many blanks the body has: {{1}}..{{n}}, each counted once however often it appears. */
export function bodySlotCount(bodyText: string | null | undefined): number {
  const slots = new Set<string>()
  for (const m of (bodyText ?? '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)) slots.add(m[1]!)
  return slots.size
}

/** What blank n (from 0) carries: the clinic's choice when it made one, otherwise the old fixed order. */
export function appointmentBodyField(index: number, chosen: readonly (string | null | undefined)[] | null | undefined): AppointmentBodyField {
  const pick = chosen?.[index]
  if (isAppointmentBodyField(pick)) return pick
  return DEFAULT_APPOINTMENT_BODY[index] ?? 'first_name'
}

/**
 * The values for the body's blanks, in order. A blank whose value is empty
 * (no practitioner on the appointment, no clinic phone) gets the first name:
 * Meta refuses the whole send (131008) when any parameter is an empty string.
 */
export function appointmentBodyVariables(
  bodyText: string | null | undefined,
  values: Partial<Record<AppointmentBodyField, string | null | undefined>>,
  chosen?: readonly (string | null | undefined)[] | null,
  slots?: readonly number[] | null,
): string[] {
  return slotOrder(bodySlotCount(bodyText), slots).map((slot) => values[appointmentBodyField(slot - 1, chosen)]?.trim() || values.first_name?.trim() || '')
}

/** The message with its blanks filled, as the patient reads it. */
export function fillBody(bodyText: string, variables: readonly string[]): string {
  return bodyText.replace(/\{\{\s*(\d+)\s*\}\}/g, (m, n) => variables[Number(n) - 1] ?? m)
}

/** Whether a template language serves a patient's: exact, or the same base ('en' for 'en_US'). */
export function languageServes(templateLanguage: string, patientLanguage: string): boolean {
  if (!templateLanguage || !patientLanguage) return false
  return templateLanguage === patientLanguage || templateLanguage.split('_')[0] === patientLanguage.split('_')[0]
}

/** The linked template for this patient's language, exact before base language; null when none is linked for it. */
export function translationFor(
  translations: readonly { name: string; language: string }[] | null | undefined,
  patientLanguage: string | null | undefined,
): { name: string; language: string } | null {
  if (!patientLanguage || !translations?.length) return null
  return translations.find((t) => t.language === patientLanguage) ?? translations.find((t) => languageServes(t.language, patientLanguage)) ?? null
}
