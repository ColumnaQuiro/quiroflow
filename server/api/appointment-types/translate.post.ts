import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { createAnthropicClient } from '~/server/utils/anthropicClient'
import { aiDraftOverLimit } from '~/server/utils/aiDraft'
import { requireSettingsPermission } from '~/server/utils/requirePermission'
import { translateServiceTexts } from '~/server/utils/serviceTranslate'
import { SERVICE_DESCRIPTION_MAX, SERVICE_NAME_MAX, serviceSource } from '~/utils/serviceTranslations'

// Settings > Appointment types > a type > Online booking: its name and
// description in English and French, for the booking page in those
// languages (utils/serviceTranslations.ts). Asked on Save when they are
// missing or were made from an older name, and by "Traducir con IA".
//
// Nothing is written here, as with the Docs translator: the words land in
// the editor, and the person's own Save -- under the appointment_types
// policy -- is what keeps them, corrected or not.

const FEATURE = 'service_translate'
// A Save is one request; a clinic setting up its services might save each a
// few times in an hour.
const LIMITS = { perHour: 60, perDay: 300 }

export default defineEventHandler(async (event) => {
  // The appointment type page's own gate (utils/routePermissions.ts).
  const { teamMember } = await requireSettingsPermission(event, 'clinic_config')

  const body = await readBody<{ name?: unknown; description?: unknown }>(event)
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const description = typeof body?.description === 'string' ? body.description : ''
  if (!name) throw createError({ statusCode: 400, statusMessage: 'name is required' })
  if (name.length > SERVICE_NAME_MAX || description.length > SERVICE_DESCRIPTION_MAX) throw createError({ statusCode: 400, statusMessage: 'Too long to translate' })

  const apiKey = useRuntimeConfig().anthropicApiKey
  // Not configured is a normal state (local, CI): the editor saves without.
  if (!apiKey) return { available: false as const }

  const service = serverSupabaseServiceRole<Database>(event)
  if (await aiDraftOverLimit(service, teamMember.account_id, FEATURE, LIMITS)) return { available: true as const, translation: null }

  const client = await createAnthropicClient(apiKey, { feature: FEATURE, accountId: teamMember.account_id })
  try {
    const [translation] = await translateServiceTexts(client, [serviceSource(name, description)])
    return { available: true as const, translation: translation ?? null }
  } catch (err) {
    // The type still saves; its translation is made next time.
    console.error('[appointment-types/translate] model request failed:', (err as Error)?.message ?? err)
    return { available: true as const, translation: null }
  }
})
