import { FirebaseMessaging } from '@capacitor-firebase/messaging'
import { Capacitor } from '@capacitor/core'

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
function routeTap(data: Record<string, string> | undefined) {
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
          } catch {
            // Best-effort -- the app still works without push.
          }
        })
        FirebaseMessaging.addListener('notificationActionPerformed', (event) => {
          routeTap(event.notification.data as Record<string, string> | undefined)
        })
      }

      const { token } = await FirebaseMessaging.getToken()
      lastToken = token
      await send(token)
    } catch {
      // Best-effort -- the app still works without push.
    }
  }

  // Every sign-out calls this, so the next person on the phone does not get
  // the previous one's pushes. The token is asked of the plugin when this
  // run never registered (a patient's sign-out from Account, say).
  async function unregister() {
    if (!Capacitor.isNativePlatform()) return
    try {
      const token = lastToken ?? (await FirebaseMessaging.getToken()).token
      if (!token) return
      await authedFetch('/api/mobile/unregister-push-token', { method: 'POST', body: { token } })
      lastToken = null
    } catch {
      // Best-effort -- signing out should never get stuck on this.
    }
  }

  return { register, unregister }
}
