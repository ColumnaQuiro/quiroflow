<script setup lang="ts">
import { daysUntil } from '~/utils/billing'

// The trial banner's sequel, on Subscription: the trial has ended with no
// card. 'grace' -- everything still works until the date shown; 'read_only'
// -- the account only reads until a card goes on. The card is added from the
// payment card beside the plan, which also says the month counts from the
// day the trial ended (graceBackdate).
const props = defineProps<{ mode: 'grace' | 'read_only'; trialEndsAt: string | null; graceEndsAt: Date | null }>()

const t = useT()
// In the reader's language: billing's own formatLongDate defaults to Spanish.
const { formatLongDate } = useDates()
const endedOn = computed(() => (props.trialEndsAt ? formatLongDate(props.trialEndsAt) : null))
const graceEndsOn = computed(() => (props.graceEndsAt ? formatLongDate(props.graceEndsAt) : null))
const daysLeft = computed(() => (props.graceEndsAt ? Math.max(0, daysUntil(props.graceEndsAt)) : null))

const title = computed(() => {
  if (props.mode === 'read_only') {
    return graceEndsOn.value ? t(`Read-only since ${graceEndsOn.value}`, `Solo lectura desde el ${graceEndsOn.value}`) : t('Your account is read-only', 'Tu cuenta está en solo lectura')
  }
  const ended = endedOn.value ? t(`Your free trial ended on ${endedOn.value}`, `Tu prueba terminó el ${endedOn.value}`) : t('Your free trial has ended', 'Tu prueba gratuita ha terminado')
  if (daysLeft.value === null) return ended
  return `${ended} · ${daysLeft.value <= 0 ? t('last day', 'último día') : daysLeft.value === 1 ? t('1 day left', 'queda 1 día') : t(`${daysLeft.value} days left`, `quedan ${daysLeft.value} días`)}`
})
</script>

<template>
  <SubscriptionNotice :tone="mode === 'grace' ? 'danger' : 'muted'" :title="title" data-cy="trial-ended-banner">
    <template v-if="mode === 'grace'">
      <template v-if="graceEndsOn">{{ t(`Everything keeps working until ${graceEndsOn}.`, `Todo sigue funcionando hasta el ${graceEndsOn}.`) + ' ' }}</template>
      {{ t(
        'After that the account becomes read-only: everything can be seen and exported, but nothing can be changed.',
        'Después la cuenta pasa a solo lectura: se ve y se exporta todo, pero no se puede cambiar nada.',
      ) }}
    </template>
    <template v-else>
      {{ t(
        'You can see everything and export your data. To change things again, add a card: everything comes back at once, with nothing lost.',
        'Puedes ver todo y exportar tus datos. Para volver a cambiar cosas, añade una tarjeta: vuelve todo al momento, sin perder nada.',
      ) }}
    </template>
  </SubscriptionNotice>
</template>
