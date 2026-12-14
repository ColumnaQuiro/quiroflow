// The logins kept on this phone (composables/useSavedLogins.ts, shared with
// the web), with what changing account means on a phone as well:
//
//   - Push follows the account in use. The token is taken off the login being
//     left and registered for the new one when its screens mount
//     (layouts/practitioner.vue). A notification for a clinic the app is not
//     showing would open a visit or a patient that, under the other login,
//     is not there.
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
  const push = usePushNotifications()
  const appLock = useAppLock()
  return useSavedLogins({
    // pages/index.vue sends staff on to My Day, and owes the code step first
    // where two-factor is pending.
    home: '/',
    beforeSwitch: () => push.unregister(),
    switchRefused: () => push.register(),
    afterSwitch: async (session) => {
      await appLock.keep(session.refresh_token)
      await useHomeWidget().clear()
      markJustSwitched()
    },
  })
}
