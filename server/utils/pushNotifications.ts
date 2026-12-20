import { createSign } from 'node:crypto'
import type { serverSupabaseServiceRole } from '#supabase/server'
import type { Database } from '~/types/database.types'
import { inboxRecipients } from '~/utils/inboxRecipients'
import type { BusinessHours } from '~/utils/businessHours'
import { wantingPush } from './staffPush'
import { isUnregisteredPushToken } from './pushTokenFailure'
import { familyPushReach, familyPushTitle, guardianLinkStands } from '~/utils/familyPush'
import { contentFreeNotification, initialOf, pushMessageFor, pushSends, sharedPushTokens, type PushAccountLine, type PushNotificationContent, type PushSender } from './pushMessage'

// A read filtered by `.in(...)` carries its whole list in the URL, and past a
// few kilobytes PostgREST's gateway answers 414 (Sentry JAVASCRIPT-NUXT-41,
// 15 Dec 2026, on device_push_tokens). supabase-js returns that as
// `{ data: null, error }`, so a push to that many people read no tokens and
// quietly reached none of them. Read long lists in slices instead.
// FCM tokens are ~160 characters, so they go in smaller slices than uuids.
const IN_SLICE_UUIDS = 150
const IN_SLICE_TOKENS = 30

async function readIn<T>(
  values: string[],
  size: number,
  read: (slice: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  what: string,
): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < values.length; i += size) {
    const { data, error } = await read(values.slice(i, i + size))
    if (error) console.error(`[push] could not read ${what}`, error.message)
    out.push(...(data ?? []))
  }
  return out
}

// Push notification for a new inbound message (WhatsApp or in-app), to
// every team member who can see the Inbox -- the owner (bypasses all
// permission checks, see has_permission()) plus anyone whose role has
// inbox_access. Shared by server/api/whatsapp/webhook.post.ts and
// server/api/patient-messages/send.post.ts rather than duplicated, since
// "who should be notified about a new Inbox message" is one policy
// regardless of which channel it arrived on.
export async function notifyInboxTeamMembers(
  supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>,
  accountId: string,
  senderName: string,
  preview: string,
  data: Record<string, string> = {},
) {
  const { data: members } = await supabase
    .from('team_members')
    .select('id, user_id, is_owner, business_hours, account_roles(permissions)')
    .eq('account_id', accountId)
    .not('user_id', 'is', null)
  if (!members) return

  // Assigned conversations notify their owner alone (utils/inboxRecipients).
  let assignedTo: string | null = null
  if (data.key) {
    const { data: assignment } = await supabase
      .from('inbox_assignments')
      .select('team_member_id')
      .eq('account_id', accountId)
      .eq('conversation_key', data.key)
      .maybeSingle()
    assignedTo = assignment?.team_member_id ?? null
  }
  const userIds = inboxRecipients(
    members.map((m) => ({
      id: m.id,
      user_id: m.user_id,
      is_owner: m.is_owner,
      inbox_access: (m.account_roles as { permissions: Record<string, unknown> } | null)?.permissions?.inbox_access === true,
    })),
    assignedTo,
  )

  // Each person's own Avisos: Inbox pushes off, or quiet outside their hours
  // (staffPush.ts). Read against the account's first clinic's hours and zone.
  const { data: clinic } = await supabase.from('clinics').select('timezone, business_hours').eq('account_id', accountId).is('archived_at', null).order('name').limit(1).maybeSingle()
  const wanted = new Set(
    await wantingPush(
      supabase,
      members.filter((m) => m.user_id && userIds.includes(m.user_id)).map((m) => ({ id: m.id, user_id: m.user_id, business_hours: m.business_hours as BusinessHours | null })),
      'inbox',
      clinic as { timezone: string | null; business_hours: BusinessHours | null } | null,
    ),
  )

  const recipients = userIds.filter((u) => wanted.has(u))
  if (recipients.length === 0) return
  const sender = await inboxSender(supabase, accountId, data.key)
  await sendPushToUsers(supabase, recipients, { title: senderName, body: preview, data, sender })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The face on an Inbox notification: the patient or lead the conversation is
// with, by its key (a patient's id, or lead:<id>). Nothing for a conversation
// with nobody on record (an unknown number, the web chat): the notification
// then keeps the app's own icon rather than a letter that names no one.
async function inboxSender(
  supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>,
  accountId: string,
  key: string | undefined,
): Promise<PushSender | null> {
  if (!key) return null
  try {
    if (UUID.test(key)) {
      const { data: patient } = await supabase
        .from('patients')
        .select('first_name, photo_storage_path')
        .eq('id', key)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!patient) return null
      const photoUrl = patient.photo_storage_path ? supabase.storage.from('patient-photos').getPublicUrl(patient.photo_storage_path).data.publicUrl : null
      const initial = initialOf(patient.first_name)
      return initial ? { initial, photoUrl } : null
    }
    const leadId = key.startsWith('lead:') ? key.slice(5) : null
    if (leadId && UUID.test(leadId)) {
      const { data: lead } = await supabase.from('leads').select('full_name').eq('id', leadId).eq('account_id', accountId).maybeSingle()
      const initial = initialOf(lead?.full_name)
      return initial ? { initial } : null
    }
  } catch (err) {
    // The push goes without a face rather than not at all.
    console.error('[push] could not read who the message is from', err)
  }
  return null
}

