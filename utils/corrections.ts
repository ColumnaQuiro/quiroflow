// What the database's refusals to a correction (20261226212838) mean on
// screen. Each one raises with a hint; anything without one is shown as it
// came, because hiding it would leave a button that does nothing.
type T = (en: string, es: string) => string

export function correctionErrorText(error: { hint?: string | null; message?: string } | null | undefined, t: T): string {
  switch (error?.hint) {
    case 'processor':
      return t('This payment was charged by card online or by direct debit, so it did happen. Choose that the money was returned.', 'Este pago se cobró por internet o por domiciliación, así que sí se hizo. Elige que se ha devuelto el dinero.')
    case 'refunded':
      return t('Part of this payment has already been returned. Choose that the money was returned.', 'Ya se ha devuelto una parte de este pago. Elige que se ha devuelto el dinero.')
    case 'has_autopay':
      return t('This bono has automatic payments running. Cancel them first.', 'Este bono tiene un pago automático en marcha. Cancélalo antes.')
    case 'already_gifted':
      return t('This bono is already a gift.', 'Este bono ya está regalado.')
    case 'too_few_sessions':
      return t('That bono has fewer sessions than have already been used.', 'Ese bono tiene menos sesiones de las que ya se han usado.')
    case 'too_much':
      return t('The payments on this bono do not cover that refund. Leave it as credit.', 'Los pagos de este bono no cubren esa devolución. Déjalo como saldo a favor.')
    case 'method':
      return t('Choose how the money was returned.', 'Elige cómo se ha devuelto el dinero.')
    case 'nif_required':
      return t('A full factura needs the NIF.', 'Una factura completa necesita el NIF.')
    case 'incomplete':
      return t('A factura needs a name and a concept.', 'La factura necesita un nombre y un concepto.')
    case 'annulled':
      return t('This factura is annulled.', 'Esta factura está anulada.')
    case 'settled':
      return t('This factura has nothing left to correct: it was refunded in full.', 'A esta factura no le queda nada que corregir: se devolvió entera.')
    case 'not_completed':
      return t('This visit is no longer marked done.', 'Esta visita ya no está marcada como hecha.')
    case 'partly_refunded':
      return t('Part of this visit has already been returned. Return the rest from the Money tab first.', 'Ya se ha devuelto una parte de esta visita. Devuelve antes el resto desde la pestaña Dinero.')
    case 'mixed_credit':
      return t('This visit was paid from credit together with a product. Correct it from the Money tab.', 'Esta visita se pagó con saldo junto a un producto. Corrígela desde la pestaña Dinero.')
    case 'invoice':
      return t(
        "You can't void this visit's charge: your role only edits receipts on the day they were made. Ask someone who can edit past receipts.",
        'No puedes anular el cargo de esta visita: tu rol solo edita recibos del mismo día. Pídeselo a alguien que pueda editar recibos anteriores.',
      )
    case 'payments':
      return t('Your role does not allow correcting payments.', 'Tu rol no permite corregir pagos.')
    case 'bono':
    case 'bono_session':
      return t("Your role can't give sessions back to a bono.", 'Tu rol no permite devolver sesiones a un bono.')
    default:
      return error?.message || t('It was not saved. Try again.', 'No se ha guardado. Inténtalo de nuevo.')
  }
}

/** "en efectivo", "con tarjeta": a payment method inside a sentence. */
export function paidWithPhrase(method: string, name: string, t: T): string {
  switch (method) {
    case 'cash':
      return t('in cash', 'en efectivo')
    case 'card':
      return t('by card', 'con tarjeta')
    case 'transfer':
      return t('by bank transfer', 'por transferencia')
    case 'bizum':
      return t('by Bizum', 'por Bizum')
    case 'direct_debit':
      return t('by direct debit', 'por domiciliación')
    default:
      return `(${name})`
  }
}

/** What happened to money already recorded. */
export type PaymentOutcome = 'not_made' | 'refunded' | 'credit'
