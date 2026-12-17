<script setup lang="ts">
import { formatBilling } from '~/utils/billing'

// «Añadir por 15 € al mes» on Settings › App de pacientes › Marca: adds the
// branding add-on to the subscription without leaving the page, through the
// same two calls the Subscription page's add-ons card makes
// (components/subscription/AddonsCard.vue): /api/billing/preview for what is
// charged today, from Stripe, never worked out here; /api/billing/subscribe to
// add it. With a card on file Stripe changes the subscription in place; with
// none (a trial, or no card yet) subscribe answers with Checkout's URL.
//
// The subscriptions row is written by the Stripe webhook alone, so after
// subscribe answers it is read again until it says the add-on is on.
const emit = defineEmits<{ close: []; added: [] }>()
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()

interface SubRow {
  plan_id: string
  billing_interval: string | null
  extra_professionals: number | null
  growth_addon: boolean | null
  receptionist_addon: boolean | null
  branding_addon: boolean | null
}
const sub = ref<SubRow | null>(null)
const preview = ref<{ loading: boolean; amountDueCents: number | null; error: string }>({ loading: true, amountDueCents: null, error: '' })
const busy = ref(false)
const error = ref('')

function body(row: SubRow) {
  const growth = !!row.growth_addon
  return {
    planId: row.plan_id,
    interval: row.billing_interval === 'annual' ? 'annual' : 'monthly',
    extraProfessionals: row.extra_professionals ?? 0,
    growth,
    receptionist: !!row.receptionist_addon && !growth,
    branding: true,
  }
}

onMounted(async () => {
  const { data } = await supabase
    .from('subscriptions')
    .select('plan_id, billing_interval, extra_professionals, growth_addon, receptionist_addon, branding_addon')
    .eq('account_id', store.accountId!)
    .maybeSingle()
  sub.value = (data as SubRow | null) ?? null
  if (!sub.value) {
    preview.value = { loading: false, amountDueCents: null, error: t('There is no subscription to add it to yet. Choose a plan in Subscription first.', 'Todavía no hay una suscripción a la que añadirlo. Elige antes un plan en Suscripción.') }
    return
  }
  try {
    const result = await $fetch<{ previewable: boolean; amountDueCents?: number }>('/api/billing/preview', { method: 'POST', body: body(sub.value) })
    preview.value = { loading: false, amountDueCents: result.previewable ? (result.amountDueCents ?? null) : null, error: '' }
  } catch (e) {
    preview.value = { loading: false, amountDueCents: null, error: e instanceof Error ? e.message : String(e) }
  }
})

async function confirm() {
  if (!sub.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await $fetch<{ url?: string; updated?: boolean }>('/api/billing/subscribe', { method: 'POST', body: body(sub.value) })
    if (result.url) {
      window.location.href = result.url
      return
    }
    // The webhook writes the row; wait for it, briefly.
    for (let i = 0; i < 10; i++) {
      const { data } = await supabase.from('subscriptions').select('branding_addon').eq('account_id', store.accountId!).maybeSingle()
      if (data?.branding_addon) break
      await new Promise((r) => setTimeout(r, 1000))
    }
    emit('added')
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiConfirmDialog
    :title="t('Add Your own brand', 'Añadir Marca propia')"
    :confirm-label="t('Confirm and add', 'Confirmar y añadir')"
    :cancel-label="t('Cancel', 'Cancelar')"
    :busy="busy"
    :disabled="preview.loading || !!preview.error || !sub"
    @confirm="confirm"
    @cancel="emit('close')"
  >
    <p class="text-[14px] leading-snug text-ink-700">
      {{ t('Your logo, your name and your colour in the patient app and on the Wallet pass, in place of QuiroFlow\'s.', 'Tu logo, tu nombre y tu color en la app de pacientes y en el pase de Wallet, en lugar de los de QuiroFlow.') }}
    </p>
    <p class="text-[13.5px] text-ink-500" data-cy="branding-addon-preview">
      <template v-if="preview.loading">{{ t('Working out the charge…', 'Calculando el cargo…') }}</template>
      <template v-else-if="preview.error">{{ preview.error }}</template>
      <template v-else-if="preview.amountDueCents === null">{{ t('You will add a card and confirm in Stripe.', 'Añadirás una tarjeta y confirmarás en Stripe.') }}</template>
      <template v-else-if="preview.amountDueCents > 0">{{ withoutIva(t(`Charged today, prorated, IVA included: ${formatBilling(preview.amountDueCents)}.`, `Se cobra hoy, prorrateado, IVA incluido: ${formatBilling(preview.amountDueCents)}.`)) }}</template>
      <template v-else>{{ t('Nothing is charged today; the change shows on your next invoice.', 'Hoy no se cobra nada; el cambio aparece en tu próxima factura.') }}</template>
    </p>
    <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
  </UiConfirmDialog>
</template>
