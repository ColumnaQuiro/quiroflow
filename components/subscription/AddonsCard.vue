<script setup lang="ts">
import { billingMethodLabel, formatBilling, planPriceIn } from '~/utils/billing'
import { RECEPTIONIST_BLOCK_PRICE_CENTS, RECEPTIONIST_INCLUDED_REPLIES } from '~/utils/receptionistAllowance'

// The Add-ons tab (proposal C, 13 Dec 2026): what the plan already includes,
// then what can be added, each a card with its price and a switch. Turning a
// switch opens a confirmation with Stripe's own prorated figure before
// anything is bought or removed.
//
// A change goes through the same two routes Change plan uses: /api/billing/
// preview shows Stripe's own prorated figure before anything is committed,
// and /api/billing/subscribe makes it -- with the plan, interval and seats as
// they are, so only the add-on moves. An account with no live subscription
// (a trial without a card, a cancelled one) is sent to Checkout by subscribe,
// which is how it gets a card on file at all.
//
// Growth includes the receptionist, and the server never bills both
// (receptionistLineWanted): adding Growth to an account that has the
// receptionist replaces it.
//
// The clinic's own brand in the patient app stands apart: no plan and no
// other add-on includes it, and the trial does not either. It is named in the
// request only when it is the thing being changed -- the server leaves it as
// it is otherwise -- so adding the receptionist cannot touch it. Blind Spot
// behaves as the brand does: named only when it is what changes. The trial
// includes it, as it includes Growth.
type AddonKey = 'growth' | 'receptionist' | 'branding' | 'blind_spot'
/** free: complimentary; plan: in the plan's price; growth: inside Growth. */
type RowState = 'free' | 'plan' | 'growth' | 'on' | 'off'
interface Prices { monthly_price_cents: number; annual_price_cents: number }

const props = defineProps<{
  planId: string
  planName: string
  interval: 'monthly' | 'annual'
  extraProfessionals: number
  /** Bought as its own line (subscriptions.growth_addon). */
  growthOn: boolean
  /** Bought as its own line (subscriptions.receptionist_addon). */
  receptionistOn: boolean
  planIncludesGrowth: boolean
  comped: boolean
  trialing: boolean
  growthPrices: Prices | null
  receptionistPrices: Prices | null
  /** Bought as its own line (subscriptions.branding_addon). */
  brandingOn?: boolean
  /** Null while the catalogue has no such add-on: the card is then not shown. */
  brandingPrices?: Prices | null
  /** Bought as its own line (subscriptions.blind_spot_addon). */
  blindSpotOn?: boolean
  /** Null while the catalogue has no price for it, or on the Blind Spot plan: the card is then not shown. */
  blindSpotPrices?: Prices | null
  canManage: boolean
  /** This month's receptionist replies, under its card once the account has it. */
  receptionistReplies?: number | null
  /** For the confirmation: what the month comes to now, ex-IVA, and when it renews. */
  perMonthCents?: number | null
  renewalDate?: string | null
  card?: { brand: string; last4: string | null } | null
}>()
const emit = defineEmits<{ changed: [expect: { growth: boolean; receptionist: boolean; branding: boolean; blindSpot: boolean }] }>()
const t = useT()
const { formatLongDate } = useDates()

const growthIncluded = computed(() => props.comped || props.planIncludesGrowth)
const receptionistIncluded = computed(() => growthIncluded.value || props.growthOn)

// annual_price_cents is the per-month figure on annual billing, so both read "/mes".
function priceOf(p: Prices | null | undefined) {
  if (!p) return null
  return props.interval === 'annual' ? p.annual_price_cents : p.monthly_price_cents
}

interface Row { key: AddonKey; name: string; description: string; price: number | null; state: RowState }

