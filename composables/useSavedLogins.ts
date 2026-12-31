import {
  SAVED_LOGINS_STORAGE_KEY,
  parseSavedLogins,
  refreshSavedLoginTokens,
  removeSavedLogin,
  upsertSavedLogin,
  type SavedLogin,
} from '../utils/savedLogins'
import type { Session } from '@supabase/supabase-js'

// Changing between the accounts kept on this browser (utils/savedLogins.ts):
// the account menu lists them, and so does /login once signed out.
//
// Changing account never signs anybody out. signOut() ends the session on
// the server, and the point is that the one being left is still there to
// come back to: its tokens are put away, the other login's are handed to
// setSession(), and the page is loaded again from scratch so nothing of the
// first clinic -- store, realtime channels, anything a component cached --
// is left on screen under the second one's session.
//
// The mobile app uses it too (mobile/components/StaffAccountsSetting.vue),
// with its own `home` and three hooks for what only a phone has: the push
// token follows the account in use, Face ID keeps the new session, and the
// home-screen widget forgets the clinic being left.

// Where /login reads the address to fill in when a kept login has to give
// its password again. Not a query parameter: an email address has no
// business in a URL that ends up in history and logs.
export const SAVED_LOGIN_EMAIL_KEY = 'quiroflow-login-email'

function readStored(): SavedLogin[] {
  try {
    return parseSavedLogins(localStorage.getItem(SAVED_LOGINS_STORAGE_KEY))
  } catch {
    // Storage refused (private mode, blocked): there is simply nothing kept.
    return []
  }
}

function writeStored(list: SavedLogin[]) {
  try {
    if (list.length) localStorage.setItem(SAVED_LOGINS_STORAGE_KEY, JSON.stringify(list))
    else localStorage.removeItem(SAVED_LOGINS_STORAGE_KEY)
  } catch {
    // As above.
  }
}

export interface SavedLoginsOptions {
  /** Where a login opens after changing to it. The web's dashboard by default. */
  home?: string
  /** Before the session changes hands, while the one being left still holds it. */
  beforeSwitch?: () => Promise<void>
  /** The server refused the other login and the one in use stays: undo beforeSwitch. */
  switchRefused?: () => Promise<void>
  /** The other login's session is set; the page has not been loaded again yet. */
  afterSwitch?: (session: Session) => Promise<void>
  /** Just before /login is loaded from scratch to add a login or type its password. */
  beforeSignInPage?: () => void
}

export function useSavedLogins(options: SavedLoginsOptions = {}) {
  const home = options.home ?? '/dashboard'
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  // Empty on the server and until refresh() runs in the browser: storage is
  // the browser's, and the server render must not differ from the first
  // client one.
  const logins = useState<SavedLogin[]>('saved-logins', () => [])
  const currentUserId = useState<string | null>('saved-logins-current', () => null)
  const busy = ref(false)

  async function refresh() {
    logins.value = readStored()
    const { data } = await supabase.auth.getSession()
    currentUserId.value = data.session?.user.id ?? null
  }

  // The kept logins other than the one in use.
  const others = computed(() => logins.value.filter((l) => l.userId !== currentUserId.value))

  // Puts the login in use on the list, or brings its row up to date. Staff
  // only: a patient's session has no team member and is never kept.
  async function keepCurrent() {
    const { data } = await supabase.auth.getSession()
    const session = data.session
    if (!session || !store.teamMember) return
    const next = upsertSavedLogin(readStored(), {
      userId: session.user.id,
      email: session.user.email ?? '',
      name: store.teamMember.full_name,
      clinic: store.accountName,
      photo: store.teamMember.photo_storage_path,
      tokens: { access_token: session.access_token, refresh_token: session.refresh_token },
      usedAt: new Date().toISOString(),
    })
    writeStored(next)
    logins.value = next
    currentUserId.value = session.user.id
  }

  // Called where the signed-in app mounts. Once this browser keeps accounts,
  // whichever one is in use belongs on the list too -- that is how the login
  // just added gets there, and how a renamed clinic gets its new name.
  async function keepCurrentIfKeeping() {
    await refresh()
    if (logins.value.length) await keepCurrent()
  }

  function askForPassword(email: string) {
    try {
      sessionStorage.setItem(SAVED_LOGIN_EMAIL_KEY, email)
    } catch {
      // The form just starts empty.
    }
    options.beforeSignInPage?.()
    window.location.assign('/login?add=1')
  }

  async function addAnother() {
    await keepCurrent()
    options.beforeSignInPage?.()
    window.location.assign('/login?add=1')
  }

  async function switchTo(userId: string) {
    if (busy.value) return
    busy.value = true
    try {
      const target = readStored().find((l) => l.userId === userId)
      if (!target) return
      if (!target.tokens) return askForPassword(target.email)
      // The one being left, with the tokens it has right now.
      await keepCurrent()
      await options.beforeSwitch?.()
      // Refused comes back as an error; a token too mangled to read is thrown.
      const result = await supabase.auth.setSession(target.tokens).then(
        (r) => (r.error ? null : r.data.session),
        () => null,
      )
      if (!result) {
        // Refused: signed out from another device, the password changed, or
        // the account is gone. The session in use is untouched. The row stays
        // so the person sees which account it was, and gives its password.
        await options.switchRefused?.()
        const next = upsertSavedLogin(readStored(), { ...target, tokens: null })
        writeStored(next)
        logins.value = next
        return askForPassword(target.email)
      }
      await options.afterSwitch?.(result)
      // A full load, not a navigation; see the top of this file.
      window.location.assign(home)
    } finally {
      busy.value = false
    }
  }

  // Takes a login off this browser. Its session is ended on the server when
  // that is still possible (its access token lasts an hour); either way the
  // tokens are gone from here, which is the only place they were.
  async function forget(userId: string) {
    const target = readStored().find((l) => l.userId === userId)
    const next = removeSavedLogin(readStored(), userId)
    writeStored(next)
    logins.value = next
    if (target?.tokens && userId !== currentUserId.value) {
      try {
        await supabase.auth.admin.signOut(target.tokens.access_token, 'local')
      } catch {
        // Expired or already ended.
      }
    }
  }

  // "Sign out": the login in use leaves the list with its session. Called
  // BEFORE signOut(), while the session can still say whose it is.
  async function forgetCurrent() {
    const { data } = await supabase.auth.getSession()
    const userId = data.session?.user.id
    if (!userId) return
    const next = removeSavedLogin(readStored(), userId)
    writeStored(next)
    logins.value = next
  }

  return { logins, others, busy, refresh, keepCurrent, keepCurrentIfKeeping, addAnother, switchTo, forget, forgetCurrent }
}

// Signing out on the phone (mobile/pages/profile.vue and the rest): the same
// as forgetCurrent, without the composable, which would load the staff
// context on a patient's screens only to take a row out of storage.
export function forgetSavedLoginFor(userId: string | null | undefined) {
  if (!userId) return
  writeStored(removeSavedLogin(readStored(), userId))
}

// For plugins/saved-logins.client.ts, which has no component to live in.
export function storeSavedLoginTokens(userId: string, tokens: { access_token: string; refresh_token: string }) {
  const list = readStored()
  const next = refreshSavedLoginTokens(list, userId, tokens)
  if (next !== list) writeStored(next)
}
