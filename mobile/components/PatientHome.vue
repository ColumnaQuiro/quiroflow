<script lang="ts">
// Across mounts of this screen within one app run.
let shownBefore = false
</script>

<script setup lang="ts">
import { formatShortDateYear } from '../../utils/billing'
import { formatMoney } from '../../utils/money'
import { bonoExpiryLine, bonoLocalToday } from '../../utils/bonoExpiry'

// The patient's home screen: a summary -- anything owed, when am I next in,
// what do I have left -- and a way through to the rest.
//
// It used to stack every section here (appointments, balance, invoices,
// files, care plan, posture) in one scroll, because there was nowhere else
// to put them. They have tabs of their own now (mobile/composables/
// useAppNav.ts): the plan, bonos and facturas on Plan, posture on Progreso,
// documents on Documentos. What stays is the summary of each.
const props = defineProps<{ patientId: string; patientFirstName: string }>()

const t = useT()
// Family accounts: the avatar opens whose app this is; with nobody to
// switch to it is the way to Account, as before.
const family = useFamily()
const familyOpen = ref(false)
// Peeks out from behind the initials of whoever is on screen.
const nextPerson = computed(() => family.people.value.find((p) => p.patientId !== family.active.value?.patientId))
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const { settings } = usePatientAppInfo()
// What the clinic shows in the app (Settings › App de pacientes › Visibilidad).
const { features, words } = usePatientAppExtras()
// "Tu plan de cuidados" at a chiropractor's, "Tu plan de tratamiento" anywhere else.
const carePlanWord = computed(() => words.value.plan.en === 'Care plan')

const { upcoming, loading: apptLoading, confirmAttendance, confirmingId, canChange } = usePatientAppointments(
  () => props.patientId,
  () => settings.value,
)
const { loading: moneyLoading, outstandingCents, creditLedgerCents, activePackages, refresh: refreshMoney } = usePatientFinancialSummary(() => props.patientId)

// The money summary is cached for the whole app run (usePatientFinancialSummary),
// and Capacitor keeps the app alive in the background: a debt paid at the desk
// stayed on screen until the app was force-quit. Fresh figures each time this
// screen is shown again, and when the app comes back to the front.
onMounted(() => {
  if (shownBefore) refreshMoney()
  shownBefore = true
})
function onVisible() {
  if (document.visibilityState === 'visible') refreshMoney()
}
onMounted(() => document.addEventListener('visibilitychange', onVisible))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible))
// Paying from the banner: straight to the one unpaid invoice, else the list.
// Only where the clinic takes payments online (usePatientPay).
const { invoices, reload: reloadInvoices } = usePatientInvoices(() => props.patientId)
const { enabled: canPayOnline, payingId, error: payError, pay } = usePatientPay(() => {
  reloadInvoices()
  refreshMoney()
})
const unpaid = computed(() => invoices.value.filter((i) => i.status === 'unpaid'))
function payOutstanding() {
  if (unpaid.value.length === 1) pay(unpaid.value[0]!.id)
  else navigateTo('/billing')
}
// The care plan as one tile; the plan itself is on the Plan tab.
const { progress: planProgress, plan: carePlan } = usePatientPlanSummary(() => props.patientId)

const next = computed(() => upcoming.value[0] ?? null)

