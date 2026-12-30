import type { Ref } from 'vue'
import { isReceipt } from '../utils/paymentReceipts'
import { practitionerForPayment, visitBehind } from '../utils/incomeAttribution'
import { fetchAllRows } from './useFetchAllRows'
import { previousSoFar } from '../utils/periodShift'
import { rangeBounds, type DateRange } from './useDateRangePresets'

// Every figure on the Panel for one period and (optionally) one practitioner:
// the row of five, the visits per day and the "Por profesional" table. They
// were nine widgets reading overlapping rows on their own; here they are one
// read of the period's appointments, payments and invoices, counted the way
// those widgets counted:
//
//   - a visit is an appointment booked or completed (VisitSummaryWidget);
//     cancelled and no-show do not count, and "upcoming" is booked and later
//     than now;
//   - collected is receipts only (utils/paymentReceipts), not voided, and the
//     delta compares the same part of the period before (previousSoFar) -- up
//     to now, not to the end of a week or month that has not happened yet;
//   - pending is what is still unpaid on the invoices raised in the period,
//     per invoice against its own payments (see IncomeMiniWidget for why);
//   - whose money a payment is follows utils/incomeAttribution: the visit's
//     practitioner, else the patient's own;
//   - active patients is dashboard_active_patients, seen in the last 90 days
//     (ActivePatientsWidget);
//   - absences are no-shows, as a share of the visits already finished.
export const PANEL_ACTIVE_DAYS = 90

interface Who { id: string; practitioner_id: string | null; clinic_id: string | null }
interface PatientRef { id: string; default_practitioner_id: string | null; clinic_id: string | null }
interface AppointmentRow { id: string; starts_at: string; status: string; practitioner_id: string | null }
interface PaymentRow {
  amount_cents: number
  method: string
  paid_at: string
  patient_id: string | null
  invoices: { status: string; appointment_id: string | null; appointments: Who | null } | null
  patients: PatientRef | null
}
interface InvoiceRow {
  id: string
  total_cents: number
  status: string
  appointment_id: string | null
  patient_id: string | null
  appointments: Who | null
  patients: PatientRef | null
  payments: { amount_cents: number }[]
}

