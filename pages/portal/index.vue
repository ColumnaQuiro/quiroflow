<script setup lang="ts">
import { formatMoney } from '~/utils/money'
// The portal's home: the two things a patient opens it for -- when am I
// next in, and what do I have left -- and a way through to everything else.
//
// It deliberately does NOT stack every section any more. Appointments,
// invoices, documents and messages each have their own page now (see
// layouts/portal.vue); this summarises and links.
definePageMeta({ layout: 'portal' })

const t = useT()
const { settings, zoneOf } = usePatientAppInfo()
const { patient, loading: patientLoading, loadError, actingForOther, canSeeClinical } = usePortalPatient()

const patientId = computed(() => patient.value?.id ?? '')
const { upcoming, loading: apptLoading, confirmAttendance, confirmingId } = usePatientAppointments(
  () => patientId.value,
  () => settings.value,
)
const { loading: moneyLoading, outstandingCents, creditLedgerCents, activePackages } = usePatientFinancialSummary(() => patientId.value)

const next = computed(() => upcoming.value[0] ?? null)
// The waitlist card's clinic: the next visit's, or the only one with nothing
// booked. It and the clinic card are shared with the app (components/patient).
const { clinics } = usePatientClinics()
// Home exercises the clinic does not show: no card for them.
const { features: appFeatures } = usePatientAppExtras()
const waitlistClinicId = computed(() => next.value?.clinic_id ?? (clinics.value.length === 1 ? clinics.value[0]!.id : null))
// What is unpaid, not the balance, as the staff record shows it
// (components/patient/BalanceCard.vue, utils/owing.ts): a family bono's
// beneficiary was shown a debt for visits already paid for from the bono.
const amountDueCents = computed(() => outstandingCents.value)
const sessionsLeft = computed(() => activePackages.value.reduce((sum, p) => sum + Math.max(0, p.sessions_total - p.sessions_used), 0))

// In the clinic's time zone, not the browser's (see appointments.vue).
function longWhen(appt: { starts_at: string; clinic_id?: string | null }) {
  return new Date(appt.starts_at).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { weekday: 'long', day: 'numeric', month: 'long', ...clockHourOptions(), minute: '2-digit', timeZone: zoneOf(appt.clinic_id) })
}
function eur(cents: number) {
  return `${formatMoney(cents)}`
}
</script>

