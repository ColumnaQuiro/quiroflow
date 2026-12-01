<script setup lang="ts">
// The visit's "salida" in the app (design E3): charging it and booking the
// next one in ONE sheet, behind one button -- "Cobrar con bono y reservar
// lun 7 · 11:20". Opened from the agenda by a tap on a visit the desk has
// something to do with: the patient is in the clinic, or the visit is over
// and still unprocessed (the gear's "Al tocar una cita se abre", the web's
// opensCheckout). Two taps from the day to a charged visit with its next one
// booked, where the visit screen took five.
//
//   Cobro de esta visita   how it is paid: the bono it draws, a payment method,
//                          or selling a bono -- composables/useVisitCheckout,
//                          the same charging as the visit screen
//   Cobrar también lo que debe   their older unpaid charges, paid in the same
//                          press (useRecordMoney, the record's own "Cobrar")
//   Próxima cita           proposed from the care plan (useNextVisitProposals)
//   Sus próximas citas     what is booked after today, each with Mover
//
// The steps before charging (arrived, in session) are the clinic's choice and
// none is needed: charging is what says the patient came. A service or
// product sold with the visit is added here too ("+ Añadir un servicio o
// producto…"), and a visit that costs nothing -- a report, a free first
// session -- is charged here like any other when the clinic has something to
// sell at it. What does not fit -- a split payment, a changed price, the note
// -- is the visit screen, one tap away on the name.
import { formatEur } from '../../utils/billing'
import { invoiceDueCents } from '../../utils/settleInvoice'
import { appointmentStage, hasArrived, salidaLeadsWith } from '../../utils/appointmentStage'
import { shareReportFile, shareReportMessage } from '../utils/shareReportFile'
import type { VisitBono } from '../../utils/visitPayment'

export interface CheckoutSheetVisit {
  id: string
  patient_id: string
  starts_at: string
  ends_at: string
  status: string
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  confirmation_status: string | null
  source: string | null
  practitioner_id: string | null
  room_id: string | null
  appointment_type_id: string | null
  patients: { first_name: string; last_name: string | null; red_flags?: string | null } | null
  appointment_types: { name: string; color: string | null; default_price_cents?: number | null } | null
}

const props = defineProps<{
  appointment: CheckoutSheetVisit
  practitionerName: string | null
  /** patient_live_balances: what they owe overall (the "Debe" pill). */
  owesCents: number
  /** The bono the agenda says the visit draws, until charging has read its own. */
  bono: VisitBono | null
  /** Forms sent and not completed (pendingFormsFlag). */
  pendingForms: number
}>()
const emit = defineEmits<{
  close: []
  /** Something was written: the agenda reloads. */
  changed: []
  /** Finished: what was done, for the agenda's notice. */
  done: [message: string]
}>()

const t = useT()
const supabase = useSupabaseClient()
const authedFetch = useAuthedFetch()
const { context, can, restricted } = usePractitionerContext()
const tz = computed(() => context.value?.timeZone ?? DEFAULT_CLINIC_TIMEZONE)
const locale = computed(() => t('en-GB', 'es-ES'))
const a = computed(() => props.appointment)
const readOnly = computed(() => restricted('calendar_read_only'))
const canBook = computed(() => !!context.value && !readOnly.value && (context.value.isOwner || context.value.permissions.calendar_scope !== 'none'))

const name = computed(() => `${a.value.patients?.first_name ?? ''} ${a.value.patients?.last_name ?? ''}`.trim())
const timeLabel = (iso: string | Date) => clinicTimeLabel(new Date(iso), tz.value)
const dayLabel = (d: Date | string) => {
  const s = new Date(d).toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric', timeZone: tz.value }).replace('.', '')
  return s.charAt(0).toUpperCase() + s.slice(1)
}
const subtitle = computed(() => [a.value.appointment_types?.name ?? t('Appointment', 'Cita'), `${timeLabel(a.value.starts_at)}–${timeLabel(a.value.ends_at)}`, props.practitionerName].filter(Boolean))
const stage = computed(() => appointmentStage(a.value))

