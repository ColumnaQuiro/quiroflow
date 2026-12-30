<script setup lang="ts">
// Comisiones, on the phone: the web's pages/reports/commissions.vue, reading
// through the same loadPayMonth (composables/usePayMonth.ts) and working pay
// out with the same computePay, so what a person earned here is what the web
// says. Owners only -- ReportScreen applies the web's route rule and
// pay_plans' RLS says the same. Reshaped for a phone: the month is a chip,
// the table is a list of people with their earnings, and tapping one opens
// the breakdown by line. Read-only: pay plans are edited on the web
// (ReportsPayPlanEditor needs the account store, which the app does not
// have), and the CSV export is left out (no file download on the app).
import { EMPTY_PAY_FACTS, PAY_LINE_LABELS, loadPayMonth, type PayMonthMember } from '../../../composables/usePayMonth'
import { formatMoney } from '../../../utils/money'
import { DEFAULT_CLINIC_TIMEZONE } from '../../../utils/clinicClock'
import { computePay, payPlanIsEmpty, type PayFacts, type PayPlan } from '../../../utils/payPlan'

definePageMeta({ layout: 'practitioner' })

// What counts as a payment, a visit, a new patient and a sale is written
// down in usePayMonth. The month is the clinic's calendar month, in the same
// zone the web uses (useAccountTimeZone), so the two agree.
const PATH = '/reports/commissions'
const t = useT()
const supabase = useSupabaseClient()
const teamDir = useTeamDirectory()
const { canOpen, context } = useReportAccess()
const { timeZone } = useAccountTimeZone()

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
// Last month by default: pay is worked out once a month has closed.
const lastMonth = () => {
  const d = new Date()
  d.setDate(1)
  d.setMonth(d.getMonth() - 1)
  return monthKey(d)
}
const month = ref(lastMonth())
const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
function labelOf(key: string) {
  const s = new Date(`${key}-15T12:00:00Z`).toLocaleDateString(locale.value, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return s.charAt(0).toUpperCase() + s.slice(1)
}
// The web's month field, as a picker: this month and the 23 before it.
const monthOptions = computed(() => {
  const d = new Date()
  d.setDate(1)
  return Array.from({ length: 24 }, (_unused, i) => {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1)
    return { id: monthKey(m), name: labelOf(monthKey(m)) }
  })
})

const members = ref<PayMonthMember[]>([])
const plans = ref<Map<string, PayPlan>>(new Map())
const facts = ref<Map<string, PayFacts>>(new Map())
const unattributedCents = ref(0)
const loading = ref(true)
const failed = ref(false)

let run = 0
async function load() {
  const mine = ++run
  loading.value = true
  failed.value = false
  try {
    // The team from the app's directory (cached), the rest as the web reads it.
    const r = await loadPayMonth(supabase, month.value, timeZone.value || DEFAULT_CLINIC_TIMEZONE, { readMembers: () => teamDir.read() })
    if (mine !== run) return
    members.value = r.members
    plans.value = r.plans
    facts.value = r.facts
    unattributedCents.value = r.unattributedCents
  } catch {
    if (mine !== run) return
    failed.value = true
  }
  loading.value = false
}
// Only once the role is known to include it (owners): a refused read would
// come back empty and read as "nobody earned anything".
watch(() => !!context.value && canOpen(PATH), (ok) => { if (ok) load() }, { immediate: true })
watch([month, timeZone], () => { if (context.value && canOpen(PATH)) load() })

// Everyone with a plan, and every practitioner without one.
const rows = computed(() =>
  members.value
    .filter((mm) => plans.value.has(mm.id) || mm.is_practitioner)
    .map((mm) => {
      const plan = plans.value.get(mm.id) ?? null
      const f = facts.value.get(mm.id) ?? EMPTY_PAY_FACTS
      const pay = plan && !payPlanIsEmpty(plan) ? computePay(plan, f) : null
      return { member: mm, plan, facts: f, pay }
    }),
)
const totalCents = computed(() => rows.value.reduce((s, r) => s + (r.pay?.totalCents ?? 0), 0))
const open = ref<string | null>(null)

const LINE = PAY_LINE_LABELS
function figures(f: PayFacts) {
  return [
    t(`${f.visits} visits`, `${f.visits} visitas`),
    `${t('Sessions', 'Sesiones')} ${formatMoney(f.sessionValueCents)}`,
    t(`${f.newPatients} new`, `${f.newPatients} nuevos`),
    `${t('Payments', 'Cobros')} ${formatMoney(f.paymentsCents)}`,
    `${t('Sales', 'Ventas')} ${formatMoney(f.salesCents)}`,
  ].join(' · ')
}
</script>

