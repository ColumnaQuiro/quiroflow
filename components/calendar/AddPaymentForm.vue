<script setup lang="ts">
// «Añadir un pago» inside a visit that is already done: what it was for, how
// much, how and which day (composables/useAddPayment.ts does the writing).
// In the Cobro column of the visit's window and in the staff app's sheet
// (`touch`: bigger rows and fields). It has no button of its own: the
// window's one button saves it.
const props = defineProps<{ pay: ReturnType<typeof useAddPayment>; touch?: boolean }>()
const t = useT()
const { targets, targetId, amount, method, methods, date, saving, outcome, closedCash, pick } = props.pay

const fieldClass = computed(() => `w-full min-w-0 rounded-ctl border border-line-control bg-surface text-ink-900 disabled:opacity-60 ${props.touch ? 'h-12 px-3.5 text-[16px]' : 'h-[38px] px-3 text-[13.5px]'}`)
const labelClass = 'flex min-w-0 flex-col gap-1.5 text-[12.5px] text-ink-muted'
</script>

<template>
  <div class="flex flex-col gap-4" data-cy="add-payment-form">
    <div role="radiogroup" :aria-label="t('What the payment is for', 'Para qué es el pago')" class="flex flex-col">
      <span class="pb-1 text-[12.5px] text-ink-muted" aria-hidden="true">{{ t('What it is for', 'Para qué es') }}</span>
      <button
        v-for="o in targets"
        :key="o.id"
        type="button"
        role="radio"
        :aria-checked="targetId === o.id"
        :disabled="saving"
        class="flex w-full items-center gap-3 border-b border-line-row text-left disabled:opacity-60"
        :class="touch ? 'min-h-[60px]' : 'min-h-[54px]'"
        data-cy="add-payment-target"
        @click="pick(o.id)"
      >
        <span aria-hidden="true" class="h-4 w-4 shrink-0 rounded-full" :class="targetId === o.id ? 'border-[5px] border-ink-900' : 'border border-line-control'" />
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="truncate text-ink-900" :class="touch ? 'text-[15.5px]' : 'text-[13.5px]'">{{ o.title }}</span>
          <span class="text-[12.5px] text-ink-muted">{{ o.note }}</span>
        </span>
      </button>
    </div>
    <div class="grid grid-cols-2 gap-3">
      <label :class="labelClass">
        {{ withCurrencySymbol(t('Amount (€)', 'Importe (€)')) }}
        <input v-model="amount" type="text" inputmode="decimal" autocomplete="off" :disabled="saving" :class="fieldClass" class="tabular-nums" data-cy="add-payment-amount" />
      </label>
      <label :class="labelClass">
        {{ t('Payment method', 'Forma de pago') }}
        <select v-model="method" :disabled="saving" :class="fieldClass" data-cy="add-payment-method">
          <option v-for="m in methods" :key="m.key" :value="m.key">{{ m.name }}</option>
        </select>
      </label>
    </div>
    <label :class="labelClass">
      {{ t('Date paid', 'Fecha del pago') }}
      <input v-model="date" type="date" :max="todayPaymentDate()" :disabled="saving" :class="fieldClass" data-cy="add-payment-date" />
    </label>
    <p v-if="outcome" class="text-[12.5px] leading-normal text-ink-muted" aria-live="polite" data-cy="add-payment-outcome">{{ outcome }}</p>
    <p v-if="closedCash" class="text-[12.5px] leading-normal text-ink-900" data-cy="add-payment-closed-cash">{{ closedCash }}</p>
  </div>
</template>
