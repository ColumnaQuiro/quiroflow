<script setup lang="ts">
import { readCancelVisit } from '../../utils/cancelVisitReads'

// Cancelling a visit from the app: the web's cancel step
// (components/calendar/CancelStep.vue) as a bottom sheet. That one reads the
// account store, which the app does not have, so this is a port, not a
// reuse -- the same two questions, answered on screen before anything is
// written, and the same writes in the same order:
//
//   1. Is the fee charged? Nothing, onto the balance, or the card on file
//      (only offered when /api/stripe/card-details shows one, which it does
//      only to staff who may see it). Hidden when the clinic charges none.
//   2. Paid ahead by card (from the patient app, or a booking deposit)? Back
//      to the card, or kept as credit -- asked only of billing_access.
//      A bono session already drawn on it goes back to the bono, unasked.
//   3. What happens to the slot? Offered to the first fitting waitlist entry
//      -- named, with the deadline they get -- or left free.
//
// Then status 'cancelled', appointment.cancelled fired, the fee through
// /api/appointments/cancellation-fee, the payment through
// /api/appointments/prepaid-visit, the session through
// return_visit_bono_session, the offer through /api/waitlist/offer-next.
interface CancelAppointment {
  id: string
  patient_id: string
  clinic_id: string | null
  practitioner_id: string | null
  appointment_type_id: string | null
  starts_at: string
  ends_at: string
  patientName: string
  typeName: string | null
  practitionerName: string | null
}
const props = defineProps<{ appointment: CancelAppointment }>()
const emit = defineEmits<{ close: []; done: [message: string] }>()

const supabase = useSupabaseClient()
const authedFetch = useAuthedFetch()
const t = useT()
const { context, can } = usePractitionerContext()
const tz = computed(() => context.value?.timeZone ?? null)
const time = (iso: string | Date) => clockLabel(clinicTimeLabel(new Date(iso), tz.value))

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
// What is paid on the visit could not be read: not the same as nothing paid,
// so nothing is cancelled until it has been.
const loadFailed = ref(false)
const waitlistFailed = ref(false)
const feeCents = ref(0)
const card = ref<{ brand: string; last4: string } | null>(null)
const matches = ref<{ id: string; name: string }[]>([])
const fee = ref<'none' | 'balance' | 'card'>('none')
const prepaidCents = ref(0)
// The part paid through Stripe, which goes back to the card by itself. The
// rest was taken at the desk (charged ahead) and is handed back there.
const prepaidStripeCents = ref(0)
const prepaidAllCard = computed(() => prepaidStripeCents.value >= prepaidCents.value)
const prepaid = ref<'refund' | 'credit'>('refund')
const prepaidText = computed(() => formatMoney(prepaidCents.value))
const bonoSession = ref<{ packageName: string } | null>(null)
const offer = ref(false)
// Settings > Waitlist (web): everyone who fits at once, the first to accept wins.
const toAll = ref(false)
const offeredCount = computed(() => (toAll.value ? Math.min(matches.value.length, 25) : 1))
const busy = ref(false)
const error = ref('')

async function load() {
  if (!context.value) return
  loading.value = true
  loadFailed.value = false
  const [reads, cardRes] = await Promise.all([
    readCancelVisit(supabase, props.appointment, { accountId: context.value.accountId, clinicId: props.appointment.clinic_id ?? context.value.clinicId ?? null, canSeeMoney: can('billing_access'), timeZone: tz.value }),
    authedFetch<{ card: { brand: string; last4: string } | null }>('/api/stripe/card-details', { method: 'POST', body: { patientId: props.appointment.patient_id } }).catch(() => ({ card: null })),
  ])
  loading.value = false
  if (reads.failed) {
    loadFailed.value = true
    return
  }
  prepaidCents.value = reads.prepaidCents
  prepaidStripeCents.value = reads.prepaidStripeCents
  bonoSession.value = reads.bonoSession ? { packageName: reads.bonoSession.packageName ?? t('the bono', 'el bono') } : null
  feeCents.value = reads.feeCents
  toAll.value = reads.offerToAll
  card.value = cardRes?.card ?? null
  waitlistFailed.value = reads.waitlistFailed
  matches.value = reads.fitting.map((w) => ({ id: w.id, name: fullNameOf(reads.names.get(w.id) ?? null) || t('someone on the waitlist', 'alguien de la lista de espera') }))
  offer.value = matches.value.length > 0 && !!deadline
}
// Once the team member's context is in: opened straight after a cold start it
// may still be on its way.
const stopLoad = watch(() => context.value?.teamMemberId, (id) => {
  if (!id) return
  load()
  nextTick(() => stopLoad())
}, { immediate: true })

