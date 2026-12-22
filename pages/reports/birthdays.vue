<script setup lang="ts">
import Papa from 'papaparse'
import { clinicDateOf } from '~/utils/clinicClock'
import { isBirthdayOn } from '~/utils/birthday'
import { birthdayPeriodSpan, birthdaysInSpan, isMonthDay, type BirthdayPeriod } from '~/utils/birthdayReport'
import { formatPhoneDisplay } from '~/utils/phone'
import { ruleAtom } from '~/utils/automationTrigger'

// Birthdays: whose birthday falls in the period, how old they turn, how to
// reach them, when they last came and when they are next booked -- with the
// same cake as the calendar when that visit is on the day itself.
//
// Who: active patients with a date of birth. Archived ("inactive") and
// anonymised ones are left out. The practitioner filter is the patient's own
// practitioner (default_practitioner_id), as Retention narrows its plans, and
// "Only their own figures" pins it to the viewer. Which patients a role sees
// at all is RLS's, as on every report; a role that sees none is told so
// rather than shown an empty week.
//
// The matching is utils/birthdayReport.ts, on the rule the calendar's cake and
// the birthday automation share (utils/birthday birthdayInYear): month and
// day, 29 February on the 28th in a year without one, and "today" at the
// clinic.
interface PatientRow {
  id: string
  first_name: string
  last_name: string | null
  date_of_birth: string | null
}
interface VisitSummary {
  patient_id: string
  last_visit_at: string | null
  next_visit_at: string | null
}

const supabase = useSupabaseClient()
const t = useT()
const exportsBlocked = useExportsBlocked()
const { can, scope } = usePermission()
const logAccess = useAccessLog()
const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const { reportsPractitionerId } = useOwnScope()
const { timeZone: accountTimeZone } = useAccountTimeZone()

const seesPatients = computed(() => scope('patients_scope') !== 'none')

const practitionerFilter = ref(reportsPractitionerId.value ?? '')
const clinicFilter = ref('')
const period = ref<BirthdayPeriod>('week')
const customFrom = ref({ day: 1, month: 1 })
const customTo = ref({ day: 31, month: 1 })

// A clinic's own zone when one is picked; otherwise the account's.
const zoneByClinic = ref(new Map<string, string>())
const timeZone = computed(() => (clinicFilter.value && zoneByClinic.value.get(clinicFilter.value)) || accountTimeZone.value)

const pad = (n: number) => String(n).padStart(2, '0')
const customRange = computed(() => ({ from: `${pad(customFrom.value.month)}-${pad(customFrom.value.day)}`, to: `${pad(customTo.value.month)}-${pad(customTo.value.day)}` }))
const customValid = computed(() => isMonthDay(customRange.value.from) && isMonthDay(customRange.value.to))

// Read once and kept, so the period does not move under the page at midnight.
const now = ref(new Date())
const span = computed(() => birthdayPeriodSpan(period.value, { now: now.value, timeZone: timeZone.value, custom: customValid.value ? customRange.value : null }))
const today = computed(() => clinicDateOf(now.value, timeZone.value))

// ---- Patients ---------------------------------------------------------------
const patients = ref<PatientRow[]>([])
const patientsLoading = ref(true)
const failed = ref(false)
let run = 0
async function loadPatients() {
  if (!seesPatients.value) return
  const mine = ++run
  patientsLoading.value = true
  failed.value = false
  // PostgREST cannot filter on part of a date, so every date of birth comes
  // down and is matched here, a page at a time (max_rows is 1000).
  const PAGE = 1000
  const rows: PatientRow[] = []
  try {
    for (let from = 0; ; from += PAGE) {
      let q = supabase
        .from('patients')
        .select('id, first_name, last_name, date_of_birth')
        .not('date_of_birth', 'is', null)
        .eq('status', 'active')
        .is('anonymized_at', null)
      if (practitionerFilter.value) q = q.eq('default_practitioner_id', practitionerFilter.value)
      if (clinicFilter.value) q = q.eq('clinic_id', clinicFilter.value)
      const { data, error } = await q.order('first_name').order('last_name').order('id').range(from, from + PAGE - 1)
      if (error) throw error
      rows.push(...((data ?? []) as PatientRow[]))
      if (!data || data.length < PAGE) break
    }
  } catch (e) {
    if (mine !== run) return
    console.error('[birthdays] patients', e)
    failed.value = true
    patientsLoading.value = false
    return
  }
  if (mine !== run) return
  patients.value = rows
  patientsLoading.value = false
}

