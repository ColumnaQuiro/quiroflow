<script setup lang="ts">
import { formatTime } from '~/utils/billing'
import { formatMoney } from '~/utils/money'
import type { BookedVisit, CoveredVisit, LogSessionChoice, UnloggedVisit } from '~/utils/unloggedVisits'

// Logging a bono session: which visit it pays for, and what that does to the
// bono, before anything is written.
//
// This replaces two controls -- "Log session", one click on today behind a
// browser confirm(), and "Another date", which picked a day but could not see
// the calendar and so always invented a visit. Reception had to know which of
// the two to press, and the second one duplicated real appointments.
//
// The choice is now a list of the patient's visits that nothing has paid for
// yet (loadUnloggedVisits), most recent first, with "not on the calendar" as
// the last resort. When the only candidate is today's visit it is picked
// already, so the everyday case is still open + confirm. When there are older
// ones and nothing today, nothing is picked: guessing a day here is exactly
// how a session ends up on the wrong visit.
//
// Nor is "not on the calendar" picked when today already has a visit that
// something paid for (coveredVisits): logging a session then is a second
// visit, and the dialog says so instead of making it the one-click default.
// The same when today has a booking nobody has been checked in for
// (bookedToday): the session is for that visit, and checking it out on the
// calendar takes it.

const props = defineProps<{
  bonoName: string
  sessionsUsed: number
  sessionsTotal: number
  perSessionCents: number
  // The bono's price was invoiced when it was sold: the visit costs nothing
  // more and perSessionCents is 0 (utils/visitCharging.bonoVisitChargeCents).
  chargedAtPurchase?: boolean
  visits: UnloggedVisit[]
  coveredVisits: CoveredVisit[]
  bookedToday: BookedVisit[]
  loading: boolean
  busy: boolean
}>()
const emit = defineEmits<{ confirm: [choice: LogSessionChoice]; cancel: [] }>()
const t = useT()
const { formatWeekdayDate } = useDates()

const today = calendarDateKey(new Date())
const NEW = '__new__'

const isToday = (v: UnloggedVisit) => calendarDateKey(new Date(v.starts_at)) === today
// Never picked for anyone: a visit already paid at the walk-in price moves
// that money onto the bono, which is a decision, not a default.
const todaysVisit = computed(() => props.visits.find((v) => isToday(v) && !v.paidInvoice) ?? null)
const unpaidCount = computed(() => props.visits.filter((v) => !v.paidInvoice).length)

const selected = ref<string | null>(null)
const newDate = ref(today)

// Visits already paid for on the day "not on the calendar" would record one.
const coveredOnNewDate = computed(() => props.coveredVisits.filter((v) => calendarDateKey(new Date(v.starts_at)) === newDate.value))
const coveredToday = computed(() => props.coveredVisits.some((v) => calendarDateKey(new Date(v.starts_at)) === today))
// Only today has bookings to warn about (loadUnloggedVisits).
const bookedOnNewDate = computed(() => (newDate.value === today ? props.bookedToday : []))

// Re-evaluated once the list arrives, not only on mount: the parent opens the
// dialog straight away and loads the visits into it.
watch(
  () => [props.loading, props.visits] as const,
  ([loading]) => {
    if (loading || selected.value !== null) return
    if (todaysVisit.value) selected.value = todaysVisit.value.id
    else if (props.visits.length === 0 && !coveredToday.value && props.bookedToday.length === 0) selected.value = NEW
  },
  { immediate: true },
)

const chosenVisit = computed(() => props.visits.find((v) => v.id === selected.value) ?? null)
const canConfirm = computed(() => !props.loading && (!!chosenVisit.value || (selected.value === NEW && !!newDate.value && newDate.value <= today)))

const leftAfter = computed(() => props.sessionsTotal - props.sessionsUsed - 1)

function visitLabel(v: UnloggedVisit) {
  return [formatWeekdayDate(v.starts_at), formatTime(v.starts_at), v.typeName, v.practitionerName].filter(Boolean).join(' · ')
}

function coveredLabel(v: CoveredVisit) {
  const when = [formatTime(v.starts_at), v.typeName].filter(Boolean).join(' · ')
  return v.paidBy ? `${when} (${v.paidBy})` : when
}

function bookedLabel(v: BookedVisit) {
  return [formatTime(v.starts_at), v.typeName].filter(Boolean).join(' · ')
}

function confirm() {
  if (!canConfirm.value) return
  if (chosenVisit.value) emit('confirm', { kind: 'visit', visit: chosenVisit.value })
  else emit('confirm', { kind: 'new', dateStr: newDate.value })
}
</script>

