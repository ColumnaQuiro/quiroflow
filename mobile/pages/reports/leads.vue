<script setup lang="ts">
// Leads, on the phone: the web's pages/reports/leads.vue, from the same rows
// (composables/leadsReportData.ts), the same arithmetic
// (utils/leadsReport.ts) and the same Meta spend route. Tables are lists: a
// channel or campaign with its result under it. Left out: the comparison with
// the period before, the weekly chart, and the CSV and PDF.
import { loadLeadsReportLeads } from '../../../composables/leadsReportData'
import { computePresetRange, type DateRange } from '../../../composables/useDateRangePresets'
import { readChannelSpend } from '../../../composables/useReportData'
import type { LeadFunnelStage } from '../../../utils/leadReach'
import { leadInList, leadsReport, monthsCovered, NO_FILTERS, type AdSetSpend, type LeadListFilter, type LeadsReportLead } from '../../../utils/leadsReport'
import { formatMoney } from '../../../utils/money'
import { leadChannel, type SpendRow } from '../../../utils/reportMetrics'

definePageMeta({ layout: 'practitioner' })

type MetaAnswer = { connected: false } | { connected: true; rows: AdSetSpend[] | null; problem?: string }

const PATH = '/reports/leads'
const supabase = useSupabaseClient()
const t = useT()
const { canOpen, context } = useReportAccess()
const { clinics } = usePractitionerContext()
const { shown } = usePrivacyMode()
const range = ref<DateRange>(computePresetRange({ lastMonth: true }))
const channel = ref('')
const clinicId = ref('')
const listFilter = ref<LeadListFilter | ''>('')
const leads = ref<LeadsReportLead[]>([])
const monthlySpend = ref<SpendRow[]>([])
const metaSpend = ref<AdSetSpend[] | null>(null)
const metaFailed = ref(false)
const defaultValueCents = ref<number | null>(null)
const loading = ref(true)
const failed = ref(false)
const PAGE = 50
const visible = ref(PAGE)

// Spend is counted by whole months, so Meta is read for the same months.
async function loadMeta(period: DateRange): Promise<{ rows: AdSetSpend[] | null; failed: boolean }> {
  const months = monthsCovered(period.from, period.to)
  try {
    const answer = await useStaffFetch<MetaAnswer>('/api/reports/leads-ad-spend', { query: { from: months.fromDay, to: months.toDay } })
    if (!answer.connected) return { rows: null, failed: false }
    return { rows: answer.rows, failed: !answer.rows }
  } catch {
    // The report is still right without it: Meta's monthly figure stands in.
    return { rows: null, failed: true }
  }
}

let run = 0
async function load() {
  if (!context.value) return
  const mine = ++run
  loading.value = true
  failed.value = false
  try {
    const accountId = context.value.accountId
    const [rows, spend, account, meta] = await Promise.all([
      loadLeadsReportLeads(supabase, accountId, range.value),
      readChannelSpend(supabase),
      supabase.from('accounts').select('lead_default_value_cents').eq('id', accountId).maybeSingle(),
      loadMeta(range.value),
    ])
    if (mine !== run) return
    leads.value = rows
    monthlySpend.value = spend
    defaultValueCents.value = (account.data as { lead_default_value_cents: number | null } | null)?.lead_default_value_cents ?? null
    metaSpend.value = meta.rows
    metaFailed.value = meta.failed
  } catch {
    if (mine === run) failed.value = true
  } finally {
    if (mine === run) loading.value = false
  }
}
const allowed = computed(() => !!context.value && canOpen(PATH))
const included = computed(() => context.value?.hasGrowth ?? false)
watch([allowed, included, range], () => { if (allowed.value && included.value) load() }, { immediate: true })
watch([channel, clinicId, listFilter, range], () => { visible.value = PAGE })

const report = computed(() =>
  leadsReport({
    leads: leads.value,
    monthlySpend: monthlySpend.value,
    metaSpend: metaSpend.value,
    fromDay: range.value.from,
    toDay: range.value.to,
    defaultValueCents: defaultValueCents.value,
    filters: { ...NO_FILTERS, channel: channel.value, clinicId: clinicId.value },
    now: Date.now(),
  }),
)
const channelOptions = computed(() => report.value.options.channels.map((c) => ({ id: c, name: c })))
const eur = (cents: number | null) => (cents === null ? '—' : formatMoney(cents)) // local-formatter-ok: formatMoney, plus a dash when there is no figure, as the web's report
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))