const hits = computed(() => birthdaysInSpan(patients.value, span.value))

// ---- What each row shows besides the name -----------------------------------
// Only for the patients listed: their phone, last attended visit and next
// booking (patient_list_visit_summary, as the patient list reads them).
const phones = ref(new Map<string, string>())
const visits = ref(new Map<string, VisitSummary>())
const detailsLoading = ref(false)
let detailsRun = 0
async function loadDetails(ids: string[]) {
  const mine = ++detailsRun
  const missing = ids.filter((id) => !visits.value.has(id))
  if (!missing.length) {
    detailsLoading.value = false
    return
  }
  detailsLoading.value = true
  const chunks: string[][] = []
  for (let i = 0; i < missing.length; i += 150) chunks.push(missing.slice(i, i + 150))
  try {
    const results = await Promise.all(
      chunks.map(async (chunk) => {
        const [summary, numbers] = await Promise.all([
          supabase.rpc('patient_list_visit_summary', { p_patient_ids: chunk }),
          supabase.from('patient_contact_numbers').select('patient_id, number, country_code').in('patient_id', chunk).order('created_at'),
        ])
        if (summary.error) throw summary.error
        if (numbers.error) throw numbers.error
        return { chunk, summary: (summary.data ?? []) as VisitSummary[], numbers: numbers.data ?? [] }
      }),
    )
    if (mine !== detailsRun) return
    const nextVisits = new Map(visits.value)
    const nextPhones = new Map(phones.value)
    for (const r of results) {
      for (const id of r.chunk) nextVisits.set(id, { patient_id: id, last_visit_at: null, next_visit_at: null })
      for (const s of r.summary) nextVisits.set(s.patient_id, s)
      // The first number on the record, as the patient list shows it.
      for (const n of r.numbers) if (!nextPhones.has(n.patient_id)) nextPhones.set(n.patient_id, formatPhoneDisplay(n.number, n.country_code))
    }
    visits.value = nextVisits
    phones.value = nextPhones
  } catch (e) {
    if (mine !== detailsRun) return
    console.error('[birthdays] details', e)
    failed.value = true
  }
  detailsLoading.value = false
}
watch(
  () => hits.value.map((h) => h.patient.id).join(','),
  () => loadDetails(hits.value.map((h) => h.patient.id)),
)

const loading = computed(() => patientsLoading.value || detailsLoading.value)

interface Row {
  id: string
  name: string
  date: string
  turns: number
  phone: string
  lastVisitAt: string | null
  nextVisitAt: string | null
  nextOnBirthday: boolean
}
const rows = computed<Row[]>(() =>
  hits.value.map(({ patient, date, turns }) => {
    const v = visits.value.get(patient.id)
    const next = v?.next_visit_at ?? null
    return {
      id: patient.id,
      name: fullNameOf(patient),
      date,
      turns,
      phone: phones.value.get(patient.id) ?? '',
      lastVisitAt: v?.last_visit_at ?? null,
      nextVisitAt: next,
      nextOnBirthday: !!next && isBirthdayOn(patient.date_of_birth, clinicDateOf(new Date(next), timeZone.value)),
    }
  }),
)