const rows = computed<Row[]>(() => [
  {
    key: 'growth',
    name: t('Growth', 'Growth'),
    description: t('Lead capture from your ads, automations and reputation.', 'Captación desde tus anuncios, automatizaciones y reputación.'),
    price: priceOf(props.growthPrices),
    state: props.comped ? 'free' : growthIncluded.value ? 'plan' : props.growthOn ? 'on' : 'off',
  },
  {
    key: 'receptionist',
    name: t('AI receptionist', 'Recepcionista IA'),
    // The allowance and its price only for an account that can be charged
    // for it: a complimentary one pays nothing, extra replies included.
    description: props.comped
      ? t('Answers WhatsApp and books from your calendar.', 'Contesta WhatsApp y reserva desde tu agenda.')
      : t(
          `Answers WhatsApp and books from your calendar. ${RECEPTIONIST_INCLUDED_REPLIES.toLocaleString('es-ES')} replies a month; past them, ${formatBilling(planPriceIn(RECEPTIONIST_BLOCK_PRICE_CENTS))} per 1,000 more.`,
          `Contesta WhatsApp y reserva desde tu agenda. ${RECEPTIONIST_INCLUDED_REPLIES.toLocaleString('es-ES')} respuestas al mes; pasadas, ${formatBilling(planPriceIn(RECEPTIONIST_BLOCK_PRICE_CENTS))} por cada 1.000 más.`,
        ),
    price: priceOf(props.receptionistPrices),
    state: props.comped ? 'free' : receptionistIncluded.value ? 'growth' : props.receptionistOn ? 'on' : 'off',
  },
  ...(props.brandingPrices
    ? [{
        key: 'branding' as const,
        name: t('Your brand in the app', 'Tu marca en la app'),
        description: t('Your logo, your name and your colour in the patient app and on the Wallet pass.', 'Tu logo, tu nombre y tu color en la app de pacientes y en el pase de Wallet.'),
        price: priceOf(props.brandingPrices),
        state: (props.comped ? 'free' : props.brandingOn ? 'on' : 'off') as RowState,
      }]
    : []),
  ...(props.blindSpotPrices
    ? [{
        key: 'blind_spot' as const,
        name: t('Blind Spot', 'Blind Spot'),
        description: t('The blind spot test on any screen, with its history and a report.', 'La prueba de punto ciego en cualquier pantalla, con su evolución e informe.'),
        price: priceOf(props.blindSpotPrices),
        state: (props.comped ? 'free' : props.blindSpotOn ? 'on' : 'off') as RowState,
      }]
    : []),
])

// Included or bought first; what can still be added after.
const groups = computed(() =>
  [
    { key: 'in-plan', title: t('In your plan', 'En tu plan'), items: rows.value.filter((r) => r.state !== 'off') },
    { key: 'can-add', title: t('You can add', 'Puedes añadir'), items: rows.value.filter((r) => r.state === 'off') },
  ].filter((g) => g.items.length),
)

/** The grey line beside the name. The trial includes Growth and the receptionist, not the brand. */
function stateLabel(row: Row): string {
  if (row.state === 'free') return t('No charge', 'Sin cargo')
  if (row.state === 'plan') return t(`Included in ${props.planName}`, `Incluido en ${props.planName}`)
  if (row.state === 'growth') return t('Included in Growth', 'Incluida en Growth')
  if (row.state === 'on') return t('Added', 'Añadido')
  if (props.trialing && row.key !== 'branding') return t('In your trial', 'En tu prueba')
  return ''
}

// ----------------------------------------------------------- the change

const pending = ref<{ key: AddonKey; on: boolean } | null>(null)
const pendingRow = computed(() => rows.value.find((r) => r.key === pending.value?.key) ?? null)
const preview = ref<{ loading: boolean; amountDueCents: number | null; error: string }>({ loading: false, amountDueCents: null, error: '' })
const confirming = ref(false)
const confirmError = ref('')

/** What the subscription will carry after the pending change. */
const target = computed(() => {
  const p = pending.value
  const growth = p?.key === 'growth' ? p.on : props.growthOn
  // Removing Growth leaves the receptionist as it was bought: never added
  // behind the owner's back.
  const receptionist = p?.key === 'receptionist' ? p.on : props.receptionistOn && !growth
  const branding = p?.key === 'branding' ? p.on : !!props.brandingOn
  const blindSpot = p?.key === 'blind_spot' ? p.on : !!props.blindSpotOn
  return { growth, receptionist, branding, blindSpot }
})

function body() {
  return {
    planId: props.planId,
    interval: props.interval,
    extraProfessionals: props.extraProfessionals,
    growth: target.value.growth,
    receptionist: target.value.receptionist,
    // Only when it is what is changing; see the note at the top.
    ...(pending.value?.key === 'branding' ? { branding: pending.value.on } : {}),
    ...(pending.value?.key === 'blind_spot' ? { blindSpot: pending.value.on } : {}),
  }
}

