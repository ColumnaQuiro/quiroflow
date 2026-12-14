import { FirebaseMessaging } from '@capacitor-firebase/messaging'
import { Capacitor } from '@capacitor/core'
import { readSavedLogins } from './useSavedLoginPush'

// Requests permission and registers this device for push -- called once the
// practitioner Inbox is open, since v1 only sends pushes for new WhatsApp
// messages. No-ops on web (native-only API) and swallows errors so a device
// that can't register (permission denied, no Firebase config yet on
// Android, etc.) doesn't break the rest of the app.
//
// Uses @capacitor-firebase/messaging rather than the official
// @capacitor/push-notifications: on iOS that plugin only ever hands back the
// raw APNs device token, not an FCM registration token, and the server sends
// via FCM's v1 API (server/utils/pushNotifications.ts), which needs a real
// FCM token. This plugin does the APNs<->FCM exchange natively via the
// Firebase SDK on both platforms, so getToken() always returns something the
// server can actually send to.
//
// Module-level, not per-call-site: only ever one real device token per app
// instance, and sign-out (from wherever it's triggered) needs it to
// unregister.
let lastToken: string | null = null

// The conversation a notification tap wants opened, read by
// PractitionerInbox.vue (via mobile/pages/inbox.vue) once mounted -- a
// module-level ref rather than a route query param because a tap can arrive
// while the Inbox tab is already open (no navigation happens, so there's no
// new route to carry it), and because the listener fires from outside any
// component's setup where injecting page state isn't available.
export const pendingConversationKey = ref<string | null>(null)

// The account a tapped notification is changing to, by name, while the app
// changes login (app.vue covers the screen with it until the page reloads).
export const pushSwitchingTo = ref<string | null>(null)

// A tap for another login kept on this phone changes to it first; the page
// is loaded again from scratch, so what the tap was for waits here until
// that login's screens mount. Only for that login, and not for long: a tap
// whose switch asked for a password and was abandoned must not fire on some
// later visit.
const PENDING_TAP_KEY = 'quiroflow-push-pending-tap'
const PENDING_TAP_MINUTES = 10
// The login a tap changed away from, for "Volver a …" (PushSwitchedBar.vue).
export const PUSH_SWITCHED_FROM_KEY = 'quiroflow-push-switched-from'

interface PendingTap {
  forUserId: string
  fromUserId: string | null
  at: number
  data: Record<string, string>
}

function forUsersOf(data: Record<string, string> | undefined): string[] {
  return (data?.forUserId ?? '').split(',').filter(Boolean)
}

function takePendingTap(currentUserId: string | null): Record<string, string> | null {
  try {
    const raw = sessionStorage.getItem(PENDING_TAP_KEY)
    if (!raw) return null
    const pending = JSON.parse(raw) as PendingTap
    // Left for the login it is for, which may be about to sign in.
    if (!currentUserId || pending.forUserId !== currentUserId) return null
    sessionStorage.removeItem(PENDING_TAP_KEY)
    if (Date.now() - pending.at > PENDING_TAP_MINUTES * 60_000) return null
    if (pending.fromUserId) sessionStorage.setItem(PUSH_SWITCHED_FROM_KEY, pending.fromUserId)
    return pending.data
  } catch {
    return null
  }
}

// Set from the setup of usePushNotifications, where the saved logins and
// the session can be reached; routeTap runs from a native listener.
let switchForTap: ((userIds: string[], data: Record<string, string>) => Promise<boolean>) | null = null

// Listeners are attached once per app run, and before anything that can
// fail: register() runs every time a layout mounts (staff and patient), and
// attaching on each run stacked a copy per sign-in, so one tap navigated N
// times; attaching only after the token POST meant an offline launch left
// taps doing nothing for the whole session.
let listenersAttached = false
// Family accounts: a push about somebody this login manages carries
// forPatientId (server/utils/pushNotifications.ts); tapping it shows that
// person. Set from the setup of usePushNotifications, where useFamily works.
let showFamilyMember: ((patientId: string) => void) | null = null

