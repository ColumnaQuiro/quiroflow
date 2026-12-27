import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { publishWhatsAppCalendar, switchOffWhatsAppCalendar } from '~/server/utils/whatsappCalendarSetup'
import { TemplateCreateError } from '~/server/utils/whatsappTemplateCreate'

// Settings › Mensajes › Calendario en WhatsApp › Activado. On publishes it at
// Meta when it is not there yet, which takes a few seconds and can be refused;
// the refusal comes back in Meta's words.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const { enabled } = (await readBody<{ enabled?: unknown }>(event)) ?? {}
  if (typeof enabled !== 'boolean') throw createError({ statusCode: 400, statusMessage: 'enabled is required' })
  const admin = serverSupabaseServiceRole<Database>(event)
  try {
    if (enabled) await publishWhatsAppCalendar(admin, teamMember.account_id, getRequestURL(event).origin)
    else await switchOffWhatsAppCalendar(admin, teamMember.account_id)
  } catch (err) {
    if (err instanceof TemplateCreateError) throw createError({ statusCode: err.statusCode, statusMessage: err.message })
    throw err
  }
  return { ok: true }
})
