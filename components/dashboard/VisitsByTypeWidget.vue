<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { isReceipt } from '../../utils/paymentReceipts'
import { practitionerForPayment, visitBehind } from '../../utils/incomeAttribution'
import { rangeBounds, type DateRange } from '../../composables/useDateRangePresets'
import { fetchAllRows } from '../../composables/useFetchAllRows'
import { visitTypeRows, type VisitTally } from '../../utils/visitTypeCounts'

// "Visitas por tipo": the visits done in the Panel's period, by type, and what
// was collected -- the figures a clinic used to add up by hand at the end of
// the day. Counted as "Hoy en la clínica" counts them (useVisitsByType), and
// the money as the Panel's own "Cobrado" (usePanelFigures).
const props = defineProps<{ dateRange: DateRange; practitionerId?: string }>()

const t = useT()
const supabase = useSupabaseClient()
const visitsByType = useVisitsByType()
const latest = useLatestRun()
const loading = ref(true)
const tally = ref<VisitTally | null>(null)
const collectedCents = ref(0)

interface PaymentRow {
  amount_cents: number
  method: string
  invoices: { status: string; appointment_id: string | null; appointments: { id: string; practitioner_id: string | null; clinic_id: string | null } | null } | null
  patients: { id: string; default_practitioner_id: string | null; clinic_id: string | null } | null
}

async function load() {
  const isStale = latest.start()
  loading.value = true
  const { from, to } = rangeBounds(props.dateRange)
  const who = props.practitionerId || null
  const [visits, payments] = await Promise.all([
    visitsByType({ from, until: new Date(to.getTime() + 1), practitionerId: who }),
    fetchAllRows<PaymentRow>(
      (first, last) =>
        supabase
          .from('payments')
          .select('amount_cents, method, invoices!payments_invoice_id_fkey(status, appointment_id, appointments!invoices_appointment_id_fkey(id, practitioner_id, clinic_id)), patients!payments_patient_id_fkey(id, default_practitioner_id, clinic_id)')
          .gte('paid_at', from.toISOString())
          .lte('paid_at', to.toISOString())
          .order('id')
          .range(first, last) as unknown as PromiseLike<{ data: PaymentRow[] | null; error: unknown }>,
    ),
  ])
  if (isStale()) return
  const ownerOf = (p: PaymentRow) => practitionerForPayment({ appointment: visitBehind(p.invoices?.appointment_id, p.invoices?.appointments, p.patients), patient: p.patients })
  tally.value = visits
  collectedCents.value = payments.filter((p) => p.invoices?.status !== 'void' && isReceipt(p.method) && (!who || ownerOf(p) === who)).reduce((sum, p) => sum + p.amount_cents, 0)
  loading.value = false
}
onMounted(load)
watch(() => [props.dateRange.from, props.dateRange.to, props.practitionerId], load)

const rows = computed(() => (tally.value ? visitTypeRows(tally.value, t) : []))
const missed = computed(() => {
  const n = tally.value?.firstMissed ?? 0
  return n === 0 ? '' : n === 1 ? t('1 did not come', '1 no vino') : t(`${n} did not come`, `${n} no vinieron`)
})
</script>

<template>
  <div v-if="loading" class="space-y-2">
    <div v-for="i in 7" :key="i" class="flex items-center justify-between py-1.5">
      <UiSkeleton class="h-3.5 w-28 rounded-ctlSm" />
      <UiSkeleton class="h-3.5 w-10 rounded-ctlSm" />
    </div>
  </div>
  <!-- A table, so the PDF prints it as one (utils/reportPdf). -->
  <div v-else data-pdf-block="table" data-cy="visits-by-type">
    <table class="w-full text-[14px] text-ink-900">
      <thead class="sr-only">
        <tr>
          <th scope="col">{{ t('Type', 'Tipo') }}</th>
          <th scope="col">{{ t('Visits', 'Visitas') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.key" class="border-b border-line-row" :data-cy="`visits-by-type-${row.key}`">
          <th scope="row" class="py-[11px] text-left font-normal">{{ row.label }}<span v-if="row.key === 'first' && missed" class="text-[12.5px] text-ink-muted" data-cy="visits-by-type-missed">{{ ` ${missed}` }}</span></th>
          <td class="py-[11px] text-right font-medium tabular-nums" :class="row.n === 0 ? 'text-ink-muted' : ''">{{ row.n }}</td>
        </tr>
        <tr class="border-b border-line-row" data-cy="visits-by-type-total">
          <th scope="row" class="py-[11px] text-left font-normal">{{ t('Total', 'Total') }}</th>
          <td class="py-[11px] text-right font-semibold tabular-nums">{{ tally!.total }}</td>
        </tr>
        <tr data-cy="visits-by-type-collected">
          <th scope="row" class="pt-3.5 text-left font-normal">{{ t('Collected', 'Cobrado') }}</th>
          <td class="pt-3.5 text-right text-[20px] font-semibold tabular-nums">{{ formatMoney(collectedCents) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
