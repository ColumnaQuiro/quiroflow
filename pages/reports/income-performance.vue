<script setup lang="ts">
import { formatEurFromAmount } from '~/utils/billing'
import { Line } from 'vue-chartjs'
import '~/utils/chartSetup'
import { computePresetRange, monthKeysInRange, rangeBounds } from '~/composables/useDateRangePresets'
import { fetchAllRows } from '~/composables/useFetchAllRows'
import { isReceipt } from '~/utils/paymentReceipts'
import { classifyPaymentForFilter, practitionerForPayment } from '~/utils/incomeAttribution'

interface PaymentRow { amount_cents: number; method: string; paid_at: string; invoice_id: string | null; patient_id: string | null; invoices?: { status: string } | null }
interface InvoiceRow { id: string; appointment_id: string | null }
interface AppointmentRow { id: string; practitioner_id: string | null; clinic_id: string | null }
interface PatientRow { id: string; default_practitioner_id: string | null; clinic_id: string | null }
interface TeamMemberRow { id: string; full_name: string; color: string }

const supabase = useSupabaseClient()
const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const t = useT()

const range = ref(computePresetRange({ months: 1 }))
// reports_own_only: pinned to the viewer, with the picker hidden (useOwnScope).
const { reportsPractitionerId } = useOwnScope()
// Pinned to someone who sees no patients: there is no money to show, so say so (useReportMoneyLock).
const { locked: moneyLocked, reason: moneyLockReason } = useReportMoneyLock()
const practitionerFilter = ref(reportsPractitionerId.value ?? '')
const clinicFilter = ref('')
const loading = ref(true)
const payments = ref<PaymentRow[]>([])
const invoices = ref<InvoiceRow[]>([])
const appointments = ref<AppointmentRow[]>([])
const patients = ref<PatientRow[]>([])
const teamMembers = ref<TeamMemberRow[]>([])

// A range picked while this is in flight starts another run; only the latest
// may write, or a slow earlier answer lands over the newer one.
let run = 0
async function load() {
  if (moneyLocked.value) return
  const mine = ++run
  loading.value = true
  const { from, to } = rangeBounds(range.value)

  // Two requests side by side, each carrying what attribution reads off it:
  // the payments their patient (the answer for money with no visit behind
  // it), the invoices their appointment (the answer for money that has one).
  // Those lookups used to follow as two more rounds of id-list requests.
  // Appointments are still reached only through the invoices in range, and
  // patients only through the payments in range, as before.
  type EmbeddedPayment = PaymentRow & { patients: PatientRow | null }
  type EmbeddedInvoice = InvoiceRow & { appointments: AppointmentRow | null }
  const [p, inv] = await Promise.all([
    fetchAllRows<EmbeddedPayment>(
      (f, t) =>
        supabase
          .from('payments')
          .select('amount_cents, method, paid_at, invoice_id, patient_id, invoices!payments_invoice_id_fkey(status), patients!payments_patient_id_fkey(id, default_practitioner_id, clinic_id)')
          .gte('paid_at', from.toISOString())
          .lte('paid_at', to.toISOString())
          .range(f, t) as unknown as PromiseLike<{ data: EmbeddedPayment[] | null; error: unknown }>,
    ),
    fetchAllRows<EmbeddedInvoice>(
      (f, t) =>
        supabase
          .from('invoices')
          .select('id, appointment_id, appointments!invoices_appointment_id_fkey(id, practitioner_id, clinic_id)')
          .neq('status', 'void')
          .gte('created_at', from.toISOString())
          .lte('created_at', to.toISOString())
          .range(f, t) as unknown as PromiseLike<{ data: EmbeddedInvoice[] | null; error: unknown }>,
    ),
  ])
  if (mine !== run) return
  // The void rule moved out of the query when the join went from inner to
  // left: a payment with no invoice has nothing to void and must survive it.
  const notVoid = (row: PaymentRow) => row.invoices?.status !== 'void'
  // Credit and write-off rows settle an invoice without money arriving, and
  // this figure is money -- see utils/paymentReceipts. Dropped here rather
  // than at each total, because every number on this widget is takings.
  const inRangePayments = p.filter((row) => notVoid(row) && isReceipt(row.method))

  const appointmentById = new Map<string, AppointmentRow>()
  for (const i of inv) if (i.appointments) appointmentById.set(i.appointments.id, i.appointments)
  const patientById = new Map<string, PatientRow>()
  for (const row of inRangePayments) if (row.patients) patientById.set(row.patients.id, row.patients)

  // All at once, so the chart never draws this range's money against the
  // last range's appointments.
  payments.value = inRangePayments.map(({ patients: _patient, ...row }) => row)
  invoices.value = inv.map(({ appointments: _appointment, ...row }) => row)
  appointments.value = [...appointmentById.values()]
  patients.value = [...patientById.values()]
  loading.value = false
}

onMounted(() => {
  load()
  loadFilterOptions()
  // Not tied to the range, so not refetched with it.
  supabase
    .from('team_members')
    .select('id, full_name, color')
    .then((r) => {
      teamMembers.value = r.data ?? []
    })
})
watch(range, load)

const invoiceById = computed(() => new Map(invoices.value.map((i) => [i.id, i])))
const appointmentById = computed(() => new Map(appointments.value.map((a) => [a.id, a])))
const patientById = computed(() => new Map(patients.value.map((p) => [p.id, p])))

