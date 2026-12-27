import { createPublicKey } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { deleteAccountSecret, getAccountSecret, setAccountSecret } from '~/server/utils/accountSecrets'
import { FLOW_VERSION, calendarFlowJson } from '~/server/utils/whatsappCalendarFlow'
import { createFlowKeyPair } from '~/server/utils/whatsappFlowCrypto'
import { TemplateCreateError, appIdForToken, metaMessage, whatsAppConnection } from '~/server/utils/whatsappTemplateCreate'

// Turning the calendar on: Meta is given the clinic's public key for its
// number, then the screens, and publishes them once it has asked our endpoint
// for a sign of life with that key. All of it from one switch in Settings;
// there is nothing for a clinic to do at Meta.

type Admin = SupabaseClient<Database>
interface ValidationError {
  message?: string
  error?: string
}

function refusal(what: string, detail: string | null): TemplateCreateError {
  return new TemplateCreateError(detail ? `Meta ${what}: ${detail}` : `Meta ${what}.`, 502)
}

async function asked<T>(what: string, call: Promise<T>): Promise<T> {
  try {
    return await call
  } catch (err) {
    throw refusal(what, metaMessage(err))
  }
}

/** Publishes the calendar for the number the clinic has now and switches it on. Throws TemplateCreateError with Meta's own reason. */
export async function publishWhatsAppCalendar(admin: Admin, accountId: string, origin: string): Promise<void> {
  const [{ graph, token, wabaId }, { data: account }] = await Promise.all([
    whatsAppConnection(admin, accountId),
    admin.from('accounts').select('name, whatsapp_phone_number_id, whatsapp_calendar_flow_id, whatsapp_calendar_phone_number_id, whatsapp_calendar_flow_version').eq('id', accountId).single(),
  ])
  const phoneNumberId = account?.whatsapp_phone_number_id
  if (!account || !phoneNumberId) throw new TemplateCreateError('WhatsApp is not connected. Connect it in Settings > Integrations.', 400)
  const headers = { Authorization: `Bearer ${token}` }

  // Kept before it is uploaded: Meta checks the endpoint with it as it publishes.
  let privateKey = await getAccountSecret(admin, accountId, 'whatsapp_flow_private_key')
  if (!privateKey) {
    privateKey = (await createFlowKeyPair()).privateKey
    await setAccountSecret(admin, accountId, 'whatsapp_flow_private_key', privateKey)
  }
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString()
  await asked(
    'refused the key for the calendar',
    $fetch(`${graph}/${phoneNumberId}/whatsapp_business_encryption`, { method: 'POST', headers, body: new URLSearchParams({ business_public_key: publicKey }) }),
  )

  let flowId = account.whatsapp_calendar_flow_id
  const current = flowId && account.whatsapp_calendar_phone_number_id === phoneNumberId && account.whatsapp_calendar_flow_version === FLOW_VERSION
  if (!current) flowId = await createFlow({ graph, headers, token, wabaId, accountId, name: account.name, origin })

  const { error } = await admin
    .from('accounts')
    .update({ whatsapp_calendar_enabled: true, whatsapp_calendar_flow_id: flowId, whatsapp_calendar_phone_number_id: phoneNumberId, whatsapp_calendar_flow_version: FLOW_VERSION })
    .eq('id', accountId)
  if (error) throw new TemplateCreateError(error.message, 500)
}

async function createFlow(opts: { graph: string; headers: Record<string, string>; token: string; wabaId: string; accountId: string; name: string; origin: string }): Promise<string> {
  const { graph, headers } = opts
  const created = await asked(
    'refused the calendar',
    $fetch<{ id: string; validation_errors?: ValidationError[] }>(`${graph}/${opts.wabaId}/flows`, {
      method: 'POST',
      headers,
      body: {
        // Meta wants a name not used before in the account, deleted ones included.
        name: `quiroflow_calendar_v${FLOW_VERSION}_${Date.now()}`,
        categories: ['APPOINTMENT_BOOKING'],
        flow_json: JSON.stringify(calendarFlowJson(opts.name)),
        endpoint_uri: `${opts.origin}/api/whatsapp/flow/${opts.accountId}`,
      },
    }),
  )
  try {
    const problems = (created.validation_errors ?? []).map((e) => e.message ?? e.error).filter(Boolean)
    if (problems.length) throw refusal('refused the screens of the calendar', problems.slice(0, 3).join(' · '))
    const applicationId = await appIdForToken(graph, opts.token)
    await asked('did not connect the calendar', $fetch(`${graph}/${created.id}`, { method: 'POST', headers, body: { application_id: applicationId } }))
    await asked('did not publish the calendar', $fetch(`${graph}/${created.id}/publish`, { method: 'POST', headers }))
    return created.id
  } catch (err) {
    // A draft nobody would ever see or finish.
    await $fetch(`${graph}/${created.id}`, { method: 'DELETE', headers }).catch(() => null)
    throw err
  }
}

/** Off, with what is published left as it is: turning it on again is one tap. */
export async function switchOffWhatsAppCalendar(admin: Admin, accountId: string): Promise<void> {
  const { error } = await admin.from('accounts').update({ whatsapp_calendar_enabled: false }).eq('id', accountId)
  if (error) throw new TemplateCreateError(error.message, 500)
}

/** WhatsApp was disconnected: the calendar published there is no longer the clinic's to open. */
export async function forgetWhatsAppCalendar(admin: Admin, accountId: string): Promise<void> {
  const { error } = await admin
    .from('accounts')
    .update({ whatsapp_calendar_enabled: false, whatsapp_calendar_flow_id: null, whatsapp_calendar_phone_number_id: null, whatsapp_calendar_flow_version: null })
    .eq('id', accountId)
  if (error) console.error(`[whatsapp-calendar] could not switch off for account ${accountId}: ${error.message}`)
  await deleteAccountSecret(admin, accountId, 'whatsapp_flow_private_key')
}
