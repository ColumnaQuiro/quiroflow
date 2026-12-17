<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { isReceipt } from '../../utils/paymentReceipts'
import { classifyPaymentForFilter } from '../../utils/incomeAttribution'
const props = defineProps<{ practitionerId?: string; clinicId?: string }>()

const t = useT()
const supabase = useSupabaseClient()
const thisWeekAppointments = useThisWeekAppointments()
const loading = ref(true)

interface TypeCount { name: string; count: number }
const byType = ref<TypeCount[]>([])
const remaining = ref(0)
const estimated = ref(0)
const cancellations = ref(0)
const paymentsCents = ref(0)
const serviceCents = ref(0)
const latest = useLatestRun()

async function load() {
  const isStale = latest.start()
  loading.value = true
  const { from, to } = getWeekRange()
  const { from: fromDate, to: toDate } = rangeBounds({ from, to })
  const now = new Date()

  // Left-joined, not inner: a payment with no invoice (money on account,
  // possible since 0170) is still money taken this week, and an inner join
  // would drop it. No invoice means nothing to void.
  //
  // Everything this widget reads in three requests side by side: the week's
  // appointments (shared with the other this-week widgets), its payments and
  // its invoices -- each carrying the visit and the patient whose money it
  // is, and the invoices their line items. Those used to follow one after
  // another, then a round of lookups by id for the practitioner filter, then
  // the line items by invoice id: up to six round-trips in series.
  type Who = { id: string; practitioner_id: string | null; clinic_id: string | null }
  type Patient = { id: string; default_practitioner_id: string | null; clinic_id: string | null }
  type PaymentRow = { amount_cents: number; method: string; patient_id: string | null; invoices: { status: string; appointment_id: string | null; appointments: Who | null } | null; patients: Patient | null }
  type InvoiceRow = { id: string; appointment_id: string | null; patient_id: string | null; appointments: Who | null; patients: Patient | null; invoice_line_items: { price_cents: number; quantity: number }[] }
  const [appointments, { data: paymentData, error: paymentError }, { data: invoiceData, error: invoiceError }] = await Promise.all([
    thisWeekAppointments(props.practitionerId, props.clinicId),
    supabase
      .from('payments')
      .select('amount_cents, method, patient_id, invoices!payments_invoice_id_fkey(status, appointment_id, appointments!invoices_appointment_id_fkey(id, practitioner_id, clinic_id)), patients!payments_patient_id_fkey(id, default_practitioner_id, clinic_id)')
      .gte('paid_at', fromDate.toISOString())
      .lte('paid_at', toDate.toISOString()),
    supabase
      .from('invoices')
      .select('id, appointment_id, patient_id, appointments!invoices_appointment_id_fkey(id, practitioner_id, clinic_id), patients!invoices_patient_id_fkey(id, default_practitioner_id, clinic_id), invoice_line_items(price_cents, quantity)')
      .neq('status', 'void')
      .gte('created_at', fromDate.toISOString())
      .lte('created_at', toDate.toISOString()),
  ])
  if (isStale()) return
  // Read as no money at all otherwise: "0,00 €" taken, on a failed request.
  if (paymentError || invoiceError) throw paymentError ?? invoiceError

  const typeCounts = new Map<string, number>()
  let remainingCount = 0
  let estimatedCount = 0
  let cancelledCount = 0
  for (const appt of appointments) {
    if (appt.status === 'cancelled') cancelledCount++
    if (appt.status === 'booked' || appt.status === 'completed') estimatedCount++
    if (appt.status === 'booked' && new Date(appt.starts_at) > now) remainingCount++
    if (appt.status === 'completed') {
      const name = appt.appointment_types?.name ?? t('No type', 'Sin tipo')
      typeCounts.set(name, (typeCounts.get(name) ?? 0) + 1)
    }
  }
  byType.value = [...typeCounts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
  remaining.value = remainingCount
  estimated.value = estimatedCount
  cancellations.value = cancelledCount

  let payments = (paymentData ?? []) as unknown as PaymentRow[]
  let invoicesThisWeek = (invoiceData ?? []) as unknown as InvoiceRow[]

  // The appointment counts above always honoured the practitioner filter;
  // the money below did not, so a practitioner's dashboard ("own" scope, or
  // anyone picking a name) showed their visits beside the whole clinic's
  // takings. Attributed with the rule every income figure uses
  // (utils/incomeAttribution): the visit's practitioner, else the patient's.
  if (props.practitionerId || props.clinicId) {
    const apptById = new Map<string, Who>()
    const patientById = new Map<string, Patient>()
    for (const p of payments) {
      if (p.invoices?.appointments) apptById.set(p.invoices.appointments.id, p.invoices.appointments)
      if (p.patients) patientById.set(p.patients.id, p.patients)
    }
    for (const i of invoicesThisWeek) {
      if (i.appointments) apptById.set(i.appointments.id, i.appointments)
      if (i.patients) patientById.set(i.patients.id, i.patients)
    }
    const matches = (appointmentId: string | null | undefined, patientId: string | null) =>
      classifyPaymentForFilter({
        practitionerId: props.practitionerId,
        clinicId: props.clinicId,
        appointment: appointmentId ? (apptById.get(appointmentId) ?? null) : null,
        patient: patientId ? (patientById.get(patientId) ?? null) : null,
      }) === 'matches'
    payments = payments.filter((p) => matches(p.invoices?.appointment_id, p.patient_id))
    invoicesThisWeek = invoicesThisWeek.filter((i) => matches(i.appointment_id, i.patient_id))
  }

  // Takings, so credit and write-off rows are out -- see utils/paymentReceipts.
  paymentsCents.value = payments
    .filter((p) => p.invoices?.status !== 'void')
    .filter((p) => isReceipt(p.method))
    .reduce((sum, p) => sum + p.amount_cents, 0)

  serviceCents.value = invoicesThisWeek.flatMap((i) => i.invoice_line_items).reduce((sum, l) => sum + l.price_cents * l.quantity, 0)

  loading.value = false
}
onMounted(load)
watch(() => [props.practitionerId, props.clinicId], load)

function euros(cents: number) {
  return `${formatMoney(cents)}`
}
</script>

<template>
  <div v-if="loading" class="space-y-2">
    <div v-for="i in 5" :key="i" class="flex items-center justify-between py-1.5">
      <UiSkeleton class="h-3 w-28 rounded-ctlSm" />
      <UiSkeleton class="h-3 w-10 rounded-ctlSm" />
    </div>
  </div>
  <div v-else>
    <ul class="divide-y divide-line-row2 text-[13px]">
      <li class="flex items-center justify-between py-1.5">
        <span class="text-ink-700">{{ t('Visits still to come', 'Visitas por venir') }}</span>
        <span class="tabular-nums text-[12.5px] text-ink-900">{{ remaining }}</span>
      </li>
      <li class="flex items-center justify-between py-1.5">
        <span class="text-ink-700">{{ t('Visits booked or done', 'Visitas reservadas o hechas') }}</span>
        <span class="tabular-nums text-[12.5px] text-ink-900">{{ estimated }}</span>
      </li>
      <li class="flex items-center justify-between py-1.5">
        <span class="text-ink-700">{{ t('Collected', 'Cobrado') }}</span>
        <span class="tabular-nums text-[12.5px] text-ink-900">{{ euros(paymentsCents) }}</span>
      </li>
      <li class="flex items-center justify-between py-1.5">
        <span class="text-ink-700">{{ t('Services invoiced', 'Servicios facturados') }}</span>
        <span class="tabular-nums text-[12.5px] text-ink-900">{{ euros(serviceCents) }}</span>
      </li>
      <li class="flex items-center justify-between py-1.5">
        <span class="text-ink-700">{{ t('Cancellations', 'Cancelaciones') }}</span>
        <span class="tabular-nums text-[12.5px]" :class="cancellations > 0 ? 'text-danger-text' : 'text-ink-900'">{{ cancellations }}</span>
      </li>
    </ul>
    <div v-if="byType.length > 0" class="mt-2 border-t border-line-row2 pt-2">
      <p class="mb-1 text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('By type', 'Por tipo') }}</p>
      <div v-for="bt in byType" :key="bt.name" class="flex items-center justify-between py-0.5 text-[12.5px]">
        <span class="text-ink-muted2">{{ bt.name }}</span>
        <span class="tabular-nums text-ink-600">{{ bt.count }}</span>
      </div>
    </div>
  </div>
</template>
