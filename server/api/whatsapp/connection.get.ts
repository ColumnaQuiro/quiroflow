import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { getAccountSecret } from '~/server/utils/accountSecrets'
import { openWhatsAppDisconnection } from '~/server/utils/whatsappDisconnections'

// The WhatsApp connection as Settings › Integraciones and Settings › Mensajes
// show it: whether it is there, and the number itself -- a clinic recognises
// "+34 961 000 000", not a Business Account id, and the ids are no longer put
// on screen at all (canvas 3, 11 Dec 2026).
//
// The number is not stored (the connect callback only keeps its id), so it is
// asked of Meta here with the stored token. Best effort: Meta being slow or
// refusing leaves the number out and says nothing else, because a connection
// that sends perfectly well must not be shown as broken over a read.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const admin = serverSupabaseServiceRole<Database>(event)

  const [{ data: account }, token] = await Promise.all([
    admin.from('accounts').select('whatsapp_phone_number_id, whatsapp_business_account_id, whatsapp_business_app_since').eq('id', teamMember.account_id).maybeSingle(),
    getAccountSecret(admin, teamMember.account_id, 'whatsapp_access_token'),
  ])
  const phoneNumberId = account?.whatsapp_phone_number_id ?? null
  // Cut off at Meta's end: said by Meta or by a refused send, so it is shown
  // even though every id is still stored.
  const lost = await openWhatsAppDisconnection(admin, teamMember.account_id, phoneNumberId)
  const base = {
    hasPhoneNumberId: Boolean(phoneNumberId),
    hasBusinessAccountId: Boolean(account?.whatsapp_business_account_id),
    businessAppSince: account?.whatsapp_business_app_since ?? null,
    hasToken: Boolean(token),
    displayPhoneNumber: null as string | null,
    lost: lost ? { event: lost.event, reason: lost.reason, since: lost.detected_at } : null,
  }
  if (!phoneNumberId || !token) return base

  try {
    const phone = await $fetch<{ display_phone_number?: string }>(`${useRuntimeConfig().metaGraphBaseUrl}/${phoneNumberId}`, {
      query: { fields: 'display_phone_number', access_token: token },
      timeout: 5000,
    })
    return { ...base, displayPhoneNumber: phone.display_phone_number ?? null }
  } catch {
    return base
  }
})
