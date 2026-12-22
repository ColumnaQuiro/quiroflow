<script setup lang="ts">
import { formatTime } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import { offerExpiresAt, waitlistEntryMatches, waitlistTimeLabel } from '~/utils/waitlistOffer'
import { prepaidVisitMoney } from '~/utils/prepaidVisit'

// Cancelling a visit, as a step inside the appointment panel rather than a
// value in a Status dropdown. It asks the two questions a cancellation
// raises, each answered on screen before anything is written:
//
//   1. Is the fee charged? Nothing, onto the balance, or the card on file.
//      Hidden when the clinic has no cancellation fee.
//   2. Paid ahead -- by card from the patient app or a booking deposit, or
//      at the desk (VisitCheckout's "Cobrar por adelantado")? The money goes
//      back or stays as credit. Only asked of someone who may move money
//      (billing_access).
//   3. What happens to the slot? Offer it to the first matching waitlist
//      entry -- named, with the deadline they will be given -- or leave it
//      free. Cancelling used to call offer-next silently every time.
//
// "Empieza en 50 min" is worked out when the step opens, never stored.

interface CancelAppointment {
  id: string
  patient_id: string
  /** Its clinic, whose waitlist the freed slot goes to; the sidebar's when not given. */
  clinic_id?: string | null
  practitioner_id: string | null
  appointment_type_id: string | null
  starts_at: string
  ends_at: string
  patients: { first_name: string; last_name: string | null } | null
  appointment_types: { name: string } | null
  team_members: { full_name: string } | null
}
const props = defineProps<{ appointment: CancelAppointment; roomName: string }>()
const emit = defineEmits<{ back: []; close: []; done: [] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const { fire } = useAutomations()
const { showToast } = useToast()
const t = useT()
const { formatWeekdayDate } = useDates()

// Worked out once, as the step opens: the notice and the offer deadline both
// read from this instant, so they cannot drift apart while staff decide.
const openedAt = new Date()
const startsAt = new Date(props.appointment.starts_at)
const startsIn = computed(() => {
  const mins = Math.round((startsAt.getTime() - openedAt.getTime()) / 60000)
  if (mins < 0) return t(`Started ${-mins} min ago`, `Empezó hace ${-mins} min`)
  if (mins < 60) return t(`Starts in ${mins} min`, `Empieza en ${mins} min`)
  const hours = Math.floor(mins / 60)
  if (hours < 24) return t(`Starts in ${hours} h ${mins % 60} min`, `Empieza en ${hours} h ${mins % 60} min`)
  const days = Math.round(hours / 24)
  return t(`Starts in ${days} ${days === 1 ? 'day' : 'days'}`, `Empieza en ${days} ${days === 1 ? 'día' : 'días'}`)
})
const deadline = offerExpiresAt(openedAt, startsAt)

const loading = ref(true)
const feeCents = ref(0)
const card = ref<{ brand: string; last4: string } | null>(null)
interface WaitingEntry {
  id: string
  created_at: string
  appointment_type_id: string | null
  practitioner_id: string | null
  /** When they can come, if they said: "a las 11:00", "11:00–13:00". */
  time: string | null
  patients: { first_name: string; last_name: string | null } | null
  appointment_types: { name: string } | null
  team_members: { full_name: string } | null
}
interface WaitingRow {
  id: string
  created_at: string
  appointment_type_id: string | null
  practitioner_id: string | null
  appointment_type_name: string | null
  practitioner_name: string | null
  preferred_time_from: string | null
  preferred_time_to: string | null
}
const matches = ref<WaitingEntry[]>([])

const fee = ref<'none' | 'balance' | 'card'>('none')
const { can } = usePermission()
const prepaidCents = ref(0)
// The part paid through Stripe, which goes back to the card by itself. The
// rest was taken at the desk (charged ahead) and is handed back there.
const prepaidStripeCents = ref(0)
const prepaidAllCard = computed(() => prepaidStripeCents.value >= prepaidCents.value)
const prepaid = ref<'refund' | 'credit'>('refund')
const prepaidText = computed(() => formatMoney(prepaidCents.value))
// A bono session already drawn on the visit -- charged before it happened,
// as the checkout allows. It goes back to the bono with the cancellation
// (return_visit_bono_session), as money paid ahead goes back.
const bonoSession = ref<{ packageName: string } | null>(null)
const offer = ref(false)
// Settings > Waitlist: everyone who fits at once, the first to accept wins.
const toAll = ref(false)
const offeredCount = computed(() => (toAll.value ? Math.min(matches.value.length, 25) : 1))
const busy = ref(false)
const error = ref('')

onMounted(async () => {
  const [{ data: account }, cardRes, { data: waiting }, prepaidRes, sessionRes, { data: clinic }] = await Promise.all([
    supabase.from('accounts').select('cancellation_fee_cents, waitlist_offer_mode').eq('id', store.accountId!).maybeSingle(),
    // Which card, if any. Only shown to staff who may see it (billing_config);
    // anyone else simply gets no card option.
    useStaffFetch<{ card: { brand: string; last4: string } | null }>('/api/stripe/card-details', { method: 'POST', body: { patientId: props.appointment.patient_id } }).catch(() => ({ card: null })),
    // The whole clinic's waitlist, oldest first, without who is on it: a
    // practitioner who sees only their own patients cannot read other
    // patients' waitlist rows, but the slot goes to whoever is first in line
    // all the same, so the match has to be made against everyone.
    supabase.rpc('waitlist_waiting_in_clinic', { p_clinic_id: (props.appointment.clinic_id ?? store.currentClinicId)! }),
    can('billing_access') ? prepaidVisitMoney(supabase, props.appointment.id) : Promise.resolve({ cents: 0, stripeCents: 0 }),
    supabase.from('package_sessions').select('package_purchases(package_name)').eq('appointment_id', props.appointment.id).maybeSingle(),
    // The hours an entry names are read on the clinic's clock, as the server reads them.
    supabase.from('clinics').select('timezone').eq('id', (props.appointment.clinic_id ?? store.currentClinicId)!).maybeSingle(),
  ])
  const session = sessionRes.data as unknown as { package_purchases: { package_name: string } | null } | null
  bonoSession.value = session ? { packageName: session.package_purchases?.package_name ?? t('the bono', 'el bono') } : null
  prepaidCents.value = prepaidRes.cents
  prepaidStripeCents.value = prepaidRes.stripeCents
  feeCents.value = account?.cancellation_fee_cents ?? 0
  toAll.value = account?.waitlist_offer_mode === 'all_at_once'
  card.value = cardRes?.card ?? null
  // The same rule, in the same order, as offerNextWaitlistEntry -- so the
  // person named here is the person the server will offer it to.
  const slot = {
    appointmentTypeId: props.appointment.appointment_type_id,
    practitionerId: props.appointment.practitioner_id,
    startsAt: props.appointment.starts_at,
    endsAt: props.appointment.ends_at,
    timeZone: (clinic as { timezone: string | null } | null)?.timezone ?? null,
  }
  const fitting = ((waiting as WaitingRow[] | null) ?? []).filter((w) => waitlistEntryMatches(w, slot))
  // Names only for the patients this person may see; anyone else is shown
  // as "someone on the waitlist".
  const ids = fitting.slice(0, 3).map((w) => w.id)
  const { data: named } = ids.length
    ? await supabase.from('waitlist_entries').select('id, patients(first_name, last_name)').in('id', ids)
    : { data: [] }
  const nameById = new Map(((named as unknown as { id: string; patients: WaitingEntry['patients'] }[] | null) ?? []).map((n) => [n.id, n.patients]))
  matches.value = fitting.map((w) => ({
    id: w.id,
    created_at: w.created_at,
    appointment_type_id: w.appointment_type_id,
    practitioner_id: w.practitioner_id,
    time: waitlistTimeLabel(w, t),
    patients: nameById.get(w.id) ?? null,
    appointment_types: w.appointment_type_name ? { name: w.appointment_type_name } : null,
    team_members: w.practitioner_name ? { full_name: w.practitioner_name } : null,
  }))
  offer.value = matches.value.length > 0 && !!deadline
  loading.value = false
})

const nameOf = (p: { first_name: string; last_name: string | null } | null) => fullNameOf(p)
// A waitlist entry whose patient this person cannot see still holds its place
// in the queue; it is just not named.
const waitingName = (p: WaitingEntry['patients']) => nameOf(p) || t('someone on the waitlist', 'alguien de la lista de espera')
const waitingFirstName = (p: WaitingEntry['patients']) => p?.first_name || t('someone on the waitlist', 'alguien de la lista de espera')
const firstMatch = computed(() => matches.value[0] ?? null)
const secondMatch = computed(() => matches.value[1] ?? null)
const feeText = computed(() => formatMoney(feeCents.value))
const practitionerFirst = computed(() => (props.appointment.team_members?.full_name ?? '').split(' ')[0])

const feeOptions = computed(() => {
  const opts: { key: 'none' | 'balance' | 'card'; title: string; sub: string }[] = [
    { key: 'none', title: t('No charge', 'Sin cargo'), sub: t('Nothing is added to their balance.', 'No se añade nada a su saldo.') },
    {
      key: 'balance',
      title: t(`Add ${feeText.value} to their balance`, `Añadir ${feeText.value} a su saldo`),
      sub: t('The clinic’s cancellation fee. Collected at the next visit or from their Money tab.', 'Tarifa de cancelación de la clínica. Se cobra en la próxima visita o desde su pestaña Dinero.'),
    },
  ]
  if (card.value) {
    opts.push({
      key: 'card',
      title: t(`Charge ${feeText.value} to their card ···· ${card.value.last4}`, `Cobrar ${feeText.value} a su tarjeta ···· ${card.value.last4}`),
      sub: t('Charged now, with an invoice.', 'Se cobra ahora y se emite factura.'),
    })
  }
  return opts
})

const cta = computed(() => {
  const parts = [t('Cancel appointment', 'Cancelar cita')]
  if (feeCents.value > 0 && fee.value !== 'none') parts.push(t(`charge ${feeText.value}`, `cobrar ${feeText.value}`))
  if (offer.value) parts.push(t('offer slot', 'ofrecer hueco'))
  return parts.join(' · ')
})
const summary = computed(() => {
  const first = firstMatch.value ? waitingFirstName(firstMatch.value.patients) : ''
  const feePart =
    feeCents.value > 0 && fee.value === 'balance'
      ? t(`, their balance goes up by ${feeText.value}`, `, su saldo pasa a deber ${feeText.value}`)
      : feeCents.value > 0 && fee.value === 'card'
        ? t(`, ${feeText.value} is charged to the card`, `, se cobran ${feeText.value} a la tarjeta`)
        : ''
  const slotPart = !offer.value
    ? t(' and the slot stays free.', ' y el hueco queda libre.')
    : toAll.value && offeredCount.value > 1
      ? t(` and ${offeredCount.value} people on the waitlist get the offer now.`, ` y ${offeredCount.value} personas de la lista de espera reciben la oferta ahora.`)
      : t(` and ${first} gets the offer now.`, ` y ${first} recibe la oferta ahora.`)
  const prepaidPart =
    prepaidCents.value > 0
      ? prepaid.value === 'refund'
        ? prepaidAllCard.value
          ? t(`, ${prepaidText.value} goes back to their card`, `, se le devuelven ${prepaidText.value} a la tarjeta`)
          : t(`, ${prepaidText.value} is given back to them`, `, se le devuelven ${prepaidText.value}`)
        : t(`, ${prepaidText.value} stays on their account`, `, ${prepaidText.value} quedan como saldo a su favor`)
      : ''
  const bonoPart = bonoSession.value
    ? t(`, the session goes back to ${bonoSession.value.packageName}`, `, la sesión vuelve a ${bonoSession.value.packageName}`)
    : ''
  return t(`The appointment is kept as cancelled in their history${feePart}${prepaidPart}${bonoPart}${slotPart}`, `La cita queda como cancelada en su historial${feePart}${prepaidPart}${bonoPart}${slotPart}`)
})

async function confirmCancel() {
  busy.value = true
  error.value = ''
  // Only a visit that is not cancelled yet, and only if the row really
  // changed: a colleague cancelling it first, or a refused update (no error,
  // no rows), used to fire the automation and charge the fee a second time.
  const { data: changed, error: e } = await supabase
    .from('appointments')
    .update({ status: 'cancelled' })
    .eq('id', props.appointment.id)
    .neq('status', 'cancelled')
    .select('id')
  if (e) {
    busy.value = false
    error.value = e.message
    return
  }
  if (!(changed ?? []).length) {
    busy.value = false
    error.value = t('This visit was already cancelled, or could not be changed. Nothing was charged.', 'Esta cita ya estaba cancelada o no se ha podido cambiar. No se ha cobrado nada.')
    return
  }
  fire('appointment.cancelled', { patientId: props.appointment.patient_id, appointmentId: props.appointment.id })

  if (feeCents.value > 0 && fee.value !== 'none') {
    try {
      const res = await useStaffFetch<{ charged: boolean; reason?: string }>('/api/appointments/cancellation-fee', {
        method: 'POST',
        body: { appointmentId: props.appointment.id, charge: fee.value },
      })
      if (fee.value === 'card' && !res.charged) {
        showToast(t(`The card was not charged; ${feeText.value} was added to their balance instead.`, `No se pudo cobrar la tarjeta; ${feeText.value} queda en su saldo.`), 'error', 7000)
      }
    } catch {
      showToast(t('Cancelled, but the fee could not be recorded.', 'Cancelada, pero no se pudo registrar el cargo.'), 'error', 7000)
    }
  }

  if (prepaidCents.value > 0) {
    try {
      await useStaffFetch('/api/appointments/prepaid-visit', { method: 'POST', body: { appointmentId: props.appointment.id, action: prepaid.value } })
    } catch {
      showToast(
        prepaid.value === 'refund'
          ? t('Cancelled, but the payment could not be refunded. Refund it from their Money tab.', 'Cancelada, pero no se ha podido devolver el pago. Devuélvelo desde su pestaña Dinero.')
          : t('Cancelled, but the payment could not be kept as credit.', 'Cancelada, pero el pago no ha podido quedar como saldo.'),
        'error',
        8000,
      )
    }
  }

  if (bonoSession.value) {
    const { error: returnError } = await supabase.rpc('return_visit_bono_session', { p_appointment_id: props.appointment.id })
    if (returnError) {
      showToast(
        t(
          `Cancelled, but the session did not go back to ${bonoSession.value.packageName}: ${returnError.message}`,
          `Cancelada, pero la sesión no ha vuelto a ${bonoSession.value.packageName}: ${returnError.message}`,
        ),
        'error',
        10000,
      )
    }
  }

  // Only when asked: leaving the slot free is a real choice now.
  if (offer.value) {
    const res = await useStaffFetch<{ offered: boolean; count?: number }>('/api/waitlist/offer-next', { method: 'POST', body: { appointmentId: props.appointment.id } }).catch(() => ({ offered: false, count: 0 }))
    if (res.offered && (res.count ?? 1) > 1) showToast(t(`Slot offered to ${res.count} people on the waitlist`, `Hueco ofrecido a ${res.count} personas de la lista de espera`))
    else if (res.offered && firstMatch.value) showToast(t(`Slot offered to ${waitingName(firstMatch.value.patients)}`, `Hueco ofrecido a ${waitingName(firstMatch.value.patients)}`))
  }
  busy.value = false
  emit('done')
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col" data-cy="cancel-sheet">
    <div class="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2 sm:px-4">
      <button type="button" :aria-label="t('Back to the appointment', 'Volver a la cita')" class="flex h-9 touch:h-11 w-9 touch:w-11 items-center justify-center rounded-ctl text-ink-700 hover:bg-surface-subtle" data-cy="cancel-back" @click="emit('back')">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6" /></svg>
      </button>
      <h2 id="cancel-title" class="flex-1 text-[18px] font-semibold tracking-tightTitle text-ink-900">{{ t('Cancel the appointment', 'Cancelar la cita') }}</h2>
      <button type="button" :aria-label="t('Close', 'Cerrar')" class="flex h-9 touch:h-11 w-9 touch:w-11 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle" @click="emit('close')">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
      <div class="flex items-center gap-3 rounded-card border border-line bg-surface-subtle px-3.5 py-3">
        <div class="flex min-w-0 flex-1 flex-col">
          <span class="truncate text-[15px] font-semibold text-ink-900"><span class="pii">{{ nameOf(appointment.patients) }}</span></span>
          <span class="text-[12.5px] text-ink-muted">
            {{ formatWeekdayDate(appointment.starts_at) }} · <span class="tabular-nums">{{ formatTime(appointment.starts_at) }}–{{ formatTime(appointment.ends_at) }}</span>
            <template v-if="appointment.appointment_types"> · {{ appointment.appointment_types.name }}</template>
            <template v-if="appointment.team_members"> · {{ appointment.team_members.full_name }}</template> · {{ roomName }}
          </span>
        </div>
        <UiPill tone="warning" class="shrink-0 border border-warning-border" data-cy="cancel-notice">{{ startsIn }}</UiPill>
      </div>

      <div v-if="loading" class="mt-5 space-y-3">
        <UiSkeleton class="h-14 rounded-card" />
        <UiSkeleton class="h-14 rounded-card" />
      </div>

      <template v-else>
        <!-- 1. The fee. Not there at all when the clinic charges none. -->
        <fieldset v-if="feeCents > 0" class="mt-5 flex flex-col gap-2" data-cy="cancel-fee">
          <legend class="mb-2 text-[13.5px] font-semibold text-ink-900">{{ t('Is the cancellation charged?', '¿Se cobra la cancelación?') }}</legend>
          <label
            v-for="o in feeOptions"
            :key="o.key"
            class="flex min-h-9 touch:min-h-11 cursor-pointer items-start gap-3 rounded-ctl px-3.5 py-3"
            :class="fee === o.key ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface'"
            :data-cy="`cancel-fee-${o.key}`"
          >
            <input v-model="fee" type="radio" name="fee" :value="o.key" class="mt-1 accent-brand" />
            <span class="flex flex-col gap-0.5">
              <span class="text-[14px] font-normal text-ink-900">{{ o.title }}</span>
              <span class="text-[12.5px] text-ink-muted">{{ o.sub }}</span>
            </span>
          </label>
        </fieldset>

        <!-- 2. Money paid ahead. Not there when nothing was. -->
        <fieldset v-if="prepaidCents > 0" class="mt-5 flex flex-col gap-2" data-cy="cancel-prepaid">
          <legend class="mb-2 text-[13.5px] font-semibold text-ink-900">
            {{
              prepaidAllCard
                ? t(`They paid ${prepaidText} ahead by card. What happens to it?`, `Pagó ${prepaidText} por adelantado con tarjeta. ¿Qué se hace con el pago?`)
                : t(`They paid ${prepaidText} ahead. What happens to it?`, `Pagó ${prepaidText} por adelantado. ¿Qué se hace con el pago?`)
            }}
          </legend>
          <label
            v-for="o in [
              prepaidAllCard
                ? { key: 'refund', title: t(`Refund ${prepaidText} to their card`, `Devolver ${prepaidText} a su tarjeta`), sub: t('Refunded through Stripe now, with its rectifying factura.', 'Se devuelve ahora por Stripe, con su factura rectificativa.') }
                : {
                    key: 'refund',
                    title: t(`Give ${prepaidText} back`, `Devolverle ${prepaidText}`),
                    sub:
                      prepaidStripeCents > 0
                        ? t('What was paid by card goes back through Stripe; hand the rest back yourself. Recorded with its rectifying factura.', 'Lo pagado con tarjeta vuelve por Stripe; el resto se lo devuelves tú. Queda registrado con su factura rectificativa.')
                        : t('Hand it back the way they paid. Recorded as a refund, with its rectifying factura.', 'Devuélveselo como lo pagó. Queda registrado como devolución, con su factura rectificativa.'),
                  },
              { key: 'credit', title: t(`Keep ${prepaidText} as credit`, `Dejar ${prepaidText} como saldo`), sub: t('Stays on their account for the next visit.', 'Queda a su favor para la próxima visita.') },
            ]"
            :key="o.key"
            class="flex min-h-9 touch:min-h-11 cursor-pointer items-start gap-3 rounded-ctl px-3.5 py-3"
            :class="prepaid === o.key ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface'"
            :data-cy="`cancel-prepaid-${o.key}`"
          >
            <input v-model="prepaid" type="radio" name="prepaid" :value="o.key" class="mt-1 accent-brand" />
            <span class="flex flex-col gap-0.5">
              <span class="text-[14px] font-normal text-ink-900">{{ o.title }}</span>
              <span class="text-[12.5px] text-ink-muted">{{ o.sub }}</span>
            </span>
          </label>
        </fieldset>

        <p v-if="bonoSession" class="mt-5 rounded-ctl border border-line bg-surface-subtle px-3.5 py-2.5 text-[13px] text-ink-700" data-cy="cancel-bono-session">
          {{ t(`This visit already used a session of ${bonoSession.packageName}. It goes back to the bono.`, `Esta cita ya usó una sesión de ${bonoSession.packageName}. Vuelve al bono.`) }}
        </p>

        <!-- 3. The slot. -->
        <fieldset class="mt-5 flex flex-col gap-2" data-cy="cancel-slot">
          <legend class="mb-2 text-[13.5px] font-semibold text-ink-900">{{ t(`The ${formatTime(appointment.starts_at)} slot`, `El hueco de las ${formatTime(appointment.starts_at)}`) }}</legend>
          <div v-if="matches.length" class="overflow-hidden rounded-card border border-line" data-cy="cancel-waitlist">
            <div class="border-b border-line-divider bg-surface-subtle px-3.5 py-2.5 text-[12.5px] text-ink-700">
              <strong>{{ t(`${matches.length} ${matches.length === 1 ? 'person' : 'people'}`, `${matches.length} ${matches.length === 1 ? 'persona' : 'personas'}`) }}</strong>
              {{ practitionerFirst ? t(`on the waitlist fit (${appointment.appointment_types?.name ?? 'any type'}, with ${practitionerFirst} or with anyone)`, `en la lista de espera encajan (${appointment.appointment_types?.name ?? 'cualquier tipo'}, con ${practitionerFirst} o con cualquiera)`) : t(`on the waitlist fit (${appointment.appointment_types?.name ?? 'any type'}, with anyone)`, `en la lista de espera encajan (${appointment.appointment_types?.name ?? 'cualquier tipo'}, con cualquiera)`) }}
            </div>
            <div v-for="(w, i) in matches.slice(0, 3)" :key="w.id" class="flex items-center gap-3 border-t border-line-divider px-3.5 py-2.5 first:border-t-0" data-cy="cancel-waitlist-entry">
              <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-chip-bg text-[12px] font-semibold text-ink-500">{{ i + 1 }}</span>
              <div class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-[13.5px] font-normal text-ink-900">{{ waitingName(w.patients) }}</span>
                <span class="truncate text-[12px] text-ink-muted">
                  {{ w.appointment_types?.name ?? t('Any type', 'Cualquier tipo') }} · {{ w.team_members?.full_name ?? t('any practitioner', 'cualquier profesional') }}<template v-if="w.time"> · {{ w.time }}</template> · {{ t(`waiting since ${formatWeekdayDate(w.created_at)}`, `espera desde ${formatWeekdayDate(w.created_at)}`) }}
                </span>
              </div>
              <span v-if="i === 0" class="shrink-0 rounded-full bg-brand-tint px-2 py-0.5 text-[11.5px] font-normal text-brand-text">{{ t('first', 'la primera') }}</span>
            </div>
          </div>
          <p v-else class="text-[13px] text-ink-muted" data-cy="cancel-no-waitlist">{{ t('Nobody on the waitlist fits this slot. It stays free to book.', 'Nadie en la lista de espera encaja con este hueco. Queda libre para reservar.') }}</p>

          <template v-if="firstMatch">
            <label
              class="flex min-h-9 touch:min-h-11 items-start gap-3 rounded-ctl px-3.5 py-3"
              :class="[offer ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface', deadline ? 'cursor-pointer' : 'cursor-not-allowed opacity-60']"
              data-cy="cancel-offer"
            >
              <input v-model="offer" type="radio" name="slot" :value="true" :disabled="!deadline" class="mt-1 accent-brand" />
              <span class="flex flex-col gap-0.5">
                <span v-if="toAll && offeredCount > 1" class="text-[14px] font-normal text-ink-900">{{ t(`Offer it to the ${offeredCount} people who fit`, `Ofrecérselo a las ${offeredCount} personas que encajan`) }}</span>
                <span v-else class="text-[14px] font-normal text-ink-900">{{ t(`Offer it to ${waitingName(firstMatch.patients)} by WhatsApp`, `Ofrecérselo a ${waitingName(firstMatch.patients)} por WhatsApp`) }}</span>
                <span v-if="deadline" class="text-[12.5px] text-ink-muted" data-cy="cancel-offer-deadline">
                  {{ toAll && offeredCount > 1 ? t(`They have until ${formatTime(deadline)} to accept (20 min before the visit at the latest).`, `Tienen hasta las ${formatTime(deadline)} para aceptar (como tarde 20 min antes de la cita).`) : t(`They have until ${formatTime(deadline)} to accept (20 min before the visit at the latest).`, `Tiene hasta las ${formatTime(deadline)} para aceptar (como tarde 20 min antes de la cita).`) }}
                  <template v-if="toAll && offeredCount > 1">{{ t(' The first to accept gets it; the others stay on the waitlist.', ' El primero que acepte se lo queda; los demás siguen en la lista.') }}</template>
                  <template v-else-if="secondMatch">{{ t(` If not, it goes to ${waitingFirstName(secondMatch.patients)}.`, ` Si no, pasa a ${waitingFirstName(secondMatch.patients)}.`) }}</template>
                </span>
                <span v-else class="text-[12.5px] text-ink-muted">{{ t('It starts too soon for anyone to take it.', 'Empieza demasiado pronto para que alguien lo aproveche.') }}</span>
              </span>
            </label>
            <label class="flex min-h-9 touch:min-h-11 cursor-pointer items-start gap-3 rounded-ctl px-3.5 py-3" :class="!offer ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface'" data-cy="cancel-leave-free">
              <input v-model="offer" type="radio" name="slot" :value="false" class="mt-1 accent-brand" />
              <span class="flex flex-col gap-0.5">
                <span class="text-[14px] font-normal text-ink-900">{{ t('Leave the slot free', 'Dejar el hueco libre') }}</span>
                <span class="text-[12.5px] text-ink-muted">{{ t('Nobody is told. It can be booked from the calendar.', 'Nadie recibe aviso. Se puede reservar desde el calendario.') }}</span>
              </span>
            </label>
          </template>
        </fieldset>
      </template>
      <p v-if="error" class="mt-3 rounded-ctl bg-danger-bg px-3 py-2 text-[13px] text-danger-text">{{ error }}</p>
    </div>

    <div class="appt-panel-footer flex shrink-0 flex-col gap-3 border-t border-line bg-surface px-5 py-3 sm:px-6">
      <span class="text-[12.5px] text-ink-muted" data-cy="cancel-summary">{{ summary }}</span>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <button type="button" class="h-9 touch:h-11 rounded-ctl border border-line-control px-4 text-[13.5px] font-normal text-ink-700 hover:bg-surface-subtle" @click="emit('back')">{{ t('Don’t cancel', 'No cancelar') }}</button>
        <button type="button" data-cy="confirm-cancel" :disabled="busy || loading" class="h-9 touch:h-11 rounded-ctl bg-ink-900 px-4 text-[13.5px] font-semibold text-surface hover:opacity-90 disabled:opacity-50" @click="confirmCancel">{{ cta }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.appt-panel-footer {
  padding-bottom: max(0.75rem, env(safe-area-inset-bottom));
}
</style>
