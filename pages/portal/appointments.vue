<script setup lang="ts">
// Upcoming and past visits, on their own page instead of a card that had
// to keep its past list behind a "show" toggle for space.
definePageMeta({ layout: 'portal' })

const t = useT()
const { settings, zoneOf, reload: reloadInfo } = usePatientAppInfo()
const { features } = usePatientAppExtras()
const { patient } = usePortalPatient()
const patientId = computed(() => patient.value?.id ?? '')

const { upcoming, past, loading, loadError, reload, busyId, canChange, cancel, confirmAttendance, confirmingId, hasCertificate, openCertificate, certificateBusyId } = usePatientAppointments(
  () => patientId.value,
  () => settings.value,
  reloadInfo,
)

// In the CLINIC's time zone, as the app shows them (PatientHome, visits):
// in the browser's, a patient whose computer is set elsewhere saw every
// visit shifted, and was asked to confirm cancelling at the wrong hour.
type Visit = { starts_at: string; clinic_id?: string | null }
const fmt = (a: Visit, o: Intl.DateTimeFormatOptions) => new Date(a.starts_at).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { ...o, timeZone: zoneOf(a.clinic_id) })
const formatWhen = (a: Visit) => fmt(a, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const dayNumber = (a: Visit) => fmt(a, { day: 'numeric' })
const monthShort = (a: Visit) => fmt(a, { month: 'short' })
const timeOnly = (a: Visit) => fmt(a, { hour: '2-digit', minute: '2-digit' })
</script>

<template>
  <div>
    <PatientPageHead
      :title="t('Appointments', 'Citas')"
      :lead="t('Your upcoming visits and the ones you have already had.', 'Tus próximas visitas y las que ya has tenido.')"
    />

    <PatientCard :title="t('Upcoming', 'Próximas')" flush>
      <div v-if="loading" class="space-y-3 p-4">
        <UiSkeleton class="h-12 w-full rounded-ctl" />
        <UiSkeleton class="h-12 w-full rounded-ctl" />
      </div>
      <ul v-else-if="upcoming.length > 0" class="divide-y divide-line-divider">
        <li v-for="appt in upcoming" :key="appt.id" class="flex items-start gap-3.5 px-4 py-3.5">
          <!-- A date block rather than a sentence: a list of visits is
               scanned by date, not read. -->
          <span class="flex h-9 touch:h-11 w-9 touch:w-11 shrink-0 flex-col items-center justify-center rounded-ctl bg-brand-tint leading-none">
            <span class="text-[15px] font-normal text-brand">{{ dayNumber(appt) }}</span>
            <span class="mt-0.5 text-[11px] font-normal text-brand first-letter:uppercase">{{ monthShort(appt) }}</span>
          </span>
          <div class="min-w-0 flex-1">
            <p class="text-[13.5px] font-normal text-ink-900">
              {{ timeOnly(appt) }} &middot; {{ appt.appointment_types?.name ?? t('Appointment', 'Cita') }}
            </p>
            <p v-if="appt.team_members?.full_name" class="text-[12.5px] text-ink-muted">{{ appt.team_members.full_name }}</p>
            <PatientConfirmVisit class="mt-2" :appt="appt" :busy="confirmingId === appt.id" @confirm="confirmAttendance" />

            <div v-if="settings.cancelEnabled || settings.rescheduleEnabled" class="mt-2 flex items-center gap-3">
              <template v-if="canChange(appt)">
                <!-- Rescheduling needs a slot picker, which only the mobile
                     app has -- so the portal offers cancelling and says
                     where to change a time, rather than showing a button
                     that leads nowhere. -->
                <UiBtn
                  v-if="settings.cancelEnabled"
                  variant="link" tone="danger" size="sm"
                  :disabled="busyId === appt.id"
                  @click="cancel(appt, formatWhen(appt))"
                >
                  {{ busyId === appt.id ? t('Cancelling…', 'Cancelando…') : t('Cancel appointment', 'Cancelar cita') }}
                </UiBtn>
                <span v-if="settings.rescheduleEnabled && !changesAreUsedUp(settings)" class="text-[12px] text-ink-faint">
                  {{ t('To move it, use the app or call the clinic.', 'Para cambiarla, usa la app o llama a la clínica.') }}
                </span>
              </template>
              <p v-else-if="appt.status === 'booked'" class="text-[12px] text-ink-faint">
                {{ t(`It's less than ${settings.changeNoticeHours} h away. To change it, contact the clinic.`, `Faltan menos de ${settings.changeNoticeHours} h. Para cambiarla, contacta con la clínica.`) }}
              </p>
            </div>
            <PatientChangeLimit v-if="canChange(appt) && settings.rescheduleEnabled && changesAreUsedUp(settings)" class="mt-2 max-w-[360px]" :max="settings.maxChanges ?? 0" :when="formatWhen(appt)" :messages-to="features.messages ? '/portal/messages' : undefined" />
          </div>
        </li>
      </ul>
      <PatientLoadError v-else-if="loadError" @retry="reload" />
      <PatientEmpty v-else :text="t('No upcoming appointments.', 'No tienes citas próximas.')" />
    </PatientCard>

    <div class="mt-4">
      <PatientCard :title="t('Past visits', 'Visitas anteriores')" flush>
        <ul v-if="past.length > 0" class="divide-y divide-line-divider">
          <li v-for="appt in past" :key="appt.id" class="flex items-center justify-between gap-3 px-4 py-3">
            <div class="min-w-0">
              <p class="text-[13px] text-ink-700">{{ formatWhen(appt) }}</p>
              <p class="text-[12px] text-ink-faint">{{ appt.appointment_types?.name ?? t('Appointment', 'Cita') }}</p>
              <!-- The justificante, as in the app's Plan: only for a visit they came to. -->
              <UiBtn
                v-if="hasCertificate(appt)"
                variant="link" size="sm"
                class="mt-1"
                :disabled="certificateBusyId === appt.id"
                data-cy="patient-attendance-certificate"
                @click="openCertificate(appt)"
              >
                {{ certificateBusyId === appt.id ? t('Preparing…', 'Preparando…') : t('Certificate of attendance', 'Justificante de asistencia') }}
              </UiBtn>
            </div>
            <span class="shrink-0 rounded-pill bg-chip-bg px-2 py-0.5 text-[11.5px] font-normal text-chip-text">
              {{ t(PATIENT_APPOINTMENT_STATUS[appt.status]?.[0] ?? appt.status, PATIENT_APPOINTMENT_STATUS[appt.status]?.[1] ?? appt.status) }}
            </span>
          </li>
        </ul>
        <PatientLoadError v-else-if="loadError" @retry="reload" />
        <PatientEmpty v-else :text="t('No past visits yet.', 'Todavía no tienes visitas anteriores.')" />
      </PatientCard>
    </div>
  </div>
</template>