// What a shared phone shows of each login's account: its name, and a clinic
// logo (Settings > Clinic, the one the invoices carry) -- the first of its
// clinics by name that has one. Only read for logins on a device another
// login uses too.
async function accountLines(
  supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>,
  userIds: string[],
): Promise<Map<string, PushAccountLine>> {
  const lines = new Map<string, PushAccountLine>()
  if (userIds.length === 0) return lines
  try {
    const members = await readIn(userIds, IN_SLICE_UUIDS, (ids) => supabase.from('team_members').select('user_id, account_id, accounts(name)').in('user_id', ids), 'account names')
    const accountIds = [...new Set(members.map((m) => m.account_id))]
    const { data: clinics } = accountIds.length
      ? await supabase.from('clinics').select('account_id, logo_storage_path').in('account_id', accountIds).is('archived_at', null).order('name')
      : { data: [] }
    const logoByAccount = new Map<string, string>()
    for (const c of clinics ?? []) {
      if (!logoByAccount.has(c.account_id) && c.logo_storage_path) {
        logoByAccount.set(c.account_id, supabase.storage.from('clinic-logos').getPublicUrl(c.logo_storage_path).data.publicUrl)
      }
    }
    for (const m of members) {
      const name = (m.accounts as { name: string } | null)?.name
      if (!m.user_id || !name || lines.has(m.user_id)) continue
      lines.set(m.user_id, { name, logoUrl: logoByAccount.get(m.account_id) ?? null })
    }
  } catch (err) {
    // The notification goes without the account line.
    console.error('[push] could not read the accounts of a shared device', err)
  }
  return lines
}

// The logins among these that belong to a clinic in the United States
// (accounts.region = 'us'), as staff or as a patient. Their pushes carry no
// patient data (contentFreeNotification). A failed read counts everyone as
// US: a push that says less is better than one that says too much.
async function usLogins(
  supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>,
  userIds: string[],
): Promise<Set<string>> {
  const { data: accounts, error } = await supabase.from('accounts').select('id').eq('region', 'us')
  if (error) {
    console.error('[push] could not read which accounts are in the US', error.message)
    return new Set(userIds)
  }
  const ids = (accounts ?? []).map((a) => a.id)
  if (ids.length === 0) return new Set()
  const staff = await readIn(userIds, IN_SLICE_UUIDS, (slice) => supabase.from('team_members').select('user_id').in('user_id', slice).in('account_id', ids), 'US staff')
  const patients = await readIn(userIds, IN_SLICE_UUIDS, (slice) => supabase.from('patients').select('user_id').in('user_id', slice).in('account_id', ids), 'US patients')
  return new Set([...staff, ...patients].map((r) => r.user_id as string))
}

// FCM v1 needs an OAuth access token minted from the Firebase service
// account key, not a static server key (Google retired the legacy server-key
// API). No dependency added for this -- just RS256-signing a JWT assertion
// with Node's built-in crypto and exchanging it at Google's token endpoint,
// the same flow any Google client library does under the hood.
interface ServiceAccount {
  client_email: string
  private_key: string
  project_id: string
}

let cachedToken: { value: string; expiresAt: number } | null = null

