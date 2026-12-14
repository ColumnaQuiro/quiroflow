// The logins kept on this phone (composables/useSavedLogins.ts) hold each
// one's tokens. The login in use rotates its pair about once an hour, and a
// refresh token is good once: handing the server the old one later would be
// refused, and would end that session with it. So the kept copy follows
// every change, as the web's plugins/saved-logins.client.ts does. (The web's
// other half, reloading a second tab that changed account under it, has no
// counterpart here: the app is one WebView.)
export default defineNuxtPlugin(() => {
  // Storage writes only: this callback must not call back into auth.
  useSupabaseClient().auth.onAuthStateChange((_event, session) => {
    if (!session) return
    storeSavedLoginTokens(session.user.id, { access_token: session.access_token, refresh_token: session.refresh_token })
  })
})
