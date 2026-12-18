import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { throttlePublic } from '~/server/utils/publicRateLimit'

// What a clinic's SMS terms and privacy pages (pages/sms/[slug]/terms.vue and
// privacy.vue) say about who sends the texts and how to reach them: the
// clinic's name, its legal name, and its first location's contact details.
//
// Those two pages are what US toll-free verification asks for -- a terms URL
// and a privacy policy URL for the business the texts come from -- and a
// clinic's own website often has neither. So QuiroFlow publishes them, one
// pair per clinic, linked from the consent box on the booking page.
//
// US accounts only (accounts.region): texts are a US feature, and a European
// clinic's patients are not asked for this consent.
export default defineEventHandler(async (event) => {
  await throttlePublic(event, { scope: 'sms-program', limit: 60, windowSeconds: 600 })
  const slug = String(getQuery(event).slug ?? '')
  if (!slug) throw createError({ statusCode: 400, statusMessage: 'slug is required' })
  const supabase = serverSupabaseServiceRole<Database>(event)
  const { data: account } = await supabase.from('accounts').select('id, name, region').eq('slug', slug).maybeSingle()
  if (!account || account.region !== 'us') throw createError({ statusCode: 404, statusMessage: 'Clinic not found' })

  const { data: clinic } = await supabase
    .from('clinics')
    .select('name, legal_name, phone, email, address')
    .eq('account_id', account.id)
    .is('archived_at', null)
    .order('online_booking_enabled', { ascending: false })
    .order('name')
    .limit(1)
    .maybeSingle()

  return {
    name: account.name,
    legalName: clinic?.legal_name?.trim() || account.name,
    phone: clinic?.phone ?? null,
    email: clinic?.email ?? null,
    address: clinic?.address ?? null,
  }
})
