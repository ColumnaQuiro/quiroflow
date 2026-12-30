<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { classifyPaymentForFilter, practitionerForPayment, visitBehind } from '~/utils/incomeAttribution'
import { isReceipt } from '~/utils/paymentReceipts'
import { paidShareByInvoice } from '~/utils/serviceIncome'
import { Bar } from 'vue-chartjs'
import { chartColor, periodBarColor } from '~/utils/chartSetup'
import { computePresetRange, monthKeysInRange, rangeBounds } from '~/composables/useDateRangePresets'
import { fetchAllRows } from '~/composables/useFetchAllRows'

interface PaymentRow { amount_cents: number; method: string; paid_at: string; invoice_id: string | null; patient_id: string | null; invoices?: { status: string } | null }
interface InvoiceRow { id: string; total_cents: number; status: string; appointment_id: string | null; patient_id: string | null }
interface LineItemRow { invoice_id: string; price_cents: number; quantity: number; service_id: string | null; package_purchase_id: string | null }
interface ServiceRow { id: string; name: string }
interface AppointmentRow { id: string; practitioner_id: string | null; clinic_id: string | null }
interface PatientRow { id: string; default_practitioner_id: string | null; clinic_id: string | null }
interface TeamMemberRow { id: string; full_name: string }

const supabase = useSupabaseClient()
const teamDir = useTeamDirectory()
const typeDir = useAppointmentTypeDirectory()
const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const t = useT()

const range = ref(computePresetRange({ months: 1 }))
// reports_own_only: pinned to the viewer, with the picker hidden (useOwnScope).
const { reportsPractitionerId } = useOwnScope()
// Pinned to someone who sees no patients: there is no money to show, so say so (useReportMoneyLock).
const { locked: moneyLocked, reason: moneyLockReason } = useReportMoneyLock()
const practitionerFilter = ref(reportsPractitionerId.value ?? '')
const clinicFilter = ref('')
// The money (with everything read off it) arrives in one go; the names that
// label it -- team, services, bonos, visit types -- separately.
const baseLoading = ref(true)
const failed = ref(false)
const namesLoading = ref(true)
const payments = ref<PaymentRow[]>([])
const invoices = ref<InvoiceRow[]>([])
const invoicePayments = ref<{ invoice_id: string | null; amount_cents: number }[]>([])
const lineItems = ref<LineItemRow[]>([])
const services = ref<ServiceRow[]>([])
// Only what naming a line needs: the bonos its lines drew from, the templates
// those bonos belong to, and the type of visit behind each invoice.
const purchases = ref<{ id: string; package_id: string | null; package_name: string }[]>([])
const packages = ref<{ id: string; name: string }[]>([])
const appointmentTypes = ref<{ id: string; name: string }[]>([])
const invoiceAppointmentTypes = ref<{ invoice_id: string; appointment_type_id: string | null }[]>([])
const appointments = ref<AppointmentRow[]>([])
// Receipt -> the visit it charges, for the period's receipts and for older
// ones its payments settle.
const appointmentIdByInvoice = ref(new Map<string, string>())
const patients = ref<PatientRow[]>([])
const teamMembers = ref<TeamMemberRow[]>([])

// The period's payments and invoices, each carrying what the page reads off
// them, in two requests side by side:
//
//   payments -- the invoice each settles (its status, for the void rule, and
//               its line items with the bonos they drew from, for "By
//               service") and the patient it was taken from (whose money it
//               is when there is no visit behind it)
//   invoices -- the visit behind each (whose money it is, and what type of
//               visit it was) and every payment ever made against it
//               (outstanding), whenever it was taken
//
// These used to be separate round-trips chained after the first two, each
// passing a long list of ids back in the URL -- line items by invoice id,
// appointments by id, patients by id, payments by invoice id, bonos by id,
// several chunked requests apiece. On the live clinic that was 23 requests and
// 9.7 s before the page could finish. Embedded, the database resolves the
// same foreign keys in the same query, under the same row-level security.
//
// A payment settling an older receipt is attributed by that receipt's visit,
// like any other: until Dec 2026 it went to the patient's own practitioner,
// and the month's figures disagreed with Commissions, Profitability and Daily
// Transactions. Patients come only through the period's payments, line items
// only for the receipts those payments settle.
interface EmbeddedPaymentRow extends Omit<PaymentRow, 'invoices'> {
  invoices: { status: string; appointment_id: string | null; appointments: (AppointmentRow & { appointment_type_id: string | null }) | null; invoice_line_items: (LineItemRow & { package_purchases: { id: string; package_id: string | null; package_name: string } | null })[] } | null
  patients: PatientRow | null
}
interface EmbeddedInvoiceRow extends InvoiceRow {
  appointments: (AppointmentRow & { appointment_type_id: string | null }) | null
  payments: { invoice_id: string | null; amount_cents: number }[]
}

