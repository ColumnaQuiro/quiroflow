<script setup lang="ts">
import { formatEur } from '~/utils/billing'
import { rangeBounds } from '~/composables/useDateRangePresets'
import { isReceipt } from '~/utils/paymentReceipts'
import { classifyPaymentForFilter, practitionerForPayment } from '~/utils/incomeAttribution'

interface PaymentRow {
  id: string
  amount_cents: number
  method: string
  paid_at: string
  // Never null, and the reason the Patient column works for a payment that
  // settles no invoice. This page used to reach the patient through the
  // invoice, so a bono purchase or an on-account top-up -- neither of which
  // raises one -- rendered "Unknown" and linked to /patients/undefined. So
  // did all 3,262 payments imported from PracticeHub, which carry no invoice
  // either: every day before mid-September was a page of "Unknown".
  patient_id: string
  // What the money was for -- 'visit', 'bono', 'membership', 'on_account'.
  // Null on everything imported from PracticeHub, which never recorded it.
  purpose: string | null
  invoice_id: string | null
  invoices?: { status: string } | null
}
interface InvoiceRow { id: string; invoice_number: string; patient_id: string; is_refund: boolean; appointment_id: string | null }
// default_practitioner_id and clinic_id are here for attribution, not for
// display: they are what answers "whose money is this" for a payment with no
// visit behind it. See utils/incomeAttribution.
interface PatientRow { id: string; first_name: string; last_name: string | null; default_practitioner_id: string | null; clinic_id: string | null }
interface AppointmentRow { id: string; practitioner_id: string | null; clinic_id: string | null }
interface TeamMemberRow { id: string; full_name: string }

const supabase = useSupabaseClient()
const { practitioners, clinics, load: loadFilterOptions } = useReportFilterOptions()
const t = useT()

function todayISO() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const dateStr = ref(todayISO())
// reports_own_only: pinned to the viewer, with the picker hidden (useOwnScope).
const { reportsPractitionerId } = useOwnScope()
// Pinned to someone who sees no patients: there is no money to show, so say so (useReportMoneyLock).
const { locked: moneyLocked, reason: moneyLockReason } = useReportMoneyLock()
const practitionerFilter = ref(reportsPractitionerId.value ?? '')
const clinicFilter = ref('')
const loading = ref(true)
const payments = ref<PaymentRow[]>([])
const invoices = ref<InvoiceRow[]>([])
const patients = ref<PatientRow[]>([])
const appointments = ref<AppointmentRow[]>([])
const teamMembers = ref<TeamMemberRow[]>([])

