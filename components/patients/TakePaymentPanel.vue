<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { todayPaymentDate } from '../../utils/paymentDate'
import type { TakePaymentInput } from '../../composables/useTakePayment'

// Take a payment against an unpaid receipt, in one short form: the staff app's
// Pagos. The web's Cobrar (ChargeSheet) asks the same questions in its own
// layout; the rules and the writes are the same ones (useTakePayment).
// `taken` once the money is recorded; `keepOpen` when something is left to
// say, so its message stays on screen. The tab reloads either way.
const props = defineProps<TakePaymentInput>()
const emit = defineEmits<{ taken: [keepOpen: boolean] }>()

const t = useT()
const { paymentMethods, invoiceId, taking, error, date, rows, addRow, removeRow, totalCents, dueCents, split, leftOverCents, takePayment } = useTakePayment(props, (keepOpen) => emit('taken', keepOpen))

// Ties each visible <label> to the field under it (for/id).
const fieldId = useId()
</script>

<template>
  <div>
    <PatientsExcessCreditNotice v-if="leftOverCents > 0" :patient-id="patientId" :cents="leftOverCents" @close="emit('taken', false)" />
    <form v-else-if="unpaidInvoices.length > 0" class="space-y-2" @submit.prevent="takePayment">
      <div>
        <label :for="`${fieldId}-paymentInvoiceId`" class="block text-[11px] text-ink-muted">{{ t('Receipt', 'Recibo') }}</label>
        <UiSelect :id="`${fieldId}-paymentInvoiceId`" v-model="invoiceId" size="sm" class="mt-0.5">
          <option v-for="inv in unpaidInvoices" :key="inv.id" :value="inv.id">{{ inv.invoice_number }} ({{ formatMoney(inv.total_cents) }})</option>
        </UiSelect>
      </div>
      <div>
        <label :for="`${fieldId}-paymentDate`" class="block text-[11px] text-ink-muted">{{ t('Date paid', 'Fecha del pago') }}</label>
        <UiDateInput :id="`${fieldId}-paymentDate`" v-model="date" :max="todayPaymentDate()" data-cy="take-payment-date" size="sm" class="mt-0.5" />
      </div>

      <!-- One row per payment method -- usually just one, but "+ split
           payment" adds another so a patient paying part cash, part card
           only needs a single "Record payment" click. -->
      <div v-for="(row, i) in rows" :key="i" class="flex flex-wrap items-end gap-2">
        <div>
          <label :for="`${fieldId}-amount-${i}`" class="block text-[11px] text-ink-muted">{{ withCurrencySymbol(t('Amount (€)', 'Importe (€)')) }}</label>
          <UiInput :id="`${fieldId}-amount-${i}`" v-model="row.amount" type="number" min="0" step="0.01" size="sm" class="mt-0.5 w-24" />
        </div>
        <div>
          <label :for="`${fieldId}-method-${i}`" class="block text-[11px] text-ink-muted">{{ t('Method', 'Método') }}</label>
          <UiSelect :id="`${fieldId}-method-${i}`" v-model="row.method" size="sm" class="mt-0.5">
            <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
            <!-- Not one of the configured methods: this spends the
                 patient's own balance rather than taking money, so it is
                 offered separately and only when there is some. -->
            <option value="credit" :disabled="spendableCreditCents <= 0">
              {{ t('Credit on account', 'Crédito en cuenta') }}
              ({{ spendableCreditCents > 0 ? `${formatMoney(spendableCreditCents)} ${t('available', 'disponible')}` : t('none available', 'sin crédito') }})
            </option>
          </UiSelect>
        </div>
        <UiBtn v-if="rows.length > 1" variant="link" tone="muted" size="sm" class="mb-1" @click="removeRow(i)">
          {{ t('Remove', 'Quitar') }}
        </UiBtn>
      </div>

      <p v-if="split.accountCents > 0 && !split.creditOver" class="text-[12px] text-ink-muted" data-cy="payment-excess">
        {{ t(`${formatMoney(dueCents)} pays this receipt and ${formatMoney(split.accountCents)} stays as the patient’s credit.`, `${formatMoney(dueCents)} pagan este recibo y ${formatMoney(split.accountCents)} quedan como saldo a favor.`) }}
      </p>
      <div class="flex flex-wrap items-center gap-3 pt-1">
        <UiBtn variant="link" tone="muted" size="sm" @click="addRow">
          + {{ t('Split into another method', 'Dividir en otro método') }}
        </UiBtn>
        <span v-if="rows.length > 1" class="text-[11.5px] text-ink-faint">{{ t('Total:', 'Total:') }} {{ formatMoney(totalCents) }}</span>
        <UiBtn variant="primary" size="sm" :disabled="!invoiceId || totalCents <= 0 || taking" @click="takePayment">
          {{ taking ? t('Recording…', 'Registrando…') : t('Record payment', 'Registrar pago') }}
        </UiBtn>
      </div>
    </form>
    <p v-else class="text-[12.5px] text-ink-faint">{{ t('No unpaid receipts to take a payment against.', 'No hay recibos pendientes contra los que registrar un pago.') }}</p>
    <p v-if="error" class="mt-2 text-[12px] text-danger-text">{{ error }}</p>
  </div>
</template>
