<script setup lang="ts">
import type { BillingInfoSms } from '~/types/billingInfo'
import { formatBilling } from '~/utils/billing'
import { SMS_PRICE_CENTS, smsSentCents } from '~/utils/smsBilling'
import { usPhoneDisplay } from '~/utils/smsText'

// The texts a US clinic has sent this month and what they cost so far, under
// the plan (canvas VifiR37gfdTYHw4LD6p3G1). Only for a clinic with a number of
// its own: nobody else sees that texts exist.
const props = defineProps<{ sms: BillingInfoSms }>()

const t = useT()
const { formatLongDate } = useDates()
const { preference: lang } = useLang()

const monthName = computed(() => new Date(`${props.sms.month}T12:00:00Z`).toLocaleDateString(uiLocaleTag(lang.value), { month: 'long', timeZone: 'UTC' }))
</script>

<template>
  <section class="flex flex-col gap-3 rounded-[16px] border border-line bg-surface px-6 py-[22px]" :aria-label="t('Text messages', 'SMS')" data-cy="subscription-sms">
    <div class="flex items-center gap-1">
      <h3 class="text-[16px] font-semibold text-ink-900">{{ t('Text messages', 'SMS') }}</h3>
      <UiHelpIcon :text="t('A long text counts as 2 or more. The ones you receive are free.', 'Un mensaje largo cuenta como 2 o más SMS. Los que recibes son gratis.')" />
      <p class="ml-auto text-[13px] tabular-nums text-ink-muted">{{ usPhoneDisplay(sms.phoneNumber) }}</p>
    </div>
    <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span class="text-[30px] font-semibold tracking-[-0.02em] tabular-nums text-ink-900" data-cy="subscription-sms-sent">{{ sms.sent.toLocaleString(uiLocaleTag(lang)) }}</span>
      <span class="flex-1 text-[14px] text-ink-muted">{{ t(`sent in ${monthName}`, `enviados en ${monthName}`) }}</span>
      <span class="text-[30px] font-semibold tracking-[-0.02em] tabular-nums text-ink-900" data-cy="subscription-sms-cost">{{ formatBilling(smsSentCents(sms.sent)) }}</span>
    </div>
    <div class="flex flex-wrap justify-between gap-x-4 gap-y-1 text-[13px] text-ink-muted">
      <span>{{ t(`${formatBilling(SMS_PRICE_CENTS)} per text`, `${formatBilling(SMS_PRICE_CENTS)} por SMS`) }}</span>
      <span v-if="sms.billedOn" data-cy="subscription-sms-billed-on">{{ t(`added to the invoice of ${formatLongDate(sms.billedOn)}`, `se suman a la factura del ${formatLongDate(sms.billedOn)}`) }}</span>
    </div>
  </section>
</template>
