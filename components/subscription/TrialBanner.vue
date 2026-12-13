<script setup lang="ts">
// The trial counting down, above the plan. The card itself is added from the
// payment card beside the plan, so this only says what happens and when.
//
// `cardOnFile`: the owner has already been through Checkout, which carried the
// trial over (checkoutTrialEnd), so the same countdown now ends in a first
// payment rather than a lock. It says that instead of asking for the card
// again.
const props = defineProps<{ daysLeft: number; totalDays: number; endsAt: string | null; cardOnFile?: boolean }>()

const t = useT()
const { formatLongDate } = useDates()
// Day 1 on the day the trial starts, never day 0 -- and never past the last.
const day = computed(() => Math.max(1, Math.min(props.totalDays, props.totalDays - props.daysLeft)))
const percent = computed(() => Math.round((day.value / props.totalDays) * 100))
const title = computed(() =>
  props.daysLeft === 0
    ? t('Free trial · ends today', 'Prueba gratuita · termina hoy')
    : t(`Free trial · day ${day.value} of ${props.totalDays}`, `Prueba gratuita · día ${day.value} de ${props.totalDays}`),
)
</script>

<template>
  <SubscriptionNotice tone="warning" :title="title" :progress="percent" data-cy="subscription-trial-notice">
    <template v-if="cardOnFile">
      {{ t('Your card is on file and nothing has been charged yet.', 'Tu tarjeta está guardada y todavía no se ha cobrado nada.') }}
      <template v-if="endsAt">{{ t(`The first payment is taken on ${formatLongDate(endsAt)}, when the trial ends.`, `El primer pago será el ${formatLongDate(endsAt)}, cuando termine la prueba.`) }}</template>
    </template>
    <template v-else-if="endsAt">
      {{ t(
        `Everything keeps working until ${formatLongDate(endsAt)}. Add a card before then and nothing is interrupted: the first charge is that day, not today.`,
        `Todo sigue funcionando hasta el ${formatLongDate(endsAt)}. Añade una tarjeta antes y no se interrumpe nada: el primer cargo será ese día, no hoy.`,
      ) }}
    </template>
    <template v-else>{{ t('Add a card before the trial ends and nothing is interrupted.', 'Añade una tarjeta antes de que termine la prueba y no se interrumpe nada.') }}</template>
  </SubscriptionNotice>
</template>
