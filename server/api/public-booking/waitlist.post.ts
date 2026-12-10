import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { throttlePublic } from '~/server/utils/publicRateLimit'

// A full class's waitlist, joined from the public booking page.
//
// The page used to call join_public_class_waitlist itself, with the public
// key. Each call can create a patient, and nothing limited how often one
// address made them. It goes through here now, under the same brake as a
// booking, and the function is no longer executable by anon or signed-in
// users, so the brake cannot be stepped around.
type WaitlistArgs = Database['public']['Functions']['join_public_class_waitlist']['Args']

export default defineEventHandler(async (event) => {
  await throttlePublic(event, { scope: 'class-waitlist', limit: 10, windowSeconds: 600 })

  const body = (await readBody<WaitlistArgs>(event)) ?? ({} as WaitlistArgs)
  if (!body?.p_slug || !body?.p_session_id) {
    throw createError({ statusCode: 400, statusMessage: 'p_slug and p_session_id are required' })
  }

  const service = serverSupabaseServiceRole<Database>(event)
  const { data, error } = await service.rpc('join_public_class_waitlist', {
    p_slug: body.p_slug,
    p_session_id: body.p_session_id,
    p_first_name: body.p_first_name,
    p_last_name: body.p_last_name,
    p_email: body.p_email,
    p_phone: body.p_phone,
    p_country_code: body.p_country_code,
  })
  if (error) {
    // The function's refusals are English sentences the page translates
    // (WAITLIST_REFUSALS in pages/book/[slug].vue).
    throw createError({ statusCode: 400, message: error.message, data: { message: error.message } })
  }
  return data as unknown as { position: number }
})
