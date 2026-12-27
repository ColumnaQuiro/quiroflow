<script setup lang="ts">
// Cumpleaños, on the phone: the web's pages/reports/birthdays.vue -- active
// patients whose birthday falls in the period, how old they turn, how to
// reach them and when they are next booked. The matching is the same
// utils/birthdayReport.ts, "today" being the clinic's. Left out: free dates,
// the CSV and the PDF, and the line about the birthday automation.
import { clinicDateOf } from '../../../utils/clinicClock'
import { isBirthdayOn } from '../../../utils/birthday'
import { birthdayPeriodSpan, birthdaysInSpan, type BirthdayPeriod } from '../../../utils/birthdayReport'
import { formatPhoneDisplay } from '../../../utils/phone'

definePageMeta({ layout: 'practitioner' })

interface PatientRow { id: string; first_name: string; last_name: string | null; date_of_birth: string | null }
interface Details { phone: string; nextVisitAt: string | null }

const PATH = '/reports/birthdays'
const supabase = useSupabaseClient()
const t = useT()
const { canOpen, context, reportsPractitionerId } = useReportAccess()
const { shown } = usePrivacyMode()
const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const { timeZone: accountTimeZone } = useAccountTimeZone()
const { clinics: openClinics } = usePractitionerContext()

const seesPatients = computed(() => !!context.value && (context.value.isOwner || context.value.permissions.patients_scope !== 'none'))
const practitionerId = ref('')
const clinicId = ref('')
const period = ref<BirthdayPeriod>('week')
const PERIODS = computed<{ id: BirthdayPeriod; name: string }[]>(() => [
  { id: 'today', name: t('Today', 'Hoy') },
  { id: 'week', name: t('This week', 'Esta semana') },
  { id: 'month', name: t('This month', 'Este mes') },
  { id: 'next_month', name: t('Next month', 'Próximo mes') },
])
// A clinic's own zone when one is picked; otherwise the account's.
const timeZone = computed(() => openClinics.value.find((c) => c.id === clinicId.value)?.timezone || accountTimeZone.value)

const patients = ref<PatientRow[]>([])
const details = ref(new Map<string, Details>())
const loading = ref(true)
const failed = ref(false)
const now = ref(new Date())
const hits = computed(() => birthdaysInSpan(patients.value, birthdayPeriodSpan(period.value, { now: now.value, timeZone: timeZone.value, custom: null })))

let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  failed.value = false
  now.value = new Date()
  try {
    // PostgREST cannot filter on part of a date, so every date of birth comes
    // down and is matched here.
    // reports_own_only pins it to the viewer, whatever the filter says.
    const who = reportsPractitionerId.value ?? practitionerId.value
    const rows = await fetchAllRows<PatientRow>((f, tt) => {
      let q = supabase.from('patients').select('id, first_name, last_name, date_of_birth').not('date_of_birth', 'is', null).eq('status', 'active').is('anonymized_at', null)
      if (who) q = q.eq('default_practitioner_id', who)
      if (clinicId.value) q = q.eq('clinic_id', clinicId.value)
      return q.order('first_name').order('last_name').order('id').range(f, tt)
    })
    if (mine !== run) return
    patients.value = rows
    await loadDetails()
  } catch {
    if (mine === run) failed.value = true
  } finally {
    if (mine === run) loading.value = false
  }
}
// Phone and next booking, only for the patients listed.
async function loadDetails() {
  const missing = hits.value.map((h) => h.patient.id).filter((id) => !details.value.has(id))
  if (!missing.length) return
  const chunks = Array.from({ length: Math.ceil(missing.length / 150) }, (_unused, i) => missing.slice(i * 150, i * 150 + 150))
  const found = new Map(details.value)
  await Promise.all(
    chunks.map(async (ids) => {
      const [summary, numbers] = await Promise.all([
        supabase.rpc('patient_list_visit_summary', { p_patient_ids: ids }),
        supabase.from('patient_contact_numbers').select('patient_id, number, country_code').in('patient_id', ids).order('created_at'),
      ])
      if (summary.error || numbers.error) throw summary.error ?? numbers.error
      const next = new Map(((summary.data ?? []) as { patient_id: string; next_visit_at: string | null }[]).map((s) => [s.patient_id, s.next_visit_at]))
      for (const id of ids) {
        // The first number on the record, as the patient list shows it.
        const n = (numbers.data ?? []).find((x) => x.patient_id === id)
        found.set(id, { phone: n ? formatPhoneDisplay(n.number, n.country_code) : '', nextVisitAt: next.get(id) ?? null })
      }
    }),
  )
  details.value = found
}
const allowed = computed(() => !!context.value && canOpen(PATH))
watch([allowed, practitionerId, clinicId], () => { if (allowed.value && seesPatients.value) load() }, { immediate: true })
watch(period, async () => {
  if (loading.value) return
  try {
    await loadDetails()
  } catch {
    failed.value = true
  }
})
onMounted(loadFilterOptions)

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const dayLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString(locale.value, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(/[,.]/g, '')
const rows = computed(() =>
  hits.value.map(({ patient, date, turns }) => {
    const d = details.value.get(patient.id)
    const next = d?.nextVisitAt ?? null
    const onTheDay = !!next && isBirthdayOn(patient.date_of_birth, clinicDateOf(new Date(next), timeZone.value))
    const visit = !next
      ? t('nothing booked', 'sin cita')
      : onTheDay
        ? t('comes on the day', 'viene ese día')
        : t(`next visit ${new Date(next).toLocaleDateString(locale.value, { day: 'numeric', month: 'short', timeZone: timeZone.value })}`, `próxima cita ${new Date(next).toLocaleDateString(locale.value, { day: 'numeric', month: 'short', timeZone: timeZone.value })}`)
    return { id: patient.id, name: fullNameOf(patient), date: dayLabel(date), turns, detail: [d?.phone, visit].filter(Boolean).join(' · ') }
  }),
)
</script>

<template>
  <ReportScreen :title="t('Birthdays', 'Cumpleaños')" :path="PATH" :description="t('Active patients with a date of birth on their record.', 'Pacientes activos con fecha de nacimiento en su ficha.')">
    <template #filters>
      <ReportSelect v-model="period" :options="PERIODS" :label="t('Period', 'Periodo')" data-cy="birthdays-period" />
      <ReportPeopleFilters v-model:practitioner-id="practitionerId" v-model:clinic-id="clinicId" :practitioners="practitioners" :clinics="clinics" :locked-to="reportsPractitionerId" />
    </template>
    <p v-if="!seesPatients" class="py-4 text-center text-[13.5px] text-ink-muted">{{ t("Your role doesn't include patients.", 'Tu rol no incluye los pacientes.') }}</p>
    <template v-else>
    <p v-if="failed" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text" role="alert">
      {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
      <button type="button" class="ml-1 font-normal underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
      <ReportsModule v-if="!failed" :title="PERIODS.find((p) => p.id === period)?.name ?? ''" :loading="loading" skeleton="list" :rows="5">
        <p v-if="!rows.length" class="py-4 text-center text-[13.5px] text-ink-faint" data-cy="birthdays-empty">{{ t('No birthdays in this period.', 'Nadie cumple años en este periodo.') }}</p>
        <ul v-else class="mt-1" data-cy="birthdays-list">
          <ReportRow v-for="r in rows" :key="r.id" :to="`/patients/${r.id}`" :title="shown(r.name)" :subtitle="r.detail" :value="r.date" :value-note="t(`turns ${r.turns}`, `cumple ${r.turns}`)" />
        </ul>
      </ReportsModule>
    </template>
  </ReportScreen>
</template>