// ---- The clinic's birthday automation ---------------------------------------
// Read only by someone who may open automations: for anyone else the rules
// may be unreadable, and "nobody greets them" would then be a guess.
const seesAutomations = computed(() => can('communication_config'))
const birthdayRules = ref<{ id: string; name: string }[]>([])
const birthdayChannels = ref(new Set<string>())
const rulesLoaded = ref(false)
async function loadRules() {
  if (!seesAutomations.value) return
  const { data, error } = await supabase.from('automation_rules').select('id, name, trigger, trigger_event, filters, dry_run').eq('enabled', true)
  if (error) {
    console.error('[birthdays] automations', error.message)
    return
  }
  // A test run (dry_run) sends nothing, so it greets nobody.
  const onBirthday = (r: Parameters<typeof ruleAtom>[0]) => {
    const atom = ruleAtom(r)
    return atom.subject === 'patient' && atom.moment === 'birthday'
  }
  const rules = (data ?? []).filter((r) => !r.dry_run && onBirthday(r))
  birthdayRules.value = rules.map((r) => ({ id: r.id, name: r.name }))
  if (rules.length) {
    const { data: actions } = await supabase.from('automation_actions').select('action_type').in('rule_id', rules.map((r) => r.id))
    birthdayChannels.value = new Set((actions ?? []).map((a) => a.action_type))
  }
  rulesLoaded.value = true
}
const greetedBy = computed(() => {
  const wa = birthdayChannels.value.has('whatsapp_template')
  const mail = birthdayChannels.value.has('email')
  if (wa && mail) return t('Patients are greeted automatically on WhatsApp and by email', 'Se felicitan solos por WhatsApp y email')
  if (wa) return t('Patients are greeted automatically on WhatsApp', 'Se felicitan solos por WhatsApp')
  if (mail) return t('Patients are greeted automatically by email', 'Se felicitan solos por email')
  return t('Patients are greeted automatically', 'Se felicitan solos')
})

onMounted(async () => {
  loadFilterOptions()
  loadRules()
  const { data } = await supabase.from('clinics').select('id, timezone')
  zoneByClinic.value = new Map((data ?? []).filter((c) => c.timezone).map((c) => [c.id, c.timezone as string]))
})
onMounted(loadPatients)
watch([practitionerFilter, clinicFilter], loadPatients)
// After a failure: everything again, the rows' details included.
async function retry() {
  visits.value = new Map()
  phones.value = new Map()
  await loadPatients()
  loadDetails(hits.value.map((h) => h.patient.id))
}

// ---- Words ------------------------------------------------------------------
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
const PERIODS = computed<{ key: BirthdayPeriod; label: string }[]>(() => [
  { key: 'today', label: t('Today', 'Hoy') },
  { key: 'week', label: t('This week', 'Esta semana') },
  { key: 'month', label: t('This month', 'Este mes') },
  { key: 'next_month', label: t('Next month', 'Próximo mes') },
  { key: 'custom', label: t('Dates…', 'Fechas…') },
])
const MONTHS = computed(() =>
  Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: new Date(Date.UTC(2000, i, 15)).toLocaleDateString(locale.value, { month: 'short', timeZone: 'UTC' }).replace('.', '') })),
)
const daysIn = (month: number) => new Date(Date.UTC(2000, month, 0)).getUTCDate()
watch(customFrom, (v) => { if (v.day > daysIn(v.month)) customFrom.value = { ...v, day: daysIn(v.month) } }, { deep: true })
watch(customTo, (v) => { if (v.day > daysIn(v.month)) customTo.value = { ...v, day: daysIn(v.month) } }, { deep: true })

const dayLabel = (date: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(locale.value, { ...opts, timeZone: 'UTC' }).replace(/[,.]/g, '')
const spanLabel = computed(() => (span.value.from === span.value.to ? dayLabel(span.value.from, { day: 'numeric', month: 'short' }) : `${dayLabel(span.value.from, { day: 'numeric', month: 'short' })} – ${dayLabel(span.value.to, { day: 'numeric', month: 'short' })}`))
const visitLabel = (iso: string | null, withTime = false) =>
  iso
    ? new Date(iso).toLocaleString(locale.value, { day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { ...clockHourOptions(), minute: '2-digit' } : {}), timeZone: timeZone.value })
    : '–'

