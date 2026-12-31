import type { ComputedRef } from 'vue'
import type { BillingInfoSms } from '~/types/billingInfo'
import { formatBilling } from '~/utils/billing'
import { SMS_MONTHLY_FEE_CENTS, SMS_PRICE_CENTS, smsSentCents } from '~/utils/smsBilling'

/**
 * A US clinic's texts as amounts and rows of the Subscription page's bill.
 * `sms` is null for everyone else, and then all of this is zero or empty.
 */
export function useSmsBill(sms: ComputedRef<BillingInfoSms | null>) {
  const t = useT()
  const { preference: lang } = useLang()

  /** The next invoice's texts, or this month's when that invoice carries none. */
  const lines = computed(() => {
    if (!sms.value) return null
    const { month, sent, nextInvoice } = sms.value
    return nextInvoice ?? { month, sent, sentCents: smsSentCents(sent), feeCents: SMS_MONTHLY_FEE_CENTS, inStripe: false }
  })
  const smsLinesCents = computed(() => (lines.value ? lines.value.feeCents + lines.value.sentCents : 0))
  /** What the next invoice will carry that Stripe has not been told of yet: it is told on the 1st. */
  const smsNotInStripeCents = computed(() => (sms.value?.nextInvoice && !sms.value.nextInvoice.inStripe ? smsLinesCents.value : 0))

  const smsRows = computed(() => {
    if (!lines.value) return []
    const { month, sent, sentCents, feeCents } = lines.value
    const monthName = new Date(`${month}T12:00:00Z`).toLocaleDateString(uiLocaleTag(lang.value), { month: 'long', timeZone: 'UTC' })
    const price = formatBilling(SMS_PRICE_CENTS)
    return [
      { key: 'sms-fee', label: t('Text messages, monthly fee', 'SMS, fijo mensual'), detail: t('Your number and its verification', 'Tu número y su verificación'), amountCents: feeCents },
      {
        key: 'sms-sent',
        label: t('Texts sent', 'SMS enviados'),
        detail: month === sms.value?.month ? t(`${sent} in ${monthName} so far × ${price}`, `${sent} en ${monthName}, hasta hoy × ${price}`) : t(`${sent} in ${monthName} × ${price}`, `${sent} en ${monthName} × ${price}`),
        amountCents: sentCents,
      },
    ]
  })

  return { smsLinesCents, smsNotInStripeCents, smsRows }
}
