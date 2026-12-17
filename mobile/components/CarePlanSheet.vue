<script setup lang="ts">
import { readNextPhases } from '../../utils/carePlanPhases'
import { bonoIsExpired, bonoLocalToday } from '../../utils/bonoExpiry'
// A care plan from the record: "Añadir plan", or "Editar" the current one --
// the web's EditCarePlanModal (behind PhaseStats on the Clinical tab), with
// its write. Like the web, saving INSERTS a plan rather than updating the
// current one: progress made under the old cadence stays counted against it,
// and the edited plan starts a fresh phase from its start date (which is what
// the record, the visit screen and care_plan_continuity_alerts count from).
// Who may: anyone who can see the patient, as on the web; RLS ("staff manage
// care_plans") scopes it the way it scopes the patient.
const props = defineProps<{
  patientId: string
  plan?: {
    name: string
    frequency_value: number
    frequency_unit: string
    visits_per_period?: number | null
    total_visits: number | null
    started_at: string
    payment_kind?: string | null
    package_purchase_id?: string | null
    patient_membership_id?: string | null
    next_phases?: unknown
  } | null
  /** The clinic's date today, the default start. */
  today: string
}>()
const emit = defineEmits<{ saved: []; close: [] }>()

const supabase = useSupabaseClient()
const t = useT()
const { context } = usePractitionerContext()

const name = ref(props.plan?.name ?? t('Care Plan', 'Plan de cuidados'))
const every = ref(props.plan?.frequency_value ?? 1)
// Visits in each period: 2 a week for an intensive phase (visits_per_period).
const perPeriod = ref(props.plan?.visits_per_period ?? 1)
const unit = ref<'week' | 'month'>(props.plan?.frequency_unit === 'month' ? 'month' : 'week')
const total = ref(props.plan?.total_visits ?? 10)
// "Sin fin": a plan with no end (total_visits null), as maintenance usually is.
const noEnd = ref(props.plan ? props.plan.total_visits === null : false)
// As the web: an edit keeps the plan's own start unless it is changed.
const startedAt = ref(props.plan?.started_at?.slice(0, 10) ?? props.today)
const saving = ref(false)
const error = ref('')

// How it is paid, as on the web (EditCarePlanModal): visit by visit, from one
// of the patient's open bonos (their own or one shared with them), or under
// an active membership. Nothing is charged from here; the plan only names it.
type PaymentKind = 'per_visit' | 'bono' | 'membership'
const paymentKind = ref<PaymentKind>((props.plan?.payment_kind as PaymentKind) ?? 'per_visit')
const bonoId = ref(props.plan?.package_purchase_id ?? '')
const membershipId = ref(props.plan?.patient_membership_id ?? '')
const bonos = ref<{ id: string; label: string }[]>([])
const memberships = ref<{ id: string; label: string }[]>([])
onMounted(async () => {
  const [{ data: own }, { data: shared }, { data: mems }] = await Promise.all([
    supabase.from('package_purchases').select('id, package_name, sessions_total, sessions_used, is_closed, expires_at').eq('patient_id', props.patientId).eq('is_closed', false),
    supabase.from('package_purchase_shares').select('package_purchases(id, package_name, sessions_total, sessions_used, is_closed, expires_at)').eq('patient_id', props.patientId),
    supabase.from('patient_memberships').select('id, membership_name, price_cents, status').eq('patient_id', props.patientId).eq('status', 'active'),
  ])
  type P = { id: string; package_name: string; sessions_total: number; sessions_used: number; is_closed: boolean; expires_at?: string | null }
  // An expired bono is closed by the database, but only at the next run of
  // close_expired_bonos after its date: until then it is left out here too.
  const today = bonoLocalToday()
  const open = [...((own ?? []) as P[]), ...(((shared ?? []) as unknown as { package_purchases: P | null }[]).map((r) => r.package_purchases).filter((p): p is P => !!p && !p.is_closed))]
    .filter((p) => p.sessions_total - p.sessions_used > 0 && !bonoIsExpired(p, today))
  bonos.value = open.map((p) => ({ id: p.id, label: t(`${p.package_name} · ${p.sessions_total - p.sessions_used} left`, `${p.package_name} · quedan ${p.sessions_total - p.sessions_used}`) }))
  memberships.value = ((mems ?? []) as { id: string; membership_name: string; price_cents: number }[]).map((m) => ({ id: m.id, label: `${m.membership_name} · ${formatMoney(m.price_cents)}` }))
})
const PAY_LABEL = computed<Record<PaymentKind, string>>(() => ({ per_visit: t('Per visit', 'Por visita'), bono: t('Bono', 'Bono'), membership: t('Membership', 'Membresía') }))