const headline = computed(() => {
  const one = rows.value.length === 1
  switch (period.value) {
    case 'today':
      return one ? t('birthday today', 'cumpleaños hoy') : t('birthdays today', 'cumpleaños hoy')
    case 'week':
      return one ? t('birthday this week', 'cumpleaños esta semana') : t('birthdays this week', 'cumpleaños esta semana')
    case 'month':
      return one ? t('birthday this month', 'cumpleaños este mes') : t('birthdays this month', 'cumpleaños este mes')
    case 'next_month':
      return one ? t('birthday next month', 'cumpleaños el próximo mes') : t('birthdays next month', 'cumpleaños el próximo mes')
    default:
      return one ? t('birthday in these dates', 'cumpleaños en estas fechas') : t('birthdays in these dates', 'cumpleaños en estas fechas')
  }
})
const periodLabel = computed(() => PERIODS.value.find((p) => p.key === period.value)?.label ?? '')
const pdfExtra = computed(() => [period.value === 'custom' ? spanLabel.value : `${periodLabel.value} (${spanLabel.value})`])

// ---- Exports ----------------------------------------------------------------
function downloadCsv() {
  const header = [t('Date', 'Fecha'), t('Patient', 'Paciente'), t('Turns', 'Cumple'), t('Phone', 'Teléfono'), t('Last visit', 'Última visita'), t('Next appointment', 'Próxima cita'), t('Appointment on the birthday', 'Cita el día del cumpleaños')]
  const body = rows.value.map((r) => [r.date, r.name, String(r.turns), r.phone, visitLabel(r.lastVisitAt), visitLabel(r.nextVisitAt, true), r.nextOnBirthday ? t('Yes', 'Sí') : ''])
  const csv = Papa.unparse([header, ...body], { delimiter: ';' })
  const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${t('birthdays', 'cumpleanos')}-${span.value.from}-${span.value.to}.csv`
  a.click()
  URL.revokeObjectURL(url)
  logAccess('export', null, { export: 'birthdays', from: span.value.from, to: span.value.to, rows: body.length })
}
function onPdfBusy(on: boolean) {
  if (on) logAccess('export', null, { export: 'birthdays_pdf', from: span.value.from, to: span.value.to, rows: rows.value.length })
}

const pdfRoot = ref<HTMLElement | null>(null)
const th = 'px-3 py-2 text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted2'
const td = 'px-3 py-2 text-[13px] text-ink-700 whitespace-nowrap'
const chip = (on: boolean) => (on ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-500')
const selectCls = 'h-8 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-500 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand touch:h-11'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Birthdays', 'Cumpleaños')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton v-if="seesPatients" :target="pdfRoot" :title="t('Birthdays', 'Cumpleaños')" :practitioner-id="practitionerFilter || null" :clinic-id="clinicFilter || null" :extra="pdfExtra" @busy="onPdfBusy" />
      </div>
    </UiPageHeader>

    <div v-if="!seesPatients" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <ReportsNoPermission :reason="t('This report lists patients, and your role does not see patients.', 'Este informe lista pacientes y tu rol no ve pacientes.')" />
    </div>

    <div v-else ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8" data-cy="birthdays-report" :data-ready="loading ? undefined : 'true'">
      <div class="flex flex-wrap items-center gap-2" data-pdf-skip>
        <div class="flex flex-wrap items-center gap-1.5" role="group" :aria-label="t('Period', 'Periodo')">
          <button
            v-for="p in PERIODS"
            :key="p.key"
            type="button"
            class="h-8 rounded-ctl border px-3 text-[12.5px] font-normal touch:h-11"
            :class="chip(period === p.key)"
            :aria-pressed="period === p.key"
            :data-cy="`birthdays-period-${p.key}`"
            @click="period = p.key"
          >
            {{ p.label }}
          </button>
        </div>
        <ReportsPractitionerClinicFilters v-model:practitioner-id="practitionerFilter" v-model:clinic-id="clinicFilter" :locked-to="reportsPractitionerId" :practitioners="practitioners" :clinics="clinics" />
        <UiBtn variant="secondary" size="sm" class="sm:ml-auto" :disabled="loading || !rows.length || exportsBlocked" data-cy="birthdays-csv" @click="downloadCsv">{{ t('Download CSV', 'Descargar CSV') }}</UiBtn>
        <ExportTrialTip />
      </div>

      <div v-if="period === 'custom'" class="mt-2 flex flex-wrap items-center gap-1.5 text-[13px] text-ink-500" data-pdf-skip data-cy="birthdays-custom">
        <span>{{ t('From', 'Del') }}</span>
        <select v-model.number="customFrom.day" :class="selectCls" :aria-label="t('From day', 'Día de inicio')" data-cy="birthdays-from-day">
          <option v-for="d in daysIn(customFrom.month)" :key="d" :value="d">{{ d }}</option>
        </select>
        <select v-model.number="customFrom.month" :class="selectCls" :aria-label="t('From month', 'Mes de inicio')" data-cy="birthdays-from-month">
          <option v-for="m in MONTHS" :key="m.value" :value="m.value">{{ m.label }}</option>
        </select>
        <span>{{ t('to', 'al') }}</span>
        <select v-model.number="customTo.day" :class="selectCls" :aria-label="t('To day', 'Día final')" data-cy="birthdays-to-day">
          <option v-for="d in daysIn(customTo.month)" :key="d" :value="d">{{ d }}</option>
        </select>
        <select v-model.number="customTo.month" :class="selectCls" :aria-label="t('To month', 'Mes final')" data-cy="birthdays-to-month">
          <option v-for="m in MONTHS" :key="m.value" :value="m.value">{{ m.label }}</option>
        </select>
        <span class="text-[12px] text-ink-faint2">{{ t('Any year. A range that ends before it starts runs into the next year.', 'Cualquier año. Si termina antes de empezar, sigue en el año siguiente.') }}</span>
      </div>

      <p v-if="failed" class="mt-4 rounded-card border border-danger-border bg-danger-bg px-4 py-3 text-[13.5px] text-danger-text">
        {{ t('The report could not be loaded.', 'No se ha podido cargar el informe.') }}
        <button type="button" class="ml-2 font-normal underline" @click="retry">{{ t('Try again', 'Reintentar') }}</button>
      </p>

      <section class="mt-4 border-t border-line-divider pt-4" data-pdf-block :data-pdf-title="t('Birthdays', 'Cumpleaños')">
        <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <UiSkeleton v-if="patientsLoading" class="h-5 w-48 rounded-ctlSm" />
          <h2 v-else class="text-[15px] font-semibold text-ink-900"><span class="tabular-nums" data-cy="birthdays-count">{{ rows.length }}</span> {{ headline }}</h2>
          <span class="text-[12.5px] tabular-nums text-ink-muted2" data-cy="birthdays-span">{{ spanLabel }}</span>
        </div>

        <p v-if="seesAutomations && rulesLoaded" class="mt-1 flex flex-wrap items-center gap-x-1.5 text-[13px]" data-cy="birthdays-automation" :data-active="birthdayRules.length ? 'true' : 'false'">
          <template v-if="birthdayRules.length">
            <CalendarAlertChip kind="birthday" :size="16" :label="t('Birthday automation on', 'Automatización de cumpleaños activa')" />
            <span class="text-ink-700">{{ greetedBy }}.</span>
            <NuxtLink :to="birthdayRules.length === 1 ? `/automations/${birthdayRules[0]!.id}` : '/automations'" class="text-brand-text hover:underline" data-pdf-skip>
              {{ birthdayRules.length === 1 ? birthdayRules[0]!.name : t(`${birthdayRules.length} automations`, `${birthdayRules.length} automatizaciones`) }}
            </NuxtLink>
          </template>
          <template v-else>
            <span class="text-ink-muted2">{{ t('Nobody greets them automatically.', 'Nadie les felicita de forma automática.') }}</span>
            <NuxtLink to="/automations?templates=1" class="text-brand-text hover:underline" data-pdf-skip data-cy="birthdays-automation-create">{{ t('Set up a birthday automation', 'Crear una automatización de cumpleaños') }}</NuxtLink>
          </template>
        </p>

        <div class="mt-3 overflow-x-auto">
          <table class="w-full min-w-[720px]" data-cy="birthdays-table">
            <thead class="border-b border-line bg-surface-subtle">
              <tr>
                <th :class="th">{{ t('Day', 'Día') }}</th>
                <th :class="th">{{ t('Patient', 'Paciente') }}</th>
                <th :class="th">{{ t('Turns', 'Cumple') }}</th>
                <th :class="th">{{ t('Phone', 'Teléfono') }}</th>
                <th :class="th">{{ t('Last visit', 'Última visita') }}</th>
                <th :class="th">{{ t('Next appointment', 'Próxima cita') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-line-divider">
              <ReportsTableSkeletonRows v-if="patientsLoading" :cols="6" :rows="6" />
              <tr v-else-if="!rows.length">
                <td colspan="6" class="px-3 py-6 text-center text-[13px] text-ink-muted" data-cy="birthdays-empty">{{ t('No birthdays in this period.', 'No hay cumpleaños en este periodo.') }}</td>
              </tr>
              <tr
                v-for="r in rows"
                v-else
                :key="r.id"
                data-cy="birthday-row"
                :data-date="r.date"
                :class="r.date < today ? 'opacity-60' : ''"
              >
                <td :class="td">
                  <span :class="r.date === today ? 'font-semibold text-ink-900' : ''">{{ dayLabel(r.date) }}</span>
                  <span v-if="r.date === today" class="ml-1.5 rounded-full bg-info-bg px-1.5 py-0.5 text-[11px] font-medium text-info-text">{{ t('Today', 'Hoy') }}</span>
                </td>
                <td class="px-3 py-2 text-[13px]">
                  <NuxtLink :to="`/patients/${r.id}`" class="font-normal text-ink-900 hover:text-brand-text" data-cy="birthday-patient"><span class="pii">{{ r.name }}</span></NuxtLink>
                </td>
                <td :class="td" class="tabular-nums" data-cy="birthday-turns">{{ r.turns }}</td>
                <td :class="td" class="tabular-nums">
                  <UiSkeleton v-if="detailsLoading && !visits.has(r.id)" class="h-3.5 w-24 rounded-ctlSm" />
                  <template v-else><span class="pii">{{ r.phone || '–' }}</span></template>
                </td>
                <td :class="td" class="tabular-nums text-ink-muted">
                  <UiSkeleton v-if="detailsLoading && !visits.has(r.id)" class="h-3.5 w-20 rounded-ctlSm" />
                  <template v-else>{{ visitLabel(r.lastVisitAt) }}</template>
                </td>
                <td :class="td" class="tabular-nums" data-cy="birthday-next">
                  <UiSkeleton v-if="detailsLoading && !visits.has(r.id)" class="h-3.5 w-28 rounded-ctlSm" />
                  <span v-else class="inline-flex items-center gap-1.5">
                    {{ visitLabel(r.nextVisitAt, true) }}
                    <CalendarAlertChip v-if="r.nextOnBirthday" kind="birthday" :size="16" :label="t('On their birthday', 'El día de su cumpleaños')" data-cy="birthday-next-cake" />
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>
