<script setup lang="ts">
import { localIsoDay, membershipAutopayStartDate, type MembershipBillingInterval } from '~/utils/membershipAutopayStart'

// Putting a membership on autopay, from its card on the Billing tab: the saved
// card (Stripe) or the patient's direct debit mandate (GoCardless). `started`
// once it exists, for the tab to close the form and reload; `cancel` to close
// it.
const props = defineProps<{
  patientId: string
  membership: { id: string; membership_name: string; price_cents: number; started_at: string }
  // The member's period (the tab's memberPeriod): its plan's, or one month
  // for a plan since removed.
  period: { billing_interval: string; billing_interval_count: number } | null
  hasCard: boolean
  // The mandate it would be collected on (one that can still collect), and how
  // to name it.
  mandateId: string | null
  mandateLabel: string | null
}>()
const emit = defineEmits<{ started: []; cancel: [] }>()

const t = useT()
const supabase = useSupabaseClient()

const intervalCount = ref(props.period?.billing_interval_count ?? 1)
const interval = ref<'day' | 'week' | 'month' | 'year'>((props.period?.billing_interval as 'day' | 'week' | 'month' | 'year' | undefined) ?? 'month')
// Direct debit takes its period from the membership's plan, so it asks only
// when to start.
const method = ref<'card' | 'direct_debit'>(props.hasCard ? 'card' : 'direct_debit')
const startDate = ref('')
const saving = ref(false)
const error = ref('')
// GoCardless does not always let QuiroFlow see another app's subscriptions,
// and PracticeHub may still be collecting on the same mandate. Then the
// server asks (428) and the person confirms there is none.
const needsNoOtherConfirm = ref(false)
const confirmNoOther = ref(false)
// One per opening of the form: a retried click is the same request to
// GoCardless (its idempotency key), a new opening is a new one.
const attemptId = crypto.randomUUID()

// The first period of a membership is usually taken at the desk when it is
// activated. Autopay then starts from the first period nothing has paid for
// yet, so the card is not charged a second time for the one just paid. What
// counts as paid for it: the sale's own receipt (its line is the plan's name)
// and periods autopay collected before ("Membership: <name> — <month>").
const paidUntil = ref('')
onMounted(async () => {
  const m = props.membership
  const { data } = await supabase
    .from('payments')
    .select('amount_cents, invoices!payments_invoice_id_fkey(invoice_line_items(description))')
    .eq('patient_id', props.patientId)
    .gte('created_at', m.started_at)
  const paidCents = (data ?? [])
    .filter((p) => (p.invoices?.invoice_line_items ?? []).some((l) => l.description === m.membership_name || l.description.startsWith(`Membership: ${m.membership_name} — `)))
    .reduce((sum, p) => sum + p.amount_cents, 0)
  const start = membershipAutopayStartDate({
    startedOn: localIsoDay(m.started_at),
    interval: (props.period?.billing_interval as MembershipBillingInterval | undefined) ?? 'month',
    intervalCount: props.period?.billing_interval_count ?? 1,
    priceCents: m.price_cents,
    paidCents,
    today: localIsoDay(new Date()),
  })
  // Never over a date already typed.
  if (start && !startDate.value) {
    startDate.value = start
    paidUntil.value = start
  }
})

async function start() {
  error.value = ''
  if (method.value === 'direct_debit') return startDirectDebit()
  saving.value = true
  try {
    await useStaffFetch('/api/stripe/create-schedule', {
      method: 'POST',
      body: {
        patientId: props.patientId,
        patientMembershipId: props.membership.id,
        description: props.membership.membership_name,
        totalAmountCents: props.membership.price_cents,
        interval: interval.value,
        intervalCount: intervalCount.value,
        startDate: startDate.value || undefined,
      },
    })
    emit('started')
  } catch (err: any) {
    error.value = err?.data?.statusMessage ?? t('Could not set up autopay', 'No se pudo configurar el pago automático')
  } finally {
    saving.value = false
  }
}

