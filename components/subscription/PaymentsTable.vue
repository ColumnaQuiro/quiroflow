<script setup lang="ts">
import { formatBilling } from '~/utils/billing'
import { SMS_PRICE_CENTS } from '~/utils/smsBilling'

export interface PaymentEntry {
  saleId: string
  date: string
  product: string
  transactionAmountCents: number
  taxAmountCents: number
  status: 'success' | 'failed' | 'pending'
  method: { brand: string; last4: string | null } | null
  invoiceUrl: string | null
  pdfUrl: string | null
  /** Line by line, only on an invoice that charges texts. */
  lines?: { kind: 'plan' | 'sms_fee' | 'sms_sent'; label: string; amountCents: number; sent?: number; month?: string }[]
}

// Every charge with its invoice, one hairline row each (proposal C): date,
// what it was for, whether it was paid -- grey words, not a pill -- the
// amount IVA included, and the invoice. The PDF when Stripe has one, its
// invoice page otherwise.
const props = defineProps<{ payments: PaymentEntry[]; loading: boolean; firstChargeDate: string | null }>()
defineEmits<{ downloadAll: [] }>()

const t = useT()
const { formatShortDateYear } = useDates()
const { preference: lang } = useLang()

const PAGE = 12
const shown = ref(PAGE)
const visible = computed(() => props.payments.slice(0, shown.value))

type PaymentLine = NonNullable<PaymentEntry['lines']>[number]

function productLabel(p: PaymentEntry) {
  if (!p.lines) return p.product
  const plan = p.lines.find((line) => line.kind === 'plan')
  return plan ? t(`${plan.label} and text messages`, `${plan.label} y SMS`) : t('Text messages', 'SMS')
}
function lineLabel(line: PaymentLine) {
  if (line.kind === 'plan') return line.label
  if (line.kind === 'sms_fee') return t('Text messages, monthly fee', 'SMS, fijo mensual')
  const month = new Date(`${line.month}T12:00:00Z`).toLocaleDateString(uiLocaleTag(lang.value), { month: 'long', timeZone: 'UTC' })
  return t(`${line.sent} texts sent in ${month} × ${formatBilling(SMS_PRICE_CENTS)}`, `${line.sent} SMS enviados en ${month} × ${formatBilling(SMS_PRICE_CENTS)}`)
}

function statusLabel(p: PaymentEntry) {
  return p.status === 'success' ? t('Paid', 'Pagado') : p.status === 'failed' ? t('Failed', 'Fallido') : t('Pending', 'Pendiente')
}
</script>

<template>
  <section data-cy="subscription-payments">
    <div class="flex items-center gap-1 pb-2">
      <h3 class="inline-flex flex-1 items-center gap-1 text-[13px] font-normal text-ink-muted">
        {{ t('Payments', 'Pagos') }}
        <UiHelpIcon :text="withoutIva(t('Every charge, with its invoice. Amounts include IVA.', 'Todos los cargos, con su factura. Los importes incluyen IVA.'))" />
      </h3>
      <SubscriptionOutboundLink v-if="payments.length" as="button" @click="$emit('downloadAll')">{{ t('Download all', 'Descargar todas') }}</SubscriptionOutboundLink>
    </div>

    <div v-if="loading" class="flex flex-col gap-2">
      <UiSkeleton v-for="n in 4" :key="n" class="h-11 w-full rounded-ctlSm" />
    </div>

    <p v-else-if="payments.length === 0" class="border-t border-line-row py-4 text-[14px] text-ink-muted">
      {{ t('No payments yet.', 'Todavía no hay pagos.') }}
      <template v-if="firstChargeDate">{{ t(`The first is on ${formatShortDateYear(firstChargeDate)}.`, `El primero será el ${formatShortDateYear(firstChargeDate)}.`) }}</template>
    </p>

    <template v-else>
      <div class="border-b border-line-row">
        <div v-for="p in visible" :key="p.saleId" class="border-t border-line-row" data-cy="subscription-payment-row">
          <div class="flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-[14.5px] text-ink-900">
            <span class="w-[110px] shrink-0 text-[14px] text-ink-muted sm:w-[140px]">{{ formatShortDateYear(p.date) }}</span>
            <span class="min-w-0 flex-1" :class="{ truncate: !p.lines }">{{ productLabel(p) }}</span>
            <span class="hidden w-[90px] shrink-0 text-[14px] sm:block" :class="p.status === 'failed' ? 'text-danger-text' : 'text-ink-muted'">{{ statusLabel(p) }}</span>
            <span class="w-[100px] shrink-0 text-right tabular-nums">{{ formatBilling(p.transactionAmountCents) }}</span>
            <UiIconBtn
              v-if="p.pdfUrl || p.invoiceUrl"
              icon="download"
              size="md"
              :to="(p.pdfUrl ?? p.invoiceUrl)!"
              :label="t(`Download the invoice for ${p.product}`, `Descargar la factura de ${p.product}`)"
              target="_blank"
            />
            <span v-else class="w-8 shrink-0" aria-hidden="true" />
          </div>
          <ul v-if="p.lines" class="flex flex-col gap-2 pb-4 text-[14px] text-ink-muted sm:pl-[156px]">
            <li v-for="(line, i) in p.lines" :key="i" class="flex gap-4 pr-[52px]" data-cy="subscription-payment-line">
              <span class="min-w-0 flex-1">{{ lineLabel(line) }}</span>
              <span class="w-[100px] shrink-0 text-right tabular-nums">{{ formatBilling(line.amountCents) }}</span>
            </li>
          </ul>
        </div>
      </div>
      <UiBtn v-if="payments.length > shown" variant="link" tone="ink" size="lg" class="mt-3" @click="shown += PAGE">
        {{ t(`Show more (${payments.length - shown})`, `Ver más (${payments.length - shown})`) }}
      </UiBtn>
    </template>
  </section>
</template>
