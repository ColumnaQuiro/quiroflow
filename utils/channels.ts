// How a patient wants their automatic appointment messages: the confirmation
// of a booking and the reminders before it (patients.confirmation_channel and
// patients.reminder_channel, one each).
//
// Until Dec 2026 neither column did anything. The clinic's own channels in
// Settings > Messages decided everything, so a patient set to "None" -- 4,956
// of them imported from Quirocitas' "No enviar mensajes" in a single clinic --
// was messaged all the same. Now:
//
// - 'none' sends that message to nobody. Staff can still call or write to them;
//   it is not "do not contact".
// - 'whatsapp' or 'email' picks the one the patient gets, out of the channels
//   the clinic has on (and set up: a WhatsApp template chosen, an email text
//   written). A channel the clinic does not use is never sent because of a
//   patient: the clinic's own then go out, as before.
// - 'sms' is a text message where the clinic sends them (US clinics with a
//   number of their own, sms_connections), and is read as WhatsApp everywhere
//   else. It was the column's default from before QuiroFlow sent any, so every
//   patient nobody had touched showed "SMS" while getting WhatsApp. The rows
//   keep it rather than being rewritten: rewriting ~22,000 patients would fire
//   as many patient.updated webhooks and audit entries for no change anyone
//   could see. A save from the record writes 'whatsapp'.
//   A text only goes to somebody who agreed to texts and has not answered
//   STOP; anybody else gets the clinic's email or WhatsApp instead.
//
// The app push is not a choice here. It goes with whatever else goes, and not
// at all for 'none'.

export type PatientMessageChannel = 'whatsapp' | 'sms' | 'email' | 'none'

export const CHANNEL_OPTIONS: { value: PatientMessageChannel; en: string; es: string }[] = [
  { value: 'whatsapp', en: 'WhatsApp', es: 'WhatsApp' },
  { value: 'email', en: 'Email', es: 'Email' },
  { value: 'none', en: 'None', es: 'Ninguno' },
]

/** The same, for a clinic that sends text messages. */
export const CHANNEL_OPTIONS_WITH_SMS: { value: PatientMessageChannel; en: string; es: string }[] = [
  { value: 'sms', en: 'Text message', es: 'SMS' },
  ...CHANNEL_OPTIONS,
]

export const MARKETING_CHANNEL_OPTIONS = [
  { value: 'sms', label: 'SMS' },
  { value: 'email', label: 'Email' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'other', label: 'Other' },
]

/** A stored reminder_channel / confirmation_channel, as what it means. `usesSms`: the clinic sends text messages. */
export function patientMessageChannel(value: string | null | undefined, usesSms = false): PatientMessageChannel {
  if (value === 'none') return 'none'
  if (value === 'email') return 'email'
  if (value === 'sms' && usesSms) return 'sms'
  return 'whatsapp'
}

/**
 * What the record and the patient list say about a patient who gets no
 * automatic messages, as an [English, Spanish] pair; null when they get them.
 */
export function noAutoMessagesLabel(reminder: string | null | undefined, confirmation: string | null | undefined): [string, string] | null {
  const noReminders = patientMessageChannel(reminder) === 'none'
  const noConfirmations = patientMessageChannel(confirmation) === 'none'
  if (noReminders && noConfirmations) return ['No automatic messages', 'Sin mensajes automáticos']
  if (noReminders) return ['No appointment reminders', 'Sin recordatorios de cita']
  if (noConfirmations) return ['No booking confirmations', 'Sin confirmaciones de cita']
  return null
}

/**
 * The channels one automatic message goes out on, for one patient.
 *
 * `clinic` is what the clinic has on for this message and can actually send
 * ('whatsapp' only with a template chosen, 'email' only with a text written,
 * 'push'; 'sms' only with a number of its own). `reach` is whether the person
 * it goes to has a number / an email / may be sent a text (automaticSmsPhone).
 *
 * The patient's channel first; another when the patient cannot be
 * reached on theirs (no mobile saved, no email) or the clinic does not use
 * theirs; and when neither works, the clinic's own, which is what was sent
 * before patients had a say -- so nothing a clinic sends today stops unless a
 * patient chose "None". A text is never part of that last resort: without
 * their agreement it must not go.
 */
export function channelsForPatient(
  clinic: readonly string[],
  preference: string | null | undefined,
  reach: { whatsapp: boolean; email: boolean; sms?: boolean },
): string[] {
  const wanted = patientMessageChannel(preference, clinic.includes('sms'))
  if (wanted === 'none') return []
  const push = clinic.includes('push') ? ['push'] : []
  const direct = clinic.filter((c) => c === 'whatsapp' || c === 'email') as ('whatsapp' | 'email')[]
  // A phone message before an email for somebody who chose one, and the other way round.
  const order = { whatsapp: ['whatsapp', 'sms', 'email'], sms: ['sms', 'whatsapp', 'email'], email: ['email', 'whatsapp', 'sms'] } as const
  for (const channel of order[wanted]) {
    if (clinic.includes(channel) && reach[channel]) return [channel, ...push]
  }
  return [...direct, ...push]
}
