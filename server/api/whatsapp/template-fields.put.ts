import { serverSupabaseServiceRole } from '#supabase/server'
import { saveTemplateSendValues, templateSendValues } from '~/server/utils/whatsappTemplateFill'
import { isAppointmentBodyField } from '~/utils/whatsappTemplateBody'
import type { TemplateSendValues } from '~/utils/whatsappTemplateDraft'

// Settings > WhatsApp, under the appointment confirmation and reminder: what
// each {{n}} of a template carries, and which templates of another name are
// the same message in another language (utils/whatsappTemplateBody.ts says
// why both exist). Kept beside the template in whatsapp_template_send_values,
// with whatever the creator kept there for its heading and buttons left as it
// was.
//
// `body` or `translations` left out keeps what is stored; an empty list
// clears it.
const NAME = /^[a-z0-9_]+$/
const MAX_SLOTS = 20
const MAX_TRANSLATIONS = 10

interface Body {
  name?: unknown
  language?: unknown
  body?: unknown
  translations?: unknown
}

const isLanguage = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z]{2,3}(_[a-zA-Z]{2,4})?$/.test(value)

export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const input = (await readBody<Body>(event)) ?? {}

  if (typeof input.name !== 'string' || !NAME.test(input.name) || !isLanguage(input.language)) {
    throw createError({ statusCode: 400, statusMessage: 'Which template: its name and language.' })
  }
  const name = input.name
  const language = input.language

  let body: (string | null)[] | undefined
  if (input.body !== undefined) {
    if (!Array.isArray(input.body) || input.body.length > MAX_SLOTS || !input.body.every((f) => f === null || isAppointmentBodyField(f))) {
      throw createError({ statusCode: 400, statusMessage: 'Each blank takes one of the listed fields.' })
    }
    body = input.body as (string | null)[]
  }

  let translations: { name: string; language: string }[] | undefined
  if (input.translations !== undefined) {
    if (!Array.isArray(input.translations) || input.translations.length > MAX_TRANSLATIONS) {
      throw createError({ statusCode: 400, statusMessage: 'At most ten other languages.' })
    }
    translations = []
    for (const t of input.translations as { name?: unknown; language?: unknown }[]) {
      if (typeof t?.name !== 'string' || !NAME.test(t.name) || !isLanguage(t.language)) {
        throw createError({ statusCode: 400, statusMessage: 'Each other language is a template name and its language.' })
      }
      // Itself, or a language already given, would never be picked.
      if ((t.name === name && t.language === language) || translations.some((x) => x.language === t.language)) continue
      translations.push({ name: t.name, language: t.language })
    }
  }

  const admin = serverSupabaseServiceRole(event)
  const stored = await templateSendValues(admin, teamMember.account_id, name, language)
  const next: TemplateSendValues = { ...(stored ?? {}) }
  if (body !== undefined) {
    // Trailing blanks left unset say nothing: they are the old order anyway.
    while (body.length && body[body.length - 1] === null) body.pop()
    if (body.length) next.body = body
    else delete next.body
  }
  if (translations !== undefined) {
    if (translations.length) next.translations = translations
    else delete next.translations
  }
  await saveTemplateSendValues(admin, teamMember.account_id, name, language, Object.keys(next).length ? next : null)
  return { ok: true, sendValues: Object.keys(next).length ? next : null }
})
