<script setup lang="ts">
import { formatBilling } from '~/utils/billing'

// A payment that bounced: one box, one sentence of what happened, one of
// what happens next, and the reassurance. The card is updated from the
// payment card beside the plan. The page does not turn red: a clinic whose
// card bounced needs to find the fix, not be shouted at.
defineProps<{
  amountCents: number | null
  attemptedOn: string | null
  declineReason: string | null
  nextAttemptAt: string | null
  cancelAt: string | null
  invoiceUrl: string | null
}>()

const t = useT()
const { formatLongDate } = useDates()
</script>

<template>
  <SubscriptionNotice
    tone="danger"
    :title="amountCents !== null && attemptedOn
      ? t(`We could not charge ${formatBilling(amountCents)} on ${formatLongDate(attemptedOn)}`, `No pudimos cobrar ${formatBilling(amountCents)} el ${formatLongDate(attemptedOn)}`)
      : t('Your last payment failed', 'Tu último pago fue rechazado')"
    data-cy="subscription-failed-notice"
  >
    <template v-if="declineReason">{{ declineReason + ' ' }}</template>
    <template v-if="nextAttemptAt">{{ t(`We try again on ${formatLongDate(nextAttemptAt)}.`, `Lo volvemos a intentar el ${formatLongDate(nextAttemptAt)}.`) + ' ' }}</template>
    <template v-else>{{ t('We will try the card again automatically.', 'Volveremos a intentar el cobro automáticamente.') + ' ' }}</template>
    <!-- Only when Stripe is actually configured to cancel. Inventing a
         cut-off date is worse than not naming one: a clinic would plan
         around it. -->
    <template v-if="cancelAt">{{ t(`If it keeps failing, access ends on ${formatLongDate(cancelAt)}.`, `Si sigue fallando, el acceso termina el ${formatLongDate(cancelAt)}.`) + ' ' }}</template>
    <template v-else>{{ t('Access continues while we keep retrying.', 'El acceso continúa mientras seguimos reintentando.') + ' ' }}</template>
    {{ t('Your calendar and your patient records stay safe.', 'Tu agenda y los historiales siguen a salvo.') }}
    <template v-if="invoiceUrl" #actions>
      <SubscriptionOutboundLink :href="invoiceUrl">{{ t('View the failed invoice', 'Ver la factura rechazada') }}</SubscriptionOutboundLink>
    </template>
  </SubscriptionNotice>
</template>