// A range picked while this is in flight starts another run, and only the
// latest may write.
let run = 0
async function load() {
  if (moneyLocked.value) return
  const mine = ++run
  baseLoading.value = true
  failed.value = false
  const { from, to } = rangeBounds(range.value)

  const read = await Promise.all([
    fetchAllRows<EmbeddedPaymentRow>(
      (f, t) =>
        supabase
          .from('payments')
          .select(
            'amount_cents, method, paid_at, invoice_id, patient_id, invoices!payments_invoice_id_fkey(status, appointment_id, appointments!invoices_appointment_id_fkey(id, appointment_type_id, practitioner_id, clinic_id), invoice_line_items(invoice_id, price_cents, quantity, service_id, package_purchase_id, package_purchases(id, package_id, package_name))), patients!payments_patient_id_fkey(id, default_practitioner_id, clinic_id)',
          )
          .gte('paid_at', from.toISOString())
          .lte('paid_at', to.toISOString())
          .order('id')
          .range(f, t) as unknown as PromiseLike<{ data: EmbeddedPaymentRow[] | null; error: unknown }>,
    ),
    fetchAllRows<EmbeddedInvoiceRow>(
      (f, t) =>
        supabase
          .from('invoices')
          .select('id, total_cents, status, appointment_id, patient_id, appointments!invoices_appointment_id_fkey(id, appointment_type_id, practitioner_id, clinic_id), payments!payments_invoice_id_fkey(invoice_id, amount_cents)')
          .neq('status', 'void')
          .gte('created_at', from.toISOString())
          .lte('created_at', to.toISOString())
          .order('id')
          .range(f, t) as unknown as PromiseLike<{ data: EmbeddedInvoiceRow[] | null; error: unknown }>,
    ),
  ]).catch(() => null)
  if (mine !== run) return
  // A refused read is not "no income": say so instead of drawing zeros.
  if (!read) {
    failed.value = true
    baseLoading.value = false
    return
  }
  const [p, inv] = read
  // The void rule is applied here rather than in the query: the join is a
  // left one, and a payment with no invoice has nothing to void and must
  // survive it.
  const kept = p.filter((row) => row.invoices?.status !== 'void')
  payments.value = kept.map(({ invoices: invoice, patients: _patient, ...row }) => ({ ...row, invoices: invoice ? { status: invoice.status } : null }))
  invoices.value = inv.map(({ appointments: _appointment, payments: _payments, ...row }) => row)

  // The patients behind the payments on screen.
  const patientById = new Map<string, PatientRow>()
  for (const row of kept) if (row.patients) patientById.set(row.patients.id, row.patients)
  patients.value = [...patientById.values()]

  // The visits behind the period's invoices and behind the ones its payments
  // settle, and what type each was.
  const appointmentById = new Map<string, AppointmentRow & { appointment_type_id: string | null }>()
  for (const i of inv) if (i.appointments) appointmentById.set(i.appointments.id, i.appointments)
  const visitOfInvoice = new Map<string, string>()
  for (const i of inv) if (i.appointment_id) visitOfInvoice.set(i.id, i.appointment_id)
  for (const row of kept) {
    if (!row.invoice_id || !row.invoices?.appointment_id) continue
    visitOfInvoice.set(row.invoice_id, row.invoices.appointment_id)
    if (row.invoices.appointments) appointmentById.set(row.invoices.appointments.id, row.invoices.appointments)
  }
  appointments.value = [...appointmentById.values()]
  appointmentIdByInvoice.value = visitOfInvoice
  invoiceAppointmentTypes.value = [...visitOfInvoice].map(([invoice_id, id]) => ({ invoice_id, appointment_type_id: appointmentById.get(id)?.appointment_type_id ?? null }))

  // Every payment against the period's invoices, whenever it was taken.
  invoicePayments.value = inv.flatMap((i) => i.payments)

  // The line items of the invoices those payments settle -- once per
  // invoice, however many payments settle it -- and the bonos they drew from.
  const itemsByInvoice = new Map<string, LineItemRow[]>()
  const purchaseById = new Map<string, { id: string; package_id: string | null; package_name: string }>()
  for (const row of kept) {
    if (!row.invoice_id || !row.invoices || itemsByInvoice.has(row.invoice_id)) continue
    itemsByInvoice.set(
      row.invoice_id,
      row.invoices.invoice_line_items.map(({ package_purchases: purchase, ...item }) => {
        if (purchase) purchaseById.set(purchase.id, purchase)
        return item
      }),
    )
  }
  lineItems.value = [...itemsByInvoice.values()].flat()
  purchases.value = [...purchaseById.values()]
  baseLoading.value = false
}

