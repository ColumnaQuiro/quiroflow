<script setup lang="ts">
import Papa from 'papaparse'
import { Bar } from 'vue-chartjs'
import { chartColor } from '~/utils/chartSetup'
import { computePresetRange, rangeBounds, type DateRange } from '~/composables/useDateRangePresets'
import { fetchAllRows } from '~/composables/useFetchAllRows'
import { formatMoney } from '~/utils/money'
import { leadReach, type LeadFunnelStage } from '~/utils/leadReach'
import { leadChannel, type SpendRow } from '~/utils/reportMetrics'
import { changePct, leadInList, leadsReport, localDayOf, monthsCovered, NO_FILTERS, previousPeriod, type AdSetSpend, type LeadListFilter, type LeadsReportFilters, type LeadsReportLead } from '~/utils/leadsReport'

// Reports › Leads: how many leads came in, from where, what they cost and
// how many became patients (design approved 6 Dec 2026). The arithmetic is
// utils/leadsReport.ts, counted the way the Growth dashboard counts; this
// page loads the rows and draws them.
//
// What each lead became comes from growth_lead_report() (the same evidence
// as growth_lead_progress(), plus when they were first written to and their
// first visit). Meta spend is read for the report's own days, per ad set
// (server/api/reports/leads-ad-spend.get.ts); anything else is the monthly
// figure typed in Growth, counted for the days of its month in the period.

const supabase = useSupabaseClient()
const store = useAccountStore()
const teamDirectory = useTeamDirectory()
const { hasGrowth, resolved } = useGrowthTier()
const t = useT()
const exportsBlocked = useExportsBlocked()
const logAccess = useAccessLog()

const range = ref<DateRange>(computePresetRange({ lastMonth: true }))
const compare = ref<'previous' | 'none'>('previous')
const filters = reactive<LeadsReportFilters>({ ...NO_FILTERS })
const listFilter = ref<LeadListFilter | ''>('')
const showAll = ref(false)

const loading = ref(true)
const failed = ref(false)
const current = ref<LeadsReportLead[]>([])
const previous = ref<LeadsReportLead[]>([])
const monthlySpend = ref<SpendRow[]>([])
const metaNow = ref<AdSetSpend[] | null>(null)
const metaBefore = ref<AdSetSpend[] | null>(null)
const metaProblem = ref<string | null>(null)
const defaultValueCents = ref<number | null>(null)
const clinics = ref<{ id: string; name: string }[]>([])

type MetaAnswer = { connected: false } | { connected: true; rows: AdSetSpend[] } | { connected: true; rows: null; problem: string }

function chunk<T>(list: T[], size = 200): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size))
}

type LeadRow = {
  id: string
  created_at: string
  full_name: string
  stage: string
  furthest_stage: string | null
  source: string | null
  clinic_id: string | null
  owner_team_member_id: string | null
  ai_state: string | null
  estimated_value_cents: number | null
}

async function loadLeads(period: DateRange): Promise<LeadsReportLead[]> {
  const { from, to } = rangeBounds(period)
  const [rows, progress] = await Promise.all([
    fetchAllRows<LeadRow>((f, tt) =>
      supabase
        .from('leads')
        .select('id, created_at, full_name, stage, furthest_stage, source, clinic_id, owner_team_member_id, ai_state, estimated_value_cents')
        .is('deleted_at', null)
        .gte('created_at', from.toISOString())
        .lte('created_at', to.toISOString())
        .order('id')
        .range(f, tt),
    ),
    fetchAllRows((f, tt) =>
      supabase
        .rpc('growth_lead_report', { p_account_id: store.accountId!, p_since: from.toISOString(), p_until: to.toISOString() })
        .order('lead_id')
        .range(f, tt),
    ),
  ])
  const attribution = (
    await Promise.all(
      chunk(rows.map((r) => r.id)).map(async (ids) => {
        const { data, error } = await supabase.from('lead_attribution').select('lead_id, campaign, audience').in('lead_id', ids)
        if (error) throw error
        return data ?? []
      }),
    )
  ).flat()
  const progressById = new Map(progress.map((p) => [p.lead_id, p]))
  const attributionById = new Map(attribution.map((a) => [a.lead_id, a]))
  return rows.map((l) => {
    const p = progressById.get(l.id)
    const a = attributionById.get(l.id)
    return {
      id: l.id,
      at: Date.parse(l.created_at),
      name: l.full_name,
      stage: l.stage,
      furthestStage: l.furthest_stage,
      source: l.source,
      clinicId: l.clinic_id,
      ownerId: l.owner_team_member_id,
      aiHandled: !!l.ai_state && l.ai_state !== 'none',
      estimatedValueCents: l.estimated_value_cents,
      campaign: a?.campaign?.trim() || null,
      adSet: a?.audience?.trim() || null,
      reached: leadReach(l.furthest_stage, p),
      appointmentDue: !!p?.appointment_due,
      firstContactAt: p?.first_contact_at ? Date.parse(p.first_contact_at) : null,
      firstAppointmentAt: p?.first_appointment_at ? Date.parse(p.first_appointment_at) : null,
      firstAppointmentAttended: p?.first_appointment_attended ?? null,
    }
  })
}