// What is unpaid, not the balance, as the staff record shows it
// (components/patient/BalanceCard.vue, utils/owing.ts): a family bono's
// beneficiary was shown a debt for visits already paid for from the bono.
const amountDueCents = computed(() => outstandingCents.value)
// The bono tile reads "6 de 10 sesiones", own and shared bonos together, by
// the rule every other bono screen uses (sessions_total - sessions_used, see
// components/patient/BonoProgress.vue). It used to sit beside a "Saldo X € a
// tu favor" tile, and patients read that euro figure as what was left on
// their bono. Credit stays on Plan and Billing; here it only shows when there
// is no live bono to show instead.
const sessionsLeft = computed(() => activePackages.value.reduce((sum, p) => sum + Math.max(0, p.sessions_total - p.sessions_used), 0))
const sessionsTotal = computed(() => activePackages.value.reduce((sum, p) => sum + p.sessions_total, 0))
const sessionsPct = computed(() => (sessionsTotal.value > 0 ? Math.round((sessionsLeft.value / sessionsTotal.value) * 100) : 0))
const onlyBono = computed(() => (activePackages.value.length === 1 ? activePackages.value[0]! : null))
const bonoTitle = computed(() => onlyBono.value?.package_name ?? t('Your packages', 'Tus bonos'))
const bonoSharedBy = computed(() => (onlyBono.value?.shared ? onlyBono.value.ownerName : undefined))
// The date of the bono that expires first, as the Billing tab says it: «caduca
// el 14 dic 2027», amber in its last 30 days. With several bonos only once it
// is that close, and with the bono's name, since the figure above adds them up.
const { preference: lang } = useLang()
const bonoExpiry = computed(() => {
  const first = activePackages.value.filter((p) => p.expires_at).sort((a, b) => a.expires_at!.localeCompare(b.expires_at!))[0]
  if (!first) return null
  const line = bonoExpiryLine(first, bonoLocalToday(), t, (day) => formatShortDateYear(`${day}T12:00:00`, lang.value))
  if (!line || line.state === 'expired') return null
  if (onlyBono.value) return line
  return line.state === 'soon' ? { ...line, text: `${first.package_name} · ${line.text}` } : null
})

// At the clinic's hour, not the phone's: a patient whose phone is set to
// another zone saw a visit booked for 10:00 as 09:00.
const { zoneOf } = usePatientAppInfo()
// The next visit leads the back plane as two figures, the day and the time.
function visitDay(iso: string, clinicId?: string | null) {
  return new Date(iso).toLocaleDateString(locale.value, { weekday: 'long', day: 'numeric', timeZone: zoneOf(clinicId) })
}
function visitMonth(iso: string, clinicId?: string | null) {
  return new Date(iso).toLocaleDateString(locale.value, { month: 'long', timeZone: zoneOf(clinicId) })
}
function visitTime(iso: string, clinicId?: string | null) {
  return new Date(iso).toLocaleTimeString(locale.value, { ...clockHourOptions(), minute: '2-digit', timeZone: zoneOf(clinicId) })
}

// The plan drawn as a spine: one vertebra per visit, widening down the back,
// the ones done filled, the next one ringed. Up to 24 drawn; a longer or
// open-ended plan shows its count without the drawing.
const spine = computed(() => {
  const total = carePlan.value?.total_visits ?? null
  const done = planProgress.value?.done ?? 0
  if (total === null || total < 2 || total > 24) return []
  return Array.from({ length: total }, (_, i) => ({
    state: i < done ? 'done' : i === done ? 'next' : 'ahead',
    width: Math.round(20 + (24 * i) / Math.max(1, total - 1)),
  }))
})
const visitsToGo = computed(() => Math.max(0, (carePlan.value?.total_visits ?? 0) - (planProgress.value?.done ?? 0)))
// The clinic(s) and the waitlist card's clinic: the next visit's, or the
// only one with nothing booked. The cards themselves are shared with the
// portal (components/patient).
const { clinics } = usePatientClinics()
const waitlistClinicId = computed(() => next.value?.clinic_id ?? (clinics.value.length === 1 ? clinics.value[0]!.id : null))

// The home-screen widget shows the next visit and the bono, as of now.
const homeWidget = useHomeWidget()
watch([next, activePackages, apptLoading, moneyLoading], () => {
  if (apptLoading.value || moneyLoading.value) return
  // The widget is the phone owner's own next visit, not whoever they last viewed.
  if (family.actingForOther.value) return
  homeWidget.publish(patientWidgetSnapshot({ next: next.value, packages: activePackages.value, clinic: clinics.value.find((c) => c.id === next.value?.clinic_id)?.name ?? clinics.value[0]?.name ?? null, timeZone: zoneOf(next.value?.clinic_id ?? null) }))
})

