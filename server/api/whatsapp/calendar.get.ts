import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { loadCalendarTypes } from '~/server/utils/whatsappCalendarScreens'

// Settings › Mensajes › Calendario en WhatsApp: what is set, whether it is
// published for the number connected now, and the visits it could offer --
// decided by the same rule the calendar itself follows.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const service = serverSupabaseServiceRole<Database>(event)
  const accountId = teamMember.account_id
  const [{ data: account, error }, types] = await Promise.all([
    service
      .from('accounts')
      .select(
        'whatsapp_phone_number_id, whatsapp_calendar_enabled, whatsapp_calendar_in_offers, whatsapp_calendar_in_reminder, whatsapp_calendar_in_recall, whatsapp_calendar_type_ids, whatsapp_calendar_window_days, whatsapp_calendar_notice_minutes, whatsapp_calendar_flow_id, whatsapp_calendar_phone_number_id',
      )
      .eq('id', accountId)
      .single(),
    loadCalendarTypes(service, { accountId, typeIds: null }),
  ])
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  return {
    on: Boolean(account.whatsapp_calendar_enabled && account.whatsapp_calendar_flow_id && account.whatsapp_phone_number_id && account.whatsapp_calendar_phone_number_id === account.whatsapp_phone_number_id),
    settings: {
      whatsapp_calendar_in_offers: account.whatsapp_calendar_in_offers,
      whatsapp_calendar_in_reminder: account.whatsapp_calendar_in_reminder,
      whatsapp_calendar_in_recall: account.whatsapp_calendar_in_recall,
      whatsapp_calendar_type_ids: account.whatsapp_calendar_type_ids,
      whatsapp_calendar_window_days: account.whatsapp_calendar_window_days,
      whatsapp_calendar_notice_minutes: account.whatsapp_calendar_notice_minutes,
    },
    types: types.map((type) => ({ id: type.id, name: type.name })),
  }
})