const tiles = computed(() => {
  const r = report.value.totals
  return [
    { key: 'leads', label: t('New leads', 'Leads nuevos'), value: String(r.leads) },
    { key: 'patients', label: t('New patients', 'Pacientes nuevos'), value: String(r.converted), note: formatPercent(r.converted, r.leads) },
    { key: 'spend', label: t('Ad spend', 'Inversión'), value: eur(r.spendCents) },
    { key: 'cpl', label: t('Cost per lead', 'Coste por lead'), value: eur(r.costPerLeadCents) },
    { key: 'cpp', label: t('Cost per new patient', 'Coste por paciente nuevo'), value: eur(r.costPerNewPatientCents) },
    { key: 'roas', label: t('ROAS', 'ROAS'), value: r.roas === null ? '—' : `${r.roas.toLocaleString(locale.value, { maximumFractionDigits: 1 })}×` },
  ]
})

const FUNNEL_LABEL: Record<LeadFunnelStage, [string, string]> = {
  new: ['New lead', 'Nuevo'],
  contacted: ['Contacted', 'Contactado'],
  qualified: ['Qualified', 'Cualificado'],
  booked: ['Booked', 'Reservado'],
  showed: ['Showed', 'Asistió'],
  converted: ['Converted', 'Convertido'],
}
const funnelTop = computed(() => report.value.funnel[0]?.count ?? 0)
const STAGE: Record<string, [string, string]> = { ...FUNNEL_LABEL, new: ['New', 'Nuevo'], lost: ['Lost', 'Perdido'] }
const stageOf = (l: LeadsReportLead) => t(...(STAGE[l.stage] ?? STAGE.new!))

function outcome(r: { leads: number; booked: number; converted: number; spendCents: number | null }) {
  const people = t(`${r.booked} booked · ${r.converted} patients`, `${r.booked} reservaron · ${r.converted} pacientes`)
  return r.spendCents === null ? people : `${people} · ${eur(r.spendCents)}`
}
const leadCount = (n: number) => (n === 1 ? t('1 lead', '1 lead') : t(`${n} leads`, `${n} leads`))

const LIST_FILTERS = computed<{ id: LeadListFilter; name: string }[]>(() =>
  ([
    ['uncontacted', t('Not contacted', 'Sin contactar')],
    ['no_appointment', t('Contacted, no visit', 'Contactados sin cita')],
    ['booked', t('With a visit', 'Con cita')],
    ['patient', t('Patients', 'Pacientes')],
    ['lost', t('Lost', 'Perdidos')],
  ] as [LeadListFilter, string][]).map(([id, name]) => ({ id, name: `${name} · ${report.value.rows.filter((l) => leadInList(l, id)).length}` })),
)
const listed = computed(() => report.value.rows.filter((l) => !listFilter.value || leadInList(l, listFilter.value)))
const day = (ms: number) => new Date(ms).toLocaleDateString(locale.value, { day: 'numeric', month: 'short' })
</script>