// The guided tour (PatientAppTour.vue) waits for the figures, so it lights up
// the real next visit and balance rather than skeletons.
const homeReady = usePatientHomeReady()
watchEffect(() => { homeReady.value = !apptLoading.value && !moneyLoading.value })
onBeforeUnmount(() => { homeReady.value = false })

</script>

<template>
  <div class="flex min-h-full flex-1 flex-col">
    <!-- The head (assets/css/main.css): who this is and the one thing the
         app is opened for, the next visit, at the size it deserves. White,
         with the clinic's colour only on its buttons. A readable column on an
         iPad rather than cards stretched. -->
    <header class="qf-plane qf-lip shrink-0 px-5 pt-4 md:px-[max(1.5rem,calc((100%_-_44rem)/2))]">
      <div class="flex items-center justify-between gap-3">
        <h1 class="min-w-0 truncate text-[22px] font-semibold tracking-[-0.02em] text-ink-900">
          {{ family.actingForOther.value ? t(`${patientFirstName}'s account`, `Cuenta de ${patientFirstName}`) : t(`Hi, ${patientFirstName}`, `Hola, ${patientFirstName}`) }}
        </h1>
        <div class="flex shrink-0 items-center gap-2">
          <button
            v-if="family.hasFamily.value && features.family"
            type="button"
            class="flex h-11 shrink-0 items-center gap-1.5 rounded-ctl bg-surface pl-1.5 pr-3.5 text-[14px] font-normal text-ink-900"
            data-cy="family-switcher-toggle"
            @click="familyOpen = true"
          >
            <span class="relative flex" :class="nextPerson ? 'ml-1.5' : ''">
              <span v-if="nextPerson" class="absolute -left-[7px] top-0.5 h-7 w-7 rounded-full" :class="nextPerson.isSelf ? 'bg-chip-bg' : 'bg-info-bg'" />
              <span
                class="relative flex h-8 w-8 items-center justify-center rounded-full text-[11.5px] font-normal ring-2 ring-surface"
                :class="family.actingForOther.value ? 'bg-info-bg text-info-text' : 'bg-chip-bg text-ink-900'"
              >{{ personInitials(family.active.value) }}</span>
            </span>
            {{ t('Family', 'Familia') }}
          </button>
          <!-- Account, sign out and account deletion moved off the home header
               into their own screen: two of those three are destructive and
               they were sitting in the top bar of every visit to the app. -->
          <NuxtLink
            to="/account"
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface text-ink-700"
            :aria-label="t('Account', 'Cuenta')"
          >
            <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <path d="M8 8a2.6 2.6 0 100-5.2A2.6 2.6 0 008 8zM3.2 13.4c0-2.3 2.1-3.6 4.8-3.6s4.8 1.3 4.8 3.6" />
            </svg>
          </NuxtLink>
        </div>
      </div>

      <div data-tour="next-visit">
        <p class="mt-6 text-[13.5px] font-semibold text-ink-muted">{{ t('Your next visit', 'Tu próxima cita') }}</p>
        <div v-if="apptLoading" class="mt-2 pb-2"><UiSkeleton class="h-9 w-56 rounded-ctlSm opacity-30" /></div>
        <template v-else-if="next">
          <div class="mt-1 flex items-end justify-between gap-3" data-cy="patient-home-next">
            <div class="min-w-0">
              <p class="qf-figure text-[34px] text-ink-900 first-letter:uppercase">{{ visitDay(next.starts_at, next.clinic_id) }}</p>
              <p class="mt-0.5 text-[17px] text-ink-muted">{{ t('', 'de ') }}{{ visitMonth(next.starts_at, next.clinic_id) }}</p>
            </div>
            <p class="qf-figure shrink-0 text-[34px] text-ink-900">{{ visitTime(next.starts_at, next.clinic_id) }}</p>
          </div>
          <p class="mt-3 text-[15px] text-ink-700">
            {{ next.appointment_types?.name ?? t('Appointment', 'Cita') }}
            <template v-if="next.team_members?.full_name"> &middot; {{ next.team_members.full_name }}</template>
          </p>
          <!-- A videoconsulta: the way in. Nobody arrives at a video visit. -->
          <PatientVideoJoin class="mt-4" :appt="next" />
          <!-- On the day: "Ya estoy aquí" on arrival (utils/selfCheckIn.ts). -->
          <PatientCheckIn v-if="features.check_in && next.appointment_types?.visit_mode !== 'online'" class="mt-4" :appt="next" />
          <PatientConfirmVisit class="mt-3" :appt="next" :busy="confirmingId === next.id" @confirm="confirmAttendance" />
          <PatientNextVisitActions class="mt-3" :appointment-id="next.id" :clinic-id="next.clinic_id" />
          <div class="mt-1 flex flex-wrap gap-x-5">
            <!-- Changing it only where the clinic lets patients, and far enough off -->
            <NuxtLink v-if="settings.rescheduleEnabled && canChange(next) && !changesAreUsedUp(settings)" :to="`/book?reschedule=${next.id}`" class="inline-flex min-h-11 items-center gap-1 text-[14px] font-normal text-ink-900" data-cy="patient-home-reschedule">
              {{ t('Change this visit', 'Cambiar esta cita') }} <AppChevron :size="12" />
            </NuxtLink>
            <NuxtLink to="/visits" class="inline-flex min-h-11 items-center gap-1 text-[14px] font-normal text-ink-900">
              {{ t('Your plan', 'Tu plan') }} <AppChevron :size="12" />
            </NuxtLink>
          </div>
        </template>
        <template v-else>
          <p class="qf-figure mt-1 text-[26px] text-ink-900">{{ t('Nothing booked yet.', 'No tienes ninguna cita reservada.') }}</p>
          <AppButton v-if="settings.bookingEnabled" to="/book" variant="primary" class="mt-4 w-full">
            {{ t('Book a visit', 'Reservar cita') }}
          </AppButton>
        </template>
      </div>
      <div class="h-5" />
    </header>

    <div class="flex-1 px-4 pb-6 pt-4 md:px-[max(1.5rem,calc((100%_-_44rem)/2))]">
      <!-- The clinic's banner, under the next visit (Settings › App de pacientes › Avisos) -->
      <PatientAppBanners class="mb-3" shape="card" :booking-enabled="settings.bookingEnabled" />
      <!-- Something owed: said first, with the way to settle it -->
      <section v-if="features.bonos && !moneyLoading && amountDueCents > 0" class="mb-3 flex items-center gap-3 border-b border-line-divider py-3.5" data-cy="patient-home-owed">
        <div class="min-w-0 flex-1">
          <p class="text-[15px] font-normal text-ink-900">{{ t(`You owe ${formatMoney(amountDueCents)}`, `Tienes ${formatMoney(amountDueCents)} pendientes`) }}</p>
          <p v-if="!canPayOnline" class="mt-0.5 text-[13px] text-ink-muted">{{ t('You can pay it at the clinic.', 'Lo puedes pagar en la clínica.') }}</p>
          <p v-if="payError" role="alert" class="mt-0.5 text-[13px] text-danger-text">{{ payError }}</p>
        </div>
        <button
          v-if="canPayOnline && unpaid.length > 0"
          type="button"
          class="h-11 shrink-0 rounded-ctl border border-line-control bg-surface px-5 text-[14px] font-normal text-ink-900 active:bg-surface-subtle disabled:opacity-60"
          :disabled="payingId !== null"
          data-cy="patient-home-pay"
          @click="payOutstanding"
        >
          {{ payingId ? t('Opening…', 'Abriendo…') : t('Pay', 'Pagar') }}
        </button>
      </section>

      <!-- The summary of the Plan tab: the care plan as a spine, then
           sessions and credit -->
      <div data-cy="patient-home-summary" class="flex flex-col gap-3">
        <NuxtLink v-if="features.care_plan && carePlan && planProgress" to="/visits" class="flex gap-5 rounded-card border border-line bg-surface p-4 shadow-card" data-cy="patient-home-plan">
          <div v-if="spine.length" class="flex w-11 shrink-0 flex-col items-center gap-1 pt-0.5" role="img" :aria-label="t(`Plan: ${planProgress.done} of ${carePlan.total_visits} visits done`, `Plan: ${planProgress.done} de ${carePlan.total_visits} visitas hechas`)">
            <span
              v-for="(v, i) in spine"
              :key="i"
              class="block rounded-[5px]"
              :class="v.state === 'done' ? 'bg-brand' : v.state === 'next' ? 'bg-surface ring-[2.5px] ring-inset ring-brand' : 'bg-chip-bg'"
              :style="{ width: `${v.width}px`, height: spine.length > 16 ? '7px' : '11px' }"
            />
          </div>
          <div class="flex min-w-0 flex-1 flex-col">
            <p class="text-[13.5px] font-semibold text-ink-muted">{{ carePlanWord ? t('Your care plan', 'Tu plan de cuidados') : t('Your treatment plan', 'Tu plan de tratamiento') }}</p>
            <p v-if="carePlan.total_visits === null" class="qf-figure mt-1 text-[30px] text-ink-900">{{ planProgress.done }}<span class="text-[16px] font-normal tracking-normal text-ink-muted"> {{ planProgress.done === 1 ? t('visit', 'visita') : t('visits', 'visitas') }}</span></p>
            <p v-else class="qf-figure mt-1 text-[30px] text-ink-900">{{ planProgress.done }}<span class="text-[16px] font-normal tracking-normal text-ink-muted"> {{ t('of', 'de') }} {{ carePlan.total_visits }} {{ t('visits', 'visitas') }}</span></p>
            <p v-if="carePlan.total_visits !== null" class="mt-1 text-[14px] text-ink-muted">
              {{ visitsToGo === 1 ? t('1 visit to go', 'Te queda 1 visita') : t(`${visitsToGo} visits to go`, `Te quedan ${visitsToGo} visitas`) }}
            </p>
            <div v-if="carePlan.total_visits !== null && !spine.length" class="mt-3 h-2 rounded-full bg-chip-bg"><div class="h-2 rounded-full bg-brand" :style="{ width: `${planProgress.pct}%` }" /></div>
            <span class="mt-auto inline-flex items-center gap-1 pt-3 text-[14px] font-normal text-brand-text">{{ t('See the plan', 'Ver el plan') }} <AppChevron :size="12" /></span>
          </div>
        </NuxtLink>

        <div v-if="features.bonos" data-tour="money">
          <div v-if="moneyLoading" class="rounded-card border border-line bg-surface p-4 shadow-card">
            <UiSkeleton class="h-4 w-24 rounded-ctlSm" />
            <UiSkeleton class="mt-2 h-8 w-32 rounded-ctlSm" />
          </div>
          <NuxtLink v-else-if="activePackages.length > 0" to="/visits" class="block rounded-card border border-line bg-surface p-4 shadow-card" data-cy="patient-home-bono">
            <p class="truncate text-[13.5px] font-semibold text-ink-muted">{{ bonoTitle }}</p>
            <p class="qf-figure mt-1 text-[30px] text-ink-900" data-cy="patient-home-bono-left">{{ sessionsLeft }}<span class="ml-1.5 text-[16px] font-normal tracking-normal text-ink-muted">{{ t('of', 'de') }} {{ sessionsTotal }} {{ sessionsTotal === 1 ? t('session', 'sesión') : t('sessions', 'sesiones') }}</span></p>
            <p class="mt-1 text-[14px] text-ink-muted">
              {{ sessionsLeft === 1 ? t('1 session left', 'Te queda 1 sesión') : t(`${sessionsLeft} sessions left`, `Te quedan ${sessionsLeft} sesiones`) }}
            </p>
            <div class="mt-3 h-2 overflow-hidden rounded-full bg-chip-bg"><div class="h-2 rounded-full" :class="sessionsLeft <= 2 ? 'bg-warning-accent' : 'bg-brand'" :style="{ width: `${sessionsPct}%` }" /></div>
            <p v-if="bonoSharedBy" class="mt-2 text-[12.5px] text-ink-faint">{{ t(`Shared by ${bonoSharedBy}`, `Compartido por ${bonoSharedBy}`) }}</p>
            <p v-if="bonoExpiry" class="mt-2 truncate text-[12.5px]" :class="bonoExpiry.state === 'soon' ? 'text-warning-text' : 'text-ink-faint'" data-cy="patient-home-bono-expiry">{{ bonoExpiry.text }}</p>
          </NuxtLink>
          <NuxtLink v-else-if="creditLedgerCents > 0" to="/billing" class="block rounded-card border border-line bg-surface p-4 shadow-card" data-cy="patient-home-credit">
            <p class="text-[13.5px] font-semibold text-ink-muted">{{ t('Credit', 'Saldo') }}</p>
            <p class="qf-figure mt-1 text-[30px] text-ink-900">{{ formatMoney(creditLedgerCents) }}</p>
            <p class="text-[13px] text-ink-muted">{{ t('in your favour', 'a tu favor') }}</p>
          </NuxtLink>
          <NuxtLink v-else to="/visits" class="block rounded-card border border-line bg-surface p-4 shadow-card" data-cy="patient-home-no-bono">
            <p class="text-[13.5px] font-semibold text-ink-muted">{{ t('Your packages', 'Tus bonos') }}</p>
            <p class="mt-1 text-[14px] text-ink-muted">{{ t('You have no active package.', 'No tienes ningún bono activo.') }}</p>
          </NuxtLink>
        </div>
      </div>

      <!-- Earlier, if a slot frees up: the clinic's waitlist -->
      <PatientWaitlistCard v-if="settings.bookingEnabled && !apptLoading" class="mt-3" :clinic-id="waitlistClinicId" :has-next-visit="!!next" />

      <!-- Exercises live on Cuidarme now; Documentos left the tab bar for it,
           so on a phone it opens from here (useAppNav.ts). -->
      <NuxtLink
        v-if="family.canSeeClinical.value && features.documents"
        to="/documents"
        class="mt-3 flex min-h-[56px] items-center justify-between rounded-card border border-line bg-surface px-4 shadow-card md:hidden"
        data-cy="patient-home-documents"
        data-tour="documents"
      >
        <span class="text-[15px] font-normal text-ink-900">{{ t('Your documents', 'Tus documentos') }}</span>
        <span class="text-ink-faint"><AppChevron /></span>
      </NuxtLink>

      <!-- What the clinic sent them to read or watch -->
      <PatientLearnCard v-if="family.canSeeClinical.value && features.clinic_tips" class="mt-3" :patient-id="props.patientId" :link-to="(id) => `/learn/${id}`" />

      <!-- Their referral link, when the clinic has the programme on -->
      <PatientReferralCard v-if="!family.actingForOther.value" class="mt-3" :patient-id="props.patientId" />

      <!-- The clinic: where it is and how to reach it -->
      <PatientClinicCards class="mt-3" :messages-to="features.messages ? '/messages' : undefined" />
    </div>
    <FamilySheet v-if="familyOpen" @close="familyOpen = false" />
    <!-- After the clinic's Nth visit, once: stars, then Google or a word to the clinic -->
    <PatientReviewPrompt :patient-id="props.patientId" :clinic-name="settings.clinicName" />
  </div>
</template>
