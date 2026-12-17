<script setup lang="ts">
import { formatBilling } from '~/utils/billing'

// "What you pay": one row per line of the bill and the total, ex-IVA with
// the IVA figure beside it (proposal C). The monthly / annual switch sits in
// its header; switching is a plan change with Stripe's own preview, so it
// opens Change plan on that cadence rather than changing anything here.
export interface PriceRow {
  key: string
  label: string
  detail?: string | null
  amountCents: number
  /** A pencil at the end of the row: the seats, changed from Change plan. */
  editLabel?: string | null
}

defineProps<{
  title: string
  help?: string | null
  interval: 'monthly' | 'annual'
  /** "Anual · ahorra 10 %"; null hides the switch. */
  annualLabel: string | null
  canChange: boolean
  rows: PriceRow[]
  totalLabel: string
  totalCents: number
  totalNote: string
}>()
const emit = defineEmits<{ interval: [value: 'monthly' | 'annual']; edit: [key: string] }>()

const t = useT()
</script>

<template>
  <section data-cy="subscription-price-rows">
    <div class="flex flex-wrap items-center gap-2 pb-2">
      <h3 class="inline-flex flex-1 items-center gap-1 text-[13px] font-normal text-ink-muted">
        {{ title }}
        <UiHelpIcon v-if="help" :text="help" />
      </h3>
      <div v-if="annualLabel" class="inline-flex rounded-[9px] bg-chip-bg p-[3px]" role="group" :aria-label="t('Billing cycle', 'Forma de pago')">
        <button
          v-for="opt in (['monthly', 'annual'] as const)"
          :key="opt"
          type="button"
          class="h-[30px] rounded-[7px] px-3.5 text-[14px] disabled:cursor-default"
          :class="interval === opt ? 'bg-surface font-medium text-ink-900 shadow-[0_1px_2px_rgba(21,23,30,0.12)]' : 'text-ink-muted hover:text-ink-900'"
          :aria-pressed="interval === opt"
          :disabled="!canChange && interval !== opt"
          :data-cy="`subscription-interval-${opt}`"
          @click="interval !== opt && emit('interval', opt)"
        >
          {{ opt === 'monthly' ? t('Monthly', 'Mensual') : annualLabel }}
        </button>
      </div>
    </div>
    <div class="border-b border-line-row">
      <div v-for="row in rows" :key="row.key" class="flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-row py-2.5 text-[14.5px] text-ink-900" :data-cy="`subscription-line-${row.key}`">
        <span class="min-w-[180px] sm:w-[240px] sm:flex-none">{{ row.label }}</span>
        <span class="min-w-0 flex-1 text-[14px] leading-[1.45] text-ink-muted">{{ row.detail }}</span>
        <span class="w-[110px] text-right tabular-nums">{{ formatBilling(row.amountCents) }}</span>
        <button
          v-if="row.editLabel && canChange"
          type="button"
          class="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-ink-muted hover:bg-surface-subtle hover:text-ink-900"
          :aria-label="row.editLabel"
          :title="row.editLabel"
          @click="emit('edit', row.key)"
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.5 2.8l2.7 2.7L6 12.7l-3.3.6.6-3.3z" /></svg>
        </button>
        <span v-else-if="rows.some((r) => r.editLabel) && canChange" class="w-8" aria-hidden="true" />
      </div>
      <div class="flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-row py-2.5 text-ink-900" data-cy="subscription-line-total">
        <span class="min-w-[180px] text-[14.5px] font-semibold sm:w-[240px] sm:flex-none">{{ totalLabel }}</span>
        <span class="min-w-0 flex-1 text-[14px] text-ink-muted">{{ totalNote }}</span>
        <span class="w-[110px] text-right text-[16px] font-semibold tabular-nums">{{ formatBilling(totalCents) }}</span>
        <span v-if="rows.some((r) => r.editLabel) && canChange" class="w-8" aria-hidden="true" />
      </div>
    </div>
  </section>
</template>
