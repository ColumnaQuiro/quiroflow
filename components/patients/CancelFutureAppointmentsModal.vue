<script setup lang="ts">
import { formatTime } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import { prepaidVisitMoney } from '~/utils/prepaidVisit'
import { cancellationReasonLabel } from '~/utils/cancellationReason'

// «Cancelar todas», from the ⋯ of the patient's Próximas (Citas tab; canvas
// «Ficha › Citas: Cancelar todas las próximas», 14 Dec 2026): someone who
// leaves their care plan, or moves away, has every visit ahead cancelled in
// one go. It used to be «Anular citas futuras» in the record header's menu,
// beside Archive and Delete, where nobody looked for it.
//
// Cancelled, never deleted: the visits stay in their history, in attendance
// and in the reports of who cancels and why.
//
// Listed first, all ticked, so the desk sees what goes and can keep one. What
// the calendar's cancel (components/calendar/CancelStep.vue) does for one
// visit, done here for each:
//   - a bono session a visit had already taken goes back to the bono
//     (return_visit_bono_session);
//   - money paid ahead goes back, or stays as credit -- asked once for all of
//     them, and only of someone who may move money (billing_access);
//   - the reason is recorded on every visit (appointments.cancellation_reason),
//     «Deja el tratamiento» by default.
// Deliberately less than it: no cancellation fee, and the freed times are not
// offered to the waiting list -- both are a call made one visit at a time.
// Reminders already scheduled stop on their own once a visit is cancelled
// (automationEngine's appointmentGone).
//
// Their care plan can be closed with it (care_plans.ended_at), so nothing --
// the record, Care Plan Alerts, the "behind on their plan" automations --
// keeps asking for a next visit. The plan and what was done in it stay;
// PhaseStats reopens it.
//
// Telling the patient is opt-in, and it is ONE message: the clinic's
// "appointment cancelled" automation fired once, for the soonest visit.
// Fired per visit, someone with ten booked would get ten messages.

interface FutureAppointment {
  id: string
  starts_at: string
  ends_at: string
  appointment_types: { name: string } | null
  team_members: { full_name: string } | null
}
interface Plan { id: string; name: string; total_visits: number | null; started_at: string; ended_at: string | null }

