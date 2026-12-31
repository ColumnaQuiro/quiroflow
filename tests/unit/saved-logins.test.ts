import { describe, expect, it } from 'vitest'
import {
  SAVED_LOGIN_DAYS,
  parseSavedLogins,
  refreshSavedLoginTokens,
  removeSavedLogin,
  savedLoginLabel,
  upsertSavedLogin,
  type SavedLogin,
} from '../../utils/savedLogins'

// The accounts kept on a browser to change between (utils/savedLogins.ts).

const NOW = new Date('2026-12-13T10:00:00.000Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString()

function login(over: Partial<SavedLogin> = {}): SavedLogin {
  return {
    userId: 'user-a',
    email: 'a@example.com',
    name: 'Ana Ejemplo',
    clinic: 'Clínica Uno',
    tokens: { access_token: 'access-a', refresh_token: 'refresh-a' },
    usedAt: daysAgo(1),
    ...over,
  }
}

describe('parseSavedLogins', () => {
  it('returns nothing for empty, broken or non-list storage', () => {
    expect(parseSavedLogins(null, NOW)).toEqual([])
    expect(parseSavedLogins('{not json', NOW)).toEqual([])
    expect(parseSavedLogins('{"userId":"x"}', NOW)).toEqual([])
  })

  it('drops rows that are not a login and keeps the rest', () => {
    const raw = JSON.stringify([login(), { userId: '', email: 'x' }, 'nope', { userId: 'b', email: 'b@example.com', usedAt: daysAgo(1), tokens: { access_token: 1 } }])
    expect(parseSavedLogins(raw, NOW).map((l) => l.userId)).toEqual(['user-a'])
  })

  it('keeps one row per person', () => {
    const raw = JSON.stringify([login(), login({ clinic: 'Otra' })])
    expect(parseSavedLogins(raw, NOW)).toHaveLength(1)
  })

  it('keeps a login used within the thirty days as it is', () => {
    const raw = JSON.stringify([login({ usedAt: daysAgo(SAVED_LOGIN_DAYS - 1) })])
    expect(parseSavedLogins(raw, NOW)[0].tokens).toEqual({ access_token: 'access-a', refresh_token: 'refresh-a' })
  })

  it('keeps the row of a login left unused past thirty days, without its tokens', () => {
    const raw = JSON.stringify([login({ usedAt: daysAgo(SAVED_LOGIN_DAYS + 1) })])
    const [row] = parseSavedLogins(raw, NOW)
    expect(row.email).toBe('a@example.com')
    expect(row.tokens).toBeNull()
  })

  it('treats an unreadable date as past its time', () => {
    const raw = JSON.stringify([login({ usedAt: 'yesterday' })])
    expect(parseSavedLogins(raw, NOW)[0].tokens).toBeNull()
  })
})

describe('the photo and the label under it', () => {
  it('keeps the photo path, and reads a login kept before there was one', () => {
    const { photo: _none, ...older } = login({ userId: 'user-b' })
    const rows = parseSavedLogins(JSON.stringify([login({ photo: 'acc/ana.jpg' }), older, login({ userId: 'user-c', photo: 7 as never })]), NOW)
    expect(rows.map((l) => l.photo)).toEqual(['acc/ana.jpg', null, null])
  })

  it('names the clinic for the same person and the person for somebody else', () => {
    expect(savedLoginLabel(login(), 'ana ejemplo ')).toBe('Clínica Uno')
    expect(savedLoginLabel(login(), 'Berta Ejemplo')).toBe('Ana Ejemplo')
    expect(savedLoginLabel(login({ name: '', clinic: '' }), 'Berta Ejemplo')).toBe('a@example.com')
  })
})

describe('upsertSavedLogin / removeSavedLogin', () => {
  it('adds a new login at the end and replaces an existing one in place', () => {
    const b = login({ userId: 'user-b', email: 'b@example.com' })
    const list = upsertSavedLogin([login()], b)
    expect(list.map((l) => l.userId)).toEqual(['user-a', 'user-b'])
    const renamed = upsertSavedLogin(list, login({ clinic: 'Clínica Renombrada' }))
    expect(renamed.map((l) => l.userId)).toEqual(['user-a', 'user-b'])
    expect(renamed[0].clinic).toBe('Clínica Renombrada')
  })

  it('removes only the login asked for', () => {
    const list = [login(), login({ userId: 'user-b' })]
    expect(removeSavedLogin(list, 'user-a').map((l) => l.userId)).toEqual(['user-b'])
  })
})

describe('refreshSavedLoginTokens', () => {
  const fresh = { access_token: 'access-2', refresh_token: 'refresh-2' }

  it('gives a kept login its new tokens and marks it used now', () => {
    const [row] = refreshSavedLoginTokens([login({ usedAt: daysAgo(10) })], 'user-a', fresh, NOW)
    expect(row.tokens).toEqual(fresh)
    expect(row.usedAt).toBe(NOW.toISOString())
  })

  it('never adds a login nobody chose to keep', () => {
    const list = [login()]
    expect(refreshSavedLoginTokens(list, 'user-z', fresh, NOW)).toBe(list)
    expect(refreshSavedLoginTokens([], 'user-z', fresh, NOW)).toEqual([])
  })
})
