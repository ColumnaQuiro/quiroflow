<script setup lang="ts">
import { MONTHS_PER_YEAR, billingMethodLabel, formatBilling, planPriceIn, withoutIva } from '~/utils/billing'
import { planIncludesGrowth } from '~/utils/growthPlans'

export interface ChangePlanRow {
  id: string
  name: string
  monthly_price_cents: number
  annual_price_cents: number
  included_professionals: number | null
  included_clinics: number | null
  extra_professional_price_cents: number | null
  extra_clinic_price_cents: number | null
}

const props = defineProps<{
  plans: ChangePlanRow[]
  currentPlanId: string
  /** Plan on which this account has no practitioner or location limit (subscriptions.limits_waived_on_plan). */
  limitsWaivedOnPlan?: string | null
  currentInterval: 'monthly' | 'annual'
  currentExtraSeats: number
  currentExtraClinics: number
  /** Locations open right now, so the picker can say how many the choice leaves short. */
  openClinicCount: number
  currentGrowth: boolean
  growthAddon: { monthly_price_cents: number; annual_price_cents: number } | null
  currentReceptionist: boolean
  receptionistAddon: { monthly_price_cents: number; annual_price_cents: number } | null
  card: { brand: string; last4: string | null } | null
  renewalDate: string | null
  /** Opened from the Monthly / Annual switch on the Plan tab: start on that cadence. */
  initialInterval?: 'monthly' | 'annual' | null
}>()

const emit = defineEmits<{ back: [], changed: [] }>()

const t = useT()
// The receptionist's description names its block price, written in: in
// dollars and without IVA for a clinic billed in dollars, as it is otherwise.
function inBillingCurrency(text: string): string {
  if (moneyCurrency() !== 'USD') return text
  return withoutIva(text).replace(/€19|19 €/, formatBilling(planPriceIn(RECEPTIONIST_BLOCK_PRICE_CENTS), { trimZeroCents: true }))
}
const { formatLongDate } = useDates()

const interval = ref<'monthly' | 'annual'>(props.initialInterval ?? props.currentInterval)
const extraSeats = ref(props.currentExtraSeats)
const extraClinics = ref(props.currentExtraClinics)
const wantsGrowth = ref(props.currentGrowth)
const wantsReceptionist = ref(props.currentReceptionist)
const selectedPlanId = ref(props.currentPlanId)

const selectedPlan = computed(() => props.plans.find((p) => p.id === selectedPlanId.value) ?? null)
const selectedIncludesGrowth = computed(() => planIncludesGrowth(selectedPlanId.value))

// Grandfathered terms: on this one plan the account has no practitioner or
// location limit (20261125062215), so it is shown as unlimited and never sold
// extra locations it does not need. Every other plan reads as for anyone.
const unlimitedOn = (planId: string | undefined) => !!props.limitsWaivedOnPlan && props.limitsWaivedOnPlan === planId
const selectedUnlimited = computed(() => unlimitedOn(selectedPlanId.value))

// Extra locations exist only on a plan that prices them. The stepper keeps
// its number while another plan is looked at, so going to Practice and back
// does not lose it; what is charged and sent is this.
const sellsExtraClinics = computed(() => !!selectedPlan.value?.extra_clinic_price_cents && !selectedUnlimited.value)
const extraClinicsChosen = computed(() => (sellsExtraClinics.value ? extraClinics.value : 0))
/** How many open locations the choice does not cover; the server refuses the change while it is above zero. */
const clinicsShort = computed(() => {
  if (selectedUnlimited.value) return 0
  const included = selectedPlan.value?.included_clinics
  if (included === null || included === undefined) return 0
  return Math.max(0, props.openClinicCount - included - extraClinicsChosen.value)
})

// Practice and Clinic bundle Growth, so a clinic on either is never quoted a price for it --
// there is no Stripe line item to quote.
const growthChargeable = computed(() => wantsGrowth.value && !selectedIncludesGrowth.value)

// Growth includes the receptionist, so with Growth on -- bought or in the
// plan -- it is shown as included and never charged as well. Turning Growth on
// for an account that has the receptionist replaces the one with the other
// (receptionistLineWanted on the server decides the same).
const receptionistIncluded = computed(() => selectedIncludesGrowth.value || wantsGrowth.value)
const receptionistChargeable = computed(() => wantsReceptionist.value && !receptionistIncluded.value)

