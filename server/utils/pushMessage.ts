// The FCM v1 message for one device, built apart from the sending so it can
// be tested without Firebase.
//
// One phone can hold several logins (composables/useSavedLogins.ts): a
// practitioner who works at two clinics keeps both, and since the app
// stopped taking the push token off a login when changing to another, the
// same device token is registered under each of them (device_push_tokens is
// unique on user AND token). So a push now says:
//
//   - whose it is (data.forUserId, comma-separated; see pushSends): a tap on a notification for the login
//     not in use changes to that login first, then opens what it is about
//     (mobile/composables/usePushNotifications.ts);
//   - which account, but only on a device that more than one login uses --
//     with one there is nothing to tell apart. On iPhone it is the subtitle
//     line, and the Notification Service Extension puts the clinic's logo on
//     the sender's face (mobile/ios/App/QuiroFlowNotifications); Android has
//     no subtitle in an FCM notification, so it goes after the title there;
//   - who wrote, for a message (sender): an initial, and their photo where
//     the patient has one, which the extension draws as the notification's
//     icon, the way a messaging app shows the person.

export interface PushNotificationContent {
  title: string
  body: string
  data?: Record<string, string>
  /** A message from a person: drawn as the notification's icon on iPhone. */
  sender?: PushSender | null
}

export interface PushSender {
  /** One letter, upper case. */
  initial: string
  photoUrl?: string | null
}

export interface PushAccountLine {
  name: string
  logoUrl?: string | null
}

export interface PushDevice {
  user_id: string
  fcm_token: string
}

export function initialOf(name: string | null | undefined): string {
  const first = (name ?? '').trim().match(/\p{L}|\p{N}/u)
  return first ? first[0].toLocaleUpperCase('es-ES') : ''
}

/**
 * The devices more than one login receives on. A token registered under a
 * single user is that person's own phone, and its notifications need no
 * account named.
 */
export function sharedPushTokens(rows: readonly PushDevice[]): Set<string> {
  const users = new Map<string, Set<string>>()
  for (const row of rows) {
    const set = users.get(row.fcm_token) ?? new Set<string>()
    set.add(row.user_id)
    users.set(row.fcm_token, set)
  }
  return new Set([...users].filter(([, set]) => set.size > 1).map(([token]) => token))
}

export interface PushSend {
  fcm_token: string
  /** Every recipient login this one notification stands for on the device. */
  userIds: string[]
  account: PushAccountLine | null
}

/**
 * One notification per device and account. A clinic iPad kept by the
 * receptionist and a practitioner of the same clinic would otherwise buzz
 * twice for one message, since both logins are told; it shows once, for
 * either of them, and a tap changes login only when the one in use is
 * neither (data.forUserId lists them all). Logins of different accounts on
 * the same phone each get their own.
 */
export function pushSends(rows: readonly PushDevice[], shared: Set<string>, lines: Map<string, PushAccountLine>): PushSend[] {
  const sends = new Map<string, PushSend>()
  for (const row of rows) {
    const account = shared.has(row.fcm_token) ? (lines.get(row.user_id) ?? null) : null
    const id = `${row.fcm_token}\u0000${account?.name ?? ''}`
    const send = sends.get(id)
    if (send) {
      if (!send.userIds.includes(row.user_id)) send.userIds.push(row.user_id)
    } else {
      sends.set(id, { fcm_token: row.fcm_token, userIds: [row.user_id], account })
    }
  }
  return [...sends.values()]
}

export function pushMessageFor(send: PushSend, notification: PushNotificationContent) {
  const { account } = send
  const data: Record<string, string> = { ...(notification.data ?? {}), forUserId: send.userIds.join(',') }
  const accountName = account?.name.trim() || ''
  if (accountName) {
    data.accountName = accountName
    data.accountInitial = initialOf(accountName)
    if (account?.logoUrl) data.accountLogoUrl = account.logoUrl
  }
  const sender = notification.sender?.initial ? notification.sender : null
  if (sender) {
    data.senderInitial = sender.initial
    if (sender.photoUrl) data.senderPhotoUrl = sender.photoUrl
  }

  const message: Record<string, unknown> = {
    token: send.fcm_token,
    notification: { title: notification.title, body: notification.body },
    data,
  }

  if (accountName) {
    message.android = { notification: { title: `${notification.title} · ${accountName}` } }
  }

  // Left exactly as before unless there is something to add: a message with
  // an apns block that says nothing new is still a different message.
  const threadId = notification.data?.key
  if (accountName || sender || threadId) {
    const aps: Record<string, unknown> = {
      alert: { title: notification.title, body: notification.body, ...(accountName ? { subtitle: accountName } : {}) },
    }
    // Hands the notification to the extension, which only draws the face; it
    // shows as sent if the extension fails or runs out of time.
    if (sender) aps['mutable-content'] = 1
    // One conversation stacks as one group in Notification Center.
    if (threadId) aps['thread-id'] = threadId
    message.apns = { payload: { aps } }
  }

  return message
}

/**
 * What a push to someone at a US clinic carries. A notification passes
 * through Firebase (Google), which has signed no BAA for it, so under HIPAA
 * nothing in it may say who a patient is or what about: no title or body
 * written from the record, no sender's initial or photo, no account name,
 * and of the data only what a tap needs to open the right screen -- a type
 * and record ids, never free text. The app shows the rest once it is opened
 * and the person is signed in.
 */
export const CONTENT_FREE_PUSH = { title: 'QuiroFlow', body: 'You have a new notification. Open QuiroFlow to see it.' }

const ROUTING_VALUE = /^[\w:.-]{1,80}$/
const FREE_TEXT_KEY = /name|title|body|preview|text|message|photo|url|initial/i

export function contentFreeNotification(notification: PushNotificationContent): PushNotificationContent {
  const data: Record<string, string> = {}
  for (const [key, value] of Object.entries(notification.data ?? {})) {
    if (!FREE_TEXT_KEY.test(key) && ROUTING_VALUE.test(value)) data[key] = value
  }
  return { ...CONTENT_FREE_PUSH, data }
}
