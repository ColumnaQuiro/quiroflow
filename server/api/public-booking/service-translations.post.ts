import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database, Json } from '~/types/database.types'
import { createAnthropicClient } from '~/server/utils/anthropicClient'
import { aiDraftOverLimit } from '~/server/utils/aiDraft'
import { SERVICE_TRANSLATE_BATCH, translateServiceTexts } from '~/server/utils/serviceTranslate'
import { mergeServiceTranslations, parseServiceTranslations, serviceSource, translationsAreCurrent, type ServiceTranslations } from '~/utils/serviceTranslations'

// The booking page (pages/book/[slug].vue, once it is showing) found a service offered online
// with no current English and French: every type made before translations
// existed, a type made by an importer or the API rather than in Settings,
// one renamed by a PracticeHub sync. This makes them and keeps them, so the
// page is translated without each clinic re-saving every service.
//
// No session: anyone may open a clinic's booking page, so what it can spend
// is bounded rather than trusted. It only ever translates a clinic's own
// online services whose translations are missing or out of date -- once
// made, there is nothing left to ask for -- and the hourly and daily budget
// below covers a model that keeps failing on one of them.
//
// Written with the service role, so the activity log records it as
// "QuiroFlow (automatic)". A translation the clinic wrote by hand is kept
// for as long as the name and description it translates are.

const FEATURE = 'service_translate_booking'
const LIMITS = { perHour: 10, perDay: 40 }

export default defineEventHandler(async (event) => {
  const body = await readBody<{ slug?: unknown }>(event)
  const slug = typeof body?.slug === 'string' ? body.slug : ''
  if (!slug) throw createError({ statusCode: 400, statusMessage: 'slug is required' })

  const apiKey = useRuntimeConfig().anthropicApiKey
  if (!apiKey) return { translations: {} }

  const supabase = serverSupabaseServiceRole<Database>(event)
  const { data: account } = await supabase.from('accounts').select('id').eq('slug', slug).maybeSingle()
  if (!account) throw createError({ statusCode: 404, statusMessage: 'Clinic not found' })

  const { data: types, error } = await supabase
    .from('appointment_types')
    .select('id, name, online_description, online_translations')
    .eq('account_id', account.id)
    .eq('online_booking_enabled', true)
    .is('archived_at', null)
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  const missing = (types ?? [])
    .filter((t) => t.name.trim() && !translationsAreCurrent(parseServiceTranslations(t.online_translations), t.name, t.online_description))
    .slice(0, SERVICE_TRANSLATE_BATCH)
  if (!missing.length) return { translations: {} }

  if (await aiDraftOverLimit(supabase, account.id, FEATURE, LIMITS)) return { translations: {} }

  const client = await createAnthropicClient(apiKey, { feature: FEATURE, accountId: account.id })
  let made: (ServiceTranslations | null)[]
  try {
    made = await translateServiceTexts(
      client,
      missing.map((t) => serviceSource(t.name, t.online_description)),
    )
  } catch (err) {
    console.error('[public-booking/service-translations] model request failed:', (err as Error)?.message ?? err)
    return { translations: {} }
  }

  const translations: Record<string, ServiceTranslations> = {}
  await Promise.all(
    missing.map(async (t, i) => {
      const fresh = made[i]
      if (!fresh) return
      const value = mergeServiceTranslations(fresh, parseServiceTranslations(t.online_translations))
      // Only while the type is still named as it was read: a rename in the
      // meantime is somebody's newer Save, and its own translation follows.
      const { error: writeError } = await supabase
        .from('appointment_types')
        .update({ online_translations: value as unknown as Json })
        .eq('id', t.id)
        .eq('name', t.name)
      if (writeError) console.error('[public-booking/service-translations] could not keep', t.id, writeError.message)
      translations[t.id] = value
    }),
  )
  return { translations }
})
