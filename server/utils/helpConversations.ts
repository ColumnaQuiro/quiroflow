import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '~/types/database.types'
import type { HelpMessage, HelpPayload } from '~/utils/helpAnswer'
import { isRouteAllowed } from '~/utils/routePermissions'

// What the Help panel keeps (help_conversations, help_assistant_messages,
// the help-screenshots bucket) and who in the clinic can open a screen.
//
// Everything here runs with the service role, so every statement is pinned to
// the caller's own team member or account, which requireTeamMember resolved
// from their session.

export type HelpDb = SupabaseClient<Database>
export interface HelpCaller {
  id: string
  account_id: string
}

const BUCKET = 'help-screenshots'
const KEEP_SCREENSHOTS_DAYS = 90

export async function ownHelpConversation(db: HelpDb, me: HelpCaller, id: string) {
  const { data, error } = await db.from('help_conversations').select('*').eq('id', id).eq('team_member_id', me.id).maybeSingle()
  if (error) throw createError({ statusCode: 400, statusMessage: error.message })
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Conversation not found' })
  return data
}

export async function startHelpConversation(db: HelpDb, me: HelpCaller, title: string) {
  const { data, error } = await db.from('help_conversations').insert({ account_id: me.account_id, team_member_id: me.id, title }).select('*').single()
  if (error || !data) throw createError({ statusCode: 400, statusMessage: error?.message ?? 'Could not start the conversation' })
  return data
}

export async function saveHelpMessage(
  db: HelpDb,
  me: HelpCaller,
  conversationId: string,
  m: { role: 'user' | 'assistant'; body: string; screen?: string | null; payload?: HelpPayload; source?: string | null; imagePath?: string | null },
) {
  const { data, error } = await db
    .from('help_assistant_messages')
    .insert({
      account_id: me.account_id,
      team_member_id: me.id,
      conversation_id: conversationId,
      role: m.role,
      body: m.body,
      screen: m.screen ?? null,
      payload: (m.payload ?? null) as unknown as Json,
      sources: m.source ? [m.source] : [],
      image_path: m.imagePath ?? null,
      offer_human: !!m.payload && m.payload.outcome !== 'answered',
    })
    .select('*')
    .single()
  if (error || !data) throw createError({ statusCode: 400, statusMessage: error?.message ?? 'Could not save the message' })
  await db.from('help_conversations').update({ last_message_at: data.created_at }).eq('id', conversationId)
  return data
}

type MessageRow = Database['public']['Tables']['help_assistant_messages']['Row']
export async function helpMessageOut(db: HelpDb, row: MessageRow): Promise<HelpMessage> {
  return {
    id: row.id,
    from: row.role === 'user' ? 'me' : 'assistant',
    body: row.body,
    at: row.created_at,
    payload: row.payload as unknown as HelpPayload | null,
    source: row.sources?.[0] ?? null,
    imageUrl: await helpImageUrl(db, row.image_path),
    feedback: row.feedback as 'up' | 'down' | null,
  }
}

// -------------------------------------------------------------- screenshots
export interface HelpImage {
  data: string
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp'
  bytes: Buffer
}

/** The image as sent, checked by its first bytes and not by what it says it is. */
export function readHelpImage(base64: string): HelpImage | null {
  const bytes = Buffer.from(base64, 'base64')
  const mediaType =
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg'
    : bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png'
    : bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp'
    : null
  return mediaType ? { data: bytes.toString('base64'), mediaType, bytes } : null
}

export async function keepHelpImage(db: HelpDb, me: HelpCaller, image: HelpImage): Promise<string | null> {
  const path = `${me.account_id}/${me.id}/${crypto.randomUUID()}.${image.mediaType.slice(6).replace('jpeg', 'jpg')}`
  const { error } = await db.storage.from(BUCKET).upload(path, image.bytes, { contentType: image.mediaType })
  if (error) console.error('[help] screenshot not kept:', error.message)
  return error ? null : path
}

export async function helpImageUrl(db: HelpDb, path: string | null): Promise<string | null> {
  if (!path) return null
  const { data } = await db.storage.from(BUCKET).createSignedUrl(path, 3600)
  return data?.signedUrl ?? null
}

export async function readKeptHelpImage(db: HelpDb, path: string): Promise<Buffer | null> {
  const { data } = await db.storage.from(BUCKET).download(path)
  return data ? Buffer.from(await data.arrayBuffer()) : null
}

/** A screenshot may show a patient, so it is not kept: called on each message, for the whole clinic's. */
export async function dropOldHelpImages(db: HelpDb, accountId: string): Promise<void> {
  const before = new Date(Date.now() - KEEP_SCREENSHOTS_DAYS * 86400_000).toISOString()
  for (const table of ['help_assistant_messages', 'support_messages'] as const) {
    const { data } = await db.from(table).select('id, image_path').eq('account_id', accountId).not('image_path', 'is', null).lt('created_at', before).limit(50)
    if (!data?.length) continue
    const { error } = await db.storage.from(BUCKET).remove(data.map((r) => r.image_path!))
    if (error) console.error('[help] old screenshots not deleted:', error.message)
    else await db.from(table).update({ image_path: null }).in('id', data.map((r) => r.id))
  }
}

// ------------------------------------------------------------- who can open it
interface Opener {
  isOwner: boolean
  permissions: Record<string, unknown>
}

/**
 * Whether this person's role opens a screen and, when it does not, who in the
 * clinic can. The same rules as the menu and the page itself
 * (utils/routePermissions.ts), so the panel cannot say one thing and the
 * screen another. `nobody`: the clinic does not have that screen at all.
 */
export async function whoCanOpen(db: HelpDb, me: HelpCaller, path: string): Promise<'me' | 'nobody' | { id: string; name: string }[]> {
  const [{ data: account }, { data: people }] = await Promise.all([
    db.from('accounts').select('product, hidden_modules').eq('id', me.account_id).maybeSingle(),
    db.from('team_members').select('id, full_name, is_owner, user_id, account_roles(permissions)').eq('account_id', me.account_id).is('deleted_at', null).order('is_owner', { ascending: false }).order('full_name'),
  ])
  const opens = (who: Opener) =>
    isRouteAllowed({ ...who, hiddenModules: account?.hidden_modules ?? [], isBlindSpotOnly: account?.product === 'blind_spot' } as unknown as Parameters<typeof isRouteAllowed>[0], path)
  if (!opens({ isOwner: true, permissions: {} })) return 'nobody'
  const can = (people ?? []).filter((p) => opens({ isOwner: p.is_owner, permissions: ((p.account_roles as { permissions?: Record<string, unknown> } | null)?.permissions ?? {}) as Record<string, unknown> }))
  if (can.some((p) => p.id === me.id)) return 'me'
  // Somebody without a login of their own cannot be asked.
  return can.filter((p) => p.user_id).map((p) => ({ id: p.id, name: p.full_name })).slice(0, 5)
}