// Spend is counted by whole months (utils/leadsReport.ts), so Meta is read
// for the same months: its ad sets then add up to the monthly figure.
async function loadMeta(period: DateRange): Promise<{ rows: AdSetSpend[] | null; problem: string | null }> {
  const months = monthsCovered(period.from, period.to)
  try {
    const answer = await useStaffFetch<MetaAnswer>('/api/reports/leads-ad-spend', { query: { from: months.fromDay, to: months.toDay } })
    if (!answer.connected) return { rows: null, problem: null }
    return answer.rows ? { rows: answer.rows, problem: null } : { rows: null, problem: answer.problem }
  } catch {
    // The report is still right without it: Meta's monthly figure stands in.
    return { rows: null, problem: 'unreadable' }
  }
}

const before = computed<DateRange>(() => {
  const p = previousPeriod(range.value.from, range.value.to)
  return { from: p.fromDay, to: p.toDay }
})

let run = 0
async function load() {
  if (!store.accountId || !hasGrowth.value) {
    if (resolved.value) loading.value = false
    return
  }
  const mine = ++run
  loading.value = true
  failed.value = false
  try {
    const [now, then, spend, account, metaA, metaB] = await Promise.all([
      loadLeads(range.value),
      compare.value === 'previous' ? loadLeads(before.value) : Promise.resolve([]),
      supabase.from('channel_spend').select('channel, amount_cents, period_month'),
      supabase.from('accounts').select('lead_default_value_cents').eq('id', store.accountId).maybeSingle(),
      loadMeta(range.value),
      compare.value === 'previous' ? loadMeta(before.value) : Promise.resolve({ rows: null, problem: null }),
      teamDirectory.ensureLoaded().catch(() => {}),
      clinics.value.length
        ? Promise.resolve()
        : supabase
            .from('clinics')
            .select('id, name')
            .order('name')
            .then(({ data }) => {
              clinics.value = data ?? []
            }),
    ])
    if (spend.error) throw spend.error
    if (mine !== run) return
    current.value = now
    previous.value = then
    monthlySpend.value = (spend.data ?? []) as SpendRow[]
    defaultValueCents.value = (account.data as { lead_default_value_cents: number | null } | null)?.lead_default_value_cents ?? null
    metaNow.value = metaA.rows
    metaBefore.value = metaB.rows
    metaProblem.value = metaA.problem
  } catch (e) {
    console.error('[leads report]', e)
    if (mine === run) failed.value = true
  } finally {
    if (mine === run) loading.value = false
  }
}
// hasGrowth and the account resolve after mount, so they are watched too.
onMounted(load)
watch([range, compare, () => store.accountId, () => hasGrowth.value], load, { deep: true })

const report = computed(() =>
  leadsReport({
    leads: current.value,
    monthlySpend: monthlySpend.value,
    metaSpend: metaNow.value,
    fromDay: range.value.from,
    toDay: range.value.to,
    defaultValueCents: defaultValueCents.value,
    filters,
    now: Date.now(),
  }),
)
const before_ = computed(() =>
  compare.value === 'previous'
    ? leadsReport({
        leads: previous.value,
        monthlySpend: monthlySpend.value,
        metaSpend: metaBefore.value,
        fromDay: before.value.from,
        toDay: before.value.to,
        defaultValueCents: defaultValueCents.value,
        filters,
        now: Date.now(),
      }).totals
    : null,
)

// ---- Words -----------------------------------------------------------------

const eur = (cents: number | null) => (cents === null ? '—' : formatMoney(cents))
const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)} %` : '—')
const times = (x: number | null) => (x === null ? '—' : `${x.toLocaleString(t('en-GB', 'es-ES'), { maximumFractionDigits: 1 })}×`)
const dayLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short' })
const monthLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { month: 'long', year: 'numeric' })
const dateTime = (ms: number) => new Date(ms).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' })

function waited(from: number, to: number): string {
  const minutes = Math.max(0, Math.round((to - from) / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} h ${minutes % 60} min`
  const days = Math.floor(hours / 24)
  return t(`${days} days`, `${days} días`)
}

const STAGE: Record<string, { en: string; es: string; tone: 'neutral' | 'info' | 'brand' | 'success' | 'danger' }> = {
  new: { en: 'New', es: 'Nuevo', tone: 'neutral' },
  contacted: { en: 'Contacted', es: 'Contactado', tone: 'info' },
  qualified: { en: 'Qualified', es: 'Cualificado', tone: 'brand' },
  booked: { en: 'Booked', es: 'Reservado', tone: 'brand' },
  showed: { en: 'Showed', es: 'Asistió', tone: 'success' },
  converted: { en: 'Converted', es: 'Convertido', tone: 'success' },
  lost: { en: 'Lost', es: 'Perdido', tone: 'danger' },
}
const stageOf = (l: LeadsReportLead) => STAGE[l.stage] ?? STAGE.new!
const FUNNEL_LABEL: Record<LeadFunnelStage, [string, string]> = {
  new: ['New lead', 'Nuevo'],
  contacted: ['Contacted', 'Contactado'],
  qualified: ['Qualified', 'Cualificado'],
  booked: ['Booked', 'Reservado'],
  showed: ['Showed', 'Asistió'],
  converted: ['Converted', 'Convertido'],
}