const perMonthCents = computed(() => {
  const plan = selectedPlan.value
  if (!plan) return 0
  const annual = interval.value === 'annual'
  const base = annual ? plan.annual_price_cents : plan.monthly_price_cents
  const seats = extraSeats.value * (plan.extra_professional_price_cents ?? 0)
  const locations = extraClinicsChosen.value * (plan.extra_clinic_price_cents ?? 0)
  const growth =
    growthChargeable.value && props.growthAddon
      ? annual
        ? props.growthAddon.annual_price_cents
        : props.growthAddon.monthly_price_cents
      : 0
  const receptionist =
    receptionistChargeable.value && props.receptionistAddon
      ? annual
        ? props.receptionistAddon.annual_price_cents
        : props.receptionistAddon.monthly_price_cents
      : 0
  return base + seats + locations + growth + receptionist
})

const chargeCents = computed(() =>
  interval.value === 'annual' ? perMonthCents.value * MONTHS_PER_YEAR : perMonthCents.value,
)

function featuresFor(plan: ChangePlanRow) {
  const includesGrowth = planIncludesGrowth(plan.id)
  const seats =
    plan.included_professionals === null || unlimitedOn(plan.id)
      ? t('Unlimited practitioner seats', 'Plazas de profesional ilimitadas')
      : t(`${plan.included_professionals} practitioner seats`, `${plan.included_professionals} plazas de profesional`)
  const clinics =
    plan.included_clinics === null || unlimitedOn(plan.id)
      ? t('Unlimited clinics', 'Clínicas ilimitadas')
      : t(`${plan.included_clinics} ${plan.included_clinics === 1 ? 'clinic' : 'clinics'}`, `${plan.included_clinics} ${plan.included_clinics === 1 ? 'clínica' : 'clínicas'}`)
  const features: { key: string; label: string; muted?: boolean }[] = [
    { key: 'seats', label: seats },
    { key: 'extra', label: t(`Extra seats ${formatBilling(plan.extra_professional_price_cents ?? 0)}/mo each`, `Plazas extra ${formatBilling(plan.extra_professional_price_cents ?? 0)}/mes cada una`) },
    { key: 'clinics', label: clinics },
    ...(plan.extra_clinic_price_cents
      ? [{ key: 'extra-clinics', label: t(`Extra clinics ${formatBilling(plan.extra_clinic_price_cents)}/mo each`, `Clínicas extra ${formatBilling(plan.extra_clinic_price_cents)}/mes cada una`) }]
      : []),
  ]
  features.push(
    includesGrowth
      ? { key: 'growth', label: t('Growth add-on included', 'Complemento Growth incluido') }
      : {
          key: 'growth',
          label: t(
            `Growth add-on ${formatBilling(interval.value === 'annual' ? (props.growthAddon?.annual_price_cents ?? 0) : (props.growthAddon?.monthly_price_cents ?? 0))}/mo extra`,
            `Complemento Growth ${formatBilling(interval.value === 'annual' ? (props.growthAddon?.annual_price_cents ?? 0) : (props.growthAddon?.monthly_price_cents ?? 0))}/mes aparte`,
          ),
          muted: true,
        },
  )
  return features
}

// ------------------------------------------------------------- proration

const previewFor = ref<string | null>(null)
const previewCents = ref<number | null>(null)
const previewError = ref('')
const previewing = ref(false)

// Always Stripe's number. A proration computed here would be wrong the moment
// a credit, a coupon or a mid-period change is involved.
async function preview(planId: string) {
  previewFor.value = planId
  previewCents.value = null
  previewError.value = ''
  previewing.value = true
  try {
    const result = await $fetch<{ previewable: boolean; amountDueCents?: number }>('/api/billing/preview', {
      method: 'POST',
      body: { planId, interval: interval.value, extraProfessionals: extraSeats.value, extraClinics: extraClinicsChosen.value, growth: growthChargeable.value, receptionist: receptionistChargeable.value },
    })
    previewCents.value = result.previewable ? (result.amountDueCents ?? null) : null
  } catch (error: unknown) {
    previewError.value = error instanceof Error ? error.message : String(error)
  } finally {
    previewing.value = false
  }
}