const feeText = computed(() => formatMoney(feeCents.value))
const feeOptions = computed(() => {
  const opts: { key: 'none' | 'balance' | 'card'; title: string }[] = [
    { key: 'none', title: t('No charge', 'Sin cargo') },
    { key: 'balance', title: t(`Add ${feeText.value} to their balance`, `Añadir ${feeText.value} a su saldo`) },
  ]
  if (card.value) opts.push({ key: 'card', title: t(`Charge ${feeText.value} to card ···· ${card.value.last4}`, `Cobrar ${feeText.value} a la tarjeta ···· ${card.value.last4}`) })
  return opts
})
const cta = computed(() => {
  const parts = [t('Cancel visit', 'Cancelar cita')]
  if (feeCents.value > 0 && fee.value !== 'none') parts.push(t(`charge ${feeText.value}`, `cobrar ${feeText.value}`))
  if (offer.value) parts.push(t('offer slot', 'ofrecer hueco'))
  return parts.join(' · ')
})

async function confirmCancel() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  // Only a visit that is not cancelled yet, and only if the row really
  // changed: a colleague cancelling it first, or the database refusing the
  // update (no error, no rows), used to go on to fire the automation and
  // charge the fee a second time.
  const { data: changed, error: e } = await supabase
    .from('appointments')
    .update({ status: 'cancelled' } as never)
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
  authedFetch('/api/automations/fire', { method: 'POST', body: { triggerEvent: 'appointment.cancelled', patientId: props.appointment.patient_id, appointmentId: props.appointment.id } }).catch(() => {})

  // What went right is one message, the last. What did not -- or money still to
  // hand back -- is always said, not hidden behind an offer that went out.
  let message = t('Visit cancelled.', 'Cita cancelada.')
  const mustSay: string[] = []
  if (feeCents.value > 0 && fee.value !== 'none') {
    try {
      const res = await authedFetch<{ charged: boolean }>('/api/appointments/cancellation-fee', { method: 'POST', body: { appointmentId: props.appointment.id, charge: fee.value } })
      if (fee.value === 'card' && !res.charged) mustSay.push(t(`Cancelled. The card was not charged; ${feeText.value} is on their balance instead.`, `Cancelada. No se pudo cobrar la tarjeta; ${feeText.value} queda en su saldo.`))
    } catch {
      mustSay.push(t('Cancelled, but the fee could not be recorded.', 'Cancelada, pero no se pudo registrar el cargo.'))
    }
  }
  if (prepaidCents.value > 0) {
    try {
      await authedFetch('/api/appointments/prepaid-visit', { method: 'POST', body: { appointmentId: props.appointment.id, action: prepaid.value } })
      if (prepaid.value === 'credit') message = t(`Cancelled. ${prepaidText.value} kept as credit.`, `Cancelada. ${prepaidText.value} quedan como saldo a su favor.`)
      else if (prepaidAllCard.value) message = t(`Cancelled. ${prepaidText.value} refunded to their card.`, `Cancelada. Se han devuelto ${prepaidText.value} a su tarjeta.`)
      else mustSay.push(t(`Cancelled. Refund of ${prepaidText.value} recorded: hand back what was paid at the desk.`, `Cancelada. Devolución de ${prepaidText.value} registrada: devuélvele lo que pagó en recepción.`))
    } catch {
      mustSay.push(
        prepaid.value === 'refund'
          ? t('Cancelled, but the payment could not be refunded. Refund it from their billing.', 'Cancelada, pero no se ha podido devolver el pago. Devuélvelo desde su cobro.')
          : t('Cancelled, but the payment could not be kept as credit.', 'Cancelada, pero el pago no ha podido quedar como saldo.'),
      )
    }
  }
  if (bonoSession.value) {
    const { packageName } = bonoSession.value
    const { error: returnError } = await supabase.rpc('return_visit_bono_session' as never, { p_appointment_id: props.appointment.id } as never)
    if (returnError) mustSay.push(t(`Cancelled, but the session did not go back to ${packageName}: ${returnError.message}`, `Cancelada, pero la sesión no ha vuelto a ${packageName}: ${returnError.message}`))
    else message = t(`Cancelled. The session is back on ${packageName}.`, `Cancelada. La sesión ha vuelto a ${packageName}.`)
  }
  if (offer.value) {
    const res = await authedFetch<{ offered: boolean; count?: number }>('/api/waitlist/offer-next', { method: 'POST', body: { appointmentId: props.appointment.id } }).catch(() => null)
    if (!res) mustSay.push(t('Cancelled, but the slot could not be offered to the waitlist.', 'Cancelada, pero no se ha podido ofrecer el hueco a la lista de espera.'))
    else if (res.offered && (res.count ?? 1) > 1) message = t(`Cancelled. Slot offered to ${res.count} people on the waitlist.`, `Cancelada. Hueco ofrecido a ${res.count} personas de la lista de espera.`)
    else if (res.offered && matches.value[0]) message = t(`Cancelled. Slot offered to ${matches.value[0].name}.`, `Cancelada. Hueco ofrecido a ${matches.value[0].name}.`)
  }
  busy.value = false
  emit('done', mustSay.join(' ') || message)
}
</script>

