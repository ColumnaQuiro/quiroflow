// "Enviar": one button, and in it the ways this patient can be written to.
//
// A clinic without WhatsApp (every US one so far) had buttons that said "Send
// by WhatsApp" and could only fail. Now a screen asks which channels there are
// (server/utils/patientSendRoutes.ts), lists them, and ticks the patient's own.
//
// A channel the clinic does not have is not listed at all. One the clinic has
// but this patient cannot be reached on is listed last, with the reason: the
// desk has to be able to see that an email is missing, or that they answered
// STOP, to do something about it.
//
// Pure and with relative imports only: the staff app auto-imports this too.

import { patientMessageChannel } from './channels'
import { usPhoneDisplay, isUsNumber } from './smsText'

export type SendChannel = 'sms' | 'whatsapp' | 'email'

/** A channel named in a request; anything else counts as none picked. */
export function readSendChannel(value: unknown): SendChannel | undefined {
  return value === 'sms' || value === 'whatsapp' || value === 'email' ? value : undefined
}

export type SendBlocker =
  | 'stopped'
  | 'no_consent'
  | 'no_us_phone'
  | 'no_phone'
  | 'no_email'
  | 'minor'
  | 'do_not_contact'
  | 'no_marketing'
  | 'no_template'
  | 'no_text'
  | 'no_permission'

export interface SendRoute {
  channel: SendChannel
  /** As the desk reads it: "(817) 555-0123", "+34600000000", an address. Null when there is none. */
  to: string | null
  /** Why it cannot go this way; null when it can. */
  blocker: SendBlocker | null
}

export interface SendRoutes {
  /** The ones that work first, the patient's own before the others. */
  routes: SendRoute[]
  /** The one to have ticked: the patient's own where it works. Null when none does. */
  preferred: SendChannel | null
}

const ORDER: Record<SendChannel, SendChannel[]> = {
  sms: ['sms', 'whatsapp', 'email'],
  whatsapp: ['whatsapp', 'sms', 'email'],
  email: ['email', 'sms', 'whatsapp'],
}

/**
 * The routes in the order they are offered. `preference` is the patient's
 * stored channel. "None" is about automatic messages: a person choosing to
 * write is not one, so it orders like the clinic's default.
 */
export function orderSendRoutes(routes: SendRoute[], preference: string | null | undefined): SendRoutes {
  const usesSms = routes.some((r) => r.channel === 'sms')
  const wanted = patientMessageChannel(preference, usesSms)
  const order = ORDER[wanted === 'none' ? (usesSms ? 'sms' : 'whatsapp') : wanted]
  const place = (r: SendRoute) => (r.blocker ? 10 : 0) + order.indexOf(r.channel)
  const sorted = [...routes].sort((a, b) => place(a) - place(b))
  return { routes: sorted, preferred: sorted.find((r) => !r.blocker)?.channel ?? null }
}

/** Only the channels one kind of message can go on: a PDF is not a text message. */
export function onlyChannels(answer: SendRoutes, allowed: readonly SendChannel[]): SendRoutes {
  const routes = answer.routes.filter((r) => allowed.includes(r.channel))
  return { routes, preferred: routes.find((r) => !r.blocker)?.channel ?? null }
}

/** A phone as the desk reads it: the American way for an American one. */
export function sendPhoneDisplay(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return isUsNumber(digits) ? usPhoneDisplay(digits) : `+${digits}`
}

type Say = (en: string, es: string) => string

export function sendChannelName(channel: SendChannel, t: Say): string {
  if (channel === 'sms') return t('Text message', 'SMS')
  return channel === 'email' ? t('Email', 'Correo') : 'WhatsApp'
}

/** "by text message", for the picker beside a confirmation. */
export function sendChannelBy(channel: SendChannel, t: Say): string {
  if (channel === 'sms') return t('by text message', 'por SMS')
  return channel === 'email' ? t('by email', 'por correo') : t('by WhatsApp', 'por WhatsApp')
}

export function sentByChannel(channel: SendChannel, t: Say): string {
  if (channel === 'sms') return t('Sent by text message', 'Enviado por SMS')
  return channel === 'email' ? t('Sent by email', 'Enviado por correo') : t('Sent by WhatsApp', 'Enviado por WhatsApp')
}

export function sendBlockerText(blocker: SendBlocker, t: Say): string {
  switch (blocker) {
    case 'stopped':
      return t('They replied STOP', 'Respondió STOP')
    case 'no_consent':
      return t('They have not agreed to receive texts', 'No ha aceptado recibir SMS')
    case 'no_us_phone':
      return t('No US mobile number', 'Sin móvil de EE. UU.')
    case 'no_phone':
      return t('No phone number', 'Sin teléfono')
    case 'no_email':
      return t('No email address', 'Sin correo')
    case 'minor':
      return t('Under age: write to their guardian', 'Es menor: escribe a su tutor')
    case 'do_not_contact':
      return t('Asked not to be contacted', 'Pidió que no se le contacte')
    case 'no_marketing':
      return t('Has not agreed to receive offers by email', 'No ha aceptado recibir publicidad por correo')
    case 'no_template':
      return t('No message chosen in Settings › Messages', 'Sin mensaje elegido en Ajustes › Mensajes')
    case 'no_text':
      return t('No email written in Settings › Messages', 'Sin correo escrito en Ajustes › Mensajes')
    case 'no_permission':
      return t('Your role cannot send this way', 'Tu rol no puede enviar por aquí')
  }
}
