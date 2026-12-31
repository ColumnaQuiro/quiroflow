// The ways one patient can be written to, for "Enviar" (utils/sendRoutes.ts),
// and the send itself for words a person or the screen has already written.
//
// Shared by web and the staff app (mobile/ auto-imports this directory), so
// no `~/` imports here.
import { onlyChannels, type SendChannel, type SendRoute, type SendRoutes } from '../utils/sendRoutes'

export interface PatientSendRoutes extends SendRoutes {
  firstName?: string
  language?: string | null
}

/** What is being sent, for who may get it: a confirmation can go to a guardian, advertising only to who agreed to it (patientSendRoutes). */
export type SendPurpose = 'person' | 'list' | 'marketing' | 'document' | 'confirmation'

export function useSendRoutes(patientId: () => string | null | undefined, purpose: SendPurpose = 'person') {
  const answer = ref<PatientSendRoutes | null>(null)
  const failed = ref(false)

  async function load() {
    const id = patientId()
    answer.value = null
    failed.value = false
    if (!id) return
    try {
      const res = await useStaffFetch<PatientSendRoutes>(`/api/patients/${id}/send-routes`, { query: purpose === 'person' ? {} : { for: purpose } })
      // Another patient was chosen while this one was on its way.
      if (patientId() === id) answer.value = res
    } catch {
      if (patientId() === id) failed.value = true
    }
  }
  onMounted(() => watch(patientId, load, { immediate: true }))

  return { answer, failed, load }
}

/** What each channel asks of the person sending, unless the screen has a permission of its own. */
export const SEND_NEEDS = { sms: 'inbox_access', whatsapp: 'inbox_access', email: 'recalls_access' } as const

/** Narrowed to what this message can go on and this person may send. */
export function sendableRoutes(answer: SendRoutes, only: readonly SendChannel[], may: (channel: SendChannel) => boolean): SendRoutes {
  const some = onlyChannels(answer, only)
  const routes = some.routes.map((r): SendRoute => (r.blocker || may(r.channel) ? r : { ...r, blocker: 'no_permission' }))
  const sorted = [...routes].sort((a, b) => Number(!!a.blocker) - Number(!!b.blocker))
  return { routes: sorted, preferred: sorted.find((r) => !r.blocker)?.channel ?? null }
}

export interface MessageToPatient {
  text: string
  /** An email's; the other channels have none. */
  subject?: string
  /** The language the words are in, for the greeting above an email. */
  language?: string | null
  /** 'list' and 'marketing' stop at "do not contact"; the second also at who has not agreed to advertising. */
  purpose?: SendPurpose
}

/** Words already written, on one channel. Each route checks again that this patient may be written to. */
export async function sendToPatient(patientId: string, channel: SendChannel, message: MessageToPatient): Promise<void> {
  if (channel === 'sms') await useStaffFetch('/api/sms/send', { method: 'POST', body: { patientId, text: message.text } })
  else if (channel === 'whatsapp') await useStaffFetch('/api/whatsapp/inbox-send', { method: 'POST', body: { patientId, text: message.text } })
  else await useStaffFetch(`/api/patients/${patientId}/send-email`, { method: 'POST', body: { subject: message.subject, body: message.text, language: message.language ?? undefined, bulk: message.purpose === 'list' || undefined, marketing: message.purpose === 'marketing' || undefined } })
}
