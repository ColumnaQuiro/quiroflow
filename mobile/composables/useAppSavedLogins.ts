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

  return { ...logins, forget }
}