async function start(key: AddonKey, on: boolean) {
  pending.value = { key, on }
  confirmError.value = ''
  preview.value = { loading: true, amountDueCents: null, error: '' }
  try {
    const result = await $fetch<{ previewable: boolean; amountDueCents?: number }>('/api/billing/preview', { method: 'POST', body: body() })
    preview.value = { loading: false, amountDueCents: result.previewable ? (result.amountDueCents ?? null) : null, error: '' }
  } catch (e) {
    preview.value = { loading: false, amountDueCents: null, error: e instanceof Error ? e.message : String(e) }
  }
}

function cancel() {
  if (!confirming.value) pending.value = null
}

async function confirm() {
  if (confirming.value || !pending.value) return
  confirming.value = true
  confirmError.value = ''
  try {
    const result = await $fetch<{ url?: string; updated?: boolean }>('/api/billing/subscribe', { method: 'POST', body: body() })
    if (result.url) {
      window.location.href = result.url
      return
    }
    emit('changed', { ...target.value })
    pending.value = null
  } catch (e) {
    confirmError.value = e instanceof Error ? e.message : String(e)
  } finally {
    confirming.value = false
  }
}

/** The month after the change, ex-IVA. Growth replacing a bought receptionist takes that line off too. */
const totalAfter = computed(() => {
  const row = pendingRow.value
  const p = pending.value
  if (props.perMonthCents === null || props.perMonthCents === undefined || !row || !p || row.price === null) return null
  let total = props.perMonthCents + (p.on ? row.price : -row.price)
  if (row.key === 'growth' && p.on && props.receptionistOn) total -= priceOf(props.receptionistPrices) ?? 0
  return Math.max(0, total)
})

// The Plan tab and Settings > Brand open the same confirmation.
defineExpose({ start })
</script>

