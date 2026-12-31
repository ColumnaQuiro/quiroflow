// Accounts kept on this browser, so one person with several logins (their
// clinic, a demo, a test account) changes between them without signing out
// and in again. See composables/useSavedLogins.ts for how they are used.
//
// What is kept is each login's Supabase session, the same two tokens the
// session cookie already holds for the one in use. Nothing here is a
// password. A session that passed two-factor stays one that did: the level is
// part of the session, not of the browser.
//
// Opt-in per browser. Nothing is kept until somebody chooses "Add another
// account" there, because a desk computer is shared and a kept login is a way
// in for whoever sits down at it next.

export interface SavedLoginTokens {
  access_token: string
  refresh_token: string
}

export interface SavedLogin {
  userId: string
  email: string
  // The person's name and their account's, for the list. Display only.
  name: string
  clinic: string
  // Their photo's path in team-member-photos, for the pile of photos behind
  // the app's own (mobile/components/AccountPile.vue). Missing on a login kept
  // before 31 Dec 2026 until it is next used; initials stand in.
  photo?: string | null
  // null once it can no longer be used: left unused past SAVED_LOGIN_DAYS, or
  // refused by the server (signed out elsewhere, password changed).
  tokens: SavedLoginTokens | null
  // ISO time it was last the login in use on this browser.
  usedAt: string
}

// A kept login nobody has used for this long asks for the password again
// (and the two-factor code, where the account has one).
export const SAVED_LOGIN_DAYS = 30
export const SAVED_LOGINS_STORAGE_KEY = 'quiroflow-saved-logins'

function isSavedLogin(value: unknown): value is SavedLogin {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (typeof v.userId !== 'string' || !v.userId || typeof v.email !== 'string' || typeof v.usedAt !== 'string') return false
  if (v.tokens === null) return true
  const tokens = v.tokens as Record<string, unknown> | undefined
  return !!tokens && typeof tokens.access_token === 'string' && typeof tokens.refresh_token === 'string'
}

// What storage holds, as a list that can be trusted: anything malformed is
// dropped, and a login past its thirty days keeps its row but loses its
// tokens, so the list still offers it and choosing it asks for the password.
export function parseSavedLogins(raw: string | null, now: Date = new Date()): SavedLogin[] {
  if (!raw) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const cutoff = now.getTime() - SAVED_LOGIN_DAYS * 24 * 60 * 60 * 1000
  const seen = new Set<string>()
  const out: SavedLogin[] = []
  for (const item of parsed) {
    if (!isSavedLogin(item) || seen.has(item.userId)) continue
    seen.add(item.userId)
    const used = Date.parse(item.usedAt)
    const stale = !Number.isFinite(used) || used < cutoff
    out.push({
      userId: item.userId,
      email: item.email,
      name: typeof item.name === 'string' ? item.name : '',
      clinic: typeof item.clinic === 'string' ? item.clinic : '',
      photo: typeof item.photo === 'string' ? item.photo : null,
      tokens: stale ? null : item.tokens,
      usedAt: item.usedAt,
    })
  }
  return out
}

// Adds a login or replaces the one already kept for that person, in place,
// so the list keeps the order accounts were added in.
export function upsertSavedLogin(list: SavedLogin[], login: SavedLogin): SavedLogin[] {
  const at = list.findIndex((l) => l.userId === login.userId)
  if (at === -1) return [...list, login]
  return list.map((l, i) => (i === at ? login : l))
}

export function removeSavedLogin(list: SavedLogin[], userId: string): SavedLogin[] {
  return list.filter((l) => l.userId !== userId)
}

// New tokens for a login already kept, and nothing for one that is not: the
// session in use rotates its tokens about once an hour, and a kept copy of
// the old pair would be refused -- and would end that session -- when used.
export function refreshSavedLoginTokens(list: SavedLogin[], userId: string, tokens: SavedLoginTokens, now: Date = new Date()): SavedLogin[] {
  if (!list.some((l) => l.userId === userId)) return list
  return list.map((l) => (l.userId === userId ? { ...l, tokens, usedAt: now.toISOString() } : l))
}

// What a kept login goes by under its photo: the clinic when it is the same
// person's other login, the person when it is somebody else's.
export function savedLoginLabel(login: Pick<SavedLogin, 'name' | 'clinic' | 'email'>, currentName: string | null | undefined): string {
  const same = login.name.trim().toLowerCase() === (currentName ?? '').trim().toLowerCase()
  return (same ? login.clinic || login.name : login.name || login.clinic) || login.email
}