// The clinic's steps (accounts.calendar_flow_steps): only the ones it marks,
// each a tap to mark, none needed to charge. Where it checks patients in and
// this one has not been, "Marcar llegada" is the main button and the charge
// sits under it (salidaLeadsWith, as the web's salida).
const clinicSettings = useCalendarClinicSettings(computed(() => context.value?.accountId ?? null))
onMounted(() => void clinicSettings.ensure())
const { fire } = useAutomations()
type FlowStep = 'arrived' | 'withp' | 'checkout'
const FLOW_FIELD = { arrived: 'checked_in_at', withp: 'flow_with_practitioner_at', checkout: 'flow_checkout_at' } as const
const markedNow = ref<Partial<Record<FlowStep, string>>>({})
const markedAt = (k: FlowStep) => markedNow.value[k] ?? a.value[FLOW_FIELD[k]] ?? null
const optionalSteps = computed(() => {
  const steps = clinicSettings.settings.value.flowSteps as readonly string[]
  return (['arrived', 'withp', 'checkout'] as const)
    .filter((k) => steps.includes(k))
    .map((k) => ({ key: k, label: k === 'arrived' ? t('Arrived', 'Llegó') : k === 'withp' ? t('In session', 'En consulta') : t('To checkout', 'Pasa a cobro'), at: markedAt(k) }))
})
const isToday = computed(() => new Date(a.value.starts_at).toDateString() === new Date().toDateString())
const canMark = computed(() => !readOnly.value && isToday.value && !charged.value && ['pending', 'online', 'resched', 'confirmed', 'arrived', 'withp', 'checkout'].includes(stage.value))
const leadsWithCheckin = computed(
  () => !markedAt('arrived') && !charged.value && salidaLeadsWith(stage.value, clinicSettings.settings.value.flowSteps, a.value.starts_at, a.value.ends_at) === 'checkin',
)
const marking = ref(false)
async function mark(k: FlowStep): Promise<boolean> {
  if (marking.value || !canMark.value || markedAt(k)) return false
  marking.value = true
  error.value = ''
  const at = new Date().toISOString()
  try {
    const { data, error: err } = await supabase
      .from('appointments')
      .update({ [FLOW_FIELD[k]]: at } as never)
      .eq('id', a.value.id)
      .is(FLOW_FIELD[k], null)
      .select('id')
    if (err) {
      error.value = err.message
      return false
    }
    // No row: someone marked it first; the reload shows their time.
    if ((data ?? []).length) {
      markedNow.value = { ...markedNow.value, [k]: at }
      if (k === 'arrived') fire('appointment.checked_in', { patientId: a.value.patient_id, appointmentId: a.value.id })
    }
    emit('changed')
    return true
  } finally {
    marking.value = false
  }
}
async function checkIn() {
  if (await mark('arrived')) emit('done', t('Marked as arrived.', 'Llegada marcada.'))
}

// -- Cobro: the visit screen's own checkout (composables/useVisitCheckout) ------
const charged = ref(false)
const co = useVisitCheckout({
  appointmentId: a.value.id,
  appointment: () => a.value,
  onCompleted: () => emit('changed'),
})
const {
  activePackages,
  paymentMethods,
  spendableCreditCents,
  saving,
  error: chargeError,
  canSellBono,
  bonoTemplates,
  invoice,
  chargingReady,
  processing,
  checkoutOffered,
  ahead,
  aheadOffered,
  startChargeAhead,
  paidAhead,
  finishable,
  finishing,
  checkoutChoice,
  checkoutMethod,
  dueCents,
  services,
  extras,
  moneyCents,
  canAddService,
  addExtra,
  takeOffExtra,
  freeVisit,
  canTakeMoney,
  pickCheckout,
  pickMethod,
  sellId,
  sellAmount,
  sellPrice,
  sellDiscounting,
  sellMethod,
  sellTemplate,
  sellAmountCents,
  sellSpecialCents,
  sellSpecialInvalid,
  sellPriceCents,
  canProcess,
  summary,
  bonoRateLabel,
} = co
onMounted(() => {
  if (can('billing_access') && !readOnly.value) void co.openBilling()
})
const bonoPill = computed(() => {
  const live = activePackages.value[0]
  if (chargingReady.value && live) return `${t('Bono', 'Bono')} ${live.sessions_total - live.sessions_used}/${live.sessions_total}`
  if (props.bono && props.bono.choices <= 1) return `${t('Bono', 'Bono')} ${props.bono.remaining}/${props.bono.total}`
  return null
})
const choosingSell = computed(() => checkoutChoice.value === 'sell')
// The add-a-service picker is a plain select that adds and goes back to its prompt.
function onAddPick(e: Event) {
  const el = e.target as HTMLSelectElement
  addExtra(el.value)
  el.value = ''
}
const radioClass = (on: boolean) => (on ? 'border-[6px] border-brand' : 'border-2 border-line-control')

// -- Cobrar también lo que debe -------------------------------------------------
// Their other unpaid charges, oldest first, with what is still due on each --
// the record's "Cobrar" list (RecordMoneySheet) less this visit's own receipt.
// Paid in full in the same press, each with its factura (useRecordMoney).
interface Debt { id: string; dueCents: number }
const debts = ref<Debt[]>([])
const payDebt = ref(false)
const debtMethod = ref('')
const { payInvoice } = useRecordMoney({ patientId: () => a.value.patient_id, accountId: () => context.value?.accountId, teamMemberId: () => context.value?.teamMemberId })
async function loadDebts() {
  if (!can('payments_allocate') || readOnly.value) return
  const [inv, pays] = await Promise.all([
    supabase.from('invoices').select('id, total_cents, status, is_refund, created_at').eq('patient_id', a.value.patient_id).eq('status', 'unpaid').order('created_at'),
    supabase.from('payments').select('invoice_id, amount_cents').eq('patient_id', a.value.patient_id).not('invoice_id', 'is', null),
  ])
  if (inv.error || pays.error) return
  const paid = new Map<string, number>()
  for (const p of (pays.data as { invoice_id: string; amount_cents: number }[]) ?? []) paid.set(p.invoice_id, (paid.get(p.invoice_id) ?? 0) + p.amount_cents)
  debts.value = ((inv.data as { id: string; total_cents: number; status: string; is_refund: boolean }[]) ?? [])
    .filter((i) => !i.is_refund)
    .map((i) => ({ id: i.id, dueCents: invoiceDueCents(i, paid.get(i.id) ?? 0) }))
    .filter((i) => i.dueCents > 0)
}
onMounted(loadDebts)
const otherDebts = computed(() => debts.value.filter((d) => d.id !== invoice.value?.id))
const otherDebtCents = computed(() => otherDebts.value.reduce((s, d) => s + d.dueCents, 0))
// Paying in money: the same method. A bono, a sale or credit: its own.
const debtNeedsMethod = computed(() => checkoutChoice.value !== 'money' || checkoutMethod.value === 'credit')
watch(paymentMethods, (list) => {
  if (!debtMethod.value) debtMethod.value = list.some((m) => m.key === 'card') ? 'card' : (list[0]?.key ?? 'cash')
}, { immediate: true })

