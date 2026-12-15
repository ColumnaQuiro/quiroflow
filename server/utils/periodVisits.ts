import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { methodLabelEs, visitChargedCents, visitMoneyInCents, visitPrepaidCents, type PeriodVisit } from '~/utils/visitsExport'
import { mapWithConcurrency } from './concurrency'

// Every appointment of a period with what the visits list needs beside it
// (utils/visitsExport.ts): the patient's name and DNI, who saw them, the
// type, the centre, and how the visit was paid -- its receipts, their
// payments, the facturas issued for those, or the bono session it spent.
//
// Read with the CALLER's client, so the clinic's own RLS decides what is
// there: a role that sees only its own patients gets only their visits.
// Appointments a page at a time (PostgREST answers 1,000); the rest in
// chunks of ids, as gestoria-export does for payments.
const CHUNK = 200

type Appt = {
  id: string
  starts_at: string
  status: string
  checked_in_at: string | null
  flow_with_practitioner_at: string | null
  flow_checkout_at: string | null
  deleted_at: string | null
  patient_id: string
  practitioner_id: string | null
  practitioner_name: string | null
  patients: { first_name: string; last_name: string | null; national_id: string | null } | null
  appointment_types: { name: string } | null
  clinics: { name: string } | null
}

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK))
  return out
}

/** `start` inclusive, `end` exclusive, as ISO instants (startOfLocalDate on the clinic's clock). */
export async function loadPeriodVisits(supabase: SupabaseClient<Database>, accountId: string, start: string, end: string): Promise<PeriodVisit[]> {
  const appts: Appt[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('appointments')
      .select('id, starts_at, status, checked_in_at, flow_with_practitioner_at, flow_checkout_at, deleted_at, patient_id, practitioner_id, practitioner_name, patients(first_name, last_name, national_id), appointment_types(name), clinics(name)')
      .eq('account_id', accountId)
      .is('deleted_at', null)
      .not('patient_id', 'is', null)
      .gte('starts_at', start)
      .lt('starts_at', end)
      .order('starts_at')
      .order('id')
      .range(from, from + 999)
    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    appts.push(...((data as unknown as Appt[] | null) ?? []))
    if (!data || data.length < 1000) break
  }
  if (!appts.length) return []

  const [{ data: members }, { data: methodRows }] = await Promise.all([
    supabase.from('team_members').select('id, full_name').eq('account_id', accountId),
    supabase.from('payment_methods').select('key, name'),
  ])
  const memberName = new Map((members ?? []).map((m) => [m.id, m.full_name]))
  const methodName = new Map((methodRows ?? []).map((m) => [m.key, m.name]))

  // Receipts and bono sessions, by appointment.
  type Invoice = { id: string; appointment_id: string | null; invoice_number: string; status: string; total_cents: number; is_refund: boolean }
  type Session = { appointment_id: string | null; amount_cents: number; package_purchases: { package_name: string } | null }
  const perChunk = await mapWithConcurrency(chunks(appts.map((a) => a.id)), 4, async (ids) => {
    const [inv, ses] = await Promise.all([
      supabase.from('invoices').select('id, appointment_id, invoice_number, status, total_cents, is_refund').in('appointment_id', ids),
      supabase.from('package_sessions').select('appointment_id, amount_cents, package_purchases(package_name)').in('appointment_id', ids),
    ])
    if (inv.error) throw createError({ statusCode: 500, statusMessage: inv.error.message })
    if (ses.error) throw createError({ statusCode: 500, statusMessage: ses.error.message })
    return { invoices: (inv.data ?? []) as Invoice[], sessions: (ses.data ?? []) as unknown as Session[] }
  })
  // A void receipt or a refund is not what the visit was charged.
  const invoices = perChunk.flatMap((c) => c.invoices).filter((i) => i.status !== 'void' && !i.is_refund)
  const sessions = perChunk.flatMap((c) => c.sessions)

  // How each receipt was paid, and the facturas issued for those payments.
  type Payment = { id: string; invoice_id: string | null; method: string; amount_cents: number }
  const payments = (
    await mapWithConcurrency(chunks(invoices.map((i) => i.id)), 4, async (ids) => {
      const { data, error } = await supabase.from('payments').select('id, invoice_id, method, amount_cents').in('invoice_id', ids)
      if (error) throw createError({ statusCode: 500, statusMessage: error.message })
      return (data ?? []) as Payment[]
    })
  ).flat()
  const facturas = (
    await mapWithConcurrency(chunks(payments.map((p) => p.id)), 4, async (ids) => {
      const { data, error } = await supabase.from('facturas').select('number, payment_id').in('payment_id', ids).is('annulled_at', null)
      if (error) throw createError({ statusCode: 500, statusMessage: error.message })
      return data ?? []
    })
  ).flat()

  const facturasByPayment = new Map<string, string[]>()
  for (const f of facturas) if (f.payment_id) facturasByPayment.set(f.payment_id, [...(facturasByPayment.get(f.payment_id) ?? []), f.number])
  const paymentsByInvoice = new Map<string, Payment[]>()
  for (const p of payments) if (p.invoice_id) paymentsByInvoice.set(p.invoice_id, [...(paymentsByInvoice.get(p.invoice_id) ?? []), p])
  const invoicesByAppt = new Map<string, Invoice[]>()
  for (const i of invoices) if (i.appointment_id) invoicesByAppt.set(i.appointment_id, [...(invoicesByAppt.get(i.appointment_id) ?? []), i])
  const sessionByAppt = new Map<string, Session>()
  for (const s of sessions) if (s.appointment_id) sessionByAppt.set(s.appointment_id, s)

  return appts.map((a) => {
    const receipts = invoicesByAppt.get(a.id) ?? []
    const session = sessionByAppt.get(a.id)
    const paid = receipts.flatMap((r) => paymentsByInvoice.get(r.id) ?? [])
    const charged = visitChargedCents(receipts.map((r) => r.total_cents), session ? session.amount_cents : null)
    const receiptsAllPaid = receipts.length > 0 && receipts.every((r) => r.status === 'paid')
    return {
      id: a.id,
      starts_at: a.starts_at,
      status: a.status,
      checked_in_at: a.checked_in_at,
      flow_with_practitioner_at: a.flow_with_practitioner_at,
      flow_checkout_at: a.flow_checkout_at,
      deleted_at: a.deleted_at,
      patient_id: a.patient_id,
      first_name: a.patients?.first_name ?? '',
      last_name: a.patients?.last_name ?? null,
      national_id: a.patients?.national_id ?? null,
      practitioner: (a.practitioner_id ? memberName.get(a.practitioner_id) : undefined) ?? a.practitioner_name ?? '',
      type: a.appointment_types?.name ?? '',
      clinic: a.clinics?.name ?? '',
      charged_cents: charged,
      money_in_cents: visitMoneyInCents(paid),
      prepaid_cents: visitPrepaidCents({ chargedCents: charged, hasSession: !!session, receiptsAllPaid, paymentMethods: paid.map((p) => p.method) }),
      paid: receipts.length ? receiptsAllPaid : null,
      receipt_numbers: receipts.map((r) => r.invoice_number),
      methods: [...new Set(paid.map((p) => methodLabelEs(p.method, methodName.get(p.method))))],
      bono: session ? session.package_purchases?.package_name || 'Bono' : null,
      factura_numbers: paid.flatMap((p) => facturasByPayment.get(p.id) ?? []),
    }
  })
}
