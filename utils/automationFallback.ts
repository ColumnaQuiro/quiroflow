// What a WhatsApp step does when WhatsApp cannot reach the person, and who an
// automation's email says it is from.
//
// A WhatsApp step may carry `fallback: 'email'` and the email to send instead
// (`fallback_email`: subject, design, from, reply_to -- the shape an email
// step's own config has). The sender (server/utils/runAutomationActions.ts)
// asks whatsAppFallbackApplies why WhatsApp did not go out, and sends that
// email only for the reasons below, through the same gates an email step goes
// through: the marketing consent for email, a minor's tutor, the unsubscribe
// link, test mode. Pure, so the decision can be tested without sending.

/**
 * Why a WhatsApp message did not go out, in the terms the fallback decides on.
 *
 * - no_consent: a marketing rule, and they did not accept marketing WhatsApp.
 * - no_phone: no number on their record (or their tutor's).
 * - not_connected: the clinic has not connected WhatsApp.
 * - refused: Meta refused the message (a number not on WhatsApp, among others).
 * - do_not_contact: marked do-not-contact, or a minor with nobody to reach.
 *   Nothing is sent to them on any channel, so never a fallback.
 * - held: a recall held back on purpose (recallHoldReason) -- the point is
 *   not to contact them now, by any channel.
 */
export type WhatsAppMiss = 'no_consent' | 'no_phone' | 'not_connected' | 'refused' | 'do_not_contact' | 'held'

const FALLS_BACK = new Set<WhatsAppMiss>(['no_consent', 'no_phone', 'not_connected', 'refused'])

/** Whether this step sends its email when WhatsApp missed for this reason. */
export function whatsAppFallbackApplies(config: Record<string, any> | null | undefined, miss: WhatsAppMiss | null | undefined): boolean {
  return config?.fallback === 'email' && !!miss && FALLS_BACK.has(miss)
}

/** The email a WhatsApp step sends instead, as an email step's config. */
export function fallbackEmailConfig(config: Record<string, any> | null | undefined): Record<string, any> {
  const email = config?.fallback_email
  return email && typeof email === 'object' ? email : {}
}

/** Why it went by email, for the run's history (People, History): kept in English like every other detail there. */
export function whatsAppMissDetail(miss: WhatsAppMiss): string {
  switch (miss) {
    case 'no_consent':
      return 'they have not accepted marketing WhatsApp'
    case 'no_phone':
      return 'no phone number to send WhatsApp to'
    case 'not_connected':
      return 'WhatsApp is not connected for this clinic'
    case 'refused':
      return 'Meta refused the WhatsApp message'
    case 'do_not_contact':
      return 'they are marked do-not-contact'
    case 'held':
      return 'the recall is on hold'
  }
}

/** The history line of a step that went by email instead: «Enviado por email (sin WhatsApp)» on screen. */
export const SENT_BY_EMAIL_PREFIX = 'Sent by email (no WhatsApp)'

export function sentByEmailDetail(miss: WhatsAppMiss, dryRun = false): string {
  return `${dryRun ? 'Test mode: recorded as an email (no WhatsApp)' : SENT_BY_EMAIL_PREFIX}: ${whatsAppMissDetail(miss)}.`
}

// ------------------------------------------------------------------ who it is from

/**
 * config.from: who the email says it is from. The address stays ours
 * (notifications@quiroflow.com, the verified sending domain); this is only the
 * name beside it.
 *   { kind: 'clinic' }                  -- the clinic's name (the default)
 *   { kind: 'practitioner' }            -- the patient's usual practitioner, else the clinic
 *   { kind: 'custom', name: 'Ana' }     -- a name the clinic writes
 *
 * config.reply_to: where a reply goes.
 *   { kind: 'clinic' }                  -- the clinic's general email (the default)
 *   { kind: 'custom', email: '…' }      -- another address
 */
