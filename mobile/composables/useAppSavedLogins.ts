// The logins kept on this phone (composables/useSavedLogins.ts, shared with
// the web), with what changing account means on a phone as well:
//
//   - Push no longer follows the account in use: every kept login is
//     notified here (useSavedLoginPush.ts), so changing account leaves the
//     one being left registered. Forgetting a login takes it off.
//   - Face ID keeps the new session (useAppLock's Keychain copy), so
//     "Entrar con Face ID" after iOS clears the WebView restores the account
//     that was in use, not the one before it.
//   - The home-screen widget forgets the clinic being left at once, rather
//     than showing its day until the new one's first refresh.
//
// The page is loaded again from scratch afterwards, as on the web. That is a
// cold start as far as the Face ID lock can tell, so JUST_SWITCHED_KEY tells
// plugins/app-lock.client.ts not to ask for the face that was just used.

import { ref } from 'vue'

/** The login being changed to from its photo, while the app loads again (AppAccountSwitching.vue). */
export const switchingAccount = ref<{ label: string; initials: string; photo?: string | null } | null>(null)

export const JUST_SWITCHED_KEY = 'quiroflow-login-switched'

export function markJustSwitched() {
  try {
    sessionStorage.setItem(JUST_SWITCHED_KEY, '1')
  } catch {
    // The lock asks once more; harmless.
  }
}

export function useAppSavedLogins() {
  const push = useSavedLoginPush()
  const appLock = useAppLock()
  const logins = useSavedLogins({
    // pages/index.vue sends staff on to My Day, and owes the code step first
    // where two-factor is pending.
    home: '/',
    afterSwitch: async (session) => {
      await appLock.keep(session)
      await useHomeWidget().clear()
      markJustSwitched()
    },
    // "Añadir otra cuenta" loads the app again too: without this the lock
    // came up over the sign-in form, asking whoever had just tapped the
    // button for Face ID, and its "Usar contraseña" signed them out.
    beforeSignInPage: markJustSwitched,
  })

  async function forget(userId: string) {
    const login = readSavedLogins().find((l) => l.userId === userId)
    if (login && login.userId !== (await push.currentUserId())) await push.unregister(login)
    await logins.forget(userId)
  }

  // From the pile of photos: the cover goes up first, and only then does the
  // session change under it. It comes down with the page. A login that has to
  // give its password again goes straight to the form.
  async function switchCovered(userId: string, cover: NonNullable<typeof switchingAccount.value>) {
    switchingAccount.value = cover
    await new Promise((resolve) => setTimeout(resolve, 260))
    try {
      await logins.switchTo(userId)
      // Forgotten in the meantime: nothing was changed and nothing loads.
      if (!readSavedLogins().some((l) => l.userId === userId)) {
        switchingAccount.value = null
        await logins.refresh()
      }
    } catch {
      // Half way: whichever session is in place, opened from scratch.
      window.location.assign('/')
    }
  }

  return { ...logins, forget, switchCovered }
}