function choose(planId: string) {
  selectedPlanId.value = planId
}

/** Whether anything differs from what the account is on right now. */
const dirty = computed(
  () =>
    selectedPlanId.value !== props.currentPlanId ||
    interval.value !== props.currentInterval ||
    extraSeats.value !== props.currentExtraSeats ||
    extraClinicsChosen.value !== props.currentExtraClinics ||
    growthChargeable.value !== props.currentGrowth ||
    receptionistChargeable.value !== props.currentReceptionist,
)

// Every knob re-previews, not just the plan cards. Seats and the add-on are
// prorated exactly like a plan switch, and an earlier version only previewed
// on the cards -- so someone who turned Growth on and pressed Confirm was
// charged a prorated amount they had never been shown. Debounced because the
// seat stepper would otherwise fire a request per click.
let previewTimer: ReturnType<typeof setTimeout> | undefined
watch([selectedPlanId, interval, extraSeats, extraClinics, wantsGrowth, wantsReceptionist], () => {
  clearTimeout(previewTimer)
  previewCents.value = null
  if (!dirty.value) {
    previewFor.value = null
    return
  }
  previewTimer = setTimeout(() => preview(selectedPlanId.value), 350)
})
onBeforeUnmount(() => clearTimeout(previewTimer))

// ------------------------------------------------------------- confirming

const confirming = ref(false)
const confirmError = ref('')

async function confirm() {
  if (confirming.value) return
  confirming.value = true
  confirmError.value = ''
  try {
    const result = await $fetch<{ url?: string; updated?: boolean }>('/api/billing/subscribe', {
      method: 'POST',
      body: {
        planId: selectedPlanId.value,
        interval: interval.value,
        extraProfessionals: extraSeats.value,
        extraClinics: extraClinicsChosen.value,
        growth: growthChargeable.value,
        receptionist: receptionistChargeable.value,
      },
    })
    // An account with no subscription yet goes through Checkout; one with a
    // card on file is updated in place. Both paths already existed.
    if (result.url) {
      window.location.href = result.url
      return
    }
    emit('changed')
  } catch (error: unknown) {
    confirmError.value = error instanceof Error ? error.message : String(error)
  } finally {
    confirming.value = false
  }
}