async function startDirectDebit() {
  if (needsNoOtherConfirm.value && !confirmNoOther.value) {
    error.value = t('Confirm that nothing else is still collecting on this mandate.', 'Confirma que nada más sigue cobrando con esta domiciliación.')
    return
  }
  saving.value = true
  try {
    await useStaffFetch('/api/gocardless/subscriptions/create', {
      method: 'POST',
      body: {
        patientMembershipId: props.membership.id,
        mandateId: props.mandateId ?? undefined,
        startDate: startDate.value || undefined,
        confirmNoOtherSubscription: confirmNoOther.value,
        attemptId,
      },
    })
    emit('started')
  } catch (err: any) {
    if (err?.statusCode === 428 || err?.response?.status === 428) needsNoOtherConfirm.value = true
    error.value = err?.data?.statusMessage ?? t('Could not set up the direct debit', 'No se pudo activar la domiciliación')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <form class="flex flex-wrap items-end gap-1.5 rounded-ctl border border-line-divider bg-surface-subtle p-2.5" data-cy="membership-autopay-form" @submit.prevent="start">
    <select v-if="hasCard && mandateId" v-model="method" :title="t('Collect by', 'Cobrar con')" class="h-8 touch:h-11 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" data-cy="membership-autopay-method">
      <option value="card">{{ t('Card', 'Tarjeta') }}</option>
      <option value="direct_debit">{{ t('Direct debit', 'Domiciliación') }}</option>
    </select>
    <template v-if="method === 'card'">
      <input v-model.number="intervalCount" type="number" min="1" :title="t('Every', 'Cada')" class="h-8 touch:h-11 w-12 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" />
      <select v-model="interval" class="h-8 touch:h-11 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]">
        <option value="day">{{ t('day(s)', 'día(s)') }}</option>
        <option value="week">{{ t('week(s)', 'semana(s)') }}</option>
        <option value="month">{{ t('month(s)', 'mes(es)') }}</option>
        <option value="year">{{ t('year(s)', 'año(s)') }}</option>
      </select>
    </template>
    <label class="flex flex-col gap-0.5 text-[11px] text-ink-muted2">
      {{ t('First charge on or after', 'Primer cobro a partir del') }}
      <input v-model="startDate" type="date" class="h-8 touch:h-11 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" data-cy="membership-autopay-start" />
    </label>
    <span v-if="paidUntil && startDate === paidUntil" class="w-full text-[11.5px] text-ink-700" data-cy="membership-autopay-paid-until">
      {{ t('Already paid up to that date, so autopay starts there and nothing is charged twice.', 'Ya está pagado hasta esa fecha: el pago automático empieza ahí y no se cobra dos veces.') }}
    </span>
    <span v-if="method === 'card'" class="w-full text-[11.5px] text-ink-muted2">
      {{ t('Leave the date empty to charge the card now.', 'Deja la fecha vacía para cobrar la tarjeta ahora.') }}
    </span>
    <template v-else>
      <span class="w-full text-[11.5px] text-ink-muted2">
        {{ t(`From ${mandateLabel}, every period the membership’s plan sets. Leave the date empty to start as soon as GoCardless allows. Coming from PracticeHub? Start it after PracticeHub’s last charge.`, `De ${mandateLabel}, cada periodo que marca el plan de la membresía. Deja la fecha vacía para empezar en cuanto GoCardless lo permita. ¿Viene de PracticeHub? Empieza después de su último cobro allí.`) }}
      </span>
      <label v-if="needsNoOtherConfirm" class="flex w-full items-start gap-1.5 text-[11.5px] text-ink-700" data-cy="membership-autopay-confirm-other">
        <input v-model="confirmNoOther" type="checkbox" class="mt-0.5" />
        {{ t('I have checked that nothing else (for example PracticeHub) is still collecting on this mandate.', 'He comprobado que nada más (por ejemplo, PracticeHub) sigue cobrando con esta domiciliación.') }}
      </label>
    </template>
    <UiBtn type="submit" size="sm" variant="primary" :disabled="saving">
      {{ saving ? '…' : t('Start', 'Iniciar') }}
    </UiBtn>
    <UiBtn size="sm" variant="ghost" @click="emit('cancel')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
    <p v-if="error" class="w-full text-[11px] text-danger-text">{{ error }}</p>
  </form>
</template>