// Where a tapped notification goes. Staff pushes (server/utils/staffPush.ts)
// carry { type: 'appointment', appointmentId }, { type: 'my_day' }, { type: 'weekly_digest' } or
// { type: 'patient', patientId, target? } (pushPatientAction),
// { type: 'recalls' } (pushRecallAssignment, several patients at once), team
// messages and help alerts { type: 'team', url }; Inbox
// pushes { type, key } with the conversation key. A patient's own pushes
// (sendPushToPatients) carry appointment_<purpose> with the appointment id,
// patient_app_message with no key (the clinic replied), or
// clinic_announcement -- and open their side of the app.
async function routeTap(data: Record<string, string> | undefined) {
  // For another login kept here (server/utils/pushMessage.ts): change to it,
  // and open this once its screens are up.
  const forUsers = forUsersOf(data)
  if (forUsers.length && switchForTap) {
    try {
      if (await switchForTap(forUsers, data ?? {})) return
    } catch {
      // Opened under the login in use, as before.
    }
  }
  const type = data?.type ?? ''
  if (data?.forPatientId) showFamilyMember?.(data.forPatientId)
  if (type === 'appointment' && data?.appointmentId) return navigateTo(`/calendar/${data.appointmentId}`)
  if (type === 'my_day') return navigateTo('/my-day')
  // A leave request to decide, or the answer to one (server/api/staff-absences).
  if (type === 'jornada') return navigateTo('/jornada')
  // The owner's Monday summary: their numbers.
  if (type === 'weekly_digest') return navigateTo('/numbers')
  if (type === 'patient' && data?.patientId) return navigateTo(data.target === 'waitlist' ? '/waitlist' : `/patients/${data.patientId}`)
  if (type === 'recalls') return navigateTo('/recalls')
  if (type.startsWith('appointment_')) return navigateTo('/visits')
  if (type === 'patient_app_message' && !data?.key) return navigateTo('/messages')
  if (type === 'clinic_announcement') return navigateTo('/')
  // A new exercise from the clinic, or the daily "¿Has hecho tus ejercicios hoy?":
  // Cuidarme, where they are ticked.
  if (type === 'exercises') return navigateTo('/care')
  if (type === 'learn' && data?.sendId) return navigateTo(`/learn/${data.sendId}`)
  // A posture comparison the practitioner sent (server/api/posture/comparisons.post.ts): Progreso, where it is the first card.
  if (type === 'posture_comparison') return navigateTo('/progress')
  // A Pizarra the practitioner drew and sent (server/api/patients/files/share.post.ts): Documentos, where it is with their note.
  if (type === 'patient_document') return navigateTo('/documents')
  // "Avisar al publicar": something new in the clinic's library, on Cuidarme
  // (server/api/learn/announce.post.ts).
  if (type === 'learn_library') return navigateTo('/care')
  // A colleague's message or a help alert (server/api/team-messages/send.post.ts):
  // its url is the web's /team-chat?thread=…, which is this app's path too.
  // Only the thread is taken from it, so a push can never send the app
  // anywhere but the Team screen.
  if (type === 'team') {
    const thread = new URLSearchParams((data?.url ?? '').split('?')[1] ?? '').get('thread')
    return navigateTo(thread ? { path: '/team-chat', query: { thread } } : '/team-chat')
  }
  if (!data?.key) return
  pendingConversationKey.value = data.key
  return navigateTo('/inbox')
}

export function usePushNotifications() {
  const authedFetch = useAuthedFetch()
  const { gate } = useTwoFactor()
  const family = useFamily()
  showFamilyMember = (id) => family.preferActive(id)
  const loginPush = useSavedLoginPush()
  const savedLogins = useAppSavedLogins()
  switchForTap = async (userIds, data) => {
    const current = await loginPush.currentUserId()
    if (current && userIds.includes(current)) return false
    const target = readSavedLogins().find((l) => userIds.includes(l.userId))
    // Not kept here any more: whatever is in use opens.
    if (!target) return false
    const pending: PendingTap = { forUserId: target.userId, fromUserId: current, at: Date.now(), data: { ...data, forUserId: target.userId } }
    sessionStorage.setItem(PENDING_TAP_KEY, JSON.stringify(pending))
    pushSwitchingTo.value = target.clinic || data.accountName || target.name || target.email
    // Loads the app again as that login, or, where it has to give its
    // password again, opens the sign-in for it: a reload either way.
    await savedLogins.switchTo(target.userId)
    return true
  }

  async function send(token: string) {
    await authedFetch('/api/mobile/register-push-token', { method: 'POST', body: { token, platform: Capacitor.getPlatform() } })
  }

  async function register() {
    if (!Capacitor.isNativePlatform()) return
    try {
      // A staff page opened straight from a notification tap or a relaunch
      // never passes through index.vue's code step. With the second factor
      // still owed, the database refuses the token write; the next layout
      // mount after the code is entered registers it.
      if ((await gate()) !== 'ok') return
      const permission = await FirebaseMessaging.requestPermissions()
      if (permission.receive !== 'granted') return

      if (!listenersAttached) {
        listenersAttached = true
        FirebaseMessaging.addListener('tokenReceived', async (event) => {
          lastToken = event.token
          try {
            await send(event.token)
            await loginPush.registerOthers(event.token)
          } catch {
            // Best-effort -- the app still works without push.
          }
        })
        FirebaseMessaging.addListener('notificationActionPerformed', (event) => {
          void routeTap(event.notification.data as Record<string, string> | undefined)
        })
      }

      // A tap that changed login to this one: what it was for, now.
      const pending = takePendingTap(await loginPush.currentUserId())
      if (pending) {
        // Without forUserId: this is that login now, so it only opens.
        delete pending.forUserId
        void routeTap(pending)
      }

      const { token } = await FirebaseMessaging.getToken()
      lastToken = token
      await send(token)
      await loginPush.registerOthers(token)
    } catch {
      // Best-effort -- the app still works without push.
    }
  }

  // Every sign-out calls this, so the next person on the phone does not get
  // the previous one's pushes. Only the login signing out: the others kept
  // on this phone are still notified (useSavedLoginPush.ts). The token is asked of the plugin when this
  // run never registered (a patient's sign-out from Account, say).
  async function unregister() {
    if (!Capacitor.isNativePlatform()) return
    try {
      const token = lastToken ?? (await FirebaseMessaging.getToken()).token
      if (!token) return
      await authedFetch('/api/mobile/unregister-push-token', { method: 'POST', body: { token } })
      loginPush.forgetRegistered(await loginPush.currentUserId())
      lastToken = null
    } catch {
      // Best-effort -- signing out should never get stuck on this.
    }
  }

  return { register, unregister }
}