function eur(cents: number) {
  return `${formatEur(cents)}`
}
function shiftDay(days: number) {
  const d = new Date(`${dateStr.value}T00:00:00`)
  d.setDate(d.getDate() + days)
  dateStr.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// A day picked while this is in flight starts another run; only the latest
// may write, or clicking through days quickly shows one day's rows under
// another's date.
let run = 0
async function load() {
  if (moneyLocked.value) return
  const mine = ++run
  loading.value = true
  const { from, to } = rangeBounds({ from: dateStr.value, to: dateStr.value })

  // One request. Each payment carries the invoice it settles (its number, and
  // through it the appointment, which is whose money it is) and the patient
  // it was taken from. They used to be three more round-trips after this one
  // -- invoices by id, then appointments by id, and patients by id -- all
  // passing the day's ids back in the URL.
  //
  // Patients come off the payments, not off the invoices they settle. Half
  // this page's rows settle no invoice at all, and those are exactly the
  // ones whose patient went missing when the list was built the other way
  // round.
  //
  // The practitioner comes from the invoice's linked appointment, same as
  // reports/income.vue -- neither payments nor invoices carry the column
  // directly. Read on every load, not only when a filter is set: the
  // Practitioner COLUMN reads the same map.
  type DayPaymentRow = Omit<PaymentRow, 'invoices'> & {
    invoices: (InvoiceRow & { status: string; appointments: AppointmentRow | null }) | null
    patients: PatientRow | null
  }
  const { data: p } = (await supabase
    .from('payments')
    .select(
      'id, amount_cents, method, paid_at, patient_id, purpose, invoice_id, invoices!payments_invoice_id_fkey(status, id, invoice_number, patient_id, is_refund, appointment_id, appointments!invoices_appointment_id_fkey(id, practitioner_id, clinic_id)), patients!payments_patient_id_fkey(id, first_name, last_name, default_practitioner_id, clinic_id)',
    )
    .gte('paid_at', from.toISOString())
    .lte('paid_at', to.toISOString())
    .order('paid_at')) as unknown as { data: DayPaymentRow[] | null }
  // The void rule moved out of the query when the join went from inner to
  // left: a payment with no invoice has nothing to void and must survive it.
  const kept = (p ?? []).filter((row) => row.invoices?.status !== 'void')
  const dayPayments: PaymentRow[] = kept.map(({ invoices: invoice, patients: _patient, ...row }) => ({ ...row, invoices: invoice ? { status: invoice.status } : null }))
  const invoiceById = new Map<string, InvoiceRow>()
  const appointmentById = new Map<string, AppointmentRow>()
  const patientById = new Map<string, PatientRow>()
  for (const row of kept) {
    if (row.invoices) {
      const { appointments: appointment, status: _status, ...invoice } = row.invoices
      invoiceById.set(invoice.id, invoice)
      if (appointment) appointmentById.set(appointment.id, appointment)
    }
    if (row.patients) patientById.set(row.patients.id, row.patients)
  }
  const inv = [...invoiceById.values()]
  const appts = [...appointmentById.values()]
  const pats = [...patientById.values()]
  if (mine !== run) return
  payments.value = dayPayments
  invoices.value = inv
  appointments.value = appts
  patients.value = pats
  loading.value = false
}

onMounted(() => {
  load()
  loadFilterOptions()
  ensurePaymentMethodsLoaded()
  supabase.from('team_members').select('id, full_name').then(({ data }) => { teamMembers.value = data ?? [] })
})
// Only the day refetches. The practitioner and clinic filters are applied by
// filteredPayments below, against maps load() has already built.
watch(dateStr, load)

const invoiceById = computed(() => new Map(invoices.value.map((row) => [row.id, row])))
const patientById = computed(() => new Map(patients.value.map((row) => [row.id, row])))
const appointmentById = computed(() => new Map(appointments.value.map((row) => [row.id, row])))
const memberById = computed(() => new Map(teamMembers.value.map((row) => [row.id, row.full_name])))

// A payment settling no particular charge has no invoice to name, and shows
// a dash in the Invoice column rather than a broken lookup.
function invoiceFor(payment: PaymentRow) {
  return payment.invoice_id ? invoiceById.value.get(payment.invoice_id) : undefined
}

function apptFor(payment: PaymentRow) {
  const invoice = payment.invoice_id ? invoiceById.value.get(payment.invoice_id) : undefined
  return invoice?.appointment_id ? appointmentById.value.get(invoice.appointment_id) : undefined
}
// The same rule reports/income.vue filters by, rather than this page's own
// copy. The old one required an appointment and dropped anything without one,
// so filtering the day sheet to a practitioner hid every bono they had sold
// and every refund they had given -- the rows least likely to be noticed
// missing, because the ones that remain still add up to something.
const filteredPayments = computed(() =>
  payments.value.filter(
    (row) =>
      classifyPaymentForFilter({
        practitionerId: practitionerFilter.value || undefined,
        clinicId: clinicFilter.value || undefined,
        appointment: apptFor(row) ?? null,
        patient: patientById.value.get(row.patient_id) ?? null,
      }) === 'matches',
  ),
)

// payments.patient_id is not null, so the only way this misses now is a
// patient row the reader cannot see -- a practitioner scoped to their own
// patients reading a colleague's takings. That is the case "Unknown" is
// actually for; it used to mean "this payment has no invoice", which was
// most of them.
function patientName(patientId: string) {
  const p = patientById.value.get(patientId)
  return p ? `${p.first_name} ${p.last_name ?? ''}`.trim() : t('Unknown', 'Desconocido')
}
// Whose money this is, by the same chain Income answers with: the visit when
// there is one, the patient's own practitioner when there is not.
//
// It used to stop at the visit, so a bono, a refund and money on account --
// none of which has an appointment by design -- all read "Sin asignar" on a
// day the clinic knew perfectly well whose patients they were. On 24 Sep 2026
// that was three of nine rows, and all three patients had a practitioner.
//
// This makes the column an attribution rather than a record of who performed
// the visit: a bono sold by one practitioner to another's patient counts to
// the patient's. That is the trade Income already made, and one word meaning
// two things on two money screens was worse than either meaning alone.
function practitionerName(payment: PaymentRow) {
  const practitionerId = practitionerForPayment({
    appointment: apptFor(payment) ?? null,
    patient: patientById.value.get(payment.patient_id) ?? null,
  })
  return practitionerId ? (memberById.value.get(practitionerId) ?? t('Unknown', 'Desconocido')) : t('Unassigned', 'Sin asignar')
}
function time(iso: string) {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// This page is read at the end of the day against what is in the drawer and
// what the card terminal says, so it counts only what arrived -- see
// utils/paymentReceipts. Credit spent today is listed in the table below,
// because it happened and staff will look for it, and totalled separately so
// the rows still add up to the cards.
const receipts = computed(() => filteredPayments.value.filter((row) => isReceipt(row.method)))
const netCents = computed(() => receipts.value.reduce((sum, row) => sum + row.amount_cents, 0))
const creditAppliedCents = computed(() =>
  filteredPayments.value.filter((row) => row.method === 'credit').reduce((sum, row) => sum + row.amount_cents, 0),
)
const byMethod = computed(() => {
  const totals = new Map<string, number>()
  for (const row of receipts.value) totals.set(row.method, (totals.get(row.method) ?? 0) + row.amount_cents)
  return [...totals.entries()].map(([method, cents]) => ({ method, cents })).sort((a, b) => b.cents - a.cents)
})

// Cash-up is done one drawer at a time -- the cash against the till, the
// cards against the terminal's slip, the transfers against the bank -- so the
// table can be narrowed to one method. The tiles above keep the whole day;
// only the list and its total follow this. Kept when the day changes, so the
// same method can be walked back through the week.
const methodFilter = ref('')
const methodsToday = computed(() => {
  const seen = new Set(filteredPayments.value.map((row) => row.method))
  if (methodFilter.value) seen.add(methodFilter.value)
  return [...seen].sort((a, b) => labelForMethod(a).localeCompare(labelForMethod(b)))
})
const tableRows = computed(() => (methodFilter.value ? filteredPayments.value.filter((row) => row.method === methodFilter.value) : filteredPayments.value))
const tableTotalCents = computed(() => tableRows.value.reduce((sum, row) => sum + row.amount_cents, 0))
function toggleMethod(method: string) {
  methodFilter.value = methodFilter.value === method ? '' : method
}

// Stored keys are not labels: "transfer" and "write_off" were rendered raw in
// the cards and in every row of the table.
const { ensureLoaded: ensurePaymentMethodsLoaded, labelFor: labelForMethod } = usePaymentMethods()

// What the money was for, beside how it arrived. Two card payments of the
// same amount on the same morning are a double charge or a visit plus a
// prepayment, and nothing on this page said which.
const { purposeLabelFor } = usePaymentPurpose()

// What "Download PDF" reads: the sections below marked data-pdf-block,
// and the figure tiles (components/reports/Stat.vue).
const pdfRoot = ref<HTMLElement | null>(null)
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Daily Transactions', 'Transacciones del día')" :meta="t('Every payment and refund recorded on a given day, for end-of-day cash reconciliation.', 'Todos los pagos y reembolsos registrados en un día, para el cuadre de caja.')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <ReportsPdfButton v-if="!moneyLocked" :target="pdfRoot" :title="t('Daily Transactions', 'Transacciones del día')" :day="dateStr" :practitioner-id="practitionerFilter || null" :clinic-id="clinicFilter || null" />
      </div>
    </PageHeader>

    <div v-if="moneyLocked" class="flex-1 overflow-y-auto bg-surface-page px-4 pb-10 pt-[18px] sm:px-6">
      <ReportsNoPermission :reason="moneyLockReason" />
    </div>
    <div v-else ref="pdfRoot" class="flex-1 overflow-y-auto bg-surface-page px-4 pb-10 pt-[18px] sm:px-6">
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex items-center gap-1 rounded-ctl border border-line-control bg-surface">
          <button type="button" class="flex h-8 w-8 items-center justify-center text-ink-muted2 hover:text-ink-700 touch:h-11 touch:w-11" :aria-label="t('Previous day', 'Día anterior')" @click="shiftDay(-1)"><UiChevron dir="left" /></button>
          <input v-model="dateStr" type="date" :aria-label="t('Day', 'Día')" class="h-8 border-0 bg-transparent px-1 tabular-nums text-[12.5px] text-ink-700 focus:outline-none touch:h-11" />
          <button type="button" class="flex h-8 w-8 items-center justify-center text-ink-muted2 hover:text-ink-700 touch:h-11 touch:w-11" :aria-label="t('Next day', 'Día siguiente')" @click="shiftDay(1)"><UiChevron dir="right" /></button>
        </div>
        <UiBtn size="sm" class="touch:h-11" @click="dateStr = todayISO()">{{ t('Today', 'Hoy') }}</UiBtn>
        <ReportsPractitionerClinicFilters v-model:practitioner-id="practitionerFilter" :locked-to="reportsPractitionerId" v-model:clinic-id="clinicFilter" :practitioners="practitioners" :clinics="clinics" />
      </div>

      <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <ReportsStat :label="t('Net collected', 'Neto cobrado')" :loading="loading">
          <p data-test="daily-net-collected" class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900">{{ eur(netCents) }}</p>
        </ReportsStat>
        <template v-if="!loading">
          <button
            v-for="row in byMethod"
            :key="row.method"
            type="button"
            :aria-pressed="methodFilter === row.method"
            :data-cy="`daily-method-tile-${row.method}`"
            class="rounded-card border bg-surface p-4 text-left shadow-card transition-colors hover:border-line-control"
            :class="methodFilter === row.method ? 'border-brand ring-1 ring-brand' : 'border-line'"
            :title="t('Show only these payments', 'Ver solo estos pagos')"
            @click="toggleMethod(row.method)"
          >
            <p class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted2">{{ labelForMethod(row.method) }}</p>
            <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900">{{ eur(row.cents) }}</p>
          </button>
          <!-- Deliberately outside "Net collected": this money was collected
          on whatever day the patient paid it in, and counting it again here
          would make the day's takings disagree with the drawer. -->
          <div v-if="creditAppliedCents > 0" class="rounded-card border border-dashed border-line-control bg-surface p-4 shadow-card">
            <p class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted2">{{ t('Credit applied', 'Crédito aplicado') }}</p>
            <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-muted2">{{ eur(creditAppliedCents) }}</p>
            <p class="mt-1 text-[11px] text-ink-faint2">{{ t('Not money in today', 'No es dinero que entra hoy') }}</p>
          </div>
        </template>
      </div>

      <div v-if="(!loading && methodsToday.length > 1) || methodFilter" class="mt-4 flex flex-wrap items-center gap-2">
        <span id="method-filter-label" class="text-[12.5px] font-normal text-ink-muted2">{{ t('Method', 'Método') }}</span>
        <div role="radiogroup" aria-labelledby="method-filter-label" class="inline-flex flex-wrap gap-0.5 rounded-[9px] bg-chip-bg p-[3px]">
          <button
            v-for="m in ['', ...methodsToday]"
            :key="m || 'all'"
            type="button"
            role="radio"
            :aria-checked="methodFilter === m"
            :data-cy="`daily-method-${m || 'all'}`"
            class="rounded-[7px] px-3 py-1 text-[13px] font-normal transition-colors touch:py-2"
            :class="methodFilter === m ? 'bg-surface text-ink-900 shadow-sm' : 'text-ink-muted2 hover:text-ink-700'"
            @click="methodFilter = m"
          >
            {{ m ? labelForMethod(m) : t('All', 'Todos') }}
          </button>
        </div>
        <span v-if="methodFilter" data-test="daily-method-total" class="text-[12.5px] text-ink-muted2">
          {{ t(`${tableRows.length} payments`, `${tableRows.length} pagos`) }} · <span class="tabular-nums font-normal text-ink-900">{{ eur(tableTotalCents) }}</span>
        </span>
      </div>

      <div class="mt-4 overflow-x-auto rounded-card border border-line bg-surface shadow-card" data-pdf-block="table" :data-pdf-title="t('Transactions', 'Transacciones')">
        <table class="w-full min-w-[720px] text-[13px]">
          <thead class="border-b border-line bg-surface-subtle text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-muted2">
            <tr>
              <th class="px-4 py-2">{{ t('Time', 'Hora') }}</th>
              <th class="px-4 py-2">{{ t('Patient', 'Paciente') }}</th>
              <th class="px-4 py-2">{{ t('Receipt', 'Recibo') }}</th>
              <th class="px-4 py-2">{{ t('For', 'Concepto') }}</th>
              <th class="px-4 py-2">{{ t('Practitioner', 'Profesional') }}</th>
              <th class="px-4 py-2">{{ t('Method', 'Método') }}</th>
              <th class="px-4 py-2 text-right">{{ t('Amount', 'Importe') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-row">
            <ReportsTableSkeletonRows v-if="loading" :cols="7" :rows="4" />
            <tr v-else-if="tableRows.length === 0">
              <td colspan="7" class="px-4 py-6 text-center text-ink-faint2">
                {{ methodFilter ? t('No payments by this method on this day.', 'Sin pagos con este método este día.') : t('No transactions on this day.', 'Sin transacciones este día.') }}
              </td>
            </tr>
            <tr v-for="row in loading ? [] : tableRows" :key="row.id">
              <td class="px-4 py-2.5 tabular-nums text-[12.5px] text-ink-muted2">{{ time(row.paid_at) }}</td>
              <td class="px-4 py-2.5 text-ink-900">
                <NuxtLink :to="`/patients/${row.patient_id}`" class="hover:text-brand-text">
                  {{ patientName(row.patient_id) }}
                </NuxtLink>
              </td>
              <td class="px-4 py-2.5 text-ink-muted2">
                <span class="tabular-nums text-[12.5px]">{{ invoiceFor(row)?.invoice_number ?? '—' }}</span>
                <UiPill v-if="invoiceFor(row)?.is_refund" tone="danger" class="ml-1.5">{{ t('refund', 'reembolso') }}</UiPill>
              </td>
              <td class="px-4 py-2.5 text-ink-muted2">
                <UiPill v-if="purposeLabelFor(row.purpose)">{{ purposeLabelFor(row.purpose) }}</UiPill>
                <span v-else>—</span>
              </td>
              <td class="px-4 py-2.5 text-ink-muted2">{{ practitionerName(row) }}</td>
              <td class="px-4 py-2.5 text-ink-muted2">{{ labelForMethod(row.method) }}</td>
              <td class="px-4 py-2.5 text-right tabular-nums" :class="row.amount_cents < 0 ? 'text-danger-text' : 'text-ink-900'">{{ eur(row.amount_cents) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