const memberName = (id: string) => teamDirectory.all.value.find((m) => m.id === id)?.full_name ?? t('Former member', 'Antiguo miembro')
function ownerOf(l: LeadsReportLead) {
  if (l.ownerId) return memberName(l.ownerId)
  return l.aiHandled ? t('AI receptionist', 'Recepcionista IA') : t('Unassigned', 'Sin asignar')
}
const clinicName = (id: string | null) => (id ? (clinics.value.find((c) => c.id === id)?.name ?? '—') : t('No clinic', 'Sin clínica'))

function firstContact(l: LeadsReportLead): { text: string; late: boolean } {
  if (l.firstContactAt !== null) return { text: waited(l.at, l.firstContactAt), late: false }
  if (l.stage === 'lost' || l.furthestStage === 'converted') return { text: '—', late: false }
  return { text: t(`Not contacted · ${waited(l.at, Date.now())}`, `Sin contactar · ${waited(l.at, Date.now())}`), late: true }
}
function appointment(l: LeadsReportLead): string {
  if (l.firstAppointmentAt === null) return '—'
  return l.firstAppointmentAttended ? t(`${dateTime(l.firstAppointmentAt)} · came`, `${dateTime(l.firstAppointmentAt)} · vino`) : dateTime(l.firstAppointmentAt)
}

// ---- Figures ---------------------------------------------------------------

type Tile = { key: string; label: string; value: string; sub: string; change: number | null; lowerIsBetter?: boolean; was: string | null }
const tiles = computed<Tile[]>(() => {
  const r = report.value.totals
  const b = before_.value
  const withheld = report.value.spendWithheld
  const money = (s: string) => (withheld ? t('Not split by clinic, person or stage: ad spend is the whole account’s', 'No se reparte por clínica, persona ni etapa: la inversión es de toda la cuenta') : s)
  const was = (v: string) => (b ? t(`was ${v}`, `antes ${v}`) : null)
  return [
    { key: 'leads', label: t('New leads', 'Leads nuevos'), value: String(r.leads), sub: t('came in during the period', 'entraron en el periodo'), change: b ? changePct(r.leads, b.leads) : null, was: b ? was(String(b.leads)) : null },
    {
      key: 'spend',
      label: t('Ad spend', 'Inversión'),
      value: eur(r.spendCents),
      sub: money(spendNote.value),
      change: b ? changePct(r.spendCents, b.spendCents) : null,
      was: b && b.spendCents !== null ? was(eur(b.spendCents)) : null,
    },
    {
      key: 'cpl',
      label: t('Cost per lead', 'Coste por lead'),
      value: eur(r.costPerLeadCents),
      sub: money(t(`spend ÷ ${r.paidLeads} leads from paid channels`, `inversión ÷ ${r.paidLeads} leads de canales de pago`)),
      change: b ? changePct(r.costPerLeadCents, b.costPerLeadCents) : null,
      lowerIsBetter: true,
      was: b && b.costPerLeadCents !== null ? was(eur(b.costPerLeadCents)) : null,
    },
    {
      key: 'patients',
      label: t('New patients', 'Pacientes nuevos'),
      value: String(r.converted),
      sub: t(`${pct(r.converted, r.leads)} of the leads`, `${pct(r.converted, r.leads)} de los leads`),
      change: b ? changePct(r.converted, b.converted) : null,
      was: b ? was(String(b.converted)) : null,
    },
    {
      key: 'cpp',
      label: t('Cost per new patient', 'Coste por paciente nuevo'),
      value: eur(r.costPerNewPatientCents),
      sub: money(t(`spend ÷ ${r.paidConverted} patients from paid channels`, `inversión ÷ ${r.paidConverted} pacientes de canales de pago`)),
      change: b ? changePct(r.costPerNewPatientCents, b.costPerNewPatientCents) : null,
      lowerIsBetter: true,
      was: b && b.costPerNewPatientCents !== null ? was(eur(b.costPerNewPatientCents)) : null,
    },
    {
      key: 'roas',
      label: t('ROAS', 'ROAS'),
      value: times(r.roas),
      sub: money(t(`${eur(r.paidRevenueCents)} estimated from paid channels`, `${eur(r.paidRevenueCents)} estimados de canales de pago`)),
      change: null,
      was: b && b.roas !== null ? was(times(b.roas)) : null,
    },
  ]
})
function changeText(tile: Tile) {
  if (tile.change === null) return tile.was ?? ''
  const arrow = tile.change > 0 ? '↑' : tile.change < 0 ? '↓' : '='
  return `${arrow} ${Math.abs(tile.change)} %${tile.was ? ` · ${tile.was}` : ''}`
}
function changeClass(tile: Tile) {
  if (tile.change === null || tile.change === 0 || tile.key === 'spend') return 'text-ink-muted2'
  const better = tile.lowerIsBetter ? tile.change < 0 : tile.change > 0
  return better ? 'text-success-text' : 'text-danger-text'
}

const spendNote = computed(() => {
  const parts: string[] = []
  for (const c of report.value.channels) {
    if (c.spendCents === null) continue
    parts.push(c.spendFrom === 'meta' ? t(`${c.channel} ${eur(c.spendCents)} read from Meta`, `${c.channel} ${eur(c.spendCents)} leído de Meta`) : t(`${c.channel} ${eur(c.spendCents)} entered in Growth`, `${c.channel} ${eur(c.spendCents)} apuntado en Growth`))
  }
  return parts.join(' · ') || t('None recorded for the period', 'Ninguna registrada en el periodo')
})

