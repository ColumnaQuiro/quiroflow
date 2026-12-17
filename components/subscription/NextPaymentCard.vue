<script setup lang="ts">
import { formatBilling, formatRelativeDays } from '~/utils/billing'

// The number this page exists for, beside the plan: what will be charged,
// when, and to which card (proposal C). The card drawn as a card, or a dashed
// space where it will go. Its one link is the next thing to do: add a card,
// change it, or update the one that bounced.
//
// The amount is the one Stripe will actually take, IVA included, whenever
// Stripe can say; otherwise the plan's price with IVA, marked as an estimate
// once there is a subscription to have read it from.
const props = withDefaults(
  defineProps<{
    variant: 'active' | 'trial' | 'grace' | 'read_only' | 'past_due'
    /** IVA included. */
    totalCents: number | null
    date: string | null
    card: { brand: string; last4: string | null; expMonth: number | null; expYear: number | null } | null
    /**
     * The subscription has a card behind it, whether or not Stripe could be
     * read just now: never ask for a card the account already gave.
     */
    cardOnFile?: boolean
    holder?: string | null
    /** The day the trial ended, for the grace week's "the month counts from". */
    trialEndedOn?: string | null
    /** The figure is our own arithmetic because Stripe could not be read. */
    estimated?: boolean
    busy?: boolean
    /** On Payments and invoices, where "View payments" would point at itself. */
    compact?: boolean
  }>(),
  { cardOnFile: false, holder: null, trialEndedOn: null, estimated: false, busy: false, compact: false },
)
const emit = defineEmits<{ addCard: []; portal: []; payments: [] }>()

const t = useT()
const { formatLongDate } = useDates()
const { preference: lang } = useLang()

const eyebrow = computed(() => {
  if (props.variant === 'active') return props.date ? `${t('Next payment', 'Próximo pago')} · ${formatRelativeDays(props.date, lang.value)}` : t('Next payment', 'Próximo pago')
  if (props.variant === 'past_due') return t('Payment pending', 'Pago pendiente')
  if (props.variant === 'read_only') return t('When you add the card', 'Al añadir la tarjeta')
  return t('First payment', 'Primer pago')
})
const heading = computed(() => {
  if (props.variant === 'read_only') return t('Charged today', 'Se cobra hoy')
  if (props.variant === 'grace') return t('When you add the card', 'Al añadir la tarjeta')
  return props.date ? formatLongDate(props.date) : '—'
})
const needsCard = computed(() => !(props.card || props.cardOnFile) || props.variant === 'grace' || props.variant === 'read_only')
</script>

<template>
  <section class="flex flex-col gap-[18px] rounded-[16px] border border-line bg-surface px-6 py-[22px]" :aria-label="t('Payment', 'Pago')" data-cy="subscription-next-payment">
    <div class="flex flex-col gap-0.5">
      <p class="text-[13px] text-ink-muted">{{ eyebrow }}</p>
      <p class="text-[16px] font-semibold text-ink-900">{{ heading }}</p>
    </div>
    <div>
      <p class="text-[30px] font-semibold tracking-[-0.02em] tabular-nums text-ink-900" data-cy="subscription-next-payment-amount">
        {{ totalCents === null ? '—' : formatBilling(totalCents) }}<span class="text-[14px] font-normal tracking-normal text-ink-muted"> {{ withoutIva(t('incl. IVA', 'con IVA')) }}</span>
      </p>
      <p v-if="estimated && (variant === 'active' || variant === 'past_due')" class="mt-1 text-[13px] text-ink-muted">
        {{ t('Estimated — Stripe confirms the exact figure on the invoice.', 'Estimado: Stripe confirma la cifra exacta en la factura.') }}
      </p>
    </div>

    <SubscriptionCardArt v-if="card && !needsCard" :card="card" :holder="holder" />
    <div v-else class="flex aspect-[1.6] w-full max-w-[236px] items-center justify-center rounded-[14px] border border-dashed border-line-control">
      <p class="text-[13px] text-ink-muted">{{ needsCard ? t('No card yet', 'Todavía no hay tarjeta') : t('Card on file', 'Tarjeta guardada') }}</p>
    </div>

    <p v-if="variant === 'past_due' && !needsCard" class="text-[13px] text-ink-muted">{{ t('This card was declined.', 'Esta tarjeta fue rechazada.') }}</p>
    <p v-if="variant === 'grace' && trialEndedOn" class="text-[13px] text-ink-muted">
      {{ t(`The month counts from ${formatLongDate(trialEndedOn)}, the day the trial ended.`, `El mes cuenta desde el ${formatLongDate(trialEndedOn)}, el día que terminó la prueba.`) }}
    </p>

    <div class="flex flex-wrap gap-4">
      <button
        v-if="needsCard"
        type="button"
        class="text-[14px] text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900 disabled:opacity-50"
        :disabled="busy"
        data-cy="subscription-add-card"
        @click="emit('addCard')"
      >
        {{ t('Add a card', 'Añadir tarjeta') }}
      </button>
      <SubscriptionOutboundLink v-else as="button" data-cy="subscription-update-card" @click="emit('portal')">
        {{ variant === 'past_due' ? t('Update card', 'Actualizar tarjeta') : t('Change card', 'Cambiar tarjeta') }}
      </SubscriptionOutboundLink>
      <button
        v-if="variant === 'active' && !compact"
        type="button"
        class="text-[14px] text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900"
        @click="emit('payments')"
      >
        {{ t('View payments', 'Ver pagos') }}
      </button>
    </div>
  </section>
</template>
