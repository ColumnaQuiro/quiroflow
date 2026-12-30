import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'

// A lead's Instagram profile photo, copied into our own storage so the Inbox
// can show a face beside the conversation.
//
// Copied, not linked: the address Meta gives stops working after a few days.
// Best-effort throughout -- a message must never be lost, or an error shown,
// over a picture.

const BUCKET = 'patient-photos'
const DAY_MS = 24 * 60 * 60 * 1000
/** People change their photo now and then; it is read again this long after, when they next write. */
const REFRESH_DAYS = 30
/** After a failure (a token without the permission, Meta down) it is tried again the next day. */
const RETRY_DAYS = 1
const MAX_BYTES = 5 * 1024 * 1024
/** The largest the Inbox draws one is 44 px, at up to three pixels each. */
const EDGE_PX = 256

/** Where a lead's photo lives. Also what says a path is ours to delete. */
export const leadPhotoFolder = (accountId: string, leadId: string) => `${accountId}/leads/${leadId}/`

export function photoIsDue(checkedAt: string | null, now = Date.now()): boolean {
  return !checkedAt || now - Date.parse(checkedAt) >= REFRESH_DAYS * DAY_MS
}

/**
 * Whether the address is one Meta serves pictures from. It comes out of an
 * API answer and this server fetches it, so it is not followed anywhere else.
 * The Graph host itself is allowed for the tests' stub.
 */
export function isMetaPhotoUrl(raw: string, graphBase: string): boolean {
  try {
    const url = new URL(raw)
    if (url.origin === new URL(graphBase).origin) return true
    return url.protocol === 'https:' && /\.(cdninstagram\.com|fbcdn\.net|fbsbx\.com)$/.test(url.hostname)
  } catch {
    return false
  }
}

async function downloadPhoto(url: string, graphBase: string): Promise<Buffer> {
  if (!isMetaPhotoUrl(url, graphBase)) throw new Error('the photo is not on a Meta host')
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5_000) })
  if (!res.ok) throw new Error(`the photo answered ${res.status}`)
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('the photo is too large')
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length > MAX_BYTES) throw new Error('the photo is too large')
  // Re-encoded, so what is stored is certainly an image, and a small one.
  const { default: sharp } = await import('sharp')
  return await sharp(bytes).rotate().resize(EDGE_PX, EDGE_PX, { fit: 'cover' }).jpeg({ quality: 82 }).toBuffer()
}

/** Reads the lead's photo from Instagram when it is due, and keeps a copy. Never throws. */
export async function refreshInstagramPhoto(
  supabase: SupabaseClient<Database>,
  accountId: string,
  leadId: string,
  igsid: string,
  accessToken: string | null,
): Promise<void> {
  if (!accessToken) return
  try {
    const { data: lead } = await supabase.from('leads').select('photo_storage_path, photo_checked_at').eq('id', leadId).eq('account_id', accountId).maybeSingle()
    if (!lead || !photoIsDue(lead.photo_checked_at)) return

    const save = async (values: { photo_storage_path?: string | null; photo_checked_at: string }) => {
      const { error } = await supabase.from('leads').update(values).eq('id', leadId).eq('account_id', accountId)
      if (error) throw new Error(error.message)
    }

    try {
      const graphBase: string = useRuntimeConfig().metaGraphBaseUrl
      const profile = await $fetch<{ profile_pic?: string }>(`${graphBase}/${igsid}`, {
        query: { fields: 'profile_pic', access_token: accessToken },
        timeout: 5_000,
      })
      let path: string | null = null
      if (profile.profile_pic) {
        const image = await downloadPhoto(profile.profile_pic, graphBase)
        // A new name each time, so a browser never shows the old one from its cache.
        path = `${leadPhotoFolder(accountId, leadId)}${Date.now()}.jpg`
        const { error } = await supabase.storage.from(BUCKET).upload(path, image, { contentType: 'image/jpeg', cacheControl: '31536000' })
        if (error) throw new Error(error.message)
      }
      // With no photo on their profile any more, ours goes too.
      await save({ photo_storage_path: path, photo_checked_at: new Date().toISOString() })
      if (lead.photo_storage_path) await supabase.storage.from(BUCKET).remove([lead.photo_storage_path])
    } catch (err: any) {
      console.error('[instagram] could not copy the sender photo:', err?.data?.error?.message ?? err?.message ?? err)
      // Dated so that it falls due again tomorrow, not on every message.
      await save({ photo_checked_at: new Date(Date.now() - (REFRESH_DAYS - RETRY_DAYS) * DAY_MS).toISOString() })
    }
  } catch (err: any) {
    console.error('[instagram] could not update the sender photo:', err?.message ?? err)
  }
}
