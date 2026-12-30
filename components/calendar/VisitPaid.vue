<script setup lang="ts">
// How a visit that is done was paid, what else came in that day, and the way
// to add a payment nobody wrote down (AddPaymentForm). The visit's window and
// the staff app's sheet (`touch`) both show it.
const props = defineProps<{
  pay: ReturnType<typeof useAddPayment>
  /** The bono session the visit took; `left` when it is known. */
  session: { packageName: string; left: { remaining: number; total: number } | null } | null
  /** What was paid on the visit's own receipt. */
  payments: { id: string; amount_cents: number; method: string; paid_at: string }[]
  /** Said when there is neither: "Charged." or "Nothing to charge on this visit." Empty while it is still to charge. */
  empty: string
  canAdd: boolean
  touch?: boolean
}>()
const emit = defineEmits<{ add: [] }>()
const t = useT()
const { labelFor } = usePaymentMethods()
const { dayPayments, dayLabel, hasAdded } = props.pay

const rows = computed(() => [
  ...(props.session
    ? [
        {
          id: 'session',
          title: props.session.packageName ? t(`A session of ${props.session.packageName}`, `Una sesión de ${props.session.packageName}`) : t('A bono session', 'Una sesión de bono'),
          note: props.session.left ? t(`${props.session.left.remaining} of ${props.session.left.total} left`, `Quedan ${props.session.left.remaining} de ${props.session.left.total}`) : '',
          value: t('Charged', 'Cobrada'),
        },
      ]
    : []),
  ...props.payments.map((p) => ({ id: p.id, title: t('This visit', 'Esta visita'), note: `${dayLabel(p.paid_at)} · ${labelFor(p.method)}`, value: formatMoney(p.amount_cents) })),
  ...dayPayments.value.map((p) => ({ id: p.id, title: p.title, note: `${dayLabel(p.paidAt)} · ${p.method}`, value: formatMoney(p.amountCents) })),
])
</script>

<template>
  <div class="flex flex-col gap-3">
    <ul v-if="rows.length" class="flex flex-col" data-cy="visit-paid-lines">
      <li v-for="r in rows" :key="r.id" class="flex justify-between gap-3 border-b border-line-row py-3 first:pt-1" :class="touch ? 'text-[15px]' : 'text-[13.5px]'">
        <span class="flex min-w-0 flex-col gap-0.5">
          <span class="text-ink-900">{{ r.title }}</span>
          <span v-if="r.note" class="text-[12.5px] text-ink-muted">{{ r.note }}</span>
        </span>
        <span class="shrink-0 tabular-nums text-ink-900">{{ r.value }}</span>
      </li>
    </ul>
    <p v-if="empty && !session && !payments.length" class="text-ink-700" :class="touch ? 'text-[14px]' : 'text-[13px]'">{{ empty }}</p>
    <button
      v-if="canAdd"
      type="button"
      class="w-full rounded-ctl border border-line-control bg-surface text-ink-900 hover:bg-surface-subtle active:bg-surface-subtle"
      :class="touch ? 'h-12 text-[15px]' : 'h-10 text-[13.5px]'"
      data-cy="add-payment-open"
      @click="emit('add')"
    >
      {{ hasAdded ? t('Add another payment', 'Añadir otro pago') : t('Add a payment', 'Añadir un pago') }}
    </button>
    <slot />
  </div>
</template>