<template>
  <div>
    <div v-if="patientLoading" class="space-y-4">
      <UiSkeleton class="h-7 w-48 rounded-ctlSm" />
      <UiSkeleton class="h-28 w-full rounded-card" />
      <UiSkeleton class="h-24 w-full rounded-card" />
    </div>
    <!-- loadError is the database's own message (useFamily): not for a patient to read. -->
    <p v-else-if="loadError" role="alert" class="text-sm text-danger-text">{{ t("Couldn't load your account. Check your connection and reload the page.", 'No se ha podido cargar tu cuenta. Revisa tu conexión y vuelve a cargar la página.') }}</p>
    <p v-else-if="!patient" class="text-sm text-ink-faint">{{ t("We couldn't find your patient record. Contact the clinic.", 'No encontramos tu ficha de paciente. Contacta con la clínica.') }}</p>

    <template v-else>
      <PatientPageHead :title="actingForOther ? t(`${patient.first_name}'s account`, `Cuenta de ${patient.first_name}`) : t(`Hi, ${patient.first_name}`, `Hola, ${patient.first_name}`)" />

      <!-- The next visit is the headline, not a row in a list. -->
      <section class="rounded-card border border-line bg-surface p-5 shadow-card">
        <p class="text-[11.5px] font-medium uppercase tracking-[.05em] text-ink-faint">{{ t('Your next visit', 'Tu próxima cita') }}</p>
        <div v-if="apptLoading" class="mt-2"><UiSkeleton class="h-6 w-56 rounded-ctlSm" /></div>
        <template v-else-if="next">
          <p class="mt-1.5 text-[19px] font-semibold tracking-tightTitle text-ink-900 first-letter:uppercase">{{ longWhen(next) }}</p>
          <p class="mt-1 text-[13.5px] text-ink-muted">
            {{ next.appointment_types?.name ?? t('Appointment', 'Cita') }}
            <template v-if="next.team_members?.full_name"> &middot; {{ next.team_members.full_name }}</template>
          </p>
          <!-- A videoconsulta: the way in. Nobody arrives at a video visit. -->
          <PatientVideoJoin class="mt-3" :appt="next" />
          <!-- On the day: "Ya estoy aquí" on arrival (utils/selfCheckIn.ts). -->
          <PatientCheckIn v-if="next.appointment_types?.visit_mode !== 'online'" class="mt-3" :appt="next" />
          <PatientConfirmVisit class="mt-3" :appt="next" :busy="confirmingId === next.id" @confirm="confirmAttendance" />
          <PatientNextVisitActions class="mt-3" :appointment-id="next.id" :clinic-id="next.clinic_id" />
          <NuxtLink to="/portal/appointments" class="mt-3 inline-block text-[12.5px] font-normal text-brand-text hover:text-brand-hover">
            {{ t('See all appointments', 'Ver todas las citas') }} &rarr;
          </NuxtLink>
        </template>
        <template v-else>
          <p class="mt-1.5 text-[15px] text-ink-muted">{{ t('Nothing booked yet.', 'No tienes ninguna cita reservada.') }}</p>
          <!-- The public booking page books whoever fills it in; for a family
               member the app's booking (which knows who it is for) or the clinic. -->
          <NuxtLink v-if="settings.bookingEnabled && settings.bookingSlug && !actingForOther" :to="`/book/${settings.bookingSlug}`" class="mt-3 inline-block text-[12.5px] font-normal text-brand-text hover:text-brand-hover" data-cy="portal-book">
            {{ t('Book a visit', 'Reservar cita') }} &rarr;
          </NuxtLink>
          <p v-else class="mt-1 text-[13px] text-ink-faint">{{ t('Contact the clinic to book your next visit.', 'Contacta con la clínica para reservar tu próxima cita.') }}</p>
        </template>
      </section>

      <!-- No "Change time" here: moving a visit needs the app's slot
           picker, so the portal's card asks the clinic instead. -->
      <PatientCarePlanCard
        v-if="canSeeClinical"
        class="mt-4"
        :patient-id="patient.id"
        messages-to="/portal/messages"
        :book-to="settings.bookingEnabled && settings.bookingSlug ? `/book/${settings.bookingSlug}` : null"
      />

      <PatientLearnCard v-if="canSeeClinical" class="mt-4" :patient-id="patient.id" :link-to="(id) => `/portal/learn/${id}`" />

      <PatientWaitlistCard v-if="settings.bookingEnabled && !apptLoading" class="mt-4" :clinic-id="waitlistClinicId" :has-next-visit="!!next" />

      <!-- Two numbers, never netted into one: sessions are not money, and a
           patient holding a bono while owing an instalment needs to see
           both. Same reasoning as UiBalancePill's. -->
      <div class="mt-4 grid grid-cols-2 gap-3">
        <NuxtLink to="/portal/billing" class="rounded-card border border-line bg-surface p-4 shadow-card hover:border-line-controlHover">
          <p class="text-[11.5px] font-medium uppercase tracking-[.05em] text-ink-faint">{{ t('Sessions left', 'Sesiones restantes') }}</p>
          <p v-if="moneyLoading" class="mt-2"><UiSkeleton class="h-7 w-12 rounded-ctlSm" /></p>
          <p v-else class="mt-1 text-[24px] font-semibold tracking-tightTitle text-ink-900">{{ sessionsLeft }}</p>
        </NuxtLink>
        <NuxtLink to="/portal/billing" class="rounded-card border border-line bg-surface p-4 shadow-card hover:border-line-controlHover">
          <p class="text-[11.5px] font-medium uppercase tracking-[.05em] text-ink-faint">
            {{ amountDueCents > 0 ? t('You owe', 'Pendiente de pago') : t('Your credit', 'Saldo a favor') }}
          </p>
          <p v-if="moneyLoading" class="mt-2"><UiSkeleton class="h-7 w-20 rounded-ctlSm" /></p>
          <p v-else class="mt-1 text-[24px] font-semibold tracking-tightTitle" :class="amountDueCents > 0 ? 'text-danger-text' : 'text-ink-900'">
            {{ eur(amountDueCents > 0 ? amountDueCents : creditLedgerCents) }}
          </p>
        </NuxtLink>
      </div>

      <div v-if="canSeeClinical" class="mt-4 grid gap-3 sm:grid-cols-2">
        <NuxtLink
          to="/portal/messages"
          class="flex items-center justify-between rounded-card border border-line bg-surface px-4 py-3.5 shadow-card hover:border-line-controlHover"
        >
          <span class="text-[13.5px] font-normal text-ink-900">{{ t('Message the clinic', 'Escribir a la clínica') }}</span>
          <span class="text-[13px] text-ink-faint">&rarr;</span>
        </NuxtLink>
        <!-- Exercises: off the phone's tab bar (layouts/portal.vue), so reached
             from here. Documents have a tab of their own. -->
        <NuxtLink
          v-if="appFeatures.exercises"
          to="/portal/exercises"
          class="flex items-center justify-between rounded-card border border-line bg-surface px-4 py-3.5 shadow-card hover:border-line-controlHover"
          data-cy="portal-home-exercises"
        >
          <span class="text-[13.5px] font-normal text-ink-900">{{ t('Your exercises', 'Tus ejercicios') }}</span>
          <span class="text-[13px] text-ink-faint">&rarr;</span>
        </NuxtLink>
      </div>

      <!-- Their referral link, when the clinic has the programme on -->
      <PatientReferralCard v-if="!actingForOther" class="mt-4" :patient-id="patient.id" />

      <PatientFamilyAccessCard v-if="!actingForOther" class="mt-4" />

      <PatientClinicCards class="mt-4" messages-to="/portal/messages" />

      <!-- Last, not first: someone who opened the portal came for the two
           things above it, and a download prompt above their next visit
           would be an advert sitting on top of the reason they are here. -->
      <AppDownloadPrompt class="mt-4" />
    </template>
  </div>
</template>
