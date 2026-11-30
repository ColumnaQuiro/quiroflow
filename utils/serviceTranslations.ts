import type { BookingLanguage } from '~/utils/bookingLanguage'

// An appointment type's name and description in the booking page's other
// languages (appointment_types.online_translations,
// 20261130170902_appointment_type_translations.sql). Shared by the booking
// page that shows them, the type editor that lets a clinic correct them, and
// the server routes that have the AI write them (server/utils/
// serviceTranslate.ts).
//
// Spanish is the clinic's own text and is never stored here: the page's
// fallback everywhere, as for the rest of its words.

export type TranslatedLanguage = Exclude<BookingLanguage, 'es'>
export const TRANSLATED_LANGUAGES: readonly TranslatedLanguage[] = ['en', 'fr']

export interface ServiceText {
  name: string
  description: string | null
}

export interface ServiceTranslations {
  /** The name and description these were made from. */
  from: ServiceText
  en?: ServiceText
  fr?: ServiceText
}

// The same limits as the columns they translate: appointment_types.name has
// none in the database, so this is the editor's; online_description is 1000.
export const SERVICE_NAME_MAX = 120
export const SERVICE_DESCRIPTION_MAX = 1000

const clean = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

/** A name and description as they are compared: trimmed, an empty description is none. */
export function serviceSource(name: string | null | undefined, description: string | null | undefined): ServiceText {
  return { name: (name ?? '').trim(), description: (description ?? '').trim() || null }
}

export function sameServiceText(a: ServiceText | null | undefined, b: ServiceText | null | undefined): boolean {
  if (!a || !b) return false
  const x = serviceSource(a.name, a.description)
  const y = serviceSource(b.name, b.description)
  return x.name === y.name && x.description === y.description
}

function parseText(value: unknown): ServiceText | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  const name = clean(v.name, SERVICE_NAME_MAX)
  if (!name) return undefined
  return { name, description: clean(v.description, SERVICE_DESCRIPTION_MAX) || null }
}

/** The stored column, or null when it is missing or not the expected shape. */
export function parseServiceTranslations(value: unknown): ServiceTranslations | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  const from = v.from && typeof v.from === 'object' ? serviceSource((v.from as ServiceText).name, (v.from as ServiceText).description) : null
  if (!from?.name) return null
  const out: ServiceTranslations = { from }
  for (const lang of TRANSLATED_LANGUAGES) {
    const text = parseText(v[lang])
    if (text) out[lang] = text
  }
  return out
}

/**
 * Whether translations still describe the type as it is named now, in every
 * language. A renamed type's are of the old name, and the page shows the
 * Spanish rather than them until new ones are made.
 */
export function translationsAreCurrent(translations: ServiceTranslations | null | undefined, name: string, description: string | null | undefined): boolean {
  if (!translations) return false
  if (!sameServiceText(translations.from, serviceSource(name, description))) return false
  return TRANSLATED_LANGUAGES.every((lang) => !!translations[lang]?.name)
}

/**
 * What the booking page shows for a type in a language: the translation
 * when there is a current one, the clinic's own words otherwise. A
 * description the translation lacks is the clinic's too, rather than none.
 */
export function serviceTextIn(
  lang: BookingLanguage,
  type: { name: string; online_description?: string | null },
  translations: ServiceTranslations | null | undefined,
): ServiceText {
  const own = { name: type.name, description: type.online_description ?? null }
  if (lang === 'es' || !translations || !sameServiceText(translations.from, serviceSource(type.name, type.online_description))) return own
  const text = translations[lang]
  if (!text?.name) return own
  return { name: text.name, description: own.description ? (text.description ?? own.description) : null }
}

/**
 * New translations, keeping any language already stored for the same name
 * and description: one the clinic corrected by hand, while the French beside
 * it was missing, stays as they wrote it. Made from a different name, the
 * stored ones are of the old name and are all replaced.
 */
export function mergeServiceTranslations(made: ServiceTranslations, existing: ServiceTranslations | null | undefined): ServiceTranslations {
  if (!existing || !sameServiceText(existing.from, made.from)) return made
  const out: ServiceTranslations = { from: made.from }
  for (const lang of TRANSLATED_LANGUAGES) {
    const text = existing[lang]?.name ? existing[lang] : made[lang]
    if (text) out[lang] = text
  }
  return out
}

// --- what the model is asked -------------------------------------------------

const TEXT_SCHEMA = {
  type: 'object',
  properties: { name: { type: 'string' }, description: { type: 'string' } },
  // Split rather than written as a two-string array, which the i18n
  // extractor (scripts/i18n-extract.mjs) reads as an English/Spanish pair.
  required: 'name description'.split(' '),
  additionalProperties: false,
}

export const SERVICE_TRANSLATE_SCHEMA = {
  type: 'object',
  properties: {
    services: {
      type: 'array',
      items: {
        type: 'object',
        properties: { en: TEXT_SCHEMA, fr: TEXT_SCHEMA },
        required: ['en', 'fr'],
        additionalProperties: false,
      },
    },
  },
  required: ['services'],
  additionalProperties: false,
}

export const SERVICE_TRANSLATE_SYSTEM_PROMPT = `You translate the services a health clinic in Spain (chiropractic, physiotherapy, osteopathy and similar) offers on its online booking page, so that patients reading the page in English or French understand what they are booking.

Each service has a name and, sometimes, a description, usually written in Spanish. For each one, write the name and the description in British English ("en") and in French ("fr").

- Write a name the way a clinic in that language would name the same visit: short and natural, not word for word ("Primera visita" is "First visit" and "Première visite").
- Keep proper names, brand names, technique names that are not translated in practice, numbers, prices and durations exactly as they are.
- Translate the description faithfully, keeping its line breaks. Add nothing and leave nothing out.
- If a service has no description, return an empty string for it.
- If the text is already in the target language, return it unchanged.
- Return exactly one entry per service, in the same order.`

export function serviceTranslateUserMessage(services: ServiceText[]): string {
  return JSON.stringify({ services: services.map((s) => ({ name: s.name, description: s.description ?? '' })) })
}

/**
 * The model's answer as translations of the services it was given, in the
 * same order; null for any it did not answer usably. A description is kept
 * only where the service has one.
 */
export function cleanServiceTranslations(value: unknown, services: ServiceText[]): (ServiceTranslations | null)[] {
  const answered = value && typeof value === 'object' && Array.isArray((value as { services?: unknown }).services) ? (value as { services: unknown[] }).services : []
  return services.map((source, i) => {
    const entry = answered[i]
    if (!entry || typeof entry !== 'object') return null
    const out: ServiceTranslations = { from: serviceSource(source.name, source.description) }
    for (const lang of TRANSLATED_LANGUAGES) {
      const text = parseText((entry as Record<string, unknown>)[lang])
      if (!text) return null
      out[lang] = { name: text.name, description: out.from.description ? text.description : null }
    }
    return out
  })
}