// None of these depend on the range, so they are not refetched with it.
async function loadNames() {
  const [sv, tm, pkg, apptTypes] = await Promise.all([
    supabase.from('services_products').select('id, name'),
    teamDir.read(),
    supabase.from('packages').select('id, name'),
    typeDir.read(),
  ])
  // A missing name list would label real money "Unknown": fail instead.
  if (sv.error || tm.error || pkg.error || apptTypes.error) {
    failed.value = true
    return
  }
  services.value = sv.data ?? []
  teamMembers.value = tm.data ?? []
  packages.value = pkg.data ?? []
  appointmentTypes.value = apptTypes.data ?? []
  namesLoading.value = false
}

function retry() {
  load()
  if (namesLoading.value) loadNames()
}
onMounted(() => {
  load()
  loadNames()
  loadFilterOptions()
  ensurePaymentMethodsLoaded()
})
watch(range, retry)
// No watcher on the filters: they are applied client-side against maps this
// load() has already built, so changing one re-computes rather than refetches.

// When each panel can draw: the totals need only the money; the breakdowns
// also need the names they are labelled with.
const totalsLoading = computed(() => baseLoading.value)
const byPractitionerLoading = computed(() => baseLoading.value || namesLoading.value)
const byServiceLoading = computed(() => byPractitionerLoading.value)

const appointmentById = computed(() => new Map(appointments.value.map((a) => [a.id, a])))
const patientById = computed(() => new Map(patients.value.map((p) => [p.id, p])))
const paidByInvoice = computed(() => {
  const map = new Map<string, number>()
  for (const row of invoicePayments.value) {
    if (!row.invoice_id) continue
    map.set(row.invoice_id, (map.get(row.invoice_id) ?? 0) + row.amount_cents)
  }
  return map
})

// practitioner/clinic filters key off the linked appointment, since neither
// payments nor invoices carry those columns directly.
// Where there is no appointment -- a bono, money on account, a quick invoice
// -- the patient's own practitioner answers instead. See utils/incomeAttribution.
function classify(appointmentId: string | null, patientId: string | null) {
  return classifyPaymentForFilter({
    practitionerId: practitionerFilter.value || undefined,
    clinicId: clinicFilter.value || undefined,
    appointment: visitBehind(appointmentId, appointmentId ? appointmentById.value.get(appointmentId) : null, patientId ? patientById.value.get(patientId) : null),
    patient: patientId ? (patientById.value.get(patientId) ?? null) : null,
  })
}
function appointmentIdOf(invoiceId: string | null): string | null {
  return (invoiceId ? appointmentIdByInvoice.value.get(invoiceId) : undefined) ?? null
}
const filteredPayments = computed(() => payments.value.filter((p) => classify(appointmentIdOf(p.invoice_id), p.patient_id) === 'matches'))
const filteredInvoices = computed(() => invoices.value.filter((i) => classify(i.appointment_id, i.patient_id) === 'matches'))

