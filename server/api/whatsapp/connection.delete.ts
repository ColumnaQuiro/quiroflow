import { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { deleteAccountSecret, getAccountSecret } from '~/server/utils/accountSecrets'
import { forgetWhatsAppCalendar } from '~/server/utils/whatsappCalendarSetup'

// Disconnects WhatsApp: ⋯ › Desconectar on its row in Settings ›
// Integraciones. There was no way to do it before short of emptying the
// manual fields, which left the token behind.
//
// The ids are what route an inbound message to this clinic and what every
// send goes out from, so clearing them is what actually stops both; the token
// goes with them. The app secret stays: it belongs to the clinic's own Meta
// app, which "Configurar a mano" may point at again. Conversations already in
// the Bandeja stay -- they happened.
//
// The Business Account is also unsubscribed from this app, best effort, as
// Instagram's disconnect does with its Page. A token Meta no longer accepts is
// a common reason to disconnect, so a refusal there does not stop it.
export default defineEventHandler(async (event) => {
  const { teamMember } = await requireSettingsPermission(event, 'communication_config')
  const admin = serverSupabaseServiceRole<Database>(event)

  const [{ data: account }, token] = await Promise.all([
    admin.from('accounts').select('whatsapp_business_account_id').eq('id', teamMember.account_id).maybeSingle(),
    getAccountSecret(admin, teamMember.account_id, 'whatsapp_access_token'),
  ])
  if (account?.whatsapp_business_account_id && token) {
    try {
      await $fetch(`${useRuntimeConfig().metaGraphBaseUrl}/${account.whatsapp_business_account_id}/subscribed_apps`, {
        method: 'DELETE',
        query: { access_token: token },
        timeout: 5000,
      })
    } catch (err: any) {
      console.warn(`[whatsapp/connection] could not unsubscribe WABA ${account.whatsapp_business_account_id}:`, err?.data?.error?.message ?? err?.message)
    }
  }

  const { error } = await admin
    .from('accounts')
    .update({ whatsapp_phone_number_id: null, whatsapp_business_account_id: null, whatsapp_business_app_since: null })
    .eq('id', teamMember.account_id)
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  await deleteAccountSecret(admin, teamMember.account_id, 'whatsapp_access_token')
  await forgetWhatsAppCalendar(admin, teamMember.account_id)
  await resolveWhatsAppDisconnection(admin, teamMember.account_id)
  return { ok: true }
})