export interface PanelDay {
  date: string
  visits: number
  isToday: boolean
}
export interface PanelPractitionerRow {
  id: string | null
  visits: number
  collectedCents: number
}
export interface PanelFigures {
  visits: number
  upcoming: number
  collectedCents: number
  /** null: nothing was collected in the period before, so there is no trend to state. */
  collectedDeltaPct: number | null
  pendingCents: number
  pendingInvoices: number
  activePatients: number
  totalPatients: number
  noShows: number
  /** null: no visit in the period has finished yet. */
  noShowPct: number | null
  days: PanelDay[]
  byPractitioner: PanelPractitionerRow[]
}

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function usePanelFigures(range: Ref<DateRange>, practitionerId: Ref<string | undefined>, period?: Ref<string>) {
  const supabase = useSupabaseClient()
  const figures = ref<PanelFigures | null>(null)
  const loading = ref(true)
  const failed = ref(false)
  const latest = useLatestRun()

  async function load() {
    const isStale = latest.start()
    loading.value = true
    failed.value = false
    try {
      const result = await read()
      if (isStale()) return
      figures.value = result
    } catch (error) {
      if (isStale()) return
      console.error('[dashboard] figures', error)
      failed.value = true
    }
    loading.value = false
  }

  async function read(): Promise<PanelFigures> {
    const now = new Date()
    const { from, to } = rangeBounds(range.value)
    const previous = previousSoFar(from, new Date(Math.min(to.getTime(), now.getTime())), period?.value)
    const who = practitionerId.value || null

    const appointmentsQuery = () => {
      let query = supabase.from('appointments').select('id, starts_at, status, practitioner_id').is('deleted_at', null).gte('starts_at', from.toISOString()).lte('starts_at', to.toISOString())
      if (who) query = query.eq('practitioner_id', who)
      return query
    }
    const cutoff = new Date(now)
    cutoff.setDate(cutoff.getDate() - PANEL_ACTIVE_DAYS)
    let patientsCount = supabase.from('patients').select('id', { count: 'exact', head: true })
    if (who) patientsCount = patientsCount.eq('default_practitioner_id', who)

    const [appointments, payments, invoices, { count: totalPatients, error: countError }, active] = await Promise.all([
      fetchAllRows<AppointmentRow>((f, t) => appointmentsQuery().range(f, t) as unknown as PromiseLike<{ data: AppointmentRow[] | null; error: unknown }>),
      fetchAllRows<PaymentRow>(
        (f, t) =>
          supabase
            .from('payments')
            .select('amount_cents, method, paid_at, patient_id, invoices!payments_invoice_id_fkey(status, appointment_id, appointments!invoices_appointment_id_fkey(id, practitioner_id, clinic_id)), patients!payments_patient_id_fkey(id, default_practitioner_id, clinic_id)')
            .gte('paid_at', previous.from.toISOString())
            .lte('paid_at', to.toISOString())
            .range(f, t) as unknown as PromiseLike<{ data: PaymentRow[] | null; error: unknown }>,
      ),
      fetchAllRows<InvoiceRow>(
        (f, t) =>
          supabase
            .from('invoices')
            .select('id, total_cents, status, appointment_id, patient_id, appointments!invoices_appointment_id_fkey(id, practitioner_id, clinic_id), patients!invoices_patient_id_fkey(id, default_practitioner_id, clinic_id), payments!payments_invoice_id_fkey(amount_cents)')
            .neq('status', 'void')
            .gte('created_at', from.toISOString())
            .lte('created_at', to.toISOString())
            .range(f, t) as unknown as PromiseLike<{ data: InvoiceRow[] | null; error: unknown }>,
      ),
      patientsCount,
      supabase.rpc('dashboard_active_patients' as never, { p_since: cutoff.toISOString(), p_practitioner_id: who } as never),
    ])
    if (countError) throw countError
    if (active.error) throw active.error

    // Visits, per day and per practitioner.
    const days: PanelDay[] = []
    const today = isoDay(now)
    for (const d = new Date(`${range.value.from}T00:00:00`); isoDay(d) <= range.value.to; d.setDate(d.getDate() + 1)) {
      days.push({ date: isoDay(d), visits: 0, isToday: isoDay(d) === today })
    }
    const dayIndex = new Map(days.map((d, i) => [d.date, i]))
    const rows = new Map<string | null, PanelPractitionerRow>()
    const rowFor = (id: string | null) => {
      let row = rows.get(id)
      if (!row) rows.set(id, (row = { id, visits: 0, collectedCents: 0 }))
      return row
    }
    let visits = 0
    let upcoming = 0
    let completed = 0
    let noShows = 0
    for (const a of appointments) {
      if (a.status === 'no_show') noShows++
      if (a.status === 'completed') completed++
      if (a.status !== 'booked' && a.status !== 'completed') continue
      visits++
      if (a.status === 'booked' && new Date(a.starts_at) > now) upcoming++
      const i = dayIndex.get(isoDay(new Date(a.starts_at)))
      if (i !== undefined) days[i].visits++
      rowFor(a.practitioner_id).visits++
    }

    // Money: receipts only, attributed to a practitioner.
    const ownerOf = (p: PaymentRow) => practitionerForPayment({ appointment: visitBehind(p.invoices?.appointment_id, p.invoices?.appointments, p.patients), patient: p.patients })
    const counted = payments.filter((p) => p.invoices?.status !== 'void' && isReceipt(p.method) && (!who || ownerOf(p) === who))
    let collectedCents = 0
    let previousCents = 0
    for (const p of counted) {
      if (new Date(p.paid_at) >= from) {
        collectedCents += p.amount_cents
        rowFor(ownerOf(p)).collectedCents += p.amount_cents
      } else if (new Date(p.paid_at) < previous.to) {
        previousCents += p.amount_cents
      }
    }

    let pendingCents = 0
    let pendingInvoices = 0
    for (const i of invoices) {
      if (i.status === 'paid') continue
      if (who && practitionerForPayment({ appointment: visitBehind(i.appointment_id, i.appointments, i.patients), patient: i.patients }) !== who) continue
      const owed = Math.max(0, i.total_cents - (i.payments ?? []).reduce((sum, p) => sum + p.amount_cents, 0))
      if (owed > 0) {
        pendingCents += owed
        pendingInvoices++
      }
    }

    const finished = completed + noShows
    return {
      visits,
      upcoming,
      collectedCents,
      collectedDeltaPct: previousCents === 0 ? null : Math.round(((collectedCents - previousCents) / previousCents) * 100),
      pendingCents,
      pendingInvoices,
      activePatients: (active.data as unknown as number | null) ?? 0,
      totalPatients: totalPatients ?? 0,
      noShows,
      noShowPct: finished === 0 ? null : Math.round((noShows / finished) * 100),
      days,
      byPractitioner: [...rows.values()].filter((r) => !who || r.id === who).sort((a, b) => b.visits - a.visits || b.collectedCents - a.collectedCents),
    }
  }

  watch([range, practitionerId], load, { deep: true })
  onMounted(load)

  return { figures, loading, failed, load }
}