const summary = computed(() => {
  const parts = [selectedPlan.value?.name ?? '', interval.value === 'annual' ? t('annual', 'anual') : t('monthly', 'mensual')]
  if (extraSeats.value > 0) {
    parts.push(t(`${extraSeats.value} extra seat(s)`, `${extraSeats.value} plaza(s) extra`))
  }
  if (extraClinicsChosen.value > 0) {
    parts.push(t(`${extraClinicsChosen.value} extra clinic(s)`, `${extraClinicsChosen.value} clínica(s) extra`))
  }
  if (growthChargeable.value) parts.push(t('Growth add-on', 'complemento Growth'))
  if (receptionistChargeable.value) parts.push(t('AI receptionist', 'recepcionista IA'))
  return parts.filter(Boolean).join(' · ')
})
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-4">
      <div class="flex-1">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-[12.5px] rounded-ctlSm text-ink-muted outline-none hover:text-ink-700 focus-visible:text-ink-700 focus-visible:shadow-focus"
          @click="emit('back')"
        >
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="h-3 w-3">
            <path d="M9.5 4L5.5 8L9.5 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          {{ t('Back to subscription', 'Volver a la suscripción') }}
        </button>
        <h2 class="mt-2 text-[18px] font-semibold tracking-tightTitle text-ink-900">{{ t('Change plan', 'Cambiar de plan') }}</h2>
      </div>
      <div class="flex items-center gap-2.5">
        <SubscriptionSegmentedControl
          v-model="interval"
          :items="[
            { key: 'monthly', label: t('Monthly', 'Mensual') },
            { key: 'annual', label: t('Annual', 'Anual') },
          ]"
        />
        <SubscriptionPill tone="success">{{ t('Save about 10 %', 'Ahorra un 10 %') }}</SubscriptionPill>
      </div>
    </div>

    <div class="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
      <SubscriptionPlanOption
        v-for="plan in plans"
        :key="plan.id"
        :name="plan.name"
        :description="
          plan.included_clinics === null || plan.included_clinics > 1
            ? t('Several clinics, a larger team.', 'Varias clínicas, un equipo más grande.')
            : plan.included_professionals === 1
              ? t('One practitioner, one clinic.', 'Un profesional, una clínica.')
              : t('A single clinic with a small team.', 'Una clínica con un equipo pequeño.')
        "
        :interval="interval"
        :monthly-price-cents="plan.monthly_price_cents"
        :annual-price-cents="plan.annual_price_cents"
        :features="featuresFor(plan)"
        :current="plan.id === currentPlanId"
        :proration-cents="previewFor === plan.id ? previewCents : null"
        :proration-note="
          previewFor === plan.id && renewalDate
            ? t(`Then every ${formatLongDate(renewalDate)}.`, `Después, cada ${formatLongDate(renewalDate)}.`)
            : null
        "
        :busy="previewing && previewFor === plan.id"
        @choose="choose(plan.id)"
      />
    </div>

    <SubscriptionCard>
      <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-5">
        <div class="flex-1">
          <h3 class="text-[14px] font-semibold text-ink-900">{{ t('Practitioner seats', 'Plazas de profesional') }}</h3>
          <p class="mt-1.5 text-[12.5px] leading-[1.5] text-ink-muted">
            <template v-if="selectedPlan?.included_professionals !== null && selectedPlan && !selectedUnlimited">
              {{ t(`${selectedPlan.name} includes ${selectedPlan.included_professionals}.`, `${selectedPlan.name} incluye ${selectedPlan.included_professionals}.`) }}
              {{ t('Extra seats are', 'Las plazas extra cuestan') }} {{ formatBilling(selectedPlan.extra_professional_price_cents ?? 0) }}{{ withoutIva(t('/mo + IVA each.', '/mes + IVA cada una.')) }}
            </template>
            {{
              t(
                'Front desk, practice managers and bookkeepers never use a seat — invite as many as you like.',
                'Recepción, gerencia y contabilidad nunca ocupan plaza: invita a quien quieras.',
              )
            }}
          </p>
        </div>
        <div class="flex items-center gap-3.5">
          <SubscriptionSeatStepper v-model="extraSeats" :min="0" :max="50" />
          <div class="w-[152px]">
            <div class="text-[12.5px] font-normal text-ink-900">
              {{ extraSeats === 0 ? t('No extra seats', 'Sin plazas extra') : t(`+${extraSeats} extra seat(s)`, `+${extraSeats} plaza(s) extra`) }}
            </div>
            <div v-if="extraSeats > 0 && selectedPlan" class="mt-0.5 tabular-nums text-[12.5px] text-ink-muted">
              {{ formatBilling(extraSeats * (selectedPlan.extra_professional_price_cents ?? 0)) }}{{ withoutIva(t('/mo + IVA', '/mes + IVA')) }}
            </div>
          </div>
        </div>
      </div>
    </SubscriptionCard>

    <SubscriptionCard v-if="sellsExtraClinics && selectedPlan" data-testid="extra-clinics-card">
      <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-5">
        <div class="flex-1">
          <h3 class="text-[14px] font-semibold text-ink-900">{{ t('Clinics', 'Clínicas') }}</h3>
          <p class="mt-1.5 text-[12.5px] leading-[1.5] text-ink-muted">
            {{ t(`${selectedPlan.name} includes ${selectedPlan.included_clinics}.`, `${selectedPlan.name} incluye ${selectedPlan.included_clinics}.`) }}
            {{ t('Extra clinics are', 'Las clínicas extra cuestan') }} {{ formatBilling(selectedPlan.extra_clinic_price_cents ?? 0) }}{{ withoutIva(t('/mo + IVA each.', '/mes + IVA cada una.')) }}
            {{
              t(
                'Practitioner seats are shared across all of them.',
                'Las plazas de profesional se reparten entre todas.',
              )
            }}
          </p>
          <p v-if="clinicsShort > 0" role="alert" class="mt-1.5 text-[12.5px] font-normal text-warning-text" data-testid="extra-clinics-short">
            {{
              t(
                `You have ${openClinicCount} clinics open: add ${clinicsShort} more here, or archive one first.`,
                `Tienes ${openClinicCount} clínicas abiertas: añade ${clinicsShort} más aquí o archiva una antes.`,
              )
            }}
          </p>
        </div>
        <div class="flex items-center gap-3.5">
          <SubscriptionSeatStepper
            v-model="extraClinics"
            :min="0"
            :max="50"
            :decrease-label="t('Remove a clinic', 'Quitar una clínica')"
            :increase-label="t('Add a clinic', 'Añadir una clínica')"
          />
          <div class="w-[152px]">
            <div class="text-[12.5px] font-normal text-ink-900">
              {{ extraClinics === 0 ? t('No extra clinics', 'Sin clínicas extra') : t(`+${extraClinics} extra clinic(s)`, `+${extraClinics} clínica(s) extra`) }}
            </div>
            <div v-if="extraClinics > 0" class="mt-0.5 tabular-nums text-[12.5px] text-ink-muted">
              {{ formatBilling(extraClinics * (selectedPlan.extra_clinic_price_cents ?? 0)) }}{{ withoutIva(t('/mo + IVA', '/mes + IVA')) }}
            </div>
          </div>
        </div>
      </div>
    </SubscriptionCard>

    <SubscriptionCard>
      <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-5">
        <div class="flex-1">
          <div class="flex items-center gap-2.5">
            <h3 class="text-[14px] font-semibold text-ink-900">{{ t('Growth add-on', 'Complemento Growth') }}</h3>
            <SubscriptionPill v-if="selectedIncludesGrowth" tone="success">{{ t('Included', 'Incluido') }}</SubscriptionPill>
            <SubscriptionPill v-else-if="wantsGrowth" tone="success">{{ t('On', 'Activo') }}</SubscriptionPill>
          </div>
          <p class="mt-1.5 text-[12.5px] leading-[1.5] text-ink-muted">
            {{
              t(
                'Automated recalls for patients who stopped coming, review requests after a visit, and the monthly referral report.',
                'Recordatorios automáticos para pacientes que dejaron de venir, solicitudes de reseña tras la visita y el informe mensual de referencias.',
              )
            }}
            <template v-if="selectedIncludesGrowth">
              {{ t(`Included at no cost on the ${selectedPlan?.name ?? ''} plan.`, `Incluido sin coste en el plan ${selectedPlan?.name ?? ''}.`) }}
            </template>
          </p>
        </div>
        <div class="flex items-center gap-3.5">
          <div v-if="!selectedIncludesGrowth && growthAddon" class="w-[152px] text-right">
            <div class="tabular-nums text-[13.5px] font-normal text-ink-900">
              {{ formatBilling(interval === 'annual' ? growthAddon.annual_price_cents : growthAddon.monthly_price_cents) }}{{ withoutIva(t('/mo + IVA', '/mes + IVA')) }}
            </div>
            <div class="mt-0.5 text-[12px] text-ink-muted">
              {{ interval === 'annual' ? t('billed annually', 'facturado anualmente') : t('billed monthly', 'facturado mensualmente') }}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            :aria-checked="selectedIncludesGrowth || wantsGrowth"
            :aria-label="t('Growth add-on', 'Complemento Growth')"
            :disabled="selectedIncludesGrowth"
            class="flex h-[26px] w-11 shrink-0 items-center rounded-pill border p-[3px] outline-none focus-visible:shadow-focus disabled:opacity-60"
            :class="selectedIncludesGrowth || wantsGrowth ? 'justify-end border-brand bg-brand' : 'justify-start border-line-control bg-toggle-off'"
            @click="wantsGrowth = !wantsGrowth"
          >
            <span class="block h-5 w-5 rounded-full bg-white" />
          </button>
        </div>
      </div>
    </SubscriptionCard>

    <SubscriptionCard>
      <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-5">
        <div class="flex-1">
          <div class="flex items-center gap-2.5">
            <h3 class="text-[14px] font-semibold text-ink-900">{{ t('AI receptionist', 'Recepcionista IA') }}</h3>
            <SubscriptionPill v-if="receptionistIncluded" tone="success">{{ t('Included in Growth', 'Incluida en Growth') }}</SubscriptionPill>
            <SubscriptionPill v-else-if="wantsReceptionist" tone="success">{{ t('On', 'Activo') }}</SubscriptionPill>
          </div>
          <p class="mt-1.5 text-[12.5px] leading-[1.5] text-ink-muted">
            {{
              inBillingCurrency(t(
                'Answers your WhatsApp: replies to patients and new enquiries, offers free times and books them. 1,000 replies a month included; past them, €19 + IVA per 1,000, only the ones used.',
                'Contesta tu WhatsApp: responde a pacientes y nuevas consultas, ofrece huecos libres y los reserva. Incluye 1.000 respuestas al mes; las de más, a 19 € + IVA cada 1.000, solo las que se usen.',
              ))
            }}
            <template v-if="receptionistIncluded">
              {{ t('Growth includes it, so it is not charged on its own.', 'Growth la incluye, así que no se cobra aparte.') }}
            </template>
          </p>
        </div>
        <div class="flex items-center gap-3.5">
          <div v-if="!receptionistIncluded && receptionistAddon" class="w-[152px] text-right">
            <div class="tabular-nums text-[13.5px] font-normal text-ink-900">
              {{ formatBilling(interval === 'annual' ? receptionistAddon.annual_price_cents : receptionistAddon.monthly_price_cents) }}{{ withoutIva(t('/mo + IVA', '/mes + IVA')) }}
            </div>
            <div class="mt-0.5 text-[12px] text-ink-muted">
              {{ interval === 'annual' ? t('billed annually', 'facturado anualmente') : t('billed monthly', 'facturado mensualmente') }}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            :aria-checked="receptionistIncluded || wantsReceptionist"
            :aria-label="t('AI receptionist', 'Recepcionista IA')"
            :disabled="receptionistIncluded"
            data-testid="receptionist-addon-switch"
            class="flex h-[26px] w-11 shrink-0 items-center rounded-pill border p-[3px] outline-none focus-visible:shadow-focus disabled:opacity-60"
            :class="receptionistIncluded || wantsReceptionist ? 'justify-end border-brand bg-brand' : 'justify-start border-line-control bg-toggle-off'"
            @click="wantsReceptionist = !wantsReceptionist"
          >
            <span class="block h-5 w-5 rounded-full bg-white" />
          </button>
        </div>
      </div>
    </SubscriptionCard>

    <SubscriptionCard tone="subtle">
      <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-5">
        <div class="flex-1">
          <p class="text-[13.5px] font-normal text-ink-900">{{ summary }}</p>
          <p class="mt-1.5 text-[12.5px] text-ink-muted">
            <template v-if="card">{{ t('Charged to', 'Se cobra a') }} {{ billingMethodLabel(card) }}. </template>
            {{ t('Cancel or change the card in Stripe — we never hold it here.', 'Cancela o cambia la tarjeta en Stripe: aquí nunca la guardamos.') }}
          </p>
          <p v-if="confirmError" role="alert" class="mt-1.5 text-[12.5px] text-danger-text">{{ confirmError }}</p>
        </div>
        <div class="text-right">
          <div class="tabular-nums text-[19px] font-semibold text-ink-900">{{ formatBilling(chargeCents) }}{{ withoutIva(' + IVA') }}</div>
          <div class="mt-0.5 text-[12px] text-ink-muted">
            {{
              interval === 'annual'
                ? t(`once a year · ${formatBilling(perMonthCents)}/mo`, `una vez al año · ${formatBilling(perMonthCents)}/mes`)
                : t('every month', 'cada mes')
            }}
          </div>
        </div>
        <button
          type="button"
          :disabled="confirming"
          class="flex h-12 items-center justify-center rounded-ctl bg-brand px-4 text-[13.5px] font-normal text-brand-on outline-none hover:bg-brand-hover focus-visible:shadow-focus disabled:cursor-wait lg:h-10"
          @click="confirm"
        >
          {{ confirming ? t('Working…', 'Procesando…') : t('Confirm change', 'Confirmar cambio') }}
        </button>
      </div>
    </SubscriptionCard>
  </div>
</template>
