<script setup lang="ts">
import { formatMoney, currencyForRegion } from '~/utils/money'
import { inPersonFeeParts, type InPersonFeeTerms } from '~/utils/inPersonFee'
import { terminalAddressNeedsState } from '~/utils/terminalAddress'

// Settings > Payments › Tap to Pay: the phone as the card reader, per clinic
// (server/utils/stripeTerminal.ts). Switching it on asks for the clinic's
// address the way Stripe wants it, and creates the Terminal location there
// (/api/terminal/location); the app then offers it at checkout, on Android
// and, once Apple allows it, on iPhone (tapToPayIphone).
//
// Under it, what it costs: Stripe's own in-person fee always, and QuiroFlow's
// when platform_payment_fees has one for this clinic -- which only QuiroFlow
// sets, so the clinic reads it here and cannot change it.

const props = defineProps<{ connectAccount: boolean }>()
const emit = defineEmits<{ saving: [state: 'saving' | 'saved' | 'error'] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

interface ClinicRow {
  id: string
  name: string
  address: string | null
  country: string
}
const clinics = ref<ClinicRow[]>([])
const onFor = ref<Record<string, { livemode: boolean }>>({})
const fee = ref<InPersonFeeTerms | null>(null)
const region = ref<string | null>(null)
const loaded = ref(false)

async function load() {
  const [{ data: cs }, { data: locs }, { data: f }, { data: acc }] = await Promise.all([
    supabase.from('clinics').select('id, name, address, country').eq('account_id', store.accountId!).is('archived_at', null).order('name'),
    supabase.from('stripe_terminal_locations').select('clinic_id, livemode').eq('account_id', store.accountId!),
    supabase.from('platform_payment_fees').select('in_person_bps, in_person_fixed_cents').eq('account_id', store.accountId!).maybeSingle(),
    supabase.from('accounts').select('region').eq('id', store.accountId!).maybeSingle(),
  ])
  clinics.value = (cs ?? []) as ClinicRow[]
  onFor.value = Object.fromEntries((locs ?? []).map((l) => [l.clinic_id, { livemode: l.livemode }]))
  fee.value = f
  region.value = acc?.region ?? null
  loaded.value = true
}
onMounted(load)

// iPhone is named only once the App Store build can take cards.
const iphone = useRuntimeConfig().public.tapToPayIphone === true
const phones = computed(() =>
  iphone
    ? t(
        'Take cards on the phone at checkout in the app, with no card reader. Tap to Pay on iPhone needs an iPhone XS or later; on Android, version 13 or newer.',
        'Cobra con tarjeta en el teléfono, desde el cobro en la app, sin datáfono. Tap to Pay en iPhone necesita un iPhone XS o posterior; en Android, la versión 13 o posterior.',
      )
    : t('Take cards on the phone at checkout in the app, with no card reader. Android 13 or newer.', 'Cobra con tarjeta en el teléfono, desde el cobro en la app, sin datáfono. Android 13 o posterior.'),
)

const currency = computed(() => currencyForRegion(region.value))
// QuiroFlow's part, said only when there is one and Stripe Connect can take it.
const feeLine = computed(() => {
  const parts = props.connectAccount ? inPersonFeeParts(fee.value) : null
  if (!parts) return t("Stripe's in-person card fee applies, taken by Stripe from each payment.", 'Se aplica la comisión de Stripe por pago presencial, que Stripe descuenta de cada cobro.')
  const fixed = parts.fixedCents > 0 ? ` + ${formatMoney(parts.fixedCents, { currency: currency.value })}` : ''
  // "0.5 %" in English, "0,5 %" in Spanish.
  const percent = (fee.value!.in_person_bps / 100).toLocaleString(t('en-GB', 'es-ES'), { maximumFractionDigits: 2 }) // local-formatter-ok: formatPercent rounds to whole percents, and a fee is 0.5 %
  const ours = parts.percent !== '0' ? `${percent} %${fixed}` : formatMoney(parts.fixedCents, { currency: currency.value })
  return t(
    `Stripe's in-person card fee, plus ${ours} per payment for Tap to Pay. Both are taken from each payment.`,
    `La comisión de Stripe por pago presencial, más ${ours} por cobro por Tap to Pay. Las dos se descuentan de cada cobro.`,
  )
})

// --- switching it on: the address ----------------------------------------------
const editing = ref<ClinicRow | null>(null)
const line1 = ref('')
const city = ref('')
const postalCode = ref('')
const state = ref('')
const busy = ref<string | null>(null)
const formError = ref('')

function startEnabling(c: ClinicRow) {
  editing.value = c
  // clinics.address is one free line: it starts the street, the rest is typed.
  line1.value = c.address?.split(',')[0]?.trim() ?? ''
  city.value = ''
  postalCode.value = ''
  state.value = ''
  formError.value = ''
}

async function save(clinicId: string, enabled: boolean) {
  busy.value = clinicId
  formError.value = ''
  emit('saving', 'saving')
  try {
    await useStaffFetch('/api/terminal/location', {
      method: 'POST',
      body: enabled ? { clinicId, enabled, address: { line1: line1.value, city: city.value, postalCode: postalCode.value, state: state.value } } : { clinicId, enabled },
    })
    await load()
    editing.value = null
    emit('saving', 'saved')
  } catch (err: any) {
    const why = err?.data?.statusMessage ?? err?.statusMessage ?? t('This change was not saved.', 'No se ha guardado el cambio.')
    if (enabled) formError.value = why
    else showToast(why, 'error')
    emit('saving', 'error')
  } finally {
    busy.value = null
  }
}

function toggle(c: ClinicRow) {
  if (onFor.value[c.id]) void save(c.id, false)
  else startEnabling(c)
}

const row = 'flex min-h-[56px] items-center gap-3 border-t border-line-row py-2'
const hint = 'text-[13px] leading-snug text-ink-500'
</script>

<template>
  <div v-if="loaded && clinics.length" data-cy="tap-to-pay">
    <div v-for="c in clinics" :key="c.id" :class="row" :data-cy="`tap-to-pay-${c.id}`">
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span :id="`tap-to-pay-title-${c.id}`" class="text-[14.5px] text-ink-900">
          Tap to Pay<template v-if="clinics.length > 1"> · {{ c.name }}</template>
          <span v-if="onFor[c.id] && !onFor[c.id]!.livemode" class="text-ink-500">· {{ t('test mode', 'modo de prueba') }}</span>
        </span>
        <span :class="hint">{{ phones }}</span>
        <span :class="hint" data-cy="tap-to-pay-fee">{{ feeLine }}</span>
      </span>
      <button
        type="button"
        role="switch"
        :data-cy="`tap-to-pay-toggle-${c.id}`"
        :aria-checked="!!onFor[c.id]"
        :aria-labelledby="`tap-to-pay-title-${c.id}`"
        :disabled="busy === c.id"
        class="relative h-[26px] w-11 shrink-0 rounded-full disabled:opacity-60"
        :class="onFor[c.id] ? 'bg-ink-900' : 'bg-toggle-off'"
        @click="toggle(c)"
      >
        <span class="absolute left-[3px] top-[3px] h-5 w-5 rounded-full bg-surface shadow-card transition-transform" :class="onFor[c.id] ? 'translate-x-[18px]' : 'translate-x-0'" />
      </button>
    </div>

    <UiSheet v-if="editing" :title="t('Switch on Tap to Pay', 'Activar Tap to Pay')" width="sm" cy="tap-to-pay-address" :busy="busy === editing.id" @close="editing = null">
      <form class="flex flex-col gap-4" @submit.prevent="save(editing!.id, true)">
        <p :class="hint">{{ t(`Stripe needs the address of ${editing.name}, where the cards are taken. It is not shown to patients.`, `Stripe necesita la dirección de ${editing.name}, donde se cobra. No se muestra a los pacientes.`) }}</p>
        <UiField :label="t('Street and number', 'Calle y número')">
          <UiInput v-model="line1" type="text" autocomplete="address-line1" data-autofocus data-cy="tap-to-pay-line1" />
        </UiField>
        <UiField :label="t('City', 'Ciudad')">
          <UiInput v-model="city" type="text" autocomplete="address-level2" data-cy="tap-to-pay-city" />
        </UiField>
        <UiField :label="t('Postal code', 'Código postal')">
          <UiInput v-model="postalCode" type="text" autocomplete="postal-code" data-cy="tap-to-pay-postal" />
        </UiField>
        <UiField v-if="terminalAddressNeedsState(editing.country)" :label="editing.country === 'US' ? t('State', 'Estado') : t('Province', 'Provincia')">
          <UiInput v-model="state" type="text" autocomplete="address-level1" :placeholder="editing.country === 'US' ? t('e.g. TX', 'p. ej. TX') : undefined" data-cy="tap-to-pay-state" />
        </UiField>
        <p :class="hint">{{ feeLine }}</p>
        <p v-if="formError" role="alert" class="text-[13px] text-ink-900" data-cy="tap-to-pay-error">{{ formError }}</p>
        <button type="submit" class="hidden" />
      </form>
      <template #footer>
        <UiBtn variant="ghost" size="sm" :disabled="busy === editing.id" @click="editing = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn variant="primary" size="sm" :loading="busy === editing.id" data-cy="tap-to-pay-save" @click="save(editing.id, true)">{{ t('Switch on', 'Activar') }}</UiBtn>
      </template>
    </UiSheet>
  </div>
</template>