const props = defineProps<{ patientId: string; patientName: string }>()
const emit = defineEmits<{ close: []; done: [count: number] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const { can } = usePermission()
const { fire } = useAutomations()
const { showToast } = useToast()
const t = useT()
const { formatWeekdayDate, formatShortDate } = useDates()

// A modal dialog: focus stays inside it, Escape closes it, and focus goes
// back to whatever opened it (useFocusTrap).
const dialogPanel = ref<HTMLElement | null>(null)
useFocusTrap(dialogPanel, () => emit('close'))

const loading = ref(true)
const appointments = ref<FutureAppointment[]>([])
const picked = ref<Set<string>>(new Set())
const hasCancelRule = ref(false)
const notify = ref(false)
const busy = ref(false)
const error = ref('')

const REASONS = ['left_treatment', 'feeling_better', 'price', 'unforeseen', 'later', 'other'] as const
const reason = ref<string>('left_treatment')
const reasonOptions = computed(() => REASONS.map((r) => ({ value: r, label: cancellationReasonLabel(r, t) })))

/** Package name by visit, for the visits that already took a bono session. */
const bonoBy = ref<Map<string, string>>(new Map())
/** Money paid ahead by visit (cents), and the part paid by card. */
const prepaidBy = ref<Map<string, { cents: number; stripeCents: number }>>(new Map())
const prepaidChoice = ref<'refund' | 'credit'>('refund')

const plan = ref<Plan | null>(null)
const planCompleted = ref(0)
const closePlan = ref(true)

onMounted(async () => {
  const [{ data }, { count }, { data: plans }] = await Promise.all([
    supabase
      .from('appointments')
      .select('id, starts_at, ends_at, appointment_types(name), team_members(full_name)')
      .eq('patient_id', props.patientId)
      .is('deleted_at', null)
      .not('status', 'in', '(cancelled,completed,no_show)')
      .gte('starts_at', new Date().toISOString())
      .order('starts_at'),
    supabase
      .from('automation_rules')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', store.accountId!)
      .eq('trigger->>subject', 'appointment')
      .eq('trigger->>moment', 'cancelled')
      .eq('enabled', true),
    supabase.from('care_plans').select('id, name, total_visits, started_at, ended_at').eq('patient_id', props.patientId).order('created_at', { ascending: false }).limit(1),
  ])
  appointments.value = (data as unknown as FutureAppointment[] | null) ?? []
  picked.value = new Set(appointments.value.map((a) => a.id))
  hasCancelRule.value = (count ?? 0) > 0
  const latest = (plans as Plan[] | null)?.[0] ?? null
  plan.value = latest && !latest.ended_at ? latest : null

  const ids = appointments.value.map((a) => a.id)
  const [sessionsRes, prepaid, completedRes] = await Promise.all([
    ids.length ? supabase.from('package_sessions').select('appointment_id, package_purchases(package_name)').in('appointment_id', ids) : Promise.resolve({ data: [] }),
    ids.length && can('billing_access') ? Promise.all(ids.map((id) => prepaidVisitMoney(supabase, id).then((m) => [id, m] as const))) : Promise.resolve([]),
    plan.value
      ? supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('patient_id', props.patientId).is('deleted_at', null).eq('status', 'completed').gte('starts_at', `${plan.value.started_at}T00:00:00Z`)
      : Promise.resolve({ count: 0 }),
  ])
  const sessions = (sessionsRes.data as unknown as { appointment_id: string; package_purchases: { package_name: string } | null }[] | null) ?? []
  bonoBy.value = new Map(sessions.map((s) => [s.appointment_id, s.package_purchases?.package_name ?? t('the bono', 'el bono')]))
  prepaidBy.value = new Map(prepaid.filter(([, m]) => m.cents > 0))
  planCompleted.value = completedRes.count ?? 0
  loading.value = false
})

function toggle(id: string) {
  const next = new Set(picked.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  picked.value = next
}

const n = computed(() => picked.value.size)
const chosen = computed(() => appointments.value.filter((a) => picked.value.has(a.id)))

// "4 citas · del 14 dic al 17 dic · con Sara y Álex"
const summary = computed(() => {
  const list = chosen.value
  if (!list.length) return t('No visit ticked', 'Ninguna cita marcada')
  const count = t(`${list.length} ${list.length === 1 ? 'visit' : 'visits'}`, `${list.length} ${list.length === 1 ? 'cita' : 'citas'}`)
  const first = list[0]!.starts_at
  const last = list[list.length - 1]!.starts_at
  const range = list.length === 1 ? formatShortDate(first) : t(`${formatShortDate(first)} to ${formatShortDate(last)}`, `del ${formatShortDate(first)} al ${formatShortDate(last)}`)
  const who = [...new Set(list.map((a) => a.team_members?.full_name?.split(' ')[0]).filter(Boolean))] as string[]
  const withWho = who.length ? t(`with ${who.join(' and ')}`, `con ${who.join(' y ')}`) : null
  return [count, range, withWho].filter(Boolean).join(' · ')
})

// What each ticked visit brings with it.
const bonoVisits = computed(() => chosen.value.filter((a) => bonoBy.value.has(a.id)))
const bonoLine = computed(() => {
  const list = bonoVisits.value
  if (!list.length) return ''
  const names = [...new Set(list.map((a) => bonoBy.value.get(a.id)!))].join(', ')
  return list.length === 1
    ? t(`The ${formatShortDate(list[0]!.starts_at)} visit had already taken a session of ${names}. It goes back to the bono.`, `La del ${formatShortDate(list[0]!.starts_at)} ya había usado una sesión de ${names}. Vuelve al bono.`)
    : t(`${list.length} visits had already taken a bono session. They go back to ${names}.`, `${list.length} citas ya habían usado una sesión de bono. Vuelven a ${names}.`)
})
const prepaidVisits = computed(() => chosen.value.filter((a) => prepaidBy.value.has(a.id)))
const prepaidCents = computed(() => prepaidVisits.value.reduce((s, a) => s + prepaidBy.value.get(a.id)!.cents, 0))
const prepaidAllCard = computed(() => prepaidVisits.value.every((a) => prepaidBy.value.get(a.id)!.stripeCents >= prepaidBy.value.get(a.id)!.cents))
const prepaidLine = computed(() =>
  prepaidVisits.value.length === 1
    ? t(`The ${formatShortDate(prepaidVisits.value[0]!.starts_at)} visit was paid ahead: ${formatMoney(prepaidCents.value)}.`, `La del ${formatShortDate(prepaidVisits.value[0]!.starts_at)} se pagó por adelantado: ${formatMoney(prepaidCents.value)}.`)
    : t(`${prepaidVisits.value.length} visits were paid ahead: ${formatMoney(prepaidCents.value)}.`, `${prepaidVisits.value.length} citas se pagaron por adelantado: ${formatMoney(prepaidCents.value)}.`),
)
const prepaidOptions = computed(() => [
  { key: 'refund' as const, label: prepaidAllCard.value ? t('Refund to the card', 'Devolver a la tarjeta') : t('Give it back', 'Devolverlo') },
  { key: 'credit' as const, label: t('Keep as credit', 'Dejar como saldo') },
])
const planLine = computed(() => {
  const p = plan.value
  if (!p) return ''
  const pos = p.total_visits === null ? t(`${planCompleted.value} visits`, `${planCompleted.value} visitas`) : t(`${planCompleted.value} of ${p.total_visits}`, `${planCompleted.value} de ${p.total_visits}`)
  return t(`Close the care plan «${p.name}» · ${pos}`, `Cerrar el plan de cuidados «${p.name}» · ${pos}`)
})

/** Today on this device's calendar, for care_plans.ended_at (a date). */
function todayKey() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function confirm() {
  if (!n.value) return
  busy.value = true
  error.value = ''
  // Only what is still not cancelled, and only what really changed: a visit a
  // colleague cancelled meanwhile is not counted, refunded or followed up twice.
  const { data: changed, error: e } = await supabase
    .from('appointments')
    .update({ status: 'cancelled', cancellation_reason: reason.value })
    .in('id', [...picked.value])
    .neq('status', 'cancelled')
    .select('id, starts_at')
  if (e) {
    busy.value = false
    error.value = `${t('No appointment was cancelled.', 'No se ha cancelado ninguna cita.')} (${e.message})`
    return
  }
  const done = ((changed as { id: string; starts_at: string }[] | null) ?? []).sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const failed: string[] = []

  // One at a time: each writes the patient's ledger, and two refunds racing
  // on the same balance is what this order avoids.
  for (const a of done) {
    if (!prepaidBy.value.has(a.id)) continue
    try {
      await useStaffFetch('/api/appointments/prepaid-visit', { method: 'POST', body: { appointmentId: a.id, action: prepaidChoice.value } })
    } catch {
      failed.push(
        prepaidChoice.value === 'refund'
          ? t(`the payment for ${formatShortDate(a.starts_at)} was not refunded`, `el pago del ${formatShortDate(a.starts_at)} no se ha devuelto`)
          : t(`the payment for ${formatShortDate(a.starts_at)} was not kept as credit`, `el pago del ${formatShortDate(a.starts_at)} no ha quedado como saldo`),
      )
    }
  }
  for (const a of done) {
    if (!bonoBy.value.has(a.id)) continue
    const { error: returnError } = await supabase.rpc('return_visit_bono_session', { p_appointment_id: a.id })
    if (returnError) failed.push(t(`the session of ${formatShortDate(a.starts_at)} did not go back to the bono`, `la sesión del ${formatShortDate(a.starts_at)} no ha vuelto al bono`))
  }
  if (plan.value && closePlan.value && done.length) {
    const { error: planError } = await supabase.from('care_plans').update({ ended_at: todayKey() }).eq('id', plan.value.id).is('ended_at', null)
    if (planError) failed.push(t('the care plan was not closed', 'el plan de cuidados no se ha cerrado'))
  }
  if (notify.value && done[0]) fire('appointment.cancelled', { patientId: props.patientId, appointmentId: done[0].id })

  busy.value = false
  if (failed.length) {
    showToast(t(`Cancelled, but ${failed.join('; ')}. Do it from their Money tab or the plan.`, `Canceladas, pero ${failed.join('; ')}. Hazlo desde su pestaña Dinero o el plan.`), 'error', 10000)
  }
  emit('done', done.length)
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-scrim/30 p-0 lg:items-center lg:p-6" v-backdrop-close="() => emit('close')">
    <div
      ref="dialogPanel" role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-future-title"
      class="flex max-h-[92vh] w-full flex-col rounded-t-card border border-line bg-surface p-5 shadow-popover lg:max-w-[560px] lg:rounded-card lg:p-6"
      style="padding-bottom: max(env(safe-area-inset-bottom), 1.25rem)"
      data-cy="cancel-future"
    >
      <h2 id="cancel-future-title" class="text-[17px] font-semibold tracking-tightTitle text-ink-900">
        {{ t(`Cancel ${patientName}'s upcoming visits`, `Cancelar las próximas citas de ${patientName}`) }}
      </h2>

      <div v-if="loading" class="mt-4 flex flex-col gap-2">
        <UiSkeleton v-for="i in 3" :key="i" class="h-9 w-full rounded" />
      </div>

      <p v-else-if="!appointments.length" class="mt-3 text-[13.5px] text-ink-700" data-cy="cancel-future-none">
        {{ t(`${patientName} has no appointments ahead.`, `${patientName} no tiene citas pendientes.`) }}
      </p>

      <template v-else>
        <p class="mt-1 text-[13px] text-ink-muted" data-cy="cancel-future-summary">{{ summary }}</p>
        <p class="mt-2 text-[13.5px] leading-[1.55] text-ink-700">
          {{ t('They stay in their history as cancelled. No fee is charged and the times are left free.', 'Quedan en su historial como canceladas. No se cobra tarifa y los huecos quedan libres.') }}
        </p>
        <ul class="mt-3 min-h-0 flex-1 divide-y divide-line-divider overflow-y-auto rounded-ctl border border-line">
          <li v-for="a in appointments" :key="a.id">
            <label class="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 text-[13px] hover:bg-surface-subtle" data-cy="cancel-future-row">
              <input type="checkbox" :checked="picked.has(a.id)" class="rounded border-line-control text-ink-900 focus:ring-ink-900" @change="toggle(a.id)" />
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="font-normal text-ink-900">{{ formatWeekdayDate(a.starts_at) }} · <span class="tabular-nums">{{ formatTime(a.starts_at) }}</span></span>
                <span class="truncate text-[12px] text-ink-muted">
                  {{ [a.appointment_types?.name, a.team_members?.full_name].filter(Boolean).join(' · ') }}
                </span>
              </span>
              <span v-if="prepaidBy.has(a.id)" class="shrink-0 text-[12px] text-ink-muted">{{ t('Paid', 'Pagada') }}</span>
              <span v-else-if="bonoBy.has(a.id)" class="shrink-0 text-[12px] text-ink-muted">{{ t('Bono', 'Bono') }}</span>
            </label>
          </li>
        </ul>

        <div class="mt-4 flex items-center gap-3">
          <span class="text-[13px] text-ink-muted">{{ t('Reason', 'Motivo') }}</span>
          <UiPlainSelect v-model="reason" :label="t('Reason', 'Motivo')" :options="reasonOptions" data-cy="cancel-future-reason" />
        </div>

        <div v-if="bonoLine || prepaidVisits.length || plan || hasCancelRule" class="mt-3 flex flex-col gap-3 border-t border-line-divider pt-3.5">
          <p v-if="bonoLine" class="text-[13.5px] leading-snug text-ink-700" data-cy="cancel-future-bono">{{ bonoLine }}</p>

          <div v-if="prepaidVisits.length" class="flex flex-col gap-2" data-cy="cancel-future-prepaid">
            <p class="text-[13.5px] leading-snug text-ink-700">{{ prepaidLine }}</p>
            <div role="group" :aria-label="t('Money paid ahead', 'Dinero pagado por adelantado')" class="inline-flex self-start rounded-ctl bg-chip-bg p-0.5">
              <button
                v-for="o in prepaidOptions"
                :key="o.key"
                type="button"
                class="h-8 rounded-ctlSm px-3 text-[12.5px] font-normal touch:h-11"
                :class="prepaidChoice === o.key ? 'bg-surface text-ink-900 shadow-card' : 'text-ink-muted hover:text-ink-700'"
                :aria-pressed="prepaidChoice === o.key"
                :data-cy="`cancel-future-prepaid-${o.key}`"
                @click="prepaidChoice = o.key"
              >
                {{ o.label }}
              </button>
            </div>
          </div>

          <div v-if="plan" class="flex items-center gap-1">
            <label class="flex min-h-10 cursor-pointer items-center gap-3 text-[13.5px] text-ink-800">
              <input v-model="closePlan" type="checkbox" class="rounded border-line-control text-ink-900 focus:ring-ink-900" data-cy="cancel-future-close-plan" />
              <span>{{ planLine }}</span>
            </label>
            <UiInfoTip :text="t('It stops asking for their next visit. The plan and what was done stay on their record, and it can be reopened.', 'Deja de pedir la próxima visita. El plan y lo hecho siguen en su ficha, y se puede reabrir.')" />
          </div>

          <div v-if="hasCancelRule" class="flex items-center gap-1">
            <label class="flex min-h-10 cursor-pointer items-center gap-3 text-[13.5px] text-ink-800">
              <input v-model="notify" type="checkbox" class="rounded border-line-control text-ink-900 focus:ring-ink-900" data-cy="cancel-future-notify" />
              <span>{{ t('Let the patient know', 'Avisar al paciente') }}</span>
            </label>
            <UiInfoTip :text="t('One message, from your “appointment cancelled” automation, for the soonest visit: not one per visit.', 'Un solo mensaje, con tu automatización «Cita cancelada», sobre la cita más próxima: no uno por cita.')" />
          </div>
        </div>
      </template>

      <p v-if="error" role="alert" class="mt-3 text-[12.5px] text-danger-text">{{ error }}</p>

      <div class="mt-5 flex flex-col gap-2 lg:flex-row lg:justify-end">
        <button
          type="button"
          class="flex h-9 touch:h-11 items-center justify-center rounded-ctl border border-line-control px-3.5 text-[13.5px] font-normal text-ink-700 outline-none hover:border-line-controlHover focus-visible:shadow-focus lg:h-[34px]"
          @click="emit('close')"
        >
          {{ appointments.length ? t('Keep them', 'No cancelar') : t('Close', 'Cerrar') }}
        </button>
        <button
          v-if="appointments.length"
          type="button"
          :disabled="!n || busy"
          class="flex h-9 touch:h-11 items-center justify-center rounded-ctl bg-danger-text px-3.5 text-[13.5px] font-normal text-danger-on outline-none focus-visible:shadow-focusDanger disabled:cursor-not-allowed disabled:opacity-50 lg:h-[34px]"
          data-cy="cancel-future-confirm"
          @click="confirm"
        >
          {{ busy ? t('Cancelling…', 'Cancelando…') : t(`Cancel ${n} appointment${n === 1 ? '' : 's'}`, `Cancelar ${n} cita${n === 1 ? '' : 's'}`) }}
        </button>
      </div>
    </div>
  </div>
</template>