<template>
  <div class="flex flex-col gap-8" data-cy="subscription-addons">
    <section v-for="group in groups" :key="group.key">
      <h3 class="inline-flex items-center gap-1 pb-2 text-[13px] font-normal text-ink-muted">
        {{ group.title }}
        <UiHelpIcon
          v-if="group.key === 'can-add' && !comped"
          :text="t('Added to the next invoice, prorated for the days left. Remove one and what you have not used is credited.', 'Se suman a la próxima factura, prorrateados por los días que quedan. Al quitarlos, se descuenta lo que no uses.')"
        />
      </h3>
      <div class="grid gap-4 sm:grid-cols-2">
        <div v-for="row in group.items" :key="row.key" class="flex flex-col gap-2 rounded-[16px] border border-line bg-surface px-[22px] py-5" :data-cy="`subscription-addon-${row.key}`">
          <div class="flex items-baseline gap-3">
            <p class="flex-1 text-[16px] font-semibold text-ink-900">{{ row.name }}</p>
            <p class="text-[13px] text-ink-muted" :data-cy="`subscription-addon-${row.key}-state`">{{ stateLabel(row) }}</p>
          </div>
          <p class="flex-1 text-[13px] leading-[1.45] text-ink-muted">{{ row.description }}</p>
          <div class="mt-1.5 flex min-h-[36px] items-center gap-3">
            <div class="min-w-0 flex-1 text-[13px] text-ink-muted">
              <template v-if="row.key === 'receptionist' && row.state !== 'off' && receptionistReplies !== null && receptionistReplies !== undefined">
                {{ t(`${receptionistReplies.toLocaleString('es-ES')} of ${RECEPTIONIST_INCLUDED_REPLIES.toLocaleString('es-ES')} this month`, `${receptionistReplies.toLocaleString('es-ES')} de ${RECEPTIONIST_INCLUDED_REPLIES.toLocaleString('es-ES')} este mes`) }}
              </template>
              <NuxtLink v-else-if="row.key === 'branding'" to="/settings/branding" class="text-[14px] text-ink-900 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900">
                {{ t('See how it looks', 'Ver cómo queda') }}
              </NuxtLink>
            </div>
            <span v-if="row.state === 'free' || row.state === 'plan' || row.state === 'growth'" class="text-[13px] text-ink-muted">
              {{ row.state === 'free' ? t('No charge', 'Sin cargo') : t('No extra cost', 'Sin coste extra') }}
            </span>
            <template v-else>
              <span v-if="row.price !== null" class="text-[14px] tabular-nums text-ink-900">{{ formatBilling(row.price) }}{{ t('/mo', '/mes') }}</span>
              <UiSwitch
                v-if="canManage"
                tone="ink"
                :model-value="row.state === 'on'"
                :aria-label="row.name"
                :data-cy="`subscription-addon-${row.key}-${row.state === 'on' ? 'remove' : 'add'}`"
                @update:model-value="(on: boolean) => start(row.key, on)"
              />
            </template>
          </div>
        </div>
      </div>
    </section>

    <!-- Stripe's figure, never one worked out here: a proration is wrong the
         moment a credit or a mid-period change is involved. -->
    <UiConfirmDialog
      v-if="pending && pendingRow"
      :title="pending.on ? t(`Add ${pendingRow.name}`, `Añadir ${pendingRow.name}`) : t(`Remove ${pendingRow.name}`, `Quitar ${pendingRow.name}`)"
      :confirm-label="confirming ? t('Working…', 'Procesando…') : pending.on ? t('Add', 'Añadir') : t('Remove', 'Quitar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="confirming"
      :disabled="preview.loading || !!preview.error"
      @confirm="confirm"
      @cancel="cancel"
    >
      <div class="flex flex-col gap-3" :data-cy="`subscription-addon-${pendingRow.key}-confirm`">
        <p class="text-[14px] leading-[1.45] text-ink-muted">{{ pendingRow.description }}</p>
        <p v-if="pending.on && pendingRow.key === 'growth' && receptionistOn" class="text-[14px] text-ink-700">
          {{ t('Growth includes the AI receptionist, so its own line comes off.', 'Growth incluye la recepcionista IA, así que su línea aparte se quita.') }}
        </p>
        <p v-else-if="!pending.on && pendingRow.key === 'growth' && !receptionistOn" class="text-[14px] text-ink-700">
          {{ t('The AI receptionist goes with Growth. Add it on its own afterwards if you want to keep it.', 'La recepcionista IA se va con Growth. Añádela aparte después si quieres conservarla.') }}
        </p>
        <div class="border-b border-line-row text-[14px] text-ink-900">
          <div v-if="pendingRow.price !== null" class="flex justify-between gap-3 border-t border-line-row py-2.5">
            <span>{{ t('Each month', 'Cada mes') }}</span>
            <span class="tabular-nums">{{ pending.on ? '' : '−' }}{{ formatBilling(pendingRow.price) }}{{ withoutIva(' + IVA') }}</span>
          </div>
          <div class="flex justify-between gap-3 border-t border-line-row py-2.5" data-cy="subscription-addon-preview">
            <span v-if="preview.loading" class="text-ink-muted">{{ t('Working out the charge…', 'Calculando el cargo…') }}</span>
            <span v-else-if="preview.error" class="text-danger-text">{{ preview.error }}</span>
            <span v-else-if="preview.amountDueCents === null" class="text-ink-muted">{{ t('You will add a card and confirm in Stripe.', 'Añadirás una tarjeta y confirmarás en Stripe.') }}</span>
            <template v-else-if="preview.amountDueCents > 0">
              <span>{{ withoutIva(t('Today, prorated, IVA included', 'Hoy, prorrateado, IVA incluido')) }}</span>
              <span class="tabular-nums">{{ formatBilling(preview.amountDueCents) }}</span>
            </template>
            <span v-else class="text-ink-muted">{{ t('Nothing is charged today; the change shows on your next invoice.', 'Hoy no se cobra nada; el cambio aparece en tu próxima factura.') }}</span>
          </div>
          <div v-if="totalAfter !== null && renewalDate" class="flex justify-between gap-3 border-t border-line-row py-2.5 font-semibold">
            <span>{{ t(`From ${formatLongDate(renewalDate)}, in total`, `Desde el ${formatLongDate(renewalDate)}, en total`) }}</span>
            <span class="tabular-nums">{{ formatBilling(totalAfter) }}{{ withoutIva(' + IVA') }}</span>
          </div>
        </div>
        <p v-if="card && pending.on" class="text-[13px] text-ink-muted">
          {{ t(`Charged to ${billingMethodLabel(card)}. You can remove it whenever you like and what you have not used is credited.`, `Se cobra a la ${billingMethodLabel(card)}. Puedes quitarlo cuando quieras y se descuenta lo que no uses.`) }}
        </p>
        <p v-if="confirmError" role="alert" class="text-[13px] text-danger-text">{{ confirmError }}</p>
      </div>
    </UiConfirmDialog>
  </div>
</template>