function base64url(input: Buffer | string) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function getAccessToken(account: ServiceAccount): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value

  const now = Math.floor(Date.now() / 1000)
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  )
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${payload}`)
  signer.end()
  const signature = base64url(signer.sign(account.private_key))
  const assertion = `${header}.${payload}.${signature}`

  const res = await $fetch<{ access_token: string; expires_in: number }>('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  })
  cachedToken = { value: res.access_token, expiresAt: Date.now() + res.expires_in * 1000 }
  return res.access_token
}

/**
 * Pushes a notification to every device registered for the given users.
 * No-ops quietly if FCM isn't configured (fcmServiceAccountJson unset) --
 * same "optional, skip cleanly" convention as WhatsApp delivery tracking.
 */
export interface PushSendResult {
  /** Devices we tried. 0 means nobody had the app installed. */
  attempted: number
  delivered: number
}

export async function sendPushToUsers(
  supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>,
  userIds: string[],
  notification: PushNotificationContent,
): Promise<PushSendResult> {
  if (userIds.length === 0) return { attempted: 0, delivered: 0 }

  const config = useRuntimeConfig()
  const raw = config.fcmServiceAccountJson
  if (!raw) {
    console.error('[push] fcmServiceAccountJson is not configured -- skipping push send')
    return { attempted: 0, delivered: 0 }
  }

  // Nitro's env-to-runtimeConfig override auto-parses any env var value
  // that looks like JSON (starts with "{"/"[") into a real object/array,
  // regardless of the runtimeConfig default's declared type -- our default
  // is '' (a string), but that doesn't stop it. So `raw` arrives here
  // already parsed, not as a JSON string. Calling JSON.parse() on an
  // object unconditionally coerces it to the string "[object Object]"
  // first (JSON.parse always stringifies non-string input), which is
  // exactly the confusing "not valid JSON" failure this produced.
  let account: ServiceAccount
  if (typeof raw === 'string') {
    try {
      account = JSON.parse(raw)
    } catch (err) {
      console.error('[push] fcmServiceAccountJson is not valid JSON', err)
      return { attempted: 0, delivered: 0 }
    }
  } else {
    account = raw as unknown as ServiceAccount
  }

  const tokens = await readIn([...new Set(userIds)], IN_SLICE_UUIDS, (ids) => supabase.from('device_push_tokens').select('user_id, fcm_token').in('user_id', ids), 'device tokens')
  if (tokens.length === 0) return { attempted: 0, delivered: 0 }

  // Which of these devices other logins use as well, and what each login's
  // account is called there (server/utils/pushMessage.ts).
  const sameDevices = await readIn([...new Set(tokens.map((t) => t.fcm_token))], IN_SLICE_TOKENS, (slice) => supabase.from('device_push_tokens').select('user_id, fcm_token').in('fcm_token', slice), 'shared devices')
  const shared = sharedPushTokens(sameDevices)
  const lines = await accountLines(supabase, [...new Set(tokens.filter((t) => shared.has(t.fcm_token)).map((t) => t.user_id))])
  const sends = pushSends(tokens, shared, lines)
  const us = await usLogins(supabase, [...new Set(tokens.map((t) => t.user_id))])

  let accessToken: string
  try {
    accessToken = await getAccessToken(account)
  } catch (err) {
    // Was previously unguarded -- a bad service account key/network hiccup
    // here threw past this function's "best-effort" contract straight into
    // whatever caller triggered it (a WhatsApp webhook, a message send),
    // with nothing logged to explain why push silently never worked.
    console.error('[push] failed to obtain an FCM access token', err)
    return { attempted: 0, delivered: 0 }
  }

  const results = await Promise.all(
    sends.map((t) =>
      $fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: {
          message: t.userIds.some((u) => us.has(u)) ? pushMessageFor({ ...t, account: null }, contentFreeNotification(notification)) : pushMessageFor(t, notification),
        },
      })
        .then(() => ({ ok: true as const, token: t.fcm_token }))
        // One token failing shouldn't block the others.
        .catch((err) => ({ ok: false as const, token: t.fcm_token, error: err?.data ?? err?.message ?? err })),
    ),
  )
  // A token FCM calls UNREGISTERED (app uninstalled, notifications turned
  // off) never works again: delete it rather than retry it on every push.
  // The app registers a fresh one when it is next opened. Best-effort.
  const gone = results.filter((r) => !r.ok && isUnregisteredPushToken(r.error)).map((r) => r.token)
  if (gone.length > 0) {
    for (let i = 0; i < gone.length; i += IN_SLICE_TOKENS) {
      const { error } = await supabase.from('device_push_tokens').delete().in('fcm_token', gone.slice(i, i + IN_SLICE_TOKENS))
      if (error) console.error('[push] could not remove unregistered device tokens', error.message)
    }
  }
  // Anything else is unexpected and stays visible.
  const failed = results.filter((r) => !r.ok && !gone.includes(r.token)).map((r) => ({ ok: false, error: (r as { error?: unknown }).error }))
  // console.error's default inspect depth (2) was hiding the actual FCM
  // rejection reason inside the nested error body -- e.g. a stale token
  // reports as {error:{error:{code,message,status}}}, three levels deep --
  // logging as "[Object]" with no way to tell why a send failed. Stringify
  // explicitly so the real reason survives into the log.
  if (failed.length > 0) console.error(`[push] send failed for ${failed.length} of ${sends.length} device(s)`, JSON.stringify(failed, null, 2))
  return { attempted: sends.length, delivered: results.filter((r) => r.ok).length }
}

/**
 * Pushes to patients of one account -- the clinic-to-patient direction,
 * which until now had no sender at all (the only push in the app went the
 * other way, to staff, via notifyInboxTeamMembers).
 *
 * Pass patientIds to target specific people, or null for everyone. Either
 * way the same two suppressions apply, because they are the patient's
 * decision and not the caller's to skip:
 *
 *   do_not_contact      -- already gates WhatsApp and email in
 *                          appointmentNotifications.ts; a patient who has
 *                          asked not to be contacted means by any channel,
 *                          and a new channel does not get to reset that.
 *   app_push_opted_out  -- the same request made about push specifically.
 *
 * Only patients who have actually signed in (user_id set) can be reached,
 * and only from devices they registered, so the reachable set is always a
 * subset of the clinic's patient list -- `attempted: 0` normally means
 * nobody has the app, not that something failed.
 */
export async function sendPushToPatients(
  supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>,
  accountId: string,
  patientIds: string[] | null,
  notification: { title: string; body: string; data?: Record<string, string> },
): Promise<PushSendResult & { recipients: number }> {
  const reachable = () =>
    supabase
      .from('patients')
      .select('id, user_id')
      .eq('account_id', accountId)
      .not('user_id', 'is', null)
      .eq('do_not_contact', false)
      .eq('app_push_opted_out', false)
  if (patientIds !== null && patientIds.length === 0) return { attempted: 0, delivered: 0, recipients: 0 }
  const recipients =
    patientIds === null
      ? ((await reachable()).data ?? [])
      : await readIn(patientIds, IN_SLICE_UUIDS, (ids) => reachable().in('id', ids), 'patients to push to')
  const userIds = [...new Set(recipients.map((r) => r.user_id as string))]
  const result = await sendPushToUsers(supabase, userIds, notification)
  // Family accounts: the people who manage these patients in the app hear
  // about their visits too (and, on a full link, the clinic's replies and
  // exercises), titled with whose it is, and a tap switches to that person.
  // Never broadcasts or announcements.
  if (patientIds !== null) {
    const family = await pushToFamilyManagers(supabase, accountId, patientIds, notification)
    result.attempted += family.attempted
    result.delivered += family.delivered
  }
  // Reports > Communications: one row per patient it went to. A broadcast
  // (patientIds null) is recorded once, in patient_push_broadcasts, by its
  // caller. Best-effort: the push has already gone either way.
  const sentTo = patientIds !== null ? recipients.map((r) => r.id as string) : []
  if (sentTo.length) {
    const { error } = await supabase.from('patient_push_log').insert(
      sentTo.map((patientId) => ({
        account_id: accountId,
        patient_id: patientId,
        kind: notification.data?.type ?? null,
        title: notification.title,
        body: notification.body,
        delivered_count: sentTo.length === 1 ? result.delivered : null,
      })) as never,
    )
    if (error) console.error('[push] could not log the send', error.message)
  }
  return { ...result, recipients: userIds.length }
}

async function pushToFamilyManagers(
  supabase: ReturnType<typeof serverSupabaseServiceRole<Database>>,
  accountId: string,
  patientIds: string[],
  notification: { title: string; body: string; data?: Record<string, string> },
): Promise<PushSendResult> {
  const reach = familyPushReach(notification.data?.type)
  if (!reach || patientIds.length === 0) return { attempted: 0, delivered: 0 }
  const links = await readIn(patientIds, IN_SLICE_UUIDS, (ids) => supabase.from('patient_managers').select('patient_id, manager_patient_id, basis, access').eq('account_id', accountId).in('patient_id', ids), 'family links')
  const usable = links.filter((l) => reach === 'any' || l.access === 'full')
  if (usable.length === 0) return { attempted: 0, delivered: 0 }
  const ids = [...new Set(usable.flatMap((l) => [l.patient_id, l.manager_patient_id]))]
  const people = await readIn(ids, IN_SLICE_UUIDS, (slice) => supabase.from('patients').select('id, first_name, user_id, date_of_birth, is_minor, do_not_contact, app_push_opted_out, anonymized_at').in('id', slice), 'family members')
  const byId = new Map(people.map((p) => [p.id, p]))
  const total: PushSendResult = { attempted: 0, delivered: 0 }
  for (const link of usable) {
    const patient = byId.get(link.patient_id)
    const manager = byId.get(link.manager_patient_id)
    if (!patient || !manager?.user_id || patient.anonymized_at || manager.anonymized_at) continue
    if (manager.do_not_contact || manager.app_push_opted_out) continue
    if (link.basis === 'guardian' && !guardianLinkStands(patient.date_of_birth, patient.is_minor)) continue
    const sent = await sendPushToUsers(supabase, [manager.user_id], {
      title: familyPushTitle(patient.first_name ?? '', notification.title),
      body: notification.body,
      data: { ...(notification.data ?? {}), forPatientId: patient.id },
    })
    total.attempted += sent.attempted
    total.delivered += sent.delivered
  }
  return total
}