function appointmentFor(payment: PaymentRow) {
  const invoice = payment.invoice_id ? invoiceById.value.get(payment.invoice_id) : undefined
  return invoice?.appointment_id ? (appointmentById.value.get(invoice.appointment_id) ?? null) : null
}
const filteredPayments = computed(() =>
  payments.value.filter(
    (p) =>
      classifyPaymentForFilter({
        practitionerId: practitionerFilter.value || undefined,
        clinicId: clinicFilter.value || undefined,
        appointment: appointmentFor(p),
        patient: p.patient_id ? (patientById.value.get(p.patient_id) ?? null) : null,
      }) === 'matches',
  ),
)

function monthKey(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
function monthLabel(key: string) {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: '2-digit' })
}
const monthKeys = computed(() => monthKeysInRange(range.value))

// Whose line this payment lands on. The appointment first, since that is who
// actually did the work; then the patient's own practitioner, which is what
// places a bono or money on account instead of dropping it into __unassigned
// -- that bucket held 8,748 EUR of September against 919 attributed.
function practitionerFor(payment: PaymentRow): string {
  // Shared with reports/income.vue's breakdown, which had its own copy of
  // this chain that stopped at the appointment. Two screens answering "whose
  // money is this" differently is how the same euros read as one
  // practitioner's here and as "Sin asignar" there.
  return (
    practitionerForPayment({
      appointment: appointmentFor(payment) ?? null,
      patient: (payment.patient_id ? patientById.value.get(payment.patient_id) : undefined) ?? null,
    }) ?? '__unassigned'
  )
}

const series = computed(() => {
  const byPractitioner = new Map<string, Map<string, number>>()
  for (const p of filteredPayments.value) {
    const key = practitionerFor(p)
    const monthTotals = byPractitioner.get(key) ?? new Map<string, number>()
    const mk = monthKey(p.paid_at)
    monthTotals.set(mk, (monthTotals.get(mk) ?? 0) + p.amount_cents)
    byPractitioner.set(key, monthTotals)
  }
  return [...byPractitioner.entries()].map(([id, monthTotals]) => {
    const member = teamMembers.value.find((m) => m.id === id)
    return {
      id,
      label: member?.full_name ?? t('Unassigned', 'Sin asignar'),
      color: member?.color ?? '#9ca3af',
      data: monthKeys.value.map((k) => (monthTotals.get(k) ?? 0) / 100),
    }
  })
})

const chartData = computed(() => ({
  labels: monthKeys.value.map(monthLabel),
  datasets: series.value.map((s) => ({ label: s.label, data: s.data, borderColor: s.color, backgroundColor: s.color, tension: 0.3 })),
}))
const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  scales: { y: { beginAtZero: true } },
  plugins: { legend: { position: 'bottom' as const } },
}

// Keyed by practitioner id, not by label. Until the team's names arrive every
// series is labelled "Unassigned", and a list keyed by a label four rows
// share left stale rows behind when the names landed: "Unassigned 380 EUR"
// four times, and still there after filtering to one practitioner. Which
// arrived first was a race, so the page showed it some loads and not others.
const totalsByPractitioner = computed(() => series.value.map((s) => ({ id: s.id, label: s.label, total: s.data.reduce((a, b) => a + b, 0) })).sort((a, b) => b.total - a.total))

// What "Download PDF" reads: the sections below marked data-pdf-block,
// and the figure tiles (components/reports/Stat.vue).
const pdfRoot = ref<HTMLElement | null>(null)
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Income Performance', 'Rendimiento de ingresos')" :meta="t('Compare practitioners month over month', 'Compara profesionales mes a mes')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton v-if="!moneyLocked" :target="pdfRoot" :title="t('Income Performance', 'Rendimiento de ingresos')" :range="range" :practitioner-id="practitionerFilter || null" :clinic-id="clinicFilter || null" />
      </div>
    </PageHeader>

    <div v-if="moneyLocked" class="flex-1 overflow-y-auto bg-surface-page px-4 pb-10 pt-[18px] sm:px-6">
      <ReportsNoPermission :reason="moneyLockReason" />
    </div>
    <div v-else ref="pdfRoot" class="flex-1 overflow-y-auto bg-surface-page px-4 pb-10 pt-[18px] sm:px-6">
      <div class="flex flex-wrap items-center gap-2">
        <ReportsDateRangeSelect v-model="range" />
        <ReportsPractitionerClinicFilters v-model:practitioner-id="practitionerFilter" :locked-to="reportsPractitionerId" v-model:clinic-id="clinicFilter" :practitioners="practitioners" :clinics="clinics" />
      </div>

      <UiEmptyState
        v-if="!loading && filteredPayments.length === 0"
        class="mt-4"
        :title="t('No payments recorded yet', 'Todavía no hay pagos registrados')"
        :description="t('This fills in once receipts are being paid.', 'Esto se completará en cuanto se paguen recibos.')"
      >
        <template #icon>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" /></svg>
        </template>
      </UiEmptyState>
      <template v-else>
        <ReportsModule class="mt-4" :title="t('Revenue by practitioner, by month', 'Ingresos por profesional, por mes')" :loading="loading" chart-height="h-80">
          <div class="mt-3 h-80"><Line :data="chartData" :options="chartOptions" /></div>
        </ReportsModule>
        <ReportsModule class="mt-4" :title="t('Total over range', 'Total del periodo')" :loading="loading" skeleton="list" :rows="3">
          <ul class="mt-2 space-y-1.5 text-[13px]">
            <li v-for="row in totalsByPractitioner" :key="row.id" class="flex items-center justify-between">
              <span class="text-ink-600">{{ row.label }}</span>
              <span class="tabular-nums font-normal text-ink-900">{{ formatEurFromAmount(row.total) }}</span>
            </li>
          </ul>
        </ReportsModule>
      </template>
    </div>
  </div>
</template>
