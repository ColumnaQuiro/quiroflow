// What Meta says when a clinic's WhatsApp number is cut off QuiroFlow, and how
// that reads to a person. Pure, so tests/unit holds it to Meta's documented
// values (account_update webhook reference).

/** account_update's value, as much of it as says something about the connection. */
export interface MetaAccountUpdate {
  event?: string
  disconnection_info?: { reason?: string; initiated_by?: string }
  ban_info?: { waba_ban_state?: string }
}

/** The event stored when a refused send, not a webhook, is what told us. */
export const SEND_REFUSED = 'SEND_REFUSED'

/**
 * What an account_update means for the connection:
 *
 * - 'lost': it is gone, and Meta says so outright.
 * - 'check': access was taken away from *a* partner or app, which may not be
 *   this one (a clinic leaving its previous provider), so Meta is asked.
 * - 'restored': it works again.
 * - null: nothing to do with it (pricing tiers, verification, ad accounts).
 */
export function accountUpdateMeans(update: MetaAccountUpdate | undefined): 'lost' | 'check' | 'restored' | null {
  switch (update?.event) {
    case 'ACCOUNT_OFFBOARDED':
    case 'ACCOUNT_DELETED':
      return 'lost'
    case 'PARTNER_REMOVED':
      // Meta only explains itself for a number shared with the phone app.
      return update.disconnection_info?.reason ? 'lost' : 'check'
    case 'PARTNER_APP_UNINSTALLED':
      return 'check'
    case 'DISABLED_UPDATE':
      if (update.ban_info?.waba_ban_state === 'DISABLE') return 'lost'
      return update.ban_info?.waba_ban_state === 'REINSTATE' ? 'restored' : null
    case 'ACCOUNT_RECONNECTED':
      return 'restored'
    default:
      return null
  }
}

/**
 * Whether Meta refused a call on the number because it is no longer ours to
 * use, rather than because of the message: the number is not there for this
 * token (100, subcode 33), or the token is dead (190). Anything about one
 * message or template is 13xxxx. Not 10 ("Application does not have
 * permission"): a number can refuse sends that way and still receive.
 */
export function numberIsGone(err: unknown): boolean {
  const e = (err as { data?: { error?: { code?: number; error_subcode?: number } } } | undefined)?.data?.error
  if (!e) return false
  return e.code === 190 || (e.code === 100 && e.error_subcode === 33)
}

const REASONS = {
  device: {
    en: 'WhatsApp Business was set up again on the phone, or on another one.',
    es: 'WhatsApp Business se volvió a registrar en el móvil, o en otro distinto.',
  },
  number: { en: 'The phone number was changed.', es: 'Se cambió el número de teléfono.' },
  consumer: {
    en: 'The number was moved to the ordinary WhatsApp app.',
    es: 'El número se pasó a la app normal de WhatsApp.',
  },
  inactive: {
    en: 'WhatsApp Business was not opened on the phone for about two weeks.',
    es: 'WhatsApp Business no se abrió en el móvil durante unas dos semanas.',
  },
  closed: { en: 'The WhatsApp account was deleted or closed.', es: 'La cuenta de WhatsApp se eliminó o se cerró.' },
  disabled: { en: 'Meta disabled the WhatsApp account.', es: 'Meta desactivó la cuenta de WhatsApp.' },
  access: {
    en: "QuiroFlow's access was removed in Meta.",
    es: 'Se quitó el acceso de QuiroFlow en Meta.',
  },
  unknown: { en: 'Meta did not say why.', es: 'Meta no dijo por qué.' },
}

/** Why, in a sentence the clinic can act on. */
export function disconnectionReason(event: string, reason: string | null): { en: string; es: string } {
  switch (reason) {
    case 'USER_RE_REGISTERED':
      return REASONS.device
    case 'CHANGE_NUMBER':
      return REASONS.number
    case 'BUSINESS_DOWNGRADE':
      return REASONS.consumer
    case 'PRIMARY_INACTIVITY':
    case 'COMPANION_INACTIVITY':
      return REASONS.inactive
    case 'ACCOUNT_DISCONNECTED':
      return REASONS.closed
  }
  switch (event) {
    case 'ACCOUNT_OFFBOARDED':
      return REASONS.device
    case 'ACCOUNT_DELETED':
      return REASONS.closed
    case 'DISABLED_UPDATE':
      return REASONS.disabled
    case 'PARTNER_REMOVED':
    case 'PARTNER_APP_UNINSTALLED':
      return REASONS.access
    default:
      return REASONS.unknown
  }
}
