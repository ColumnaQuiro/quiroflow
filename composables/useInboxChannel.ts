// Which channel the open Inbox conversation is answered on.
//
// It is the one their last message used, as always, until somebody picks
// another in the message box ("SMS ▾"). A conversation nobody has started goes
// on the patient's own channel, of those the clinic has: a clinic without
// WhatsApp was offered a WhatsApp template it could not send.
//
// Shared by the web Inbox and the staff app's, so no `~/` imports here.
import { sendBlockerText, sendChannelName, type SendChannel } from '../utils/sendRoutes'

export interface InboxChannelSource {
  accountId: () => string | null | undefined
  /** The open conversation; another one starts without a pick. */
  conversation: () => string | null | undefined
  patientId: () => string | null | undefined
  /** The thread has arrived: before that nobody knows whether it is empty. */
  ready: () => boolean
  /** The channel of the last message. Null in an empty thread. */
  lastChannel: () => string | null | undefined
}

export function useInboxChannel(source: InboxChannelSource) {
  const t = useT()
  const { sendsSms } = useClinicSms(source.accountId)
  const starting = computed(() => source.ready() && !source.lastChannel())

  // Read where there is something to choose or to start. Elsewhere -- a clinic
  // with WhatsApp and no texts, a conversation under way -- it would only be
  // one more request each time a conversation is opened.
  const { answer } = useSendRoutes(() => (starting.value || sendsSms.value ? source.patientId() : null))
  const routes = computed(() => (answer.value?.routes ?? []).filter((r) => r.channel !== 'email'))

  const picked = ref<SendChannel | null>(null)
  watch(source.conversation, () => (picked.value = null))

  const channel = computed(() => {
    if (picked.value) return picked.value
    const last = source.lastChannel()
    if (last) return last
    const first = routes.value.find((r) => !r.blocker) ?? routes.value[0]
    return first?.channel ?? (sendsSms.value ? 'sms' : 'whatsapp')
  })

  /** What the message box offers. Empty with nothing to choose between. */
  const options = computed(() => {
    const list = routes.value.map((r) => ({ value: r.channel as string, label: r.channel === 'sms' ? 'SMS' : sendChannelName(r.channel, t), disabled: !!r.blocker && r.channel !== channel.value }))
    // An Instagram or in-app conversation keeps its own, which is not a phone's.
    const last = source.lastChannel()
    if (!last || last === 'sms' || last === 'whatsapp') return list.filter((o) => !o.disabled || o.value === channel.value).length > 1 ? list : []
    return []
  })

  /** Why nothing can be written on it; null when it can. */
  const blocked = computed<string | null>(() => {
    if (starting.value && answer.value && !routes.value.length) {
      return t('This clinic has no WhatsApp or text messages connected. You can email them from their record.', 'La clínica no tiene WhatsApp ni SMS conectados. Puedes escribirle un correo desde su ficha.')
    }
    const blocker = routes.value.find((r) => r.channel === channel.value)?.blocker
    // Under way, it answers the number they wrote from, saved on their record or not.
    if (blocker === 'no_phone' && channel.value === source.lastChannel()) return null
    return blocker ? sendBlockerText(blocker, t) : null
  })

  return { channel, options, blocked, pick: (c: string) => (picked.value = c as SendChannel) }
}