export type EmailFrom = { kind: 'clinic' } | { kind: 'practitioner' } | { kind: 'custom'; name: string }
export type EmailReplyTo = { kind: 'clinic' } | { kind: 'custom'; email: string }

export const EMAIL_FROM_OPTIONS: { value: EmailFrom['kind']; label: readonly [string, string] }[] = [
  { value: 'clinic', label: ['The clinic', 'La clínica'] },
  { value: 'practitioner', label: ["The patient's usual practitioner", 'El profesional habitual del paciente'] },
  { value: 'custom', label: ['Another name', 'Otro nombre'] },
]

export const EMAIL_REPLY_TO_OPTIONS: { value: EmailReplyTo['kind']; label: readonly [string, string] }[] = [
  { value: 'clinic', label: ["The clinic's email", 'El email de la clínica'] },
  { value: 'custom', label: ['Another address', 'Otra dirección'] },
]

export function emailFromOf(config: Record<string, any> | null | undefined): EmailFrom {
  const f = config?.from
  if (f?.kind === 'practitioner') return { kind: 'practitioner' }
  if (f?.kind === 'custom') return { kind: 'custom', name: String(f.name ?? '') }
  return { kind: 'clinic' }
}

export function emailReplyToOf(config: Record<string, any> | null | undefined): EmailReplyTo {
  const r = config?.reply_to
  if (r?.kind === 'custom') return { kind: 'custom', email: String(r.email ?? '') }
  return { kind: 'clinic' }
}

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/

/**
 * The name and reply-to one email goes out with. Each falls back to the
 * clinic's when the choice has nothing to say (no usual practitioner, a blank
 * custom name, an address that is not one), and to nothing at all -- the
 * sender's own default -- when the clinic has none either.
 */
export function emailSenderFor(
  config: Record<string, any> | null | undefined,
  ctx: { clinicName?: string | null; clinicEmail?: string | null; usualPractitionerName?: string | null },
): { fromName: string | null; replyTo: string | null } {
  const clinicName = (ctx.clinicName ?? '').trim() || null
  const from = emailFromOf(config)
  const fromName =
    from.kind === 'custom' ? from.name.trim() || clinicName : from.kind === 'practitioner' ? (ctx.usualPractitionerName ?? '').trim() || clinicName : clinicName
  const reply = emailReplyToOf(config)
  const clinicEmail = (ctx.clinicEmail ?? '').trim()
  const replyTo = reply.kind === 'custom' && EMAIL.test(reply.email.trim()) ? reply.email.trim() : EMAIL.test(clinicEmail) ? clinicEmail : null
  return { fromName, replyTo }
}

const MISS_ES: Record<WhatsAppMiss, string> = {
  no_consent: 'no aceptó WhatsApp comercial',
  no_phone: 'no tiene teléfono para WhatsApp',
  not_connected: 'la clínica no tiene WhatsApp conectado',
  refused: 'Meta rechazó el mensaje de WhatsApp',
  do_not_contact: 'está marcado como no contactar',
  held: 'la revisión está en espera',
}

/**
 * A run event's detail as the history shows it: a step that went by email
 * instead reads «Enviado por email (sin WhatsApp): no tiene teléfono…» in
 * Spanish. Any other detail is returned as it was stored.
 */
export function runEventDetailText(t: (en: string, es: string) => string, detail: string): string {
  const m = /^(Sent by email \(no WhatsApp\)|Test mode: recorded as an email \(no WhatsApp\)): (.*)\.$/.exec(detail)
  if (!m) return detail
  const miss = (Object.keys(MISS_ES) as WhatsAppMiss[]).find((k) => whatsAppMissDetail(k) === m[2])
  if (!miss) return detail
  const head = m[1] === SENT_BY_EMAIL_PREFIX ? 'Enviado por email (sin WhatsApp)' : 'Modo prueba: registrado como email (sin WhatsApp)'
  return t(detail, `${head}: ${MISS_ES[miss]}.`)
}
