<script setup lang="ts">
import { lineConcept, type CollabLine } from '../../utils/collabMonth'
import type { CollabMonthData } from '../../composables/useCollabMonth'

// «Sin justificante»: the month's Bizum, card and transfer payments with no
// proof. Adding the photo or the PDF takes the line off.
const props = defineProps<{ data: CollabMonthData }>()
const { t, labelFor, monthName, locale } = useCollabText()
const lines = computed(() => props.data.lines.filter((l) => l.missing.length))
const count = computed(() => lines.value.reduce((s, l) => s + l.missing.length, 0))
const cents = computed(() => lines.value.reduce((s, l) => s + l.missing.reduce((x, m) => x + m.cents, 0), 0))
const day = (iso: string) => new Date(iso).toLocaleDateString(locale.value, { day: 'numeric', month: 'short' })
const sumOf = (l: CollabLine) => l.missing.reduce((s, m) => s + m.cents, 0)
function done(l: CollabLine) {
  l.receipts.push(...l.missing.map((m) => m.paymentId))
  l.missing = []
}
</script>

<template>
  <div data-cy="receipts">
    <h2 class="flex items-center gap-1 text-[18px] font-semibold tracking-tightTitle text-ink-900">{{ t('Without a receipt', 'Sin justificante') }}<UiInfoTip :text="data.owner ? t('When the photo or the PDF is uploaded, the line leaves this list.', 'Al subir la foto o el PDF, la línea sale de esta lista.') : t('You only see your own payments. When the photo or the PDF is uploaded, the line leaves this list.', 'Solo ves tus cobros. Al subir la foto o el PDF, la línea sale de esta lista.')" /></h2>
    <p class="mt-1 text-[13.5px] text-ink-muted" data-cy="receipts-count">{{ count === 1 ? t(`1 payment in ${monthName(data.month)}, ${formatMoney(cents)}`, `1 cobro de ${monthName(data.month)}, ${formatMoney(cents)}`) : t(`${count} payments in ${monthName(data.month)}, ${formatMoney(cents)}`, `${count} cobros de ${monthName(data.month)}, ${formatMoney(cents)}`) }}</p>
    <ul class="mt-3">
      <li v-for="l in lines" :key="l.id" class="flex items-center gap-4 border-b border-line-divider py-3" data-cy="receipts-row">
        <div class="min-w-0 flex-1">
          <p class="truncate text-[14.5px] text-ink-900">{{ data.patients[l.patientId ?? ''] ?? t('No patient', 'Sin paciente') }}</p>
          <p class="mt-0.5 text-[13px] text-ink-muted">{{ [day(l.at), l.missing.map((m) => labelFor(m.method)).join(' + '), lineConcept(l, t)].join(' · ') }}</p>
        </div>
        <span class="shrink-0 text-[14px] tabular-nums text-ink-900">{{ formatMoney(sumOf(l)) }}</span>
        <CollabReceiptUpload :payment-ids="l.missing.map((m) => m.paymentId)" :patient-id="l.patientId" @done="done(l)" />
      </li>
    </ul>
  </div>
</template>