/**
 * The money that actually came in.
 *
 * Credit and write-off rows settle an invoice without anything arriving --
 * see utils/paymentReceipts -- so every figure on this page that means
 * TAKINGS reads this instead of filteredPayments. "By service" deliberately
 * does not: a session paid out of a bono is still a session delivered, and
 * dropping it would leave the service chart describing a different month from
 * the rest of the page.
 */
const receipts = computed(() => filteredPayments.value.filter((p) => isReceipt(p.method)))

/**
 * Credit spent in this period, named rather than silently missing.
 *
 * It is not income -- it was income on the day the patient paid it in, under
 * cash or card -- but it is money the clinic handled this month, and a figure
 * that simply disappears from a report is how the double count went unnoticed
 * in the first place.
 */
const creditAppliedCents = computed(() =>
  filteredPayments.value.filter((p) => p.method === 'credit').reduce((sum, p) => sum + p.amount_cents, 0),
)

// Money no filter can place -- almost all of it PracticeHub payments imported
// unallocated, which PracticeHub never attributed either. Reported rather
// than dropped, so a filtered total still reconciles with the takings.
const unattributedCents = computed(() =>
  payments.value
    .filter((p) => isReceipt(p.method) && classify(appointmentIdOf(p.invoice_id), p.patient_id) === 'unattributable')
    .reduce((sum, p) => sum + p.amount_cents, 0),
)

const totalPaid = computed(() => receipts.value.reduce((sum, p) => sum + p.amount_cents, 0))
const totalCharged = computed(() => filteredInvoices.value.reduce((sum, i) => sum + i.total_cents, 0))
/**
 * What is still unpaid on the invoices raised in this period.
 *
 * It used to be totalCharged - totalPaid, which is not outstanding anything:
 * the two count different populations, since a payment in this window often
 * settles an earlier invoice and a bono or money on account is collected
 * against no invoice at all. That made it routinely NEGATIVE for this clinic
 * -- the dashboard's copy of the same arithmetic read "Outstanding -1054.00"
 * beside 2,320 collected against 1,266 invoiced.
 *
 * Measured per invoice against its own payments instead, so it answers "of
 * what we billed in this window, how much has not come in" and cannot go
 * below zero.
 *
 * A settled invoice is skipped outright rather than measured, because "has a
 * payment row pointing at it" is not what settled means here and never was.
 * Two whole populations of invoice are paid and always will have none:
 * everything imported from PracticeHub, where the ledger importer carried the
 * invoice across while the money came over as unallocated payments; and every
 * bono session's recibo, which is settled by the bono rather than by a
 * payment -- that is the point of the model. Measuring those found 7,509 EUR
 * of debt in one September, against 272 EUR that was actually owed, while
 * /billing -- which has always filtered on status -- showed 850 EUR for all
 * of history. Two pages, the same question, an order of magnitude apart.
 */
const outstanding = computed(() =>
  filteredInvoices.value
    .filter((i) => i.status !== 'paid')
    .reduce((sum, i) => sum + Math.max(0, i.total_cents - (paidByInvoice.value.get(i.id) ?? 0)), 0),
)

function monthKey(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
function monthLabel(key: string) {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { month: 'short', year: '2-digit' })
}

const monthKeys = computed(() => monthKeysInRange(range.value))