const funnelTop = computed(() => report.value.funnel[0]?.count ?? 0)

const chartData = computed(() => ({
  labels: report.value.buckets.map((b) => (report.value.bucketBy === 'month' ? monthLabel(b.from) : b.from === b.to ? dayLabel(b.from) : `${dayLabel(b.from)} – ${dayLabel(b.to)}`)),
  datasets: [
    { label: t('Leads', 'Leads'), data: report.value.buckets.map((b) => b.leads), backgroundColor: chartColor('ink-900') },
    { label: t('Booked', 'Reservaron'), data: report.value.buckets.map((b) => b.booked), backgroundColor: chartColor('warning-text') },
  ],
}))
const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
  plugins: { legend: { position: 'bottom' as const } },
}

// ---- Filters and list ------------------------------------------------------

const ownerOptions = computed(() => {
  const ids = new Set(current.value.map((l) => l.ownerId).filter((id): id is string => !!id))
  return [...ids].map((id) => ({ id, name: memberName(id) })).sort((a, b) => a.name.localeCompare(b.name, 'es'))
})

const LIST_FILTERS: { key: LeadListFilter; en: string; es: string }[] = [
  { key: 'uncontacted', en: 'Not contacted', es: 'Sin contactar' },
  { key: 'no_appointment', en: 'Contacted, no visit', es: 'Contactados sin cita' },
  { key: 'booked', en: 'With a visit', es: 'Con cita' },
  { key: 'patient', en: 'Patients', es: 'Pacientes' },
  { key: 'lost', en: 'Lost', es: 'Perdidos' },
]
const countIn = (key: LeadListFilter) => report.value.rows.filter((l) => leadInList(l, key)).length
const listed = computed(() => report.value.rows.filter((l) => !listFilter.value || leadInList(l, listFilter.value)))
const LIST_LIMIT = 50
const shownRows = computed(() => (showAll.value ? listed.value : listed.value.slice(0, LIST_LIMIT)))
watch([listFilter, () => ({ ...filters }), range], () => (showAll.value = false), { deep: true })

const metaWarning = computed(() => {
  const p = metaProblem.value
  if (!p) return null
  if (p.startsWith('currency:')) return t(`The Meta ad account bills in ${p.slice(9)}, so its spend is the monthly figure from Growth.`, `La cuenta publicitaria de Meta factura en ${p.slice(9)}, así que su inversión es la cifra mensual de Growth.`)
  return t('Meta could not be read just now, so Meta’s spend is the monthly figure from Growth. Check the connection in Settings › Leads.', 'Ahora mismo no se ha podido leer Meta, así que su inversión es la cifra mensual de Growth. Revisa la conexión en Ajustes › Leads.')
})

const pdfExtra = computed(() => {
  const out: string[] = []
  if (filters.channel) out.push(t(`Channel: ${filters.channel}`, `Canal: ${filters.channel}`))
  if (filters.campaign) out.push(t(`Campaign: ${filters.campaign}`, `Campaña: ${filters.campaign}`))
  if (filters.stage && STAGE[filters.stage]) {
    const s = STAGE[filters.stage]!
    out.push(t(`Stage: ${t(s.en, s.es)}`, `Etapa: ${t(s.en, s.es)}`))
  }
  if (filters.ownerId) {
    const who = filters.ownerId === 'ai' ? t('AI receptionist', 'Recepcionista IA') : filters.ownerId === 'none' ? t('Unassigned', 'Sin asignar') : memberName(filters.ownerId)
    out.push(t(`Owner: ${who}`, `Responsable: ${who}`))
  }
  return out
})

