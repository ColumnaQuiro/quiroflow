// The words of a text message (SMS), and how many the network charges for it.
//
// US clinics only, and in English only: these are the messages each clinic's
// number was verified for with the phone network, and an unread language
// setting is no reason to send others.
//
// A text sits on a locked screen for anybody to read, so it says the least
// that is still useful: the clinic, the day and the time. Never the kind of
// visit, the practitioner, or the patient's name -- also when it goes to a
// parent about a child's visit.

/** What the network can carry in one text: 160 of these, or 70 characters of anything else. */
const GSM_7 = new Set(
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà',
)
/** These count double. */
const GSM_7_EXTENDED = new Set('^{}\\[~]|€')

/** Typographic marks written as the plain ones, which cost nothing: one curly quote more than doubles the price of a text. */
export function plainSmsText(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    // Intl writes "10:30 AM" with a narrow no-break space.
    .replace(/[\u00A0\u2007\u2009\u202F]/g, ' ')
    .replace(/[\u200B\u200E\u200F\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n')
}

/** How many texts the network counts (and charges) for this one. */
export function smsSegments(text: string): number {
  if (!text) return 0
  let units = 0
  for (const char of text) {
    if (GSM_7.has(char)) units += 1
    else if (GSM_7_EXTENDED.has(char)) units += 2
    // One character outside the alphabet and the whole text is UTF-16.
    else return text.length <= 70 ? 1 : Math.ceil(text.length / 67)
  }
  return units <= 160 ? 1 : Math.ceil(units / 153)
}

/** A US number as people write it there: (817) 555-0123. Anything else as it is. */
export function usPhoneDisplay(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  const local = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
  return local.length === 10 ? `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}` : phone.trim()
}

export interface AppointmentSms {
  clinicName: string
  clinicPhone: string | null
  startsAt: string
  timeZone: string
  /** An online visit's link. */
  videoUrl?: string | null
}

/** "Tue, Jan 5 at 10:30 AM", on the clinic's clock. */
export function smsWhen(startsAt: string, timeZone: string): string {
  const date = new Date(startsAt)
  const day = date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone })
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone })
  return plainSmsText(`${day} at ${time}`)
}

/**
 * The confirmation of a booking, or the reminder before the visit. Shortened
 * to fit one text where leaving out the least important part does it: HELP
 * first (the first text a number ever gets is not where it is needed, and it
 * works whether or not it is said), then the clinic's phone. STOP always stays.
 */
export function appointmentSms(purpose: 'confirmation' | 'reminder', visit: AppointmentSms): string {
  const when = smsWhen(visit.startsAt, visit.timeZone)
  const what = purpose === 'confirmation' ? `Your appointment is booked for ${when}.` : `Reminder of your appointment on ${when}.`
  const change = visit.clinicPhone ? ` To change it, call ${usPhoneDisplay(visit.clinicPhone)}.` : ''
  const join = visit.videoUrl ? ` Join online: ${visit.videoUrl}` : ''
  const start = plainSmsText(`${visit.clinicName.trim() || 'Your clinic'}: ${what}`)
  const versions = [
    `${start}${join}${change} Reply STOP to opt out, HELP for help.`,
    `${start}${join}${change} Reply STOP to opt out.`,
    `${start}${join} Reply STOP to opt out.`,
  ].map(plainSmsText)
  return versions.find((text) => smsSegments(text) === 1) ?? versions[1]!
}

/** A text the desk sends with its words already written (a form, a payment link): who it is from first, how to stop them last. */
export function deskSms(clinicName: string, words: string): string {
  return plainSmsText(`${clinicName.trim() || 'Your clinic'}: ${words} Reply STOP to opt out.`)
}

/** What HELP is answered with. */
export function helpSms(clinic: { name: string; phone: string | null }): string {
  const reach = clinic.phone ? ` For help with your appointments call ${usPhoneDisplay(clinic.phone)}.` : ' For help with your appointments contact the clinic.'
  return plainSmsText(`${clinic.name.trim() || 'Your clinic'}:${reach} Msg & data rates may apply. Reply STOP to opt out.`)
}

// The words US carriers and Twilio take as "no more texts", and the rules
// (47 CFR 64.1200) name. The network itself only acts on STOP from a
// toll-free number; the rest are ours to honour.
const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'END', 'QUIT', 'REVOKE', 'OPTOUT', 'CANCEL'])
const START_WORDS = /^(START|UNSTOP)$/
const HELP_WORDS = /^(HELP|INFO)$/

/**
 * What a text we received asks for, when it is nothing but one of the words:
 * "stop", "Stop.", "opt out". "Please stop by at 5" is a message for the desk.
 */
export function smsKeyword(text: string | null | undefined): 'stop' | 'start' | 'help' | null {
  const word = (text ?? '').toUpperCase().replace(/[^A-Z]/g, '')
  // A sentence whose letters happen to run together is not a word.
  if ((text ?? '').trim().split(/\s+/).length > 2) return null
  // "stop please", "please stop", "stop texting".
  if (/^(PLEASE)?STOP(PLEASE|TEXTING|TEXTS|MESSAGES)?$/.test(word)) return 'stop'
  if (STOP_WORDS.has(word)) return 'stop'
  if (START_WORDS.test(word)) return 'start'
  if (HELP_WORDS.test(word)) return 'help'
  return null
}

/** The US and Canada's numbering: +1 and ten digits, neither the area nor the exchange starting in 0 or 1. Digits, no "+". */
export function isUsNumber(digits: string): boolean {
  return /^1[2-9]\d{2}[2-9]\d{6}$/.test(digits)
}

/**
 * A reply written for a chat, as a text: no emojis, bold or bullets (one of
 * them makes the network count the whole text as Unicode, at more than twice
 * the price). `choices` are the titles of what WhatsApp would show to tap: the
 * times among them are added as lines when the words name none of them.
 */
export function replyAsSms(text: string, choices: string[] = []): string {
  const plain = (words: string) =>
    plainSmsText(words)
      .replace(/(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\uFE0F|\u200D|\u20E3)+/gu, '')
      .replace(/\*([^*\n]+)\*/g, '$1')
      .replace(/^[ \t]*\u2022[ \t]*/gm, '- ')
      .replace(/[ \t]*[\u00B7\u2022][ \t]*/g, ' - ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/ +([.,;!?])/g, '$1')
      .replace(/[ \t]+$/gm, '')
      .trim()
  const body = plain(text)
  const clock = (words: string) => words.match(/\d{1,2}:\d{2}/)?.[0]
  const times = choices.filter((title) => clock(title))
  if (!times.length || times.some((title) => body.includes(clock(title)!))) return body
  return `${body}\n${times.map((title) => plain(title.replace(/\s*\u00B7\s*/, ' at '))).join('\n')}`
}