// -- Próxima cita and Sus próximas citas -------------------------------------
const next = useNextVisitProposals({ visit: () => a.value })
const { plan, planLabel, remaining, futures, proposals, loading: proposalsLoading } = next
const picked = ref<number | null>(null)
const booked = ref<Date | null>(null)
onMounted(async () => {
  await next.load()
  // Already booked after today: nothing is ticked, so the button only charges.
  if (!futures.value.length && canBook.value && proposals.value[0]) picked.value = proposals.value[0].getTime()
})
const nextTitle = computed(() => {
  const head = t('Next visit', 'Próxima cita')
  if (!plan.value) return `${head} · ${t('no plan: a week on', 'sin plan: una semana después')}`
  const left = remaining.value !== null ? t(` · ${remaining.value} to go`, `, faltan ${remaining.value}`) : ''
  return `${head} · ${t('plan', 'plan')} ${planLabel.value}${left}`
})
function pick(ms: number) {
  if (booked.value) return
  picked.value = picked.value === ms ? null : ms
}
const pickedDate = computed(() => (picked.value === null ? null : new Date(picked.value)))
const pickedLabel = computed(() => (pickedDate.value ? `${dayLabel(pickedDate.value).toLowerCase()} · ${timeLabel(pickedDate.value)}` : ''))

// Any other time, or moving one of theirs: the app's book sheet.
const bookOther = ref(false)
const moveFor = ref<(typeof futures.value)[number] | null>(null)
async function afterOtherBooked(b: { startsAt: string }) {
  bookOther.value = false
  booked.value = new Date(b.startsAt)
  picked.value = null
  emit('changed')
  await next.load()
}
async function afterMoved() {
  moveFor.value = null
  emit('changed')
  await next.load()
}