<template>
  <ReportScreen :title="t('Leads', 'Leads')" :path="PATH" :description="t('Leads that came in during the period; what became of them, up to today.', 'Leads que entraron en el periodo; lo que les pasó después, hasta hoy.')">
    <template v-if="included" #filters>
      <ReportRangePicker v-model="range" />
      <ReportSelect v-model="channel" :options="channelOptions" :all-label="t('All channels', 'Todos los canales')" :label="t('Channel', 'Canal')" data-cy="leads-report-channel" />
      <ReportSelect v-if="clinics.length > 1" v-model="clinicId" :options="clinics" :all-label="t('All clinics', 'Todas las clínicas')" :label="t('Clinic', 'Clínica')" data-cy="leads-report-clinic" />
    </template>
    <p v-if="!included" class="py-4 text-[13.5px] leading-snug text-ink-muted" data-cy="leads-report-locked">{{ t('The leads report reads the lead pipeline and ad spend, which come with Growth.', 'El informe de leads lee los leads y la inversión en anuncios, que vienen con Crecimiento.') }}</p>
    <template v-else>
    <p v-if="failed" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text" role="alert">
      {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
      <button type="button" class="ml-1 font-normal underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
      <template v-if="!failed">
        <div class="grid grid-cols-2 gap-3 md:grid-cols-3">
          <ReportsStat v-for="tile in tiles" :key="tile.key" :label="tile.label" :loading="loading">
            <p class="tabular-nums text-[23px] font-semibold text-ink-900" :data-cy="`leads-report-${tile.key}`">{{ tile.value }}</p>
            <p v-if="tile.note" class="text-[12px] text-ink-muted">{{ tile.note }}</p>
          </ReportsStat>
        </div>
        <p v-if="!loading && report.spendWithheld" class="px-1 text-[12.5px] leading-snug text-ink-muted">{{ t('Not split by clinic, person or stage: ad spend is the whole account’s', 'No se reparte por clínica, persona ni etapa: la inversión es de toda la cuenta') }}</p>
        <p v-if="!loading && metaFailed" class="px-1 text-[12.5px] leading-snug text-ink-muted" data-cy="leads-report-meta-warning">{{ t('Meta could not be read, so its spend is the monthly figure from Growth.', 'No se ha podido leer Meta, así que su inversión es la cifra mensual de Growth.') }}</p>

        <ReportsModule :title="t('Funnel', 'Embudo')" :loading="loading" skeleton="list" :rows="6">
          <div class="mt-3 flex flex-col gap-2.5" data-cy="leads-report-funnel">
            <div v-for="f in report.funnel" :key="f.stage" class="grid grid-cols-[92px_minmax(0,1fr)_78px] items-center gap-3 text-[13px] text-ink-900">
              <span>{{ t(...FUNNEL_LABEL[f.stage]) }}</span>
              <span class="h-2.5 overflow-hidden rounded-full bg-surface-sidebarHover"><span class="block h-full rounded-full bg-ink-700" :style="{ width: funnelTop ? `${(f.count / funnelTop) * 100}%` : '0%' }" /></span>
              <span class="text-right tabular-nums">{{ f.count }} <span class="text-ink-muted">{{ formatPercent(f.count, funnelTop) }}</span></span>
            </div>
          </div>
          <p class="mt-3 text-[12.5px] text-ink-muted">{{ t(`${report.lost} lost · ${report.uncontacted} not contacted yet`, `${report.lost} perdidos · ${report.uncontacted} sin contactar todavía`) }}</p>
        </ReportsModule>

        <ReportsModule :title="t('By channel', 'Por canal')" :loading="loading" skeleton="list" :rows="4">
          <p v-if="!report.channels.length" class="py-4 text-center text-[13.5px] text-ink-faint">{{ t('No leads in this period.', 'No hay leads en este periodo.') }}</p>
          <ul v-else class="mt-1" data-cy="leads-report-channels">
            <ReportRow v-for="c in report.channels" :key="c.channel" :title="c.channel" :subtitle="outcome(c)" :value="leadCount(c.leads)" :value-note="c.costPerLeadCents === null ? null : t(`${eur(c.costPerLeadCents)} each`, `${eur(c.costPerLeadCents)} cada uno`)" />
          </ul>
        </ReportsModule>

        <ReportsModule v-if="loading || report.campaigns.length" :title="t('By campaign', 'Por campaña')" :loading="loading" skeleton="list" :rows="4">
          <ul class="mt-1" data-cy="leads-report-campaigns">
            <ReportRow v-for="c in report.campaigns" :key="`${c.channel}:${c.campaign}:${c.adSet}`" :title="c.campaign" :subtitle="[c.adSet, outcome(c)].filter(Boolean).join(' · ')" :value="leadCount(c.leads)" :value-note="c.costPerLeadCents === null ? null : t(`${eur(c.costPerLeadCents)} each`, `${eur(c.costPerLeadCents)} cada uno`)" />
          </ul>
        </ReportsModule>

        <ReportsModule :title="t('Leads', 'Leads')" :loading="loading" skeleton="list" :rows="6">
          <div class="mt-3 flex"><ReportSelect v-model="listFilter" :options="LIST_FILTERS" :all-label="t(`All · ${report.rows.length}`, `Todos · ${report.rows.length}`)" :label="t('Status', 'Estado')" data-cy="leads-report-status" /></div>
          <p v-if="!listed.length" class="py-4 text-center text-[13.5px] text-ink-faint">{{ t('Nobody here.', 'Nadie aquí.') }}</p>
          <ul v-else class="mt-1" data-cy="leads-report-list">
            <ReportRow v-for="l in listed.slice(0, visible)" :key="l.id" :title="shown(l.name)" :subtitle="[leadChannel(l.source), l.campaign].filter(Boolean).join(' · ')" :value="stageOf(l)" :value-note="day(l.at)" />
          </ul>
        <AppButton v-if="listed.length > visible" class="mt-2 w-full" @click="visible += PAGE">
          {{ t(`Show more (${listed.length - visible})`, `Ver más (${listed.length - visible})`) }}
        </AppButton>
        </ReportsModule>
      </template>
    </template>
  </ReportScreen>
</template>