const revenueByMonth = computed(() => {
  const totals = new Map<string, number>(monthKeys.value.map((k) => [k, 0]))
  for (const p of receipts.value) {
    const k = monthKey(p.paid_at)
    if (totals.has(k)) totals.set(k, (totals.get(k) ?? 0) + p.amount_cents)
  }
  return monthKeys.value.map((k) => (totals.get(k) ?? 0) / 100)
})
const revenueChartData = computed(() => ({
  labels: monthKeys.value.map(monthLabel),
  // Grey bars, this month in ink; the figure shows on hover.
  datasets: [{ label: withCurrencySymbol(t('Revenue (€)', 'Ingresos (€)')), data: revenueByMonth.value, backgroundColor: periodBarColor(monthKeys.value.indexOf(monthKey(new Date().toISOString()))), borderRadius: 3, maxBarThickness: 56 }],
}))
const monthChartOptions = { responsive: true, maintainAspectRatio: false, scales: { x: { grid: { display: false } }, y: { beginAtZero: true } }, plugins: { legend: { display: false } } }

const { ensureLoaded: ensurePaymentMethodsLoaded, labelFor: labelForMethod } = usePaymentMethods()

const byMethod = computed(() => {
  const totals = new Map<string, number>()
  for (const p of receipts.value) totals.set(p.method, (totals.get(p.method) ?? 0) + p.amount_cents)
  return [...totals.entries()].map(([method, cents]) => ({ method, cents })).sort((a, b) => b.cents - a.cents)
})
const methodChartData = computed(() => ({
  // The label the clinic chose, not the stored key: this chart used to read
  // "card, cash, other" whatever a clinic had named them, and a clinic with
  // 'transfer' and 'bizum' would have read those raw too.
  labels: byMethod.value.map((m) => labelForMethod(m.method)),
  datasets: [{ label: withCurrencySymbol(t('Revenue (€)', 'Ingresos (€)')), data: byMethod.value.map((m) => m.cents / 100), backgroundColor: chartColor('ink-900'), borderRadius: 3, maxBarThickness: 56 }],
}))
const barChartOptions = { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true } }, plugins: { legend: { display: false } } }

const memberById = computed(() => new Map(teamMembers.value.map((m) => [m.id, m.full_name])))

// The same chain the filter above applies, via practitionerForPayment --
// appointment first, then the patient's own practitioner. This used to stop
// at the appointment, so money with no visit behind it (a bono, money on
// account, a quick invoice) all landed in "Sin asignar": 13,164 EUR of
// September 2026's 16,711, while filtering to a practitioner counted those
// same euros. The two read the same payments and must not disagree about
// whose they are.
const byPractitioner = computed(() => {
  const totals = new Map<string, number>()
  for (const p of receipts.value) {
    const appointmentId = appointmentIdOf(p.invoice_id)
    const practitionerId = practitionerForPayment({
      appointment: visitBehind(appointmentId, appointmentId ? appointmentById.value.get(appointmentId) : null, p.patient_id ? patientById.value.get(p.patient_id) : null),
      patient: p.patient_id ? (patientById.value.get(p.patient_id) ?? null) : null,
    })
    const label = practitionerId ? (memberById.value.get(practitionerId) ?? t('Unknown', 'Desconocido')) : t('Unassigned', 'Sin asignar')
    totals.set(label, (totals.get(label) ?? 0) + p.amount_cents)
  }
  return [...totals.entries()].map(([label, cents]) => ({ label, cents })).sort((a, b) => b.cents - a.cents)
})

const serviceById = computed(() => new Map(services.value.map((s) => [s.id, s.name])))
const purchaseById = computed(() => new Map(purchases.value.map((p) => [p.id, p])))
const packageById = computed(() => new Map(packages.value.map((p) => [p.id, p.name])))
const appointmentTypeById = computed(() => new Map(appointmentTypes.value.map((a) => [a.id, a.name])))
const appointmentTypeIdByInvoice = computed(
  () => new Map(invoiceAppointmentTypes.value.filter((r) => r.appointment_type_id).map((r) => [r.invoice_id, r.appointment_type_id!])),
)