// The cadences a clinic sets most, one tap each; the steppers do the rest.
const PRESETS = computed(() => [
  { every: 1, unit: 'week' as const, per: 3, label: t('3× a week', '3 veces por semana') },
  { every: 1, unit: 'week' as const, per: 2, label: t('2× a week', '2 veces por semana') },
  { every: 1, unit: 'week' as const, per: 1, label: t('Weekly', 'Semanal') },
  { every: 2, unit: 'week' as const, per: 1, label: t('Every 2 weeks', 'Cada 2 semanas') },
  { every: 3, unit: 'week' as const, per: 1, label: t('Every 3 weeks', 'Cada 3 semanas') },
  { every: 1, unit: 'month' as const, per: 1, label: t('Monthly', 'Mensual') },
])
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v) || lo))

async function save() {
  if (saving.value || !context.value) return
  error.value = ''
  if (!startedAt.value) {
    error.value = t('Choose a start date.', 'Elige la fecha de inicio.')
    return
  }
  if (paymentKind.value === 'bono' && !bonoId.value) {
    error.value = t('Choose the bono that pays for it.', 'Elige el bono con el que se paga.')
    return
  }
  if (paymentKind.value === 'membership' && !membershipId.value) {
    error.value = t('Choose the membership that pays for it.', 'Elige la membresía con la que se paga.')
    return
  }
  saving.value = true
  const { error: e } = await supabase.from('care_plans').insert({
    account_id: context.value.accountId,
    patient_id: props.patientId,
    name: name.value.trim() || t('Care Plan', 'Plan de cuidados'),
    frequency_value: clamp(every.value, 1, 52),
    frequency_unit: unit.value,
    visits_per_period: clamp(perPeriod.value, 1, 7),
    total_visits: noEnd.value ? null : clamp(total.value, 1, 200),
    started_at: startedAt.value,
    created_by: context.value.teamMemberId,
    payment_kind: paymentKind.value,
    package_purchase_id: paymentKind.value === 'bono' ? bonoId.value : null,
    patient_membership_id: paymentKind.value === 'membership' ? membershipId.value : null,
    // The phases queued after this one (set up on the web) carry over, as an
    // edit there keeps them; a plan with no end queues nothing.
    next_phases: noEnd.value ? [] : readNextPhases(props.plan?.next_phases),
  } as never)
  saving.value = false
  if (e) {
    error.value = e.message
    return
  }
  emit('saved')
}
const field = 'h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900 focus:border-brand focus:outline-none'
const stepBtn = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl border border-line-control text-[18px] font-semibold text-ink-700 disabled:opacity-40'
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="care-plan-sheet" v-backdrop-close="() => emit('close')">
    <form
      v-sheet-drag="() => emit('close')"
      class="flex max-h-[92%] w-full flex-col gap-3.5 overflow-y-auto rounded-t-[22px] bg-surface px-4 pt-2.5 shadow-popover md:max-w-[460px] md:rounded-[18px] md:pt-5"
      style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)"
      role="dialog"
      aria-modal="true"
      :aria-label="plan ? t('Edit plan', 'Editar plan') : t('New care plan', 'Nuevo plan de cuidados')"
      @submit.prevent="save"
    >
      <div class="mx-auto mb-0.5 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <p class="text-[17px] font-semibold text-ink-900">{{ plan ? t('Edit plan', 'Editar plan') : t('New care plan', 'Nuevo plan de cuidados') }}</p>

      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('Name', 'Nombre') }}
        <input v-model="name" type="text" :class="field" data-cy="plan-name" />
      </label>

      <div class="flex flex-col gap-1.5">
        <p class="text-[12.5px] font-normal text-ink-muted">{{ t('How often', 'Frecuencia') }}</p>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="p in PRESETS"
            :key="p.label"
            type="button"
            class="h-9 rounded-ctl border px-3 text-[13px] font-normal"
            :class="every === p.every && unit === p.unit && perPeriod === p.per ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control text-ink-700'"
            :aria-pressed="every === p.every && unit === p.unit && perPeriod === p.per"
            :data-cy="`plan-preset-${p.per}-${p.every}-${p.unit}`"
            @click="every = p.every; unit = p.unit; perPeriod = p.per"
          >
            {{ p.label }}
          </button>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" :class="stepBtn" :disabled="perPeriod <= 1" :aria-label="t('Fewer visits', 'Menos visitas')" @click="perPeriod = clamp(perPeriod - 1, 1, 7)">−</button>
          <span class="w-8 text-center text-[16px] font-semibold tabular-nums text-ink-900" data-cy="plan-per-period">{{ perPeriod }}</span>
          <button type="button" :class="stepBtn" :disabled="perPeriod >= 7" :aria-label="t('More visits', 'Más visitas')" @click="perPeriod = clamp(perPeriod + 1, 1, 7)">+</button>
          <span class="text-[14px] text-ink-700">{{ perPeriod === 1 ? t('visit', 'visita') : t('visits', 'visitas') }}</span>
        </div>
        <div class="flex items-center gap-2">
          <span class="shrink-0 text-[14px] text-ink-700">{{ t('every', 'cada') }}</span>
          <button type="button" :class="stepBtn" :disabled="every <= 1" :aria-label="t('Less', 'Menos')" @click="every = clamp(every - 1, 1, 52)">−</button>
          <span class="w-8 text-center text-[16px] font-semibold tabular-nums text-ink-900" data-cy="plan-every">{{ every }}</span>
          <button type="button" :class="stepBtn" :aria-label="t('More', 'Más')" @click="every = clamp(every + 1, 1, 52)">+</button>
          <select v-model="unit" class="h-11 min-w-0 flex-1 rounded-ctl border border-line-control bg-surface px-2.5 text-[15px] text-ink-900" data-cy="plan-unit">
            <option value="week">{{ every === 1 ? t('week', 'semana') : t('weeks', 'semanas') }}</option>
            <option value="month">{{ every === 1 ? t('month', 'mes') : t('months', 'meses') }}</option>
          </select>
        </div>
      </div>

      <div class="flex items-center justify-between gap-3">
        <span class="text-[14px] text-ink-700">{{ t('Visits in the plan', 'Visitas en el plan') }}</span>
        <div class="flex items-center gap-2">
          <button type="button" :class="stepBtn" :disabled="noEnd || total <= 1" :aria-label="t('Fewer visits', 'Menos visitas')" @click="total = clamp(total - 1, 1, 200)">−</button>
          <input v-model.number="total" type="number" inputmode="numeric" min="1" max="200" :disabled="noEnd" class="h-11 w-16 rounded-ctl border border-line-control bg-surface text-center text-[16px] font-semibold tabular-nums text-ink-900 disabled:opacity-50" :aria-label="t('Visits in the plan', 'Visitas en el plan')" data-cy="plan-total" />
          <button type="button" :class="stepBtn" :disabled="noEnd" :aria-label="t('More visits', 'Más visitas')" @click="total = clamp(total + 1, 1, 200)">+</button>
        </div>
      </div>
      <label class="-mt-1 flex min-h-11 items-center gap-2.5 text-[14px] text-ink-700">
        <input v-model="noEnd" type="checkbox" class="h-5 w-5 accent-brand" data-cy="plan-no-end" />
        {{ t('No end · until someone closes it', 'Sin fin · sigue hasta que alguien lo cierre') }}
      </label>

      <label class="flex flex-col gap-1 text-[12.5px] font-normal text-ink-muted">
        {{ t('Starts', 'Empieza') }}
        <input v-model="startedAt" type="date" :class="field" data-cy="plan-start" />
      </label>

      <div class="flex flex-col gap-1.5" data-cy="plan-payment">
        <p class="text-[12.5px] font-normal text-ink-muted">{{ t('How it is paid', 'Cómo se paga') }}</p>
        <div class="flex gap-1.5" role="radiogroup" :aria-label="t('How it is paid', 'Cómo se paga')">
          <button
            v-for="k in (['per_visit', 'bono', 'membership'] as const)"
            :key="k"
            type="button"
            role="radio"
            class="h-10 flex-1 rounded-ctl border text-[13.5px] font-normal"
            :class="paymentKind === k ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control text-ink-700'"
            :aria-checked="paymentKind === k"
            :data-cy="`plan-pay-${k}`"
            @click="paymentKind = k"
          >
            {{ PAY_LABEL[k] }}
          </button>
        </div>
        <select v-if="paymentKind === 'bono'" v-model="bonoId" :class="field" data-cy="plan-pay-bono-select">
          <option value="" disabled>{{ bonos.length ? t('Choose a bono…', 'Elige un bono…') : t('No open bono — sell one first', 'Sin bono abierto — véndelo primero') }}</option>
          <option v-for="b in bonos" :key="b.id" :value="b.id">{{ b.label }}</option>
        </select>
        <select v-if="paymentKind === 'membership'" v-model="membershipId" :class="field" data-cy="plan-pay-membership-select">
          <option value="" disabled>{{ memberships.length ? t('Choose a membership…', 'Elige una membresía…') : t('No active membership — start one first', 'Sin membresía activa — empiézala primero') }}</option>
          <option v-for="m in memberships" :key="m.id" :value="m.id">{{ m.label }}</option>
        </select>
        <p v-if="paymentKind === 'per_visit'" class="text-[12px] text-ink-muted">{{ t('Each visit is charged at its normal price.', 'Cada visita se cobra a su precio habitual.') }}</p>
      </div>

      <p v-if="plan" class="text-[12px] leading-snug text-ink-muted">
        {{ t('Saving keeps the current plan in the history and starts this one; progress counts from its start date.', 'Al guardar, el plan actual queda en el historial y empieza este; el progreso se cuenta desde su fecha de inicio.') }}
      </p>

      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
      <AppButton variant="primary" type="submit" :disabled="saving" data-cy="plan-save">
        {{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}
      </AppButton>
      <AppButton variant="quiet" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</AppButton>
    </form>
  </div>
</template>