<template>
  <UiConfirmDialog
    :title="`${t('Log a session', 'Registrar una sesión')} · ${bonoName}`"
    :confirm-label="busy ? t('Logging…', 'Registrando…') : t('Log session', 'Registrar sesión')"
    :cancel-label="t('Cancel', 'Cancelar')"
    :busy="busy"
    :disabled="!canConfirm"
    @confirm="confirm"
    @cancel="emit('cancel')"
  >
    <div data-cy="log-session-dialog" class="flex flex-col gap-3 text-[13px] text-ink-700">
      <p class="font-normal text-ink-900">{{ t('Which visit is this session for?', '¿A qué visita corresponde esta sesión?') }}</p>

      <p v-if="loading" class="text-ink-muted">{{ t('Looking for visits…', 'Buscando visitas…') }}</p>

      <template v-else>
        <p v-if="unpaidCount > 1 && !todaysVisit" class="rounded-ctl bg-warning-bg px-3 py-2 text-[12.5px] text-warning-text">
          {{ t(`${unpaidCount} visits have nothing paying for them yet. Pick the one this session is for.`, `${unpaidCount} visitas aún no tienen nada que las pague. Elige a cuál corresponde esta sesión.`) }}
        </p>

        <label
          v-for="v in visits"
          :key="v.id"
          data-cy="log-session-visit"
          class="flex cursor-pointer items-start gap-2.5 rounded-ctl border p-2.5"
          :class="selected === v.id ? 'border-brand bg-brand-tint' : 'border-line hover:bg-surface-subtle'"
        >
          <input v-model="selected" type="radio" name="log-session-visit" :value="v.id" class="mt-0.5" />
          <span class="min-w-0">
            <span class="block font-normal text-ink-900">
              {{ visitLabel(v) }}
              <UiPill v-if="isToday(v)" tone="brand" class="ml-1 align-middle">{{ t('Today', 'Hoy') }}</UiPill>
            </span>
            <span v-if="v.unpaidInvoice" class="mt-0.5 block text-[12px] text-ink-muted2">
              {{
                t(
                  `${v.unpaidInvoice.invoice_number ?? 'Its unpaid receipt'} (${formatMoney(v.unpaidInvoice.total_cents)}, unpaid): the visit is charged at the bono rate instead -- anything else on it stays owed.`,
                  `${v.unpaidInvoice.invoice_number ?? 'Su recibo pendiente'} (${formatMoney(v.unpaidInvoice.total_cents)}, sin pagar): la visita pasa a cobrarse a precio de bono; lo demás que incluya sigue pendiente.`,
                )
              }}
            </span>
            <span v-if="v.paidInvoice" data-cy="log-session-paid-visit" class="mt-0.5 block text-[12px] text-ink-muted2">
              {{
                t(
                  `Already paid: ${formatMoney(v.paidInvoice.paidCents)} on ${v.paidInvoice.invoice_number ?? 'its receipt'}. That money goes towards the bono, and the visit is charged at the bono rate instead.`,
                  `Ya pagada: ${formatMoney(v.paidInvoice.paidCents)} en ${v.paidInvoice.invoice_number ?? 'su recibo'}. Ese dinero pasa a pagar el bono y la visita se carga a precio de bono.`,
                )
              }}
            </span>
          </span>
        </label>

        <label
          data-cy="log-session-new"
          class="flex cursor-pointer items-start gap-2.5 rounded-ctl border p-2.5"
          :class="selected === NEW ? 'border-brand bg-brand-tint' : 'border-line hover:bg-surface-subtle'"
        >
          <input v-model="selected" type="radio" name="log-session-visit" :value="NEW" class="mt-0.5" />
          <span class="min-w-0 flex-1">
            <span class="block font-normal text-ink-900">{{ t('A visit that is not on the calendar', 'Una visita que no está en el calendario') }}</span>
            <span class="mt-0.5 block text-[12px] text-ink-muted2">
              {{ t('A visit is recorded on this day for the patient’s practitioner.', 'Se registra una visita en este día con el profesional del paciente.') }}
            </span>
            <span
              v-if="coveredOnNewDate.length"
              data-cy="log-session-day-already-paid"
              class="mt-2 block rounded-ctl bg-warning-bg px-3 py-2 text-[12px] text-warning-text"
            >
              {{
                t(
                  `This day already has a visit paid for: ${coveredOnNewDate.map(coveredLabel).join(', ')}. Logging this records a second visit and uses another session for it.`,
                  `Este día ya tiene una visita pagada: ${coveredOnNewDate.map(coveredLabel).join(', ')}. Si la registras, se crea una segunda visita y se consume otra sesión.`,
                )
              }}
            </span>
            <span
              v-if="bookedOnNewDate.length"
              data-cy="log-session-booked-today"
              class="mt-2 block rounded-ctl bg-warning-bg px-3 py-2 text-[12px] text-warning-text"
            >
              {{
                t(
                  `The patient has a booking today: ${bookedOnNewDate.map(bookedLabel).join(', ')}. If this session is for that visit, don't log it here: checking the visit out on the calendar uses the session. Logging it here records a second visit and uses another session.`,
                  `El paciente tiene cita hoy: ${bookedOnNewDate.map(bookedLabel).join(', ')}. Si la sesión es de esa visita, no la registres aquí: al cobrar la cita en el calendario se descuenta del bono. Si la registras aquí, se crea una segunda visita y se consume otra sesión.`,
                )
              }}
            </span>
            <input
              v-if="selected === NEW"
              v-model="newDate"
              data-cy="log-session-date"
              type="date"
              :max="today"
              class="mt-2 rounded-ctlSm border border-line-control bg-surface px-2 py-1 text-[13px]"
            />
          </span>
        </label>
      </template>

      <p data-cy="log-session-summary" class="rounded-ctl bg-surface-subtle px-3 py-2 text-[12.5px] text-ink-600">
        {{
          chargedAtPurchase
            ? t(
                `Uses 1 session: ${leftAfter} of ${sessionsTotal} left afterwards. Nothing is charged: the bono was invoiced in full when it was bought.`,
                `Consume 1 sesión: quedarán ${leftAfter} de ${sessionsTotal}. No se cobra nada: el bono se facturó entero al comprarlo.`,
              )
            : t(
                `Uses 1 session: ${leftAfter} of ${sessionsTotal} left afterwards. The visit is charged ${formatMoney(perSessionCents)}, the bono's rate per session, and settled from what the patient has paid for the bono.`,
                `Consume 1 sesión: quedarán ${leftAfter} de ${sessionsTotal}. La visita se carga a ${formatMoney(perSessionCents)}, el precio por sesión del bono, y se salda con lo que el paciente ha pagado por el bono.`,
              )
        }}
      </p>
    </div>
  </UiConfirmDialog>
</template>