// -- Quick actions ---------------------------------------------------------------
const planOpen = ref(false)
const fullPlan = ref<Record<string, unknown> | null>(null)
async function openPlan() {
  const { data } = await supabase
    .from('care_plans')
    .select('name, total_visits, frequency_value, frequency_unit, visits_per_period, started_at, payment_kind, package_purchase_id, patient_membership_id, next_phases')
    .eq('patient_id', a.value.patient_id)
    .order('created_at', { ascending: false })
    .limit(1)
  fullPlan.value = ((data as Record<string, unknown>[] | null) ?? [])[0] ?? null
  planOpen.value = true
}
async function onPlanSaved() {
  planOpen.value = false
  await next.load()
}
const sellBox = ref<HTMLElement | null>(null)
function sellBono() {
  pickCheckout('sell')
  void nextTick(() => sellBox.value?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
}
const certificateBusy = ref(false)
const notice = ref('')
async function certificate() {
  if (certificateBusy.value) return
  certificateBusy.value = true
  notice.value = ''
  try {
    const blob = await authedFetch<Blob>(`/api/appointments/${a.value.id}/attendance-certificate`, { responseType: 'blob' })
    const result = await shareReportFile(blob, `justificante-${clinicDateOf(new Date(a.value.starts_at), tz.value)}.pdf`, 'application/pdf')
    notice.value = shareReportMessage(result, t) ?? ''
  } catch {
    notice.value = t('Could not prepare the certificate.', 'No se pudo preparar el justificante.')
  } finally {
    certificateBusy.value = false
  }
}
const showCertificate = computed(() => hasArrived(stage.value) || a.value.status === 'completed')

// -- The one button -------------------------------------------------------------
const working = ref(false)
const error = ref('')
const willCharge = computed(() => checkoutOffered.value && !charged.value && canProcess.value)
const willPayDebt = computed(() => payDebt.value && otherDebtCents.value > 0)
// Paid ahead and now happened: nothing to charge, but still booked.
const willFinish = computed(() => finishable.value && !charged.value)
const willBook = computed(() => !!pickedDate.value && !booked.value && canBook.value)
const busy = computed(() => working.value || saving.value || processing.value || marking.value || finishing.value)

function joined(parts: string[], and: string) {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} ${and} ${parts[parts.length - 1]}`
}
const primaryLabel = computed(() => {
  if (working.value || processing.value) return t('One moment…', 'Un momento…')
  const en: string[] = []
  const es: string[] = []
  if (willCharge.value) {
    en.push(`charge ${summary.value}`)
    es.push(`cobrar ${summary.value}`)
  }
  if (willFinish.value) {
    en.push('close the visit')
    es.push('cerrar la visita')
  }
  if (willPayDebt.value) {
    en.push(`what they owe (${formatEur(otherDebtCents.value)})`)
    es.push(`lo que debe (${formatEur(otherDebtCents.value)})`)
  }
  if (willBook.value) {
    en.push(`book ${pickedLabel.value}`)
    es.push(`reservar ${pickedLabel.value}`)
  }
  if (!en.length) return t('Done', 'Listo')
  const s = t(joined(en, 'and'), joined(es, 'y'))
  return s.charAt(0).toUpperCase() + s.slice(1)
})
// While a bono is still to be chosen (two or more), charging cannot go ahead.
const blockedReason = computed(() => (checkoutOffered.value && !charged.value && checkoutChoice.value === '' ? t('Choose which bono pays for this visit.', 'Elige con qué bono se paga esta visita.') : ''))

async function run() {
  if (busy.value || blockedReason.value) return
  if (!willCharge.value && !willFinish.value && !willPayDebt.value && !willBook.value) {
    emit('close')
    return
  }
  working.value = true
  error.value = ''
  const done: string[] = []
  try {
    if (willCharge.value) {
      const ok = await co.processCheckout()
      if (!ok) {
        error.value = chargeError.value || t('Could not charge the visit.', 'No se ha podido cobrar la visita.')
        return
      }
      charged.value = true
      done.push(t('Charged', 'Cobrada'))
      emit('changed')
    }
    if (willFinish.value) {
      if (!(await co.finish())) {
        error.value = chargeError.value || t('Could not close the visit.', 'No se ha podido cerrar la visita.')
        return
      }
      done.push(t('Visit closed', 'Visita cerrada'))
      emit('changed')
    }
    if (willPayDebt.value) {
      const method = debtNeedsMethod.value ? debtMethod.value : checkoutMethod.value
      for (const d of [...otherDebts.value]) {
        const why = await payInvoice(d.id, d.dueCents, method)
        if (why) {
          error.value = why
          await loadDebts()
          emit('changed')
          return
        }
      }
      payDebt.value = false
      await loadDebts()
      done.push(t('what they owed paid', 'deuda cobrada'))
      emit('changed')
    }
    if (willBook.value && pickedDate.value) {
      const res = await next.book(pickedDate.value)
      if (res.error) {
        error.value = res.error
        return
      }
      booked.value = pickedDate.value
      done.push(t(`next visit ${pickedLabel.value}`, `próxima cita ${pickedLabel.value}`))
      emit('changed')
    }
    emit('done', `${done.join(' · ')}.`)
  } finally {
    working.value = false
  }
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 md:items-center md:justify-center" data-cy="visit-checkout-sheet" @click.self="emit('close')">
    <div
      v-sheet-drag="() => emit('close')"
      class="flex max-h-[calc(100%-24px)] w-full flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-popover md:max-h-[88%] md:max-w-[520px] md:rounded-[18px]"
      role="dialog"
      aria-modal="true"
      :aria-label="t(`Checkout · ${name}`, `Salida · ${name}`)"
    >
      <div class="mx-auto mb-1 mt-2 h-1 w-[38px] shrink-0 rounded-full bg-line-control md:hidden" />
      <!-- Who, and the visit -->
      <div class="flex shrink-0 items-start gap-2 px-4 pt-1">
        <NuxtLink :to="`/calendar/${a.id}`" class="min-w-0 flex-1" data-cy="visit-checkout-open">
          <p class="truncate text-[20px] font-[650] tracking-[-0.015em] text-ink-900">{{ name }}</p>
          <p class="truncate text-[12.5px] text-ink-muted">
            <template v-for="(s, i) in subtitle" :key="i"><template v-if="i"> · </template><span :class="i === 1 ? 'font-mono' : ''">{{ s }}</span></template>
          </p>
        </NuxtLink>
        <button type="button" class="-mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-900" :aria-label="t('Close', 'Cerrar')" data-cy="visit-checkout-close" @click="emit('close')">
          <span class="flex h-9 w-9 items-center justify-center rounded-full border border-line"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg></span>
        </button>
      </div>
      <div v-if="owesCents > 0 || bonoPill || pendingForms > 0 || a.patients?.red_flags?.trim()" class="flex shrink-0 flex-wrap gap-1.5 px-4 pt-2" data-cy="visit-checkout-flags">
        <span v-if="a.patients?.red_flags?.trim()" class="inline-flex h-6 max-w-full items-center truncate rounded-pill bg-danger-text px-2.5 text-[11.5px] font-semibold text-surface">⚑ {{ a.patients.red_flags.trim() }}</span>
        <span v-if="owesCents > 0" class="inline-flex h-6 items-center rounded-pill bg-danger-bg px-2.5 text-[11.5px] font-semibold text-danger-text">{{ t(`Owes ${formatEur(owesCents)}`, `Debe ${formatEur(owesCents)}`) }}</span>
        <span v-if="bonoPill" class="inline-flex h-6 items-center rounded-pill bg-brand-tint px-2.5 text-[11.5px] font-semibold text-brand-text">{{ bonoPill }}</span>
        <span v-if="pendingForms > 0" class="inline-flex h-6 items-center rounded-pill bg-warning-bg px-2.5 text-[11.5px] font-semibold text-warning-text">{{ t('Forms not filled in', 'Formularios sin hacer') }}</span>
      </div>
      <div v-if="optionalSteps.length" class="flex shrink-0 flex-wrap items-center gap-1.5 px-4 pt-2.5 text-[12.5px] text-ink-muted" data-cy="visit-checkout-steps">
        <template v-for="st in optionalSteps" :key="st.key">
          <span v-if="st.at || !canMark" class="inline-flex h-8 items-center gap-1 rounded-pill bg-surface-subtle px-2.5 font-semibold text-ink-700" :data-cy="`visit-checkout-step-${st.key}`">{{ st.label }} <span class="font-mono font-normal">{{ st.at ? timeLabel(st.at) : '—' }}</span></span>
          <button
            v-else
            type="button"
            class="inline-flex h-8 items-center rounded-pill border border-dashed border-line-control px-2.5 font-semibold text-ink-700 disabled:opacity-60"
            :disabled="busy"
            :data-cy="`visit-checkout-step-${st.key}`"
            @click="mark(st.key)"
          >
            + {{ st.label }}
          </button>
        </template>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto pb-3">
        <!-- Cobro de esta visita -->
        <template v-if="can('billing_access') && !readOnly">
          <p class="px-4 pb-2 pt-3.5 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('Charge this visit', 'Cobro de esta visita') }}</p>
          <div v-if="!chargingReady" class="mx-3 space-y-px overflow-hidden rounded-card border border-line">
            <UiSkeleton v-for="i in 3" :key="i" class="h-[52px] w-full rounded-none" />
          </div>
          <div v-else-if="checkoutOffered && !charged" role="radiogroup" :aria-label="t('How this visit is paid', 'Cómo se paga esta visita')" class="mx-3 overflow-hidden rounded-card border border-line" data-cy="visit-checkout-options">
            <button
              v-for="p in ahead ? [] : activePackages"
              :key="p.id"
              type="button"
              role="radio"
              :aria-checked="checkoutChoice === p.id"
              :disabled="busy"
              class="flex min-h-[52px] w-full items-center gap-3 border-b border-line-row px-3.5 py-2 text-left last:border-b-0"
              data-cy="checkout-bono"
              @click="pickCheckout(p.id)"
            >
              <span class="h-5 w-5 shrink-0 rounded-full" :class="radioClass(checkoutChoice === p.id)" aria-hidden="true" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[14px] font-semibold text-ink-900">{{ p.package_name }}</span>
                <span v-if="p.shared" class="block text-[12px] font-semibold text-info-text">{{ p.ownerName ? t(`Shared by ${p.ownerName}`, `Compartido por ${p.ownerName}`) : t('Shared', 'Compartido') }}</span>
                <span class="block text-[12.5px] text-ink-muted">{{ t(`${p.sessions_total - p.sessions_used} left → ${p.sessions_total - p.sessions_used - 1} after today`, `Quedan ${p.sessions_total - p.sessions_used} → ${p.sessions_total - p.sessions_used - 1} tras hoy`) }}</span>
              </span>
              <span class="shrink-0 font-mono text-[13px] text-ink-700">{{ p.charged_at_purchase ? t('no charge', 'sin cobro') : bonoRateLabel(p) }}</span>
            </button>
            <!-- Services and products charged with the visit; on a visit that
                 costs nothing, what is charged at all. -->
            <div v-if="canAddService" class="flex flex-col gap-2 border-b border-line-row px-3.5 py-3" data-cy="checkout-extras">
              <p v-if="freeVisit && !extras.length" class="text-[12.5px] text-ink-muted">
                {{ t('This visit has no price. Add what is charged at it, or sell a bono with “Sell bono”.', 'Esta visita no tiene precio. Añade lo que se cobra en ella, o vende un bono con «Vender bono».') }}
              </p>
              <ul v-if="extras.length" class="flex flex-col">
                <li v-for="(s, i) in extras" :key="`${s.id}-${i}`" class="flex min-h-11 items-center gap-2 text-[14px] text-ink-900" data-cy="checkout-extra">
                  <span class="min-w-0 flex-1 truncate">{{ s.name }}</span>
                  <span class="shrink-0 font-mono text-[13px] text-ink-700">{{ formatEur(s.price_cents) }}</span>
                  <button type="button" :disabled="busy" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl text-ink-muted" :aria-label="t(`Take off ${s.name}`, `Quitar ${s.name}`)" data-cy="checkout-extra-off" @click="takeOffExtra(i)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                  </button>
                </li>
              </ul>
              <select :disabled="busy" :aria-label="t('Add a service or product', 'Añadir un servicio o producto')" data-cy="checkout-add-service" class="h-11 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700" @change="onAddPick">
                <option value="">{{ t('+ Add a service or product…', '+ Añadir un servicio o producto…') }}</option>
                <option v-for="s in services" :key="s.id" :value="s.id">{{ s.name }} ({{ formatEur(s.price_cents) }})</option>
              </select>
            </div>
            <template v-if="canTakeMoney">
              <button
                v-for="m in paymentMethods"
                :key="m.key"
                type="button"
                role="radio"
                :aria-checked="checkoutChoice === 'money' && checkoutMethod === m.key"
                :disabled="busy"
                class="flex min-h-[52px] w-full items-center gap-3 border-b border-line-row px-3.5 py-2 text-left last:border-b-0"
                :data-cy="`checkout-method-${m.key}`"
                @click="pickMethod(m.key)"
              >
                <span class="h-5 w-5 shrink-0 rounded-full" :class="radioClass(checkoutChoice === 'money' && checkoutMethod === m.key)" aria-hidden="true" />
                <span class="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink-900">{{ m.name }}</span>
                <span class="shrink-0 font-mono text-[13px] text-ink-700">{{ formatEur(moneyCents) }}</span>
              </button>
              <button
                v-if="!ahead && spendableCreditCents >= moneyCents"
                type="button"
                role="radio"
                :aria-checked="checkoutChoice === 'money' && checkoutMethod === 'credit'"
                :disabled="busy"
                class="flex min-h-[52px] w-full items-center gap-3 border-b border-line-row px-3.5 py-2 text-left last:border-b-0"
                data-cy="checkout-method-credit"
                @click="pickMethod('credit')"
              >
                <span class="h-5 w-5 shrink-0 rounded-full" :class="radioClass(checkoutChoice === 'money' && checkoutMethod === 'credit')" aria-hidden="true" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[14px] font-semibold text-ink-900">{{ t('Credit on account', 'Saldo a favor') }}</span>
                  <span class="block text-[12.5px] text-ink-muted">{{ t(`${formatEur(spendableCreditCents)} available`, `${formatEur(spendableCreditCents)} disponibles`) }}</span>
                </span>
                <span class="shrink-0 font-mono text-[13px] text-ink-700">{{ formatEur(moneyCents) }}</span>
              </button>
            </template>
            <!-- Selling a bono, this visit its first session: from "Vender bono" below. -->
            <div v-if="choosingSell" ref="sellBox" class="flex flex-col gap-2 border-t border-line-row bg-brand-tint/40 px-3.5 py-3" data-cy="checkout-sell">
              <p class="text-[14px] font-semibold text-ink-900">{{ t('Sell a bono · this visit is its first session', 'Vender un bono · esta visita es su primera sesión') }}</p>
              <select v-model="sellId" :aria-label="t('Bono', 'Bono')" :disabled="busy" data-cy="checkout-sell-select" class="h-11 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700">
                <option value="" disabled>{{ bonoTemplates.length ? t('Choose a bono…', 'Elige un bono…') : t('No bonos set up', 'No hay bonos configurados') }}</option>
                <option v-for="b in bonoTemplates" :key="b.id" :value="b.id">{{ b.name }} ({{ b.session_count }}, {{ formatEur(b.price_cents) }})</option>
              </select>
              <template v-if="sellTemplate">
                <label v-if="sellDiscounting" class="flex flex-col gap-1 text-[12.5px] font-medium text-ink-muted">
                  {{ t('Discounted price (€)', 'Precio con descuento (€)') }}
                  <input v-model="sellPrice" type="text" inputmode="decimal" :disabled="busy" class="h-11 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700" />
                </label>
                <button type="button" :disabled="busy" class="min-h-11 self-start text-[13px] font-medium text-brand-text" @click="sellDiscounting = !sellDiscounting">{{ sellDiscounting ? t('Remove discount', 'Quitar descuento') : t('Apply a discount', 'Aplicar descuento') }}</button>
                <p v-if="sellSpecialInvalid" class="text-[12px] font-medium text-danger-text">{{ t(`The price can be lowered, not raised: at most ${formatEur(sellTemplate.price_cents)}.`, `El precio se puede bajar, no subir: como máximo ${formatEur(sellTemplate.price_cents)}.`) }}</p>
                <div class="flex gap-2">
                  <input v-model="sellAmount" type="text" inputmode="decimal" :aria-label="t('Paid now (€)', 'Pagado ahora (€)')" :disabled="busy" class="h-11 w-28 rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700" />
                  <select v-if="sellAmountCents > 0" v-model="sellMethod" :aria-label="t('Method', 'Método')" :disabled="busy" class="h-11 min-w-0 flex-1 rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700">
                    <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
                  </select>
                </div>
                <p v-if="sellSpecialCents === null && sellAmountCents < sellPriceCents" class="text-[12px] text-ink-muted">{{ t('The rest stays owed on the bono.', 'El resto queda pendiente en el bono.') }}</p>
              </template>
            </div>
          </div>
          <div v-else-if="aheadOffered && !charged" class="mx-3 flex items-center gap-3 rounded-card border border-line bg-surface-subtle px-3.5 py-3" data-cy="visit-checkout-ahead">
            <span class="min-w-0 flex-1 text-[13px] text-ink-700">{{ t('This visit has not happened yet.', 'Esta cita todavía no ha ocurrido.') }}</span>
            <button type="button" :disabled="busy" class="flex h-11 shrink-0 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[13.5px] font-semibold text-ink-900 disabled:opacity-60" data-cy="checkout-charge-ahead" @click="startChargeAhead">
              {{ t(`Charge ${formatEur(dueCents)} ahead`, `Cobrar ${formatEur(dueCents)} por adelantado`) }}
            </button>
          </div>
          <p v-else-if="paidAhead && !charged" class="mx-3 rounded-card border border-success-border bg-success-bg px-3.5 py-3 text-[13px] font-semibold text-success-text" data-cy="visit-checkout-paid-ahead">
            {{ t('Paid ahead. The visit closes when they come.', 'Pagada por adelantado. La visita se cierra cuando venga.') }}
          </p>
          <p v-else-if="finishable && !charged" class="mx-3 rounded-card border border-line bg-surface-subtle px-3.5 py-3 text-[13px] text-ink-700" data-cy="visit-checkout-finish">
            {{ t('Already paid. All that is left is to close the visit.', 'Ya está pagada. Solo falta cerrar la visita.') }}
          </p>
          <p v-else class="mx-3 rounded-card border border-line bg-surface-subtle px-3.5 py-3 text-[13px] text-ink-700" data-cy="visit-checkout-nothing">
            {{ charged ? t('Charged.', 'Cobrada.') : t('Nothing to charge on this visit.', 'No hay nada que cobrar en esta visita.') }}
            <NuxtLink :to="`/calendar/${a.id}`" class="ml-1 font-semibold text-brand-text">{{ t('Open the visit', 'Abrir la cita') }}</NuxtLink>
          </p>
          <!-- Their older unpaid charges, in the same press -->
          <div v-if="otherDebtCents > 0" class="px-4 pt-2.5" data-cy="visit-checkout-debt">
            <label class="flex min-h-11 items-center gap-2.5 text-[13.5px] text-ink-900">
              <input v-model="payDebt" type="checkbox" class="h-5 w-5 shrink-0 rounded-[6px] border-2 border-line-control accent-[rgb(var(--color-brand))]" :disabled="busy" data-cy="visit-checkout-debt-toggle" />
              <span>{{ t('Also charge what they owe', 'Cobrar también lo que debe') }} · <span class="font-mono">{{ formatEur(otherDebtCents) }}</span></span>
            </label>
            <select v-if="payDebt && debtNeedsMethod" v-model="debtMethod" :aria-label="t('Method for what they owe', 'Método para lo que debe')" :disabled="busy" class="mt-1 h-11 w-full rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-700" data-cy="visit-checkout-debt-method">
              <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
            </select>
          </div>
        </template>

        <!-- Próxima cita -->
        <template v-if="canBook">
          <p class="px-4 pb-2 pt-3.5 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted" data-cy="visit-checkout-next-title">{{ nextTitle }}</p>
          <div v-if="proposalsLoading" class="flex gap-2 overflow-hidden px-3">
            <UiSkeleton v-for="i in 4" :key="i" class="h-[52px] w-[76px] shrink-0 rounded-[12px]" />
          </div>
          <p v-else-if="booked" class="mx-3 rounded-card border border-success-border bg-success-bg px-3 py-2.5 text-[13px] font-semibold text-success-text" data-cy="visit-checkout-booked">{{ t(`Booked ${dayLabel(booked)} · ${timeLabel(booked)}`, `Reservada ${dayLabel(booked)} · ${timeLabel(booked)}`) }}</p>
          <div v-else role="radiogroup" :aria-label="t('Next visit', 'Próxima cita')" class="flex gap-2 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-cy="visit-checkout-slots">
            <button
              v-for="s in proposals"
              :key="s.getTime()"
              type="button"
              role="radio"
              :aria-checked="picked === s.getTime()"
              :disabled="busy"
              class="flex h-[52px] shrink-0 flex-col justify-center rounded-[12px] border px-3.5 text-left"
              :class="picked === s.getTime() ? 'border-brand bg-brand-tint ring-1 ring-brand' : 'border-line-control bg-surface'"
              data-cy="visit-checkout-slot"
              @click="pick(s.getTime())"
            >
              <span class="text-[12px] font-semibold" :class="picked === s.getTime() ? 'text-brand-text' : 'text-ink-muted'">{{ dayLabel(s) }}</span>
              <span class="font-mono text-[15px] font-semibold text-ink-900">{{ timeLabel(s) }}</span>
            </button>
            <button type="button" class="flex h-[52px] shrink-0 items-center rounded-[12px] border border-dashed border-line-control px-3.5 text-[13px] font-semibold text-brand-text" data-cy="visit-checkout-other-time" @click="bookOther = true">{{ t('Other time…', 'Otra hora…') }}</button>
          </div>
          <p v-if="!proposalsLoading && !booked && futures.length && picked === null" class="px-4 pt-1.5 text-[12px] text-ink-muted">{{ t('They already have a visit booked; pick a time to book another.', 'Ya tiene próxima cita; elige una hora para reservar otra.') }}</p>
        </template>

        <!-- Sus próximas citas -->
        <template v-if="futures.length">
          <p class="px-4 pb-1 pt-3.5 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('Their upcoming visits', 'Sus próximas citas') }}</p>
          <ul data-cy="visit-checkout-futures">
            <li v-for="f in futures" :key="f.id" class="flex min-h-12 items-center gap-2.5 border-b border-line-row px-4">
              <span class="w-[58px] shrink-0 text-[14px] font-semibold text-ink-900">{{ dayLabel(f.starts_at) }}</span>
              <span class="w-12 shrink-0 font-mono text-[14px] text-ink-900">{{ timeLabel(f.starts_at) }}</span>
              <span class="min-w-0 flex-1 truncate text-[12.5px] text-ink-muted">{{ f.appointment_types?.name ?? t('Appointment', 'Cita') }}</span>
              <button v-if="canBook" type="button" class="flex h-11 shrink-0 items-center" :data-cy="`visit-checkout-move-${f.id}`" @click="moveFor = f">
                <span class="flex h-9 items-center rounded-[10px] border border-line-control bg-surface px-3 text-[13px] font-semibold text-ink-900">{{ t('Move', 'Mover') }}</span>
              </button>
            </li>
          </ul>
        </template>

        <!-- Quick actions -->
        <div class="grid grid-cols-4 gap-2 px-3 pt-3" data-cy="visit-checkout-actions">
          <NuxtLink :to="`/patients/${a.patient_id}?tab=files`" class="flex h-16 flex-col items-center justify-center gap-1 rounded-[12px] bg-surface-subtle text-[11.5px] font-semibold text-ink-700">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>
            {{ t('Forms', 'Formularios') }}
          </NuxtLink>
          <button type="button" class="flex h-16 flex-col items-center justify-center gap-1 rounded-[12px] bg-surface-subtle text-[11.5px] font-semibold text-ink-700 disabled:opacity-50" :disabled="!canSellBono || !checkoutOffered || ahead || charged || busy || (freeVisit && !bonoTemplates.length)" data-cy="visit-checkout-sell" @click="sellBono">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M15 6v12" stroke-dasharray="2 2" /></svg>
            {{ t('Sell bono', 'Vender bono') }}
          </button>
          <button type="button" class="flex h-16 flex-col items-center justify-center gap-1 rounded-[12px] bg-surface-subtle text-[11.5px] font-semibold text-ink-700" data-cy="visit-checkout-plan" @click="openPlan">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6" /></svg>
            {{ t('Plan', 'Plan') }}
          </button>
          <button type="button" class="flex h-16 flex-col items-center justify-center gap-1 rounded-[12px] bg-surface-subtle text-[11.5px] font-semibold text-ink-700 disabled:opacity-50" :disabled="!showCertificate || certificateBusy" data-cy="visit-checkout-certificate" @click="certificate">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></svg>
            {{ certificateBusy ? t('Preparing…', 'Preparando…') : t('Certificate', 'Justificante') }}
          </button>
        </div>
        <p v-if="notice" class="px-4 pt-2 text-[12.5px] text-ink-muted" role="status">{{ notice }}</p>
      </div>

      <!-- The one button -->
      <div class="shrink-0 border-t border-line bg-surface px-3 pt-2.5" style="padding-bottom: max(env(safe-area-inset-bottom), 0.75rem)">
        <p v-if="error || blockedReason" role="alert" class="pb-2 text-[13px]" :class="error ? 'text-danger-text' : 'text-ink-muted'" data-cy="visit-checkout-error">{{ error || blockedReason }}</p>
        <template v-if="leadsWithCheckin">
          <button
            type="button"
            class="flex h-[54px] w-full items-center justify-center rounded-[12px] bg-brand px-4 text-[15px] font-semibold text-brand-on disabled:opacity-60"
            :disabled="busy"
            data-cy="visit-checkout-checkin"
            @click="checkIn"
          >
            {{ marking ? t('One moment…', 'Un momento…') : t('Mark arrived', 'Marcar llegada') }}
          </button>
          <button
            type="button"
            class="mt-2 flex h-12 w-full items-center justify-center rounded-[12px] border border-line-control bg-surface px-4 text-[14px] font-semibold text-ink-900 disabled:opacity-60"
            :disabled="busy || !!blockedReason"
            data-cy="visit-checkout-charge"
            @click="run"
          >
            <span class="truncate">{{ primaryLabel }}</span>
          </button>
        </template>
        <button
          v-else
          type="button"
          class="flex h-[54px] w-full items-center justify-center rounded-[12px] bg-brand px-4 text-[15px] font-semibold text-brand-on disabled:opacity-60"
          :disabled="busy || !!blockedReason"
          data-cy="visit-checkout-primary"
          @click="run"
        >
          <span class="truncate">{{ primaryLabel }}</span>
        </button>
      </div>
    </div>

    <BookVisitSheet
      v-if="bookOther"
      :patient-id="a.patient_id"
      :practitioner-id="a.practitioner_id"
      :type-id="a.appointment_type_id"
      @booked="afterOtherBooked"
      @close="bookOther = false"
    />
    <BookVisitSheet
      v-if="moveFor"
      :patient-id="a.patient_id"
      :practitioner-id="moveFor.practitioner_id"
      :type-id="moveFor.appointment_type_id"
      :suggested-date="clinicDateOf(new Date(moveFor.starts_at), tz)"
      :preferred-start="moveFor.starts_at"
      :title="t(`Move · ${name}`, `Mover · ${name}`)"
      :move="{ appointmentId: moveFor.id, startsAt: moveFor.starts_at, endsAt: moveFor.ends_at, roomId: moveFor.room_id }"
      @booked="afterMoved"
      @close="moveFor = null"
    />
    <CarePlanSheet v-if="planOpen" :patient-id="a.patient_id" :plan="fullPlan as never" :today="clinicDateOf(new Date(), tz)" @saved="onPlanSaved" @close="planOpen = false" />
  </div>
</template>
