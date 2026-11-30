import type Anthropic from '@anthropic-ai/sdk'
import { cleanServiceTranslations, SERVICE_TRANSLATE_SCHEMA, SERVICE_TRANSLATE_SYSTEM_PROMPT, serviceTranslateUserMessage, type ServiceText, type ServiceTranslations } from '~/utils/serviceTranslations'

// The appointment types' names and descriptions in English and French for
// the booking page (utils/serviceTranslations.ts). One model call for a
// batch of them.
//
// Haiku, unlike the "… with AI" builders' Opus (aiDraft.ts): a service name
// and a paragraph is a translation any model gets right, it runs while
// somebody waits on Save, and the booking page may ask for a whole clinic's
// at once. At Haiku 5.5's prices a clinic's every service costs a fraction
// of a cent, once.
export const SERVICE_TRANSLATE_MODEL = 'claude-haiku-5-5'
// Somebody may be waiting on a Save, so it gives up rather than retrying
// (the SDK would start a timed-out request again from the beginning); a
// service left untranslated shows in Spanish, as it did before any of this,
// and is translated next time.
const TIMEOUT_MS = 20_000
// What one call is given. The editor sends one; the booking page a clinic's
// services, which are rarely more than a dozen.
export const SERVICE_TRANSLATE_BATCH = 20

export async function translateServiceTexts(client: Anthropic, services: ServiceText[]): Promise<(ServiceTranslations | null)[]> {
  if (!services.length) return []
  const message = await client.beta.messages.create(
    {
      model: SERVICE_TRANSLATE_MODEL,
      // Two languages of a name and up to 1000 characters each, per service.
      max_tokens: Math.min(16000, 1200 * services.length + 400),
      // Haiku 5.5 thinks by default; a translation needs none, and thinking
      // would only spend the tokens above. Accepted at its default effort.
      thinking: { type: 'disabled' },
      output_config: { format: { type: 'json_schema', schema: SERVICE_TRANSLATE_SCHEMA as Record<string, unknown> } },
      system: SERVICE_TRANSLATE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: serviceTranslateUserMessage(services) }],
    },
    { timeout: TIMEOUT_MS, maxRetries: 0 },
  )
  // Haiku 5.5 has no server-side fallback: a refusal is simply no
  // translation, and the page keeps the clinic's own words.
  if (message.stop_reason !== 'end_turn') return services.map(() => null)
  const text = message.content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('')
  let value: unknown = null
  try {
    value = JSON.parse(text)
  } catch {
    // Structured output rules this out; nothing usable is null below.
  }
  return cleanServiceTranslations(value, services)
}
