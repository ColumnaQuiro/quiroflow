import { FirebaseMessaging } from '@capacitor-firebase/messaging'
import { Capacitor } from '@capacitor/core'
import { SAVED_LOGINS_STORAGE_KEY, parseSavedLogins, type SavedLogin, type SavedLoginTokens } from '../../utils/savedLogins'

// Notifications for every login kept on this phone, not only the one in use
// (composables/useSavedLogins.ts). The phone's push token is registered
// under each of them, so a message for a practitioner's other clinic reaches
// them while they are looking at the first; a tap changes login and opens it
// (usePushNotifications.ts), and the server names the clinic on a phone more
// than one login uses (server/utils/pushMessage.ts).
//
// The login in use registers itself when its screens mount. The others are
// registered from here, with their own kept session: once each, again when
// the phone's token changes, and taken off when the login is forgotten.
// Signing out takes off only the login signing out; the others still hear.

// Which logins are registered with which token, so this runs once per login
// rather than on every launch.
const REGISTERED_KEY = 'quiroflow-push-logins'

interface Registered {
  token: string
  users: string[]
}

function readRegistered(): Registered | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(REGISTERED_KEY) ?? 'null')
    return parsed && typeof parsed.token === 'string' && Array.isArray(parsed.users) ? parsed : null
  } catch {
    return null
  }
}

function writeRegistered(value: Registered) {
  try {
    localStorage.setItem(REGISTERED_KEY, JSON.stringify(value))
  } catch {
    // Registered again next time; the server upserts.
  }
}

export function readSavedLogins(): SavedLogin[] {
  try {
    return parseSavedLogins(localStorage.getItem(SAVED_LOGINS_STORAGE_KEY))
  } catch {
    return []
  }
}

// A kept login's new tokens after a refresh made on its behalf. Unlike
// storeSavedLoginTokens this leaves usedAt alone: a login only the
// notifications touch has not been used, and still asks for its password
// after SAVED_LOGIN_DAYS.
function keepTokens(userId: string, tokens: SavedLoginTokens) {
  try {
    const list = readSavedLogins()
    if (!list.some((l) => l.userId === userId)) return
    localStorage.setItem(SAVED_LOGINS_STORAGE_KEY, JSON.stringify(list.map((l) => (l.userId === userId ? { ...l, tokens } : l))))
  } catch {
    // The old pair is refused next time and the login asks for its password.
  }
}

function statusOf(err: unknown): number | undefined {
  const e = err as { statusCode?: number; status?: number; response?: { status?: number } }
  return e?.statusCode ?? e?.status ?? e?.response?.status
}

export async function devicePushToken(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    return (await FirebaseMessaging.getToken()).token || null
  } catch {
    return null
  }
}

export function useSavedLoginPush() {
  const supabase = useSupabaseClient()
  const config = useRuntimeConfig()
  const apiBase = (config.public as { apiBase?: string }).apiBase ?? ''
  const auth = (config.public as { supabase?: { url?: string; key?: string } }).supabase ?? {}

  // Calls the API as a login that is not the one in use. Its kept access
  // token lasts an hour; past that it is refreshed with the kept refresh
  // token, straight against Supabase Auth so the session in use is never
  // touched, and the new pair is kept in its place.
  async function asLogin(login: SavedLogin, path: string, body: Record<string, unknown>): Promise<boolean> {
    if (!login.tokens) return false
    const call = (accessToken: string) => $fetch(`${apiBase}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body })
    try {
      await call(login.tokens.access_token)
      return true
    } catch (err) {
      if (statusOf(err) !== 401 || !auth.url || !auth.key) return false
    }
    try {
      const fresh = await $fetch<SavedLoginTokens>(`${auth.url}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: { apikey: auth.key },
        body: { refresh_token: login.tokens.refresh_token },
      })
      keepTokens(login.userId, { access_token: fresh.access_token, refresh_token: fresh.refresh_token })
      await call(fresh.access_token)
      return true
    } catch {
      // Signed out elsewhere or the password changed: the login asks for its
      // password when chosen, and is registered once it is in use again.
      return false
    }
  }

  async function currentUserId() {
    const { data } = await supabase.auth.getSession()
    return data.session?.user.id ?? null
  }

  // After the login in use registered `token`: the other kept logins too,
  // those not yet registered with it. One at a time, since each may refresh
  // a session.
  async function registerOthers(token: string) {
    const current = await currentUserId()
    const kept = readSavedLogins()
    const before = readRegistered()
    const users = before?.token === token ? [...before.users] : []
    if (current && !users.includes(current)) users.push(current)
    for (const login of kept) {
      if (login.userId === current || users.includes(login.userId)) continue
      if (await asLogin(login, '/api/mobile/register-push-token', { token, platform: Capacitor.getPlatform() })) users.push(login.userId)
    }
    writeRegistered({ token, users: users.filter((u) => u === current || kept.some((k) => k.userId === u)) })
  }

  // A login taken off this phone stops being notified here.
  async function unregister(login: SavedLogin) {
    const token = await devicePushToken()
    if (!token) return
    await asLogin(login, '/api/mobile/unregister-push-token', { token })
    const before = readRegistered()
    if (before) writeRegistered({ token: before.token, users: before.users.filter((u) => u !== login.userId) })
  }

  // The login in use signing out: the next time it is added it registers
  // again with its screens.
  function forgetRegistered(userId: string | null | undefined) {
    const before = readRegistered()
    if (before && userId) writeRegistered({ token: before.token, users: before.users.filter((u) => u !== userId) })
  }

  return { registerOthers, unregister, forgetRegistered, currentUserId }
}
