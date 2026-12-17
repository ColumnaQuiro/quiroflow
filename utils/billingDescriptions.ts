// What a line on an invoice says it is for.
//
// These are STORED, on rows that end up on a factura and, from 2027, in what
// gets transmitted to the AEAT. They are records of what was billed, not
// labels on a screen -- so they must not be built with t(), whose answer
// depends on the UI language of whoever happened to be logged in.
//
// They were. `${package_name} — ${t('session', 'sesión')}` produced
// "Bono 12 sesiones — session" on 14 Sep 2026, in English, on a Spanish
// clinic's invoice, because one person had the app in English that afternoon.
// Every other line that week says "sesión". The invoice is not wrong about
// the money, but the same event is described two ways depending on who was
// at the screen, and nothing downstream can group them.
//
// Spanish, fixed: Columnaquiro invoices in Spanish and a factura is a Spanish
// fiscal document. If QuiroFlow ever bills a clinic that works in another
// language, this is where that belongs -- per ACCOUNT, from a setting, not
// per viewer.

import { formatMoney, type MoneyCurrency } from './money'

/** A visit drawn from a bono, as it reads on the invoice. */
export function bonoSessionDescription(packageName: string): string {
  return `${packageName} — sesión`
}

/**
 * A refund line, with the receipt it reverses.
 *
 * "Refund" was hardcoded English here while the reason beside it was typed in
 * Spanish by reception -- "Refund (INV-3480) — sesión ya cubierta por el
 * bono". Half a sentence in each language, on a rectificativa.
 */
export function refundDescription(invoiceNumber: string | null, reason: string): string {
  const trimmed = reason.trim()
  // Null for a payment refunded with no receipt behind it -- most imported
  // PracticeHub money (see utils/paymentRefund). "Reembolso (null)" is not a
  // description of anything.
  if (!invoiceNumber) return trimmed ? `Reembolso — ${trimmed}` : 'Reembolso'
  return trimmed ? `Reembolso (${invoiceNumber}) — ${trimmed}` : `Reembolso — ${invoiceNumber}`
}

/**
 * A payment toward a bono, as the share of it the money buys.
 *
 * Built in two places -- useFacturas() at the desk and issueFacturaServer()
 * for Stripe instalments and gift vouchers -- and it was English in both:
 * "Bono 10 sesiones — €380.00 of €380.00 (10 of 10 sessions)", on a Spanish
 * factura, whichever language the screen was in. Now one function, Spanish
 * and with Spanish amounts like the rest of the app (formatMoney), for the
 * reasons at the top of this file.
 *
 * Rounded down: a payment that covers five and a half sessions has bought
 * five, and claiming six would hand over a session that has not been paid for.
 */
//
// A payment that is exactly one plazo of a bono sold in plazos says which:
// "Bono 10 sesiones — plazo 2 de 2: 250,00 € de 500,00 € (5 de 10 sesiones)".
//
// `currency` is the account's (accounts.region); a screen leaves it out and
// formatMoney finds it, the server passes it (server/utils/accountMoney.ts).
export function bonoPaymentDescription(
  packageName: string,
  amountCents: number,
  priceCents: number,
  sessionsTotal: number,
  installment?: { number: number; of: number } | null,
  currency?: MoneyCurrency,
): string {
  const covered = priceCents > 0 ? Math.floor((amountCents / priceCents) * sessionsTotal) : 0
  const sessions = sessionsTotal === 1 ? 'sesión' : 'sesiones'
  const plazo = installment ? `plazo ${installment.number} de ${installment.of}: ` : ''
  return `${packageName} — ${plazo}${formatMoney(amountCents, { currency })} de ${formatMoney(priceCents, { currency })} (${covered} de ${sessionsTotal} ${sessions})`
}
