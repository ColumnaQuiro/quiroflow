<script setup lang="ts">
import { formatBilling } from '~/utils/billing'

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
}

// Every charge with its invoice, one hairline row each (proposal C): date,
// what it was for, whether it was paid -- grey words, not a pill -- the
// amount IVA included, and the invoice. The PDF when Stripe has one, its
// invoice page otherwise.
const props = defineProps<{ payments: PaymentEntry[]; loading: boolean; firstChargeDate: string | null }>()
defineEmits<{ downloadAll: [] }>()

const t = useT()
const { formatShortDateYear } = useDates()

const PAGE = 12
const shown = ref(PAGE)
const visible = computed(() => props.payments.slice(0, shown.value))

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
        <div v-for="p in visible" :key="p.saleId" class="flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-row py-2.5 text-[14.5px] text-ink-900" data-cy="subscription-payment-row">
          <span class="w-[110px] shrink-0 text-[14px] text-ink-muted sm:w-[140px]">{{ formatShortDateYear(p.date) }}</span>
          <span class="min-w-0 flex-1 truncate">{{ p.product }}</span>
          <span class="hidden w-[90px] shrink-0 text-[14px] sm:block" :class="p.status === 'failed' ? 'text-danger-text' : 'text-ink-muted'">{{ statusLabel(p) }}</span>
          <span class="w-[100px] shrink-0 text-right tabular-nums">{{ formatBilling(p.transactionAmountCents) }}</span>
          <a
            v-if="p.pdfUrl || p.invoiceUrl"
            :href="(p.pdfUrl ?? p.invoiceUrl)!"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-ink-muted hover:bg-surface-subtle hover:text-ink-900"
            :aria-label="t(`Download the invoice for ${p.product}`, `Descargar la factura de ${p.product}`)"
            :title="t(`Download the invoice for ${p.product}`, `Descargar la factura de ${p.product}`)"
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v7.5M4.8 7l3.2 3.2L11.2 7M3 13.5h10" /></svg>
          </a>
          <span v-else class="w-8 shrink-0" aria-hidden="true" />
        </div>
      </div>
      <button
        v-if="payments.length > shown"
        type="button"
        class="mt-3 text-[14px] text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900"
        @click="shown += PAGE"
      >
        {{ t(`Show more (${payments.length - shown})`, `Ver más (${payments.length - shown})`) }}
      </button>
    </template>
  </section>
</template>