<template>
  <ReportScreen :title="t('Commissions', 'Comisiones')" path="/reports/commissions" :description="t('What each person earned, from their pay plan', 'Lo que ha generado cada persona, según su retribución')">
    <template #filters>
      <ReportSelect v-model="month" :options="monthOptions" :label="t('Month', 'Mes')" data-cy="report-commissions-month" />
    </template>

    <p v-if="failed" class="rounded-card border border-danger-border bg-danger-bg px-3.5 py-3 text-[13.5px] text-danger-text" role="alert">
      {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
      <button type="button" class="ml-1 font-normal underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>

    <ReportsStat :label="t('Total', 'Total')" :loading="loading">
      <p class="tabular-nums text-[23px] font-semibold text-ink-900" data-cy="report-commissions-total">{{ formatMoney(totalCents) }}</p>
      <p class="text-[12px] text-ink-muted">{{ labelOf(month) }}</p>
    </ReportsStat>

    <ReportsModule :title="t('Earned', 'Generado')" :loading="loading" skeleton="list" :rows="4">
      <p v-if="rows.length === 0" class="py-4 text-center text-[13.5px] text-ink-faint">{{ t('No practitioners or pay plans yet.', 'Todavía no hay profesionales ni retribuciones.') }}</p>
      <ul v-else class="mt-1" data-cy="report-commissions-list">
        <li v-for="r in rows" :key="r.member.id" class="border-b border-line-divider last:border-b-0" data-cy="report-commissions-row">
          <button
            type="button"
            class="flex min-h-[52px] w-full items-center gap-3 py-2.5 text-left active:bg-surface-subtle disabled:active:bg-transparent"
            :disabled="!r.pay"
            :aria-expanded="r.pay ? open === r.member.id : undefined"
            @click="open = open === r.member.id ? null : r.member.id"
          >
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="truncate text-[14.5px] font-normal text-ink-900">{{ r.member.full_name }}</span>
              <span class="text-[12.5px] leading-snug text-ink-muted">{{ figures(r.facts) }}</span>
            </span>
            <span class="shrink-0 text-right" data-cy="report-commissions-earned">
              <span v-if="r.pay" class="tabular-nums text-[14.5px] font-normal text-ink-900">{{ formatMoney(r.pay.totalCents) }}</span>
              <span v-else class="text-[12.5px] text-ink-faint">{{ t('No pay plan', 'Sin retribución') }}</span>
            </span>
            <AppChevron v-if="r.pay" :dir="open === r.member.id ? 'down' : 'right'" :size="16" class="shrink-0 text-ink-faint" />
          </button>
          <ul v-if="open === r.member.id && r.pay" class="mb-2.5 flex flex-col gap-1.5 rounded-ctl bg-surface-subtle px-3 py-2.5" data-cy="report-commissions-detail">
            <li v-for="l in r.pay.lines" :key="l.key" class="flex justify-between gap-4 text-[12.5px] text-ink-700">
              <span class="min-w-0">{{ t(LINE[l.key]![0], LINE[l.key]![1]) }}<span v-if="l.detail" class="ml-1.5 text-ink-faint">{{ l.detail }}</span></span>
              <span class="shrink-0 tabular-nums">{{ formatMoney(l.cents) }}</span>
            </li>
          </ul>
        </li>
      </ul>
    </ReportsModule>

    <p v-if="!loading && unattributedCents" class="px-1 text-[12.5px] text-ink-muted" data-cy="report-commissions-unattributed">
      {{ t(`${formatMoney(unattributedCents)} of payments could not be attributed to anyone (no visit and no practitioner on the patient), so no % counts them.`, `${formatMoney(unattributedCents)} de cobros no se pueden atribuir a nadie (sin visita ni profesional en el paciente), así que ningún % los cuenta.`) }}
    </p>
    <p class="px-1 text-[12.5px] text-ink-muted" data-cy="report-commissions-web-note">
      {{ t('Pay plans are set up and edited on the web, under Reports → Commissions.', 'Las retribuciones se configuran y editan en la web, en Informes → Comisiones.') }}
    </p>
  </ReportScreen>
</template>
