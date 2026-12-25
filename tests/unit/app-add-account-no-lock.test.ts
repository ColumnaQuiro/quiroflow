import { beforeEach, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { SAVED_LOGINS_STORAGE_KEY, parseSavedLogins, refreshSavedLoginTokens, removeSavedLogin, upsertSavedLogin } from '../../utils/savedLogins'
import * as savedLogins from '../../composables/useSavedLogins'

// Profile > "Añadir otra cuenta" loads the app again at /login?add=1. The
// Face ID lock (mobile/plugins/app-lock.client.ts) takes a load for a cold
// start unless JUST_SWITCHED_KEY says otherwise, and it covered the form.

// By a path TypeScript does not follow: the file uses the app's own
// auto-imports, which the web's typecheck (this one) does not know. The app's
// typecheck covers it.
const APP_FILE = '../../mobile/composables/useAppSavedLogins.ts'
const { JUST_SWITCHED_KEY, useAppSavedLogins } = (await import(/* @vite-ignore */ APP_FILE)) as {
  JUST_SWITCHED_KEY: string
  useAppSavedLogins: () => { addAnother: () => Promise<void>; switchTo: (userId: string) => Promise<void> }
}

function fakeStorage() {
  const store = new Map<string, string>()
  return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
}

// What was marked at the moment the page was left.
let left: { to: string; marked: string | null } | null

beforeEach(() => {
  left = null
  const session = { access_token: 'a', refresh_token: 'r', user: { id: 'user-a', email: 'a@example.com' } }
  const globals = {
    ref, computed,
    useState: (_: string, init: () => unknown) => ref(init()),
    localStorage: fakeStorage(),
    sessionStorage: fakeStorage(),
    window: { location: { assign: (to: string) => void (left = { to, marked: sessionStorage.getItem(JUST_SWITCHED_KEY) }) } },
    SAVED_LOGINS_STORAGE_KEY, parseSavedLogins, refreshSavedLoginTokens, removeSavedLogin, upsertSavedLogin,
    useSavedLogins: savedLogins.useSavedLogins,
    useSupabaseClient: () => ({ auth: { getSession: async () => ({ data: { session } }) } }),
    useAccountStore: () => ({ teamMember: { full_name: 'Ana Ejemplo' }, accountName: 'Clínica Uno' }),
    useSavedLoginPush: () => ({}),
    useAppLock: () => ({}),
  }
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value)
})

it('adding an account does not bring the lock up over the sign-in form', async () => {
  await useAppSavedLogins().addAnother()
  expect(left).toEqual({ to: '/login?add=1', marked: '1' })
})

it('nor does a kept login that needs its password again', async () => {
  localStorage.setItem(SAVED_LOGINS_STORAGE_KEY, JSON.stringify([{ userId: 'user-b', email: 'b@example.com', name: 'B', clinic: 'Dos', tokens: null, usedAt: new Date().toISOString() }]))
  await useAppSavedLogins().switchTo('user-b')
  expect(left).toEqual({ to: '/login?add=1', marked: '1' })
})
