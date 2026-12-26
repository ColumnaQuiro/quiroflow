// Two things the accounts kept on this browser (composables/useSavedLogins.ts)
// need from outside any component.
//
// 1. The login in use rotates its tokens about once an hour. Its kept copy
//    follows, because a refresh token is good once: handing the server an
//    old one later would be refused, and would end the session with it.
//
// 2. The session is one cookie for every tab. Changing account in one tab
//    leaves the others showing the first clinic while their requests go out
//    as the second, where the database answers every read with nothing and
//    every save with a refusal. A tab that comes back to the front under a
//    different login than it loaded with loads again. The window of a video
//    call does not: it shows no clinic data, and loading it again would cut
//    the call off (pages/llamada).
export default defineNuxtPlugin(() => {
  const supabase = useSupabaseClient()
  const loadedAs = useSupabaseUser().value?.sub ?? null

  // Storage writes only: this callback must not call back into auth.
  supabase.auth.onAuthStateChange((_event, session) => {
    if (!session) return
    storeSavedLoginTokens(session.user.id, { access_token: session.access_token, refresh_token: session.refresh_token })
  })

  if (!loadedAs) return
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || isVideoCallPath(window.location.pathname)) return
    const { data } = await supabase.auth.getSession()
    const now = data.session?.user.id
    if (now && now !== loadedAs) window.location.reload()
  })
})
