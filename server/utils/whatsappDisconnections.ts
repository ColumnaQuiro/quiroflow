import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '~/types/database.types'
import { SEND_REFUSED, accountUpdateMeans, disconnectionReason, numberIsGone, type MetaAccountUpdate } from '~/utils/whatsappDisconnection'
import { getAccountSecret } from './accountSecrets'
import { alertOps } from './opsAlert'
import { sendResendEmail } from './resend'
import { serviceSupabase } from './serviceSupabase'
import { escapeHtml, whatsappDisconnectedEmail } from './whatsappDisconnectionEmail'

// A clinic's WhatsApp number cut off at Meta's end: noticed, kept with Meta's
// reason (whatsapp_disconnections), shown in Settings › Integraciones, and
// told to the clinic's owners and to us.
//
// Noticed two ways, because either alone misses cases: Meta's account_update
// webhook, which carries the reason, and a send refused because the number is
// no longer ours, which needs no webhook to have arrived.
//
// Told by lead-sequence-cron, not here, once it has lasted GRACE_MINUTES:
// setting WhatsApp Business up on a new phone disconnects the number and Meta
// normally reconnects it by itself within minutes.
type Service = SupabaseClient<Database>

export const GRACE_MINUTES = 10

interface Lost {
  phoneNumberId: string
  event: string
  reason?: string | null
  initiatedBy?: string | null
  detail?: unknown
  at?: Date
}

/** The account's open disconnection, if its number is the one that was lost. */
export async function openWhatsAppDisconnection(service: Service, accountId: string, phoneNumberId: string | null) {
  if (!phoneNumberId) return null
  const { data } = await service
    .from('whatsapp_disconnections')
    .select('id, event, reason, detected_at')
    .eq('account_id', accountId)
    .eq('phone_number_id', phoneNumberId)
    .is('resolved_at', null)
    .maybeSingle()
  return data ?? null
}

async function recordLost(service: Service, accountId: string, lost: Lost) {
  const said = {
    event: lost.event,
    reason: lost.reason ?? null,
    initiated_by: lost.initiatedBy ?? null,
    detail: (lost.detail ?? {}) as Json,
  }
  const open = await openWhatsAppDisconnection(service, accountId, lost.phoneNumberId)
  if (open) {
    // Known already. Meta's own account of it replaces a refused send's, never
    // the other way round, and a reason is not replaced by the lack of one.
    if (lost.event === SEND_REFUSED || (open.reason && !said.reason)) return
    const { error } = await service.from('whatsapp_disconnections').update(said).eq('id', open.id)
    if (error) console.error('[whatsapp-disconnection] could not update', error.message)
    return
  }
  // An open row about a number the clinic no longer has would hold the slot.
  await resolveWhatsAppDisconnection(service, accountId)
  const { error } = await service
    .from('whatsapp_disconnections')
    .insert({ account_id: accountId, phone_number_id: lost.phoneNumberId, detected_at: (lost.at ?? new Date()).toISOString(), ...said })
  // 23505: two refused sends at once, and the other one wrote it.
  if (error && error.code !== '23505') console.error('[whatsapp-disconnection] could not record', error.message)
}

/** Connected again, or disconnected on purpose: nothing left to put right. */
export async function resolveWhatsAppDisconnection(service: Service, accountId: string) {
  const { error } = await service.from('whatsapp_disconnections').update({ resolved_at: new Date().toISOString() }).eq('account_id', accountId).is('resolved_at', null)
  if (error) console.error('[whatsapp-disconnection] could not resolve', error.message)
}

/** Whether Meta says outright that this token can no longer reach the number. Unreachable is not a no. */
async function metaRefusesNumber(phoneNumberId: string, token: string | null): Promise<boolean> {
  if (!token) return true
  try {
    await $fetch(`${useRuntimeConfig().metaGraphBaseUrl}/${phoneNumberId}`, { query: { fields: 'id', access_token: token }, timeout: 5000 })
    return false
  } catch (err) {
    // 10: the number is there, but not for this app any more -- which is what
    // losing a partner's access reads as.
    return numberIsGone(err) || (err as { data?: { error?: { code?: number } } })?.data?.error?.code === 10
  }
}