/**
 * What a line was for.
 *
 * Only a minority of lines carry a service_id, and that is by design rather
 * than neglect: a bono session is not a catalogue service, and the base visit
 * line must have no service_id because AppointmentBillingTab uses exactly that
 * to tell "the visit the bono covers" from "extras the patient still owes".
 * So reading service_id alone reported 235 EUR by name and swept 4,824 into
 * one row called "Sin servicio vinculado", which is most of the clinic's
 * income and tells nobody anything.
 *
 * Three sources, in order of how directly they say it:
 *
 *   1. the catalogue service, when a line has one -- a product, an added extra
 *   2. the BONO, through package_purchase_id, reported by its template so a
 *      migrated "Bono 12" and the same bono sold here as "Bono 12 sesiones"
 *      land in one row instead of two
 *   3. the APPOINTMENT TYPE behind the invoice -- Ajuste, Primera visita --
 *      which is what an ordinary visit line is for
 *
 * What is left over is genuinely unidentifiable, and saying so about 940 EUR
 * is a report; saying it about 4,824 is a shrug.
 */
function lineLabel(li: LineItemRow): string {
  if (li.service_id) return serviceById.value.get(li.service_id) ?? t('Unknown service', 'Servicio desconocido')

  if (li.package_purchase_id) {
    const purchase = purchaseById.value.get(li.package_purchase_id)
    if (purchase) {
      // The template's name, falling back to the purchase's own copy for the
      // few bonos that still have no template (a retired Bono 20, a shared
      // one). Never the line's description, which is that same copy again.
      const templateName = purchase.package_id ? packageById.value.get(purchase.package_id) : null
      return templateName ?? purchase.package_name
    }
  }

  const appointmentTypeId = appointmentTypeIdByInvoice.value.get(li.invoice_id)
  if (appointmentTypeId) {
    const name = appointmentTypeById.value.get(appointmentTypeId)
    if (name) return name
  }

  return t('Not identified', 'Sin identificar')
}

const byServiceHint = computed(() =>
  withCurrencySymbol(t('e.g. "Primera Visita €600, Informe €6,000" — set up under Billing → Services.', 'p. ej. "Primera Visita 600 €, Informe 6.000 €" — configúralo en Facturación → Servicios.')),
)

const byService = computed(() => {
  // Each line for the part of its receipt paid in the period.
  const share = paidShareByInvoice(filteredPayments.value, lineItems.value)
  const totals = new Map<string, number>()
  for (const li of lineItems.value) {
    const part = share.get(li.invoice_id)
    if (part === undefined) continue
    const label = lineLabel(li)
    totals.set(label, (totals.get(label) ?? 0) + li.price_cents * li.quantity * part)
  }
  return [...totals.entries()].map(([label, cents]) => ({ label, cents: Math.round(cents) })).sort((a, b) => b.cents - a.cents)
})

