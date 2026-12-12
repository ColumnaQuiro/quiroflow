// Daily (daily.co) is the video provider behind videoconsulta: one private
// room per online visit, created the first time somebody opens the call, and
// a meeting token per person, so the room cannot be entered by guessing its
// name. Nothing is recorded.
//
// The key is QuiroFlow's own (NUXT_DAILY_API_KEY), not each clinic's: clinics
// never see Daily. Unset means videoconsulta is off -- the endpoints say so
// rather than failing somewhere inside fetch.
//
// Calls are pinned to Frankfurt (geo), so the media of a visit with a
// Spanish clinic never routes through a server outside the EU because of
// where the first person happened to join from.

const DAILY_API = 'https://api.daily.co/v1'

export class VideoUnavailableError extends Error {}

function dailyKey(): string {
  const key = String(useRuntimeConfig().dailyApiKey ?? '').trim()
  if (!key) throw new VideoUnavailableError('Video calls are not set up on this server (NUXT_DAILY_API_KEY).')
  return key
}

export function videoConfigured(): boolean {
  return Boolean(String(useRuntimeConfig().dailyApiKey ?? '').trim())
}

async function daily<T>(path: string, init: { method: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${DAILY_API}${path}`, {
    method: init.method,
    headers: { Authorization: `Bearer ${dailyKey()}`, 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : {}
  if (!res.ok) {
    const info = (data as { info?: string; error?: string }).info ?? (data as { error?: string }).error ?? res.statusText
    throw new Error(`Daily ${init.method} ${path} failed (${res.status}): ${info}`)
  }
  return data as T
}

/**
 * Creates the room, or finds it when it already exists (two people opening
 * the call at the same moment both get here). `exp` is when the room stops
 * letting anybody in, and ends a call still going at that time.
 */
export async function ensureVideoRoom(name: string, exp: Date): Promise<{ name: string; url: string }> {
  try {
    return await daily<{ name: string; url: string }>('/rooms', {
      method: 'POST',
      body: {
        name,
        privacy: 'private',
        properties: {
          exp: Math.floor(exp.getTime() / 1000),
          eject_at_room_exp: true,
          enable_screenshare: true,
          enable_chat: true,
          enable_prejoin_ui: false,
          max_participants: 4,
          lang: 'es',
          geo: 'eu-central-1',
        },
      },
    })
  } catch (err) {
    // "already exists" comes back as a 400: read it rather than failing.
    const existing = await daily<{ name: string; url: string }>(`/rooms/${encodeURIComponent(name)}`, { method: 'GET' }).catch(() => null)
    if (existing?.url) return existing
    throw err
  }
}

/** A token for one person in one room, valid until `exp`. */
export async function videoToken(room: string, opts: { userName: string; isOwner: boolean; exp: Date; lang?: string }): Promise<string> {
  const { token } = await daily<{ token: string }>('/meeting-tokens', {
    method: 'POST',
    body: {
      properties: {
        room_name: room,
        user_name: opts.userName.slice(0, 60),
        is_owner: opts.isOwner,
        exp: Math.floor(opts.exp.getTime() / 1000),
        enable_screenshare: true,
        lang: opts.lang ?? 'es',
      },
    },
  })
  return token
}

/** Ends the call for everybody still in it. Best-effort. */
export async function deleteVideoRoom(name: string): Promise<void> {
  try {
    await daily(`/rooms/${encodeURIComponent(name)}`, { method: 'DELETE' })
  } catch (err) {
    console.warn('[video] room not deleted', name, (err as Error).message)
  }
}