/** One account_update for one clinic, already proven to come from Meta. `sentAt`: entry.time, in seconds. */
export async function applyAccountUpdate(
  service: Service,
  account: { id: string; whatsapp_phone_number_id: string | null },
  update: MetaAccountUpdate | undefined,
  sentAt?: number,
) {
  const means = accountUpdateMeans(update)
  const phoneNumberId = account.whatsapp_phone_number_id
  if (!means || !phoneNumberId) return
  if (means === 'restored') return resolveWhatsAppDisconnection(service, account.id)

  // Meta retries a delivery for days. One about the connection before this
  // one must not mark the new connection as lost.
  const at = sentAt ? new Date(sentAt * 1000) : new Date()
  const { data: secret } = await service.from('account_secrets').select('updated_at').eq('account_id', account.id).eq('name', 'whatsapp_access_token').maybeSingle()
  if (secret?.updated_at && at < new Date(secret.updated_at)) return
  // Nor may one that was overtaken by its own reconnection.
  const { data: last } = await service.from('whatsapp_disconnections').select('resolved_at').eq('account_id', account.id).not('resolved_at', 'is', null).order('resolved_at', { ascending: false }).limit(1).maybeSingle()
  if (last?.resolved_at && at < new Date(last.resolved_at)) return

  if (means === 'check' && !(await metaRefusesNumber(phoneNumberId, await getAccountSecret(service, account.id, 'whatsapp_access_token')))) return

  await recordLost(service, account.id, {
    phoneNumberId,
    event: update!.event!,
    reason: update!.disconnection_info?.reason,
    initiatedBy: update!.disconnection_info?.initiated_by,
    detail: update,
    at,
  })
}

/**
 * Called with whatever a send to Meta threw. Records the disconnection when
 * the refusal is about the number; any other error is left alone. Never
 * throws: the send has already failed on its own terms.
 */
export async function noteRefusedWhatsAppSend(phoneNumberId: string | null, err: unknown): Promise<void> {
  if (!phoneNumberId || !numberIsGone(err)) return
  try {
    const service = serviceSupabase()
    if (!service) return
    const { data: account } = await service.from('accounts').select('id').eq('whatsapp_phone_number_id', phoneNumberId).maybeSingle()
    if (!account) return
    await recordLost(service, account.id, { phoneNumberId, event: SEND_REFUSED, detail: (err as { data?: { error?: unknown } }).data?.error })
  } catch (e) {
    console.error('[whatsapp-disconnection] could not note a refused send', (e as Error)?.message ?? e)
  }
}

async function ownersOf(service: Service, accountId: string) {
  const { data } = await service
    .from('team_members')
    .select('full_name, user_id, language_preference')
    .eq('account_id', accountId)
    .eq('is_owner', true)
    .is('deleted_at', null)
  const owners = await Promise.all(
    (data ?? [])
      .filter((m) => m.user_id)
      .map(async (m) => {
        const { data: auth } = await service.auth.admin.getUserById(m.user_id!)
        return { name: m.full_name ?? null, email: auth?.user?.email ?? null, language: m.language_preference === 'en' ? ('en' as const) : ('es' as const) }
      }),
  )
  return owners.filter((o): o is typeof o & { email: string } => Boolean(o.email))
}

/** Tells the owners and us about every disconnection that has outlasted the grace, once each. */
export async function notifyWhatsAppDisconnections(service: Service, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - GRACE_MINUTES * 60_000).toISOString()
  const { data: due, error } = await service
    .from('whatsapp_disconnections')
    .select('id, account_id, phone_number_id, event, reason, initiated_by, detected_at, accounts(name, whatsapp_phone_number_id)')
    .is('resolved_at', null)
    .is('notified_at', null)
    .lte('detected_at', cutoff)
    .limit(50)
  if (error) throw error

  // No email provider (a local or CI run): still decided and recorded.
  const canEmail = Boolean(useRuntimeConfig().resendApiKey)
  let told = 0
  for (const row of due ?? []) {
    if (row.accounts?.whatsapp_phone_number_id !== row.phone_number_id) {
      await resolveWhatsAppDisconnection(service, row.account_id)
      continue
    }
    // Claimed first, so two ticks at once do not both write to the clinic.
    const { data: claimed } = await service.from('whatsapp_disconnections').update({ notified_at: now.toISOString() }).eq('id', row.id).is('notified_at', null).select('id')
    if (!claimed?.length) continue
    told++
    if (!canEmail) continue

    const clinicName = row.accounts?.name ?? 'tu clínica'
    const owners = await ownersOf(service, row.account_id)
    const results = await Promise.allSettled(
      owners.map((o) =>
        sendResendEmail({
          to: o.email,
          accountId: row.account_id,
          ...whatsappDisconnectedEmail({ language: o.language, ownerName: o.name, clinicName, event: row.event, reason: row.reason }),
        }),
      ),
    )
    const reached = results.filter((r) => r.status === 'fulfilled').length
    await alertOps(`whatsapp-disconnected:${row.id}`, `WhatsApp desconectado: ${clinicName}`, [
      `El WhatsApp de <strong>${escapeHtml(clinicName)}</strong> se ha desconectado en Meta (${escapeHtml(row.detected_at)}).`,
      `Motivo: ${disconnectionReason(row.event, row.reason).es} <br>Meta: ${escapeHtml([row.event, row.reason, row.initiated_by].filter(Boolean).join(' · '))}`,
      reached ? `Se ha avisado por email a la clínica (${reached}).` : 'No se ha podido avisar a la clínica por email: hay que llamarla.',
    ])
    // Every email refused: the next tick tries the clinic again (alertOps
    // keeps us from hearing about it each time).
    if (owners.length && !reached) await service.from('whatsapp_disconnections').update({ notified_at: null }).eq('id', row.id)
  }
  return told
}