// What "Download PDF" reads: the sections below marked data-pdf-block,
// and the figure tiles (components/reports/Stat.vue).
const pdfRoot = ref<HTMLElement | null>(null)
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Income & Payments', 'Ingresos y pagos')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton v-if="!moneyLocked" :target="pdfRoot" :title="t('Income & Payments', 'Ingresos y pagos')" :range="range" :practitioner-id="practitionerFilter || null" :clinic-id="clinicFilter || null" />
      </div>
    </UiPageHeader>

    <div v-if="moneyLocked" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <ReportsNoPermission :reason="moneyLockReason" />
    </div>
    <div v-else ref="pdfRoot" data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <div class="flex flex-wrap items-center gap-2">
        <UiDateRangeSelect v-model="range" />
        <ReportsPractitionerClinicFilters v-model:practitioner-id="practitionerFilter" :locked-to="reportsPractitionerId" v-model:clinic-id="clinicFilter" :practitioners="practitioners" :clinics="clinics" />
      </div>

      <ReportsLoadFailed v-if="failed" @retry="retry" />
      <div v-else>

      <div class="mt-4 grid grid-cols-1 gap-y-5 border-b border-line-divider pb-6 sm:grid-cols-3">
        <ReportsStat :label="t('Total charged', 'Total facturado')" :loading="totalsLoading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900">{{ formatMoney(totalCharged) }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Total paid', 'Total pagado')" :loading="totalsLoading">
          <p data-test="income-total-paid" class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900">{{ formatMoney(totalPaid) }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Outstanding', 'Pendiente')" :loading="totalsLoading">
          <p data-test="income-outstanding" class="mt-1.5 tabular-nums text-[23px] font-semibold" :class="outstanding > 0 ? 'text-danger-text' : 'text-ink-900'">{{ formatMoney(outstanding) }}</p>
        </ReportsStat>
      </div>

      <template v-if="!totalsLoading">
        <!-- Said out loud rather than silently dropped. A filtered total that
        does not reconcile with the clinic's takings is worse than one that
        names the gap: almost all of this is PracticeHub money imported
        unallocated, which PracticeHub never attributed to anyone either. -->
        <p v-if="unattributedCents > 0" class="mt-2 text-[12px] text-ink-muted2">
          {{ t('Plus', 'Más') }} <span class="font-normal text-ink-700">{{ formatMoney(unattributedCents) }}</span>
          {{ t('in this period that no filter can attribute — money with no visit and no practitioner on the patient.', 'en este periodo que ningún filtro puede atribuir: dinero sin visita y sin profesional en el paciente.') }}
        </p>

        <!-- Money handled, not money taken. Spending credit records a payment
        of method 'credit', and for a while this page added it to the takings
        beside the cash or card the patient had originally paid it in with --
        so the same euros counted twice and "credit" appeared as a payment
        method of its own. -->
        <p v-if="creditAppliedCents > 0" class="mt-2 text-[12px] text-ink-muted2">
          {{ t('A further', 'Además') }} <span class="font-normal text-ink-700">{{ formatMoney(creditAppliedCents) }}</span>
          {{ t('was settled from credit on account — already counted as income on the day it was paid in, so it is not in the totals above.', 'se liquidó con crédito en cuenta: ya se contó como ingreso el día en que se pagó, por lo que no está en los totales de arriba.') }}
        </p>
      </template>

      <UiEmptyState
        v-if="!totalsLoading && filteredPayments.length === 0"
        class="mt-4"
        :title="t('No payments recorded yet in this range', 'Todavía no hay pagos registrados en este periodo')"
        :description="t('The charts fill in as receipts get paid.', 'Los gráficos se completarán a medida que se paguen recibos.')"
        data-pdf-block="image"
      >
        <template #icon>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" /></svg>
        </template>
      </UiEmptyState>

      <template v-else>
        <ReportsModule class="mt-4" :title="t('Revenue by month', 'Ingresos por mes')" :loading="totalsLoading">
          <div class="mt-3 h-64"><Bar :data="revenueChartData" :options="monthChartOptions" /></div>
        </ReportsModule>

        <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ReportsModule :title="t('By payment method', 'Por método de pago')" :loading="totalsLoading" chart-height="h-56">
            <div class="mt-3 h-56"><Bar :data="methodChartData" :options="barChartOptions" /></div>
          </ReportsModule>
          <ReportsModule :title="t('By practitioner', 'Por profesional')" :loading="byPractitionerLoading" skeleton="list">
            <ul class="mt-2 space-y-1.5 text-[13px]">
              <li v-for="row in byPractitioner" :key="row.label" class="flex items-center justify-between">
                <span class="text-ink-600">{{ row.label }}</span>
                <span class="tabular-nums font-normal text-ink-900">{{ formatMoney(row.cents) }}</span>
              </li>
            </ul>
          </ReportsModule>
        </div>

        <ReportsModule
          class="mt-4"
          :title="t('By service', 'Por servicio')"
          :description="byServiceHint"
          :loading="byServiceLoading"
          skeleton="list"
        >
          <ul class="mt-2 space-y-1.5 text-[13px]">
            <li v-for="row in byService" :key="row.label" class="flex items-center justify-between">
              <span class="text-ink-600">{{ row.label }}</span>
              <span class="tabular-nums font-normal text-ink-900">{{ formatMoney(row.cents) }}</span>
            </li>
          </ul>
        </ReportsModule>
      </template>
      </div>
    </div>
  </div>
</template>