function downloadCsv() {
  const rows = listed.value.map((l) => ({
    [t('Came in', 'Entró')]: new Date(l.at).toLocaleString(regionalLocale(t('en-GB', 'es-ES'))),
    [t('Lead', 'Lead')]: l.name,
    [t('Channel', 'Canal')]: leadChannel(l.source),
    [t('Source', 'Origen')]: l.source ?? '',
    [t('Campaign', 'Campaña')]: l.campaign ?? '',
    [t('Ad set', 'Conjunto')]: l.adSet ?? '',
    [t('Stage', 'Etapa')]: t(stageOf(l).en, stageOf(l).es),
    [t('Became a patient', 'Se convirtió')]: l.furthestStage === 'converted' ? t('Yes', 'Sí') : t('No', 'No'),
    [t('Minutes to first contact', 'Minutos hasta el primer contacto')]: l.firstContactAt === null ? '' : Math.max(0, Math.round((l.firstContactAt - l.at) / 60_000)),
    [t('First visit', 'Primera cita')]: l.firstAppointmentAt === null ? '' : new Date(l.firstAppointmentAt).toLocaleString(regionalLocale(t('en-GB', 'es-ES'))),
    [t('Came to it', 'Vino')]: l.firstAppointmentAt === null ? '' : l.firstAppointmentAttended ? t('Yes', 'Sí') : t('No', 'No'),
    [t('Owner', 'Responsable')]: ownerOf(l),
    [t('Clinic', 'Clínica')]: clinicName(l.clinicId),
    [t('Estimated value', 'Valor estimado')]: l.estimatedValueCents === null ? '' : (l.estimatedValueCents / 100).toFixed(2).replace('.', ','),
  }))
  const csv = Papa.unparse(rows, { delimiter: ';' })
  // The BOM tells Excel it is UTF-8, so the accents survive.
  const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `leads-${range.value.from}-${range.value.to}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
  logAccess('export', null, { export: 'leads', rows: rows.length })
}

const pdfRoot = ref<HTMLElement | null>(null)
const th = 'px-3 py-2 text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted2 whitespace-nowrap'
const thr = 'px-3 py-2 text-right text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted2 whitespace-nowrap'
const td = 'px-3 py-2 text-[13px] text-ink-800 whitespace-nowrap'
const tdr = 'px-3 py-2 text-right tabular-nums text-[13px] text-ink-800 whitespace-nowrap'
// A filter as text and ▾, grey only when it is narrowing the report.
const dropdown = (on: boolean) => ['h-8 cursor-pointer rounded-ctl border-0 px-2 text-[13px] text-ink-700 outline-none hover:bg-surface-subtle focus-visible:shadow-focus touch:h-11', on ? 'bg-chip-bg2 text-ink-900' : 'bg-transparent']
const chipClass = (on: boolean) => (on ? 'border-brand bg-brand-tint text-brand-text' : 'border-line-control bg-surface text-ink-500')
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Leads', 'Leads')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <UiBtn v-if="hasGrowth" variant="secondary" size="sm" :disabled="loading || !listed.length || exportsBlocked" data-pdf-skip data-cy="leads-report-csv" @click="downloadCsv">{{ t('Download CSV', 'Descargar CSV') }}</UiBtn>
        <ExportTrialTip v-if="hasGrowth" data-pdf-skip />
        <ReportsPdfButton v-if="hasGrowth" :target="pdfRoot" :title="t('Leads', 'Leads')" :range="range" :practitioner-id="null" :clinic-id="filters.clinicId || null" :extra="pdfExtra" />
      </div>
    </UiPageHeader>

    <div ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8" data-cy="leads-report" :data-ready="loading || !resolved ? undefined : 'true'">
      <div v-if="resolved && !hasGrowth" class="py-2" data-cy="leads-report-locked">
        <p class="text-[15px] font-semibold text-ink-900">{{ t('Part of Growth', 'Forma parte de Crecimiento') }}</p>
        <p class="mt-1 text-[13px] text-ink-muted2">{{ t('The leads report reads the lead pipeline and ad spend, which come with Growth.', 'El informe de leads lee los leads y la inversión en anuncios, que vienen con Crecimiento.') }}</p>
        <NuxtLink to="/growth" class="mt-3 inline-block text-[13px] font-normal text-brand-text hover:underline">{{ t('See Growth', 'Ver Crecimiento') }}</NuxtLink>
      </div>

      <template v-else>
        <div class="flex flex-wrap items-center gap-2" data-pdf-skip>
          <UiDateRangeSelect v-model="range" />
          <select v-model="filters.channel" :aria-label="t('Channel', 'Canal')" :class="dropdown(!!filters.channel)" data-cy="leads-report-channel">
            <option value="">{{ t('All channels', 'Todos los canales') }}</option>
            <option v-for="c in report.options.channels" :key="c" :value="c">{{ c }}</option>
          </select>
          <!-- The rest under the funnel: one period, one dropdown in sight. -->
          <ReportsMoreFilters :active="compare !== 'previous' || !!filters.clinicId || !!filters.campaign || !!filters.stage || !!filters.ownerId" :hint="t('comparison, clinic, campaign, stage, owner', 'comparación, clínica, campaña, etapa, responsable')">
            <select v-model="compare" :aria-label="t('Compare with', 'Comparar con')" :class="dropdown(compare !== 'previous')" data-cy="leads-report-compare">
              <option value="previous">{{ t('Compare with the period before', 'Comparar con el periodo anterior') }}</option>
              <option value="none">{{ t('No comparison', 'Sin comparar') }}</option>
            </select>
            <select v-if="clinics.length > 1" v-model="filters.clinicId" :aria-label="t('Clinic', 'Clínica')" :class="dropdown(!!filters.clinicId)" data-cy="leads-report-clinic">
              <option value="">{{ t('All clinics', 'Todas las clínicas') }}</option>
              <option v-for="c in clinics" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <select v-if="report.options.campaigns.length" v-model="filters.campaign" :aria-label="t('Campaign', 'Campaña')" :class="dropdown(!!filters.campaign)" data-cy="leads-report-campaign">
              <option value="">{{ t('All campaigns', 'Todas las campañas') }}</option>
              <option v-for="c in report.options.campaigns" :key="c" :value="c">{{ c }}</option>
            </select>
            <select v-model="filters.stage" :aria-label="t('Stage', 'Etapa')" :class="dropdown(!!filters.stage)" data-cy="leads-report-stage">
              <option value="">{{ t('All stages', 'Todas las etapas') }}</option>
              <option v-for="(s, key) in STAGE" :key="key" :value="key">{{ t(s.en, s.es) }}</option>
            </select>
            <select v-model="filters.ownerId" :aria-label="t('Owner', 'Responsable')" :class="dropdown(!!filters.ownerId)" data-cy="leads-report-owner">
              <option value="">{{ t('Everyone', 'Todos los responsables') }}</option>
              <option value="ai">{{ t('AI receptionist', 'Recepcionista IA') }}</option>
              <option value="none">{{ t('Unassigned', 'Sin asignar') }}</option>
              <option v-for="o in ownerOptions" :key="o.id" :value="o.id">{{ o.name }}</option>
            </select>
          </ReportsMoreFilters>
          <span class="text-[12.5px] text-ink-muted">{{ t('Leads that came in during the period; what became of them, up to today.', 'Leads que entraron en el periodo; lo que les pasó después, hasta hoy.') }}</span>
        </div>

        <p v-if="failed" class="mt-4 rounded-card border border-danger-border bg-danger-bg px-4 py-3 text-[13.5px] text-danger-text" data-cy="leads-report-failed">
          {{ t('The report could not be loaded.', 'No se ha podido cargar el informe.') }}
          <button type="button" class="ml-2 font-normal underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
        </p>
        <p v-if="metaWarning" class="mt-3 text-[13px] text-ink-700" data-cy="leads-report-meta-warning">{{ metaWarning }}</p>

        <div class="mt-4 grid grid-cols-2 gap-y-5 border-b border-line-divider pb-6 lg:grid-cols-3 xl:grid-cols-6">
          <ReportsStat v-for="tile in tiles" :key="tile.key" :label="tile.label" :loading="loading">
            <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" :data-cy="`leads-report-${tile.key}`">{{ tile.value }}</p>
            <p class="text-[12px] text-ink-faint2">{{ tile.sub }}</p>
            <p v-if="compare === 'previous'" class="mt-0.5 text-[12px] font-medium" :class="changeClass(tile)">{{ changeText(tile) }}</p>
          </ReportsStat>
        </div>

        <div class="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
          <ReportsModule :title="t('Funnel', 'Embudo')" :description="t('How far the period’s leads got. Counted as on Growth: messaged counts as contacted; booked and showed need a visit.', 'Hasta dónde llegaron los leads del periodo. Se cuenta igual que en Growth: si se les escribió, cuentan como contactados; reservado y asistió requieren una cita.')" :loading="loading" skeleton="list" :rows="6">
            <div class="mt-3 flex flex-col gap-2.5" data-cy="leads-report-funnel">
              <div v-for="f in report.funnel" :key="f.stage" class="grid grid-cols-[110px_minmax(0,1fr)_90px] items-center gap-3">
                <span class="text-[13px] text-ink-800">{{ t(...FUNNEL_LABEL[f.stage]) }}</span>
                <div class="h-[22px] overflow-hidden rounded-ctlSm bg-surface-subtle2">
                  <div class="h-full rounded-ctlSm bg-brand" :style="{ width: funnelTop ? `${(f.count / funnelTop) * 100}%` : '0%' }" />
                </div>
                <span class="text-right tabular-nums text-[13px] text-ink-800">{{ f.count }} <span class="text-ink-muted">{{ pct(f.count, funnelTop) }}</span></span>
              </div>
            </div>
            <p class="mt-3 text-[12.5px] text-ink-muted2">
              {{ t('Lost:', 'Perdidos:') }} <strong class="font-semibold text-danger-text">{{ report.lost }}</strong>
              · {{ t('not contacted yet:', 'sin contactar todavía:') }} <strong class="font-semibold text-warning-text">{{ report.uncontacted }}</strong>
              <template v-if="report.oldestUncontactedAt !== null">{{ t(` (the oldest, ${waited(report.oldestUncontactedAt, Date.now())} ago)`, ` (el más antiguo, hace ${waited(report.oldestUncontactedAt, Date.now())})`) }}</template>
            </p>
          </ReportsModule>

          <ReportsModule :title="report.bucketBy === 'month' ? t('By month', 'Por mes') : t('By week', 'Por semana')" :description="t('Leads that came in, and how many of them booked', 'Leads que entraron y cuántos de ellos reservaron')" :loading="loading">
            <div class="mt-3 h-64"><Bar :data="chartData" :options="chartOptions" /></div>
          </ReportsModule>
        </div>

        <ReportsModule class="mt-4" :title="t('By channel', 'Por canal')" :description="withCurrencySymbol(t('What each channel cost and brought. With no spend, the cost is blank, not 0 €.', 'Inversión y resultado de cada canal. Sin inversión, el coste queda en blanco, no en 0 €.'))" :loading="loading" skeleton="list" :rows="4">
          <p v-if="!report.channels.length" class="mt-2 text-[13px] text-ink-muted">{{ t('No leads in this period.', 'No hay leads en este periodo.') }}</p>
          <div v-else class="mt-2 overflow-x-auto">
            <table class="w-full min-w-[1080px]" data-cy="leads-report-channels">
              <thead class="border-b border-line bg-surface-subtle">
                <tr>
                  <th :class="th">{{ t('Channel', 'Canal') }}</th>
                  <th :class="thr">{{ t('Spend', 'Inversión') }}</th>
                  <th :class="thr">{{ t('Leads', 'Leads') }}</th>
                  <th :class="thr">{{ t('Cost per lead', 'Coste por lead') }}</th>
                  <th :class="thr">{{ t('Contacted', 'Contactados') }}</th>
                  <th :class="thr">{{ t('Booked', 'Reservaron') }}</th>
                  <th :class="thr">{{ t('Showed', 'Asistieron') }}</th>
                  <th :class="thr">{{ t('New patients', 'Pacientes nuevos') }}</th>
                  <th :class="thr">{{ t('Cost per patient', 'Coste por paciente') }}</th>
                  <th :class="thr">{{ t('Revenue attributed', 'Ingresos atribuidos') }}</th>
                  <th :class="thr">{{ t('ROAS', 'ROAS') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-line-divider">
                <tr v-for="c in report.channels" :key="c.channel" data-cy="leads-report-channel-row">
                  <td :class="td">
                    <span class="font-medium text-ink-900">{{ c.channel }}</span>
                    <span v-if="c.spendFrom" class="ml-1.5 text-[12px] text-ink-muted">{{ c.spendFrom === 'meta' ? t('read from Meta', 'leído de Meta') : t('entered in Growth', 'apuntado en Growth') }}</span>
                  </td>
                  <td :class="tdr">{{ eur(c.spendCents) }}</td>
                  <td :class="tdr">{{ c.leads }}</td>
                  <td :class="tdr">{{ eur(c.costPerLeadCents) }}</td>
                  <td :class="tdr">{{ c.contacted }} <span class="text-ink-muted">· {{ pct(c.contacted, c.leads) }}</span></td>
                  <td :class="tdr">{{ c.booked }}</td>
                  <td :class="tdr">{{ c.showed }} <span v-if="c.showRate !== null" class="text-ink-muted">· {{ c.showRate }} %</span></td>
                  <td :class="tdr">{{ c.converted }} <span class="text-ink-muted">· {{ pct(c.converted, c.leads) }}</span></td>
                  <td :class="tdr">{{ eur(c.costPerNewPatientCents) }}</td>
                  <td :class="tdr">{{ eur(c.revenueCents) }}</td>
                  <td :class="tdr">{{ times(c.roas) }}</td>
                </tr>
                <tr class="border-t border-line bg-surface-subtle font-semibold">
                  <td :class="td">{{ t('Total', 'Total') }}</td>
                  <td :class="tdr">{{ eur(report.totals.spendCents) }}</td>
                  <td :class="tdr">{{ report.totals.leads }}</td>
                  <td :class="tdr">{{ eur(report.totals.costPerLeadCents) }}</td>
                  <td :class="tdr">{{ report.totals.contacted }} <span class="font-normal text-ink-muted">· {{ pct(report.totals.contacted, report.totals.leads) }}</span></td>
                  <td :class="tdr">{{ report.totals.booked }} <span class="font-normal text-ink-muted">· {{ pct(report.totals.booked, report.totals.leads) }}</span></td>
                  <td :class="tdr">{{ report.totals.showed }} <span v-if="report.totals.showRate !== null" class="font-normal text-ink-muted">· {{ report.totals.showRate }} %</span></td>
                  <td :class="tdr">{{ report.totals.converted }} <span class="font-normal text-ink-muted">· {{ pct(report.totals.converted, report.totals.leads) }}</span></td>
                  <td :class="tdr">{{ eur(report.totals.costPerNewPatientCents) }}</td>
                  <td :class="tdr">{{ eur(report.totals.revenueCents) }}</td>
                  <td :class="tdr">{{ times(report.totals.roas) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </ReportsModule>

        <ReportsModule class="mt-4" :title="t('By campaign', 'Por campaña')" :description="t('The campaign and ad set each lead came in with. Spend per campaign is read from Meta; Google shows results, not spend.', 'Campaña y conjunto de anuncios con los que entró cada lead. La inversión por campaña se lee de Meta; en Google se ve el resultado, no el gasto.')" :loading="loading" skeleton="list" :rows="5">
          <p v-if="!report.campaigns.length" class="mt-2 text-[13px] text-ink-muted" data-cy="leads-report-no-campaigns">{{ t('No lead in this period came in with a campaign.', 'Ningún lead de este periodo entró con una campaña.') }}</p>
          <div v-else class="mt-2 overflow-x-auto">
            <table class="w-full min-w-[900px]" data-cy="leads-report-campaigns">
              <thead class="border-b border-line bg-surface-subtle">
                <tr>
                  <th :class="th">{{ t('Campaign · ad set', 'Campaña · conjunto') }}</th>
                  <th :class="th">{{ t('Channel', 'Canal') }}</th>
                  <th :class="thr">{{ t('Spend', 'Inversión') }}</th>
                  <th :class="thr">{{ t('Leads', 'Leads') }}</th>
                  <th :class="thr">{{ t('Cost per lead', 'Coste por lead') }}</th>
                  <th :class="thr">{{ t('Booked', 'Reservaron') }}</th>
                  <th :class="thr">{{ t('New patients', 'Pacientes nuevos') }}</th>
                  <th :class="thr">{{ t('Cost per patient', 'Coste por paciente') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-line-divider">
                <tr v-for="c in report.campaigns" :key="`${c.channel}:${c.campaign}:${c.adSet}`" data-cy="leads-report-campaign-row">
                  <td :class="td">
                    <span class="font-medium text-ink-900">{{ c.campaign }}</span><span v-if="c.adSet" class="text-ink-muted"> · {{ c.adSet }}</span>
                  </td>
                  <td :class="td" class="text-ink-muted">{{ c.channel }}</td>
                  <td :class="tdr">{{ eur(c.spendCents) }}</td>
                  <td :class="tdr">{{ c.leads }}</td>
                  <td :class="tdr">{{ eur(c.costPerLeadCents) }}</td>
                  <td :class="tdr">{{ c.booked }}</td>
                  <td :class="tdr">{{ c.converted }}</td>
                  <td :class="tdr">{{ eur(c.costPerNewPatientCents) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="report.withoutCampaign" class="mt-2 text-[12.5px] text-ink-muted">{{ t(`${report.withoutCampaign} leads came in without a campaign (web, direct, or an ad that did not say).`, `${report.withoutCampaign} leads entraron sin campaña (web, directos, o un anuncio que no la indicaba).`) }}</p>
        </ReportsModule>

        <ReportsModule class="mt-4" :title="t('Leads', 'Leads')" :description="t('One per row. Opens the lead in Growth › Leads.', 'Uno por fila. Al pulsar se abre su ficha en Growth › Leads.')" :loading="loading" skeleton="list" :rows="8">
          <div class="mt-2 flex flex-wrap gap-1.5" role="group" :aria-label="t('Status', 'Estado')" data-pdf-skip>
            <button type="button" class="h-8 rounded-ctl border px-3 text-[12.5px] font-normal touch:h-11" :class="chipClass(!listFilter)" :aria-pressed="!listFilter" @click="listFilter = ''">
              {{ t(`All · ${report.rows.length}`, `Todos · ${report.rows.length}`) }}
            </button>
            <button
              v-for="f in LIST_FILTERS"
              :key="f.key"
              type="button"
              class="h-8 rounded-ctl border px-3 text-[12.5px] font-normal touch:h-11"
              :class="chipClass(listFilter === f.key)"
              :aria-pressed="listFilter === f.key"
              :data-cy="`leads-report-filter-${f.key}`"
              @click="listFilter = f.key"
            >
              {{ t(f.en, f.es) }} · {{ countIn(f.key) }}
            </button>
          </div>
          <p v-if="!listed.length" class="mt-3 text-[13px] text-ink-muted">{{ t('Nobody here.', 'Nadie aquí.') }}</p>
          <div v-else class="mt-2 overflow-x-auto">
            <table class="w-full min-w-[1000px]" data-cy="leads-report-list">
              <thead class="border-b border-line bg-surface-subtle">
                <tr>
                  <th :class="th">{{ t('Came in', 'Entró') }}</th>
                  <th :class="th">{{ t('Lead', 'Lead') }}</th>
                  <th :class="th">{{ t('Channel', 'Canal') }}</th>
                  <th :class="th">{{ t('Campaign', 'Campaña') }}</th>
                  <th :class="th">{{ t('Stage', 'Etapa') }}</th>
                  <th :class="th">{{ t('First contact', 'Primer contacto') }}</th>
                  <th :class="th">{{ t('Visit', 'Cita') }}</th>
                  <th :class="th">{{ t('Owner', 'Responsable') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-line-divider">
                <tr v-for="l in shownRows" :key="l.id" data-cy="leads-report-row">
                  <td :class="td" class="text-ink-muted">{{ dayLabel(localDayOf(l.at)) }}</td>
                  <td :class="td"><NuxtLink :to="`/growth/leads?lead=${l.id}`" class="font-normal text-ink-900 hover:text-brand-text"><span class="pii">{{ l.name }}</span></NuxtLink></td>
                  <td :class="td">{{ leadChannel(l.source) }}</td>
                  <td :class="td" class="text-ink-muted">{{ l.campaign ? (l.adSet ? `${l.campaign} · ${l.adSet}` : l.campaign) : '—' }}</td>
                  <td :class="td"><UiPill :tone="stageOf(l).tone">{{ t(stageOf(l).en, stageOf(l).es) }}</UiPill></td>
                  <td :class="td" :data-late="firstContact(l).late || undefined"><span :class="firstContact(l).late ? 'text-warning-text' : ''">{{ firstContact(l).text }}</span></td>
                  <td :class="td">{{ appointment(l) }}</td>
                  <td :class="td" class="text-ink-muted">{{ ownerOf(l) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="listed.length > LIST_LIMIT" class="mt-2 text-[12.5px] text-ink-muted" data-pdf-skip>
            {{ showAll ? t(`Showing all ${listed.length}`, `Mostrando los ${listed.length}`) : t(`Showing ${LIST_LIMIT} of ${listed.length}`, `Mostrando ${LIST_LIMIT} de ${listed.length}`) }}
            <button v-if="!showAll" type="button" class="ml-1 font-normal text-brand-text hover:underline" data-cy="leads-report-show-all" @click="showAll = true">{{ t('Show all', 'Ver todos') }}</button>
          </p>
        </ReportsModule>
      </template>
    </div>
  </div>
</template>
