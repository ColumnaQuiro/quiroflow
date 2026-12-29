// Signing out of the staff side, from Profile and from the sheet behind the
// photo. This device only: the default, scope 'global', also signed the
// person out of every other phone and browser.
export function useStaffSignOut() {
  const supabase = useSupabaseClient()
  const user = useSupabaseUser()
  const { unregister: unregisterPush } = usePushNotifications()

  /** Everything of theirs off this phone, then the session. */
  async function leaveDevice() {
    await unregisterPush()
    clearVisitNoteDrafts()
    // A patient's habit reminders are local to the phone (useHabitReminders).
    await useHabitReminders().clear()
    // Signing out forgets Face ID on this device (composables/useAppLock.ts).
    await useAppLock().forget()
    await useHomeWidget().clear()
    // Off this phone's kept logins (composables/useSavedLogins.ts); any others
    // stay, and /login offers them.
    forgetSavedLoginFor(user.value?.sub)
    await supabase.auth.signOut({ scope: 'local' })
  }
  async function signOut() {
    await leaveDevice()
    ;(document.activeElement as HTMLElement | null)?.blur()
    await new Promise((resolve) => setTimeout(resolve, 350))
    await navigateTo('/login')
  }
  return { signOut, leaveDevice }
}
