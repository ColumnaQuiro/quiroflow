import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, readonly, ref } from 'vue'
import { maskedEmail } from '../../utils/maskedEmail'

// Face ID's kept sign-in (mobile/composables/useAppLock.ts) outlived the
// session it belongs to: the sign-in screen offered "Entrar con Face ID" with
// nothing left to open, and the lock could stay up over a session that was
// gone. It must go with the session -- but not on a reinstall, which is what
// it is kept for, nor when the session only could not be read.

const keychain = new Map<string, string>()
vi.mock('@aparajita/capacitor-biometric-auth', () => ({
  BiometricAuth: { checkBiometry: async () => ({ isAvailable: true, biometryType: 2 }), authenticate: async () => {} },
}))
vi.mock('@aparajita/capacitor-secure-storage', () => ({
  KeychainAccess: { whenUnlockedThisDeviceOnly: 0 },
  SecureStorage: {
    setSynchronize: async () => {},
    setDefaultKeychainAccess: async () => {},
    get: async (k: string) => keychain.get(k) ?? null,
    set: async (k: string, v: string) => void keychain.set(k, v),
    remove: async (k: string) => keychain.delete(k),
  },
}))

const SESSION = { refresh_token: 'token-1', user: { email: 'persona@example.com' } }
let answer: { data: { session: typeof SESSION | null }; error: unknown }
let lockedWhenLeaving: boolean | null

// `Object.keys(localStorage)` lists the stored keys, as in a browser.
function fakeLocalStorage() {
  const store: Record<string, unknown> = {}
  const define = (name: string, value: unknown) => Object.defineProperty(store, name, { value, enumerable: false })
  define('getItem', (k: string) => store[k] ?? null)
  define('setItem', (k: string, v: string) => void (store[k] = v))
  define('removeItem', (k: string) => void delete store[k])
  return store
}

async function openApp() {
  vi.resetModules()
  const { useAppLock } = await import('../../mobile/composables/useAppLock')
  const lock = useAppLock()
  vi.stubGlobal('navigateTo', async () => {
    lockedWhenLeaving = lock.locked.value
  })
  await lock.init()
  await lock.dropIfSessionEnded()
  return lock
}

beforeEach(async () => {
  keychain.clear()
  lockedWhenLeaving = null
  answer = { data: { session: SESSION }, error: null }
  vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true } })
  vi.stubGlobal('localStorage', fakeLocalStorage())
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('readonly', readonly)
  vi.stubGlobal('useT', () => (en: string) => en)
  vi.stubGlobal('useSupabaseClient', () => ({ auth: { getSession: async () => answer } }))
  const lock = await openApp()
  expect(await lock.enable()).toBe(true)
})

describe('the sign-in Face ID keeps', () => {
  it('stays while the session does, and knows whose it is', async () => {
    const lock = await openApp()
    expect(lock.enabled.value).toBe(true)
    expect(lock.account.value).toBe('persona@example.com')
  })

  it('goes when the session ended with the app closed', async () => {
    answer = { data: { session: null }, error: null }
    const lock = await openApp()
    expect(lock.enabled.value).toBe(false)
    expect(keychain.size).toBe(0)
  })

  it('stays after a reinstall: the storage went too, the Keychain did not', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    answer = { data: { session: null }, error: null }
    const lock = await openApp()
    expect(lock.enabled.value).toBe(true)
    expect(lock.account.value).toBe('persona@example.com')
  })

  it('stays when the session could not be read, with no connection', async () => {
    answer = { data: { session: null }, error: new Error('Failed to fetch') }
    expect((await openApp()).enabled.value).toBe(true)
  })

  it('goes when the session ends under the lock, which lifts only once the page is left', async () => {
    const lock = await openApp()
    await lock.lockIfSignedIn()
    expect(lock.locked.value).toBe(true)
    await lock.sessionEnded()
    expect(lockedWhenLeaving).toBe(true)
    expect(lock.locked.value).toBe(false)
    expect(keychain.size).toBe(0)
  })

  it('does not come back from a refresh that was still being written', async () => {
    const lock = await openApp()
    const writing = lock.keep({ ...SESSION, refresh_token: 'token-2' })
    await lock.forget()
    await writing
    expect(keychain.size).toBe(0)
    expect(lock.account.value).toBe(null)
  })
})

describe('maskedEmail', () => {
  it('shows enough to recognise it', () => {
    expect(maskedEmail('persona@example.com')).toBe('pe…@example.com')
    expect(maskedEmail('ana@example.com')).toBe('a…@example.com')
  })
  it('is null for anything else', () => {
    for (const v of [null, undefined, '', 'persona', '@example.com', 'persona@']) expect(maskedEmail(v)).toBe(null)
  })
})