<template>
  <AppSheet :label="t('Cancel the visit', 'Cancelar la cita')" cy="cancel-visit-sheet" @close="emit('close')">
    <p class="text-[17px] font-semibold text-ink-900">{{ t('Cancel the visit', 'Cancelar la cita') }}</p>

    <div class="flex items-center gap-3 rounded-card border border-line bg-surface shadow-card-subtle px-3.5 py-3">
      <div class="min-w-0 flex-1">
        <p class="truncate text-[15px] font-normal text-ink-900">{{ appointment.patientName }}</p>
        <p class="text-[12.5px] text-ink-muted">
          {{ time(appointment.starts_at) }}–{{ time(appointment.ends_at) }}<template v-if="appointment.typeName"> · {{ appointment.typeName }}</template><template v-if="appointment.practitionerName"> · {{ appointment.practitionerName }}</template>
        </p>
      </div>
      <span class="shrink-0 rounded-pill border border-warning-border bg-warning-bg px-2.5 py-1 text-[12px] font-normal text-warning-text" data-cy="cancel-notice">{{ startsIn }}</span>
    </div>

    <template v-if="loading">
      <UiSkeleton class="h-12 rounded-card" />
      <UiSkeleton class="h-12 rounded-card" />
    </template>
    <template v-else-if="loadFailed">
      <p role="alert" class="text-[14px] text-danger-text" data-cy="cancel-load-failed">{{ t('What is paid on this visit could not be read. Nothing has been cancelled.', 'No se ha podido leer lo que hay pagado en esta cita. No se ha cancelado nada.') }}</p>
      <AppButton variant="strong" data-cy="cancel-retry" @click="load">{{ t('Try again', 'Reintentar') }}</AppButton>
    </template>
    <template v-else>
      <fieldset v-if="feeCents > 0" class="flex flex-col gap-2" data-cy="cancel-fee">
        <legend class="mb-1.5 text-[13.5px] font-semibold text-ink-900">{{ t('Is the cancellation charged?', '¿Se cobra la cancelación?') }}</legend>
        <label
          v-for="o in feeOptions"
          :key="o.key"
          class="flex min-h-11 cursor-pointer items-center gap-3 rounded-card px-3.5 py-2.5"
          :class="fee === o.key ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface'"
          :data-cy="`cancel-fee-${o.key}`"
        >
          <input v-model="fee" type="radio" name="fee" :value="o.key" class="accent-brand" />
          <span class="text-[14px] font-normal text-ink-900">{{ o.title }}</span>
        </label>
      </fieldset>

      <fieldset v-if="prepaidCents > 0" class="flex flex-col gap-2" data-cy="cancel-prepaid">
        <legend class="mb-1.5 text-[13.5px] font-normal text-ink-900">
          {{ prepaidAllCard ? t(`They paid ${prepaidText} ahead by card`, `Pagó ${prepaidText} por adelantado con tarjeta`) : t(`They paid ${prepaidText} ahead`, `Pagó ${prepaidText} por adelantado`) }}
        </legend>
        <label
          v-for="o in [
            { key: 'refund', title: prepaidAllCard ? t(`Refund ${prepaidText} to their card`, `Devolver ${prepaidText} a su tarjeta`) : t(`Give ${prepaidText} back`, `Devolverle ${prepaidText}`) },
            { key: 'credit', title: t(`Keep ${prepaidText} as credit`, `Dejar ${prepaidText} como saldo`) },
          ]"
          :key="o.key"
          class="flex min-h-11 cursor-pointer items-center gap-3 rounded-card px-3.5 py-2.5"
          :class="prepaid === o.key ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface'"
          :data-cy="`cancel-prepaid-${o.key}`"
        >
          <input v-model="prepaid" type="radio" name="prepaid" :value="o.key" class="accent-brand" />
          <span class="text-[14px] font-normal text-ink-900">{{ o.title }}</span>
        </label>
      </fieldset>

      <p v-if="bonoSession" class="text-[13.5px] text-ink-700" data-cy="cancel-bono-session">
        {{ t(`This visit already used a session of ${bonoSession.packageName}. It goes back to the bono.`, `Esta cita ya usó una sesión de ${bonoSession.packageName}. Vuelve al bono.`) }}
      </p>

      <fieldset class="flex flex-col gap-2" data-cy="cancel-slot">
        <legend class="mb-1.5 text-[13.5px] font-semibold text-ink-900">{{ t(`The ${time(appointment.starts_at)} slot`, `El hueco de las ${time(appointment.starts_at)}`) }}</legend>
        <template v-if="matches.length">
          <label
            class="flex min-h-11 items-start gap-3 rounded-card px-3.5 py-2.5"
            :class="[offer ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface', deadline ? 'cursor-pointer' : 'opacity-60']"
            data-cy="cancel-offer"
          >
            <input v-model="offer" type="radio" name="slot" :value="true" :disabled="!deadline" class="mt-1 accent-brand" />
            <span class="flex flex-col gap-0.5">
              <span class="text-[14px] font-normal text-ink-900">{{ toAll && offeredCount > 1 ? t(`Offer it to the ${offeredCount} people who fit`, `Ofrecérselo a las ${offeredCount} personas que encajan`) : t(`Offer it to ${matches[0].name} by WhatsApp`, `Ofrecérselo a ${matches[0].name} por WhatsApp`) }}</span>
              <span class="text-[12.5px] text-ink-muted">
                <template v-if="deadline">
                  {{ t(`Until ${time(deadline)} to accept.`, `Tiene hasta las ${time(deadline)} para aceptar.`) }}
                  <template v-if="toAll && offeredCount > 1">{{ t(' The first to accept gets it.', ' El primero que acepte se lo queda.') }}</template>
                  <template v-else-if="matches[1]">{{ t(` If not, it goes to ${matches[1].name}.`, ` Si no, pasa a ${matches[1].name}.`) }}</template>
                </template>
                <template v-else>{{ t('It starts too soon for anyone to take it.', 'Empieza demasiado pronto para que alguien lo aproveche.') }}</template>
              </span>
            </span>
          </label>
          <label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-card px-3.5 py-2.5" :class="!offer ? 'border-[1.5px] border-brand bg-brand-tint' : 'border border-line-control bg-surface'" data-cy="cancel-leave-free">
            <input v-model="offer" type="radio" name="slot" :value="false" class="accent-brand" />
            <span class="text-[14px] font-normal text-ink-900">{{ t('Leave the slot free', 'Dejar el hueco libre') }}</span>
          </label>
        </template>
        <p v-else-if="waitlistFailed" class="text-[13px] text-danger-text" data-cy="cancel-waitlist-failed">{{ t('The waitlist could not be read, so nobody is offered this slot. It stays free to book.', 'No se ha podido leer la lista de espera, así que el hueco no se ofrece a nadie. Queda libre para reservar.') }}</p>
        <p v-else class="text-[13px] text-ink-muted" data-cy="cancel-no-waitlist">{{ t('Nobody on the waitlist fits this slot. It stays free to book.', 'Nadie en la lista de espera encaja con este hueco. Queda libre para reservar.') }}</p>
      </fieldset>
    </template>

    <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    <AppButton v-if="!loadFailed" variant="strong" :disabled="busy || loading" data-cy="confirm-cancel" @click="confirmCancel">
      {{ busy ? t('Cancelling…', 'Cancelando…') : cta }}
    </AppButton>
    <AppButton variant="quiet" @click="emit('close')">{{ t('Don’t cancel', 'No cancelar') }}</AppButton>
  </AppSheet>
</template>
