<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { linkInvoicesToAppointments, type LinkableAppointment, type LinkableInvoice } from '~/utils/importInvoiceLink'
import {
  adoptBookedStripeCharges,
  appointmentsChargedHere,
  emptyLedgerSkipped,
  invoicesChargedHere,
  practiceHubCents as centsOf,
  practiceHubInvoiceNumber,
  practiceHubPaymentMethodKey,
  skipPaymentsRecordedHere,
  type PracticeHubLedgerOurBonoSession,
  type StripeBookedCharge,
} from '~/utils/practicehubImport/ledger'
// Imports PracticeHub's ledger as PracticeHub actually keeps it: one invoice
// per visit, one payment per payment, and no invented link between them.
//
// This replaces the reconstruction the Payments importer does. That one had a
// real constraint behind it -- payments.invoice_id was NOT NULL, so a payment
// could only exist by hanging off an invoice, and PracticeHub exposes no
// allocation between the two -- so it raised one paid invoice PER PAYMENT.
// The result reads as "invoices by payment" against PracticeHub's "invoice per
// visit", and reconciling the two has been the source of every billing
// confusion since the migration: a visit with no same-day payment looked like
// a bono visit, a bono looked like unpaid debt, and 566 patients who had never
// paid were never imported at all.
//
// 0170 removed the constraint (payments carry their own patient now), so the
// two sides can finally be imported as they are.
//
// Allocation: PracticeHub records none, and this invents none. Payments
// arrive unallocated and stay that way -- which is what they are, and on this
// account EUR 32,213.50 of them across 208 patients has no invoice to attach
// to anyway, mostly unused bono value. What DOES get derived is each imported
// invoice's status, by walking a patient's invoices oldest-first against the
// total they have paid; see settle_imported_invoices(). No payment row is
// touched by that, and no balance moves, because a balance is paid minus
// invoiced regardless of what any status says.
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()

interface PHPatient { id: number; patient_number: string }
interface PHPaymentMethod { id: number; name: string }
interface PHInvoice { id: number; appointment_id: string | null; patient_id: string; total: string; created: string }
interface PHPayment { id: number; amount: string; payment_type_id: string; patient_id: string; note: string | null; created: string }

interface InvoiceCandidate {
  ref: string
  patientId: string
  appointmentId: string | null
  totalCents: number
  createdAt: string
}
interface PaymentCandidate {
  ref: string
  patientId: string
  amountCents: number
  method: string
  paidAt: string
  note: string | null
}

const stage = ref<'connect' | 'scanning' | 'preview' | 'importing' | 'done' | 'error'>('connect')
useImportWriting(() => stage.value === 'importing')
const beforeWrite = useImportGate()
const phase = ref('')
const progress = ref({ done: 0, total: 0 })
const runError = ref('')
const lastConn = ref<{ baseUrl: string; apiKey: string; appDetails: string } | null>(null)

const invoicesToCreate = ref<InvoiceCandidate[]>([])
// Invoices an earlier run imported without a visit, that can be linked now --
// see utils/importInvoiceLink. Only appointment_id is written to them.
const invoicesToLink = ref<{ id: string; appointmentId: string }[]>([])
const linkedInvoices = ref(0)
const paymentsToCreate = ref<PaymentCandidate[]>([])
// PracticeHub payments that are a Stripe charge the Stripe sync already
// booked: the booked payment takes the PracticeHub reference instead of a
// second payment being created (utils/practicehubImport/ledger.ts).
const paymentsToAdopt = ref<{ paymentId: string; ref: string }[]>([])
const skipped = ref(emptyLedgerSkipped())
const phTotals = ref({ invoicedCents: 0, paidCents: 0 })
const importedInvoices = ref(0)
const importedPayments = ref(0)
const allocatedInvoices = ref(0)
const importErrors = ref<string[]>([])

const CHUNK = 200
// ~0.6 ms an invoice measured in production, so a batch is ~1-2 s, well
// inside the 8 s statement timeout however large the clinic.
const SETTLE_BATCH = 2000

const introLead = t(
  'Copies PracticeHub’s own invoices and payments across, exactly as it holds them.',
  'Copia las facturas y los pagos propios de PracticeHub, tal y como los tiene.',
)
const introNotes = [
  {
    title: t('One invoice per visit, not one per payment.', 'Una factura por visita, no una por pago.'),
    body: t(
      'That is how PracticeHub keeps them, however many payments a visit took, so the totals here can be checked against PracticeHub’s.',
      'Así las guarda PracticeHub, con independencia de cuántos pagos tuviera la visita, para que los totales de aquí se puedan comparar con los de PracticeHub.',
    ),
  },
  {
    title: t('Payments arrive unallocated, because PracticeHub records no allocation.', 'Los pagos llegan sin asignar, porque PracticeHub no registra ninguna asignación.'),
    body: t(
      'A payment is money from the patient. Each invoice’s status is then worked out by covering the patient’s visits oldest first with what they paid. No payment is attached to an invoice, split or changed.',
      'Un pago es dinero del paciente. El estado de las facturas se deduce cubriendo las visitas más antiguas primero con lo pagado; ningún pago se asigna, divide ni modifica.',
    ),
  },
  {
    title: t('Nothing is written until you press Import.', 'No se escribe nada hasta que pulses Importar.'),
    body: t('The preview totals every invoice and payment it will create, against what PracticeHub holds.', 'La vista previa suma todas las facturas y pagos que creará, frente a lo que tiene PracticeHub.'),
  },
  {
    title: t('Safe to run again, and it deletes nothing.', 'Se puede volver a ejecutar y no elimina nada.'),
    body: t(
      'Each invoice and payment is recognised by its PracticeHub id, so running it again adds only what is new. Invoices and payments entered in QuiroFlow are not touched.',
      'Cada factura y pago se reconoce por su id de PracticeHub, así que al repetir solo se añade lo nuevo. Las facturas y pagos registrados en QuiroFlow no se tocan.',
    ),
  },
]

async function loadAllOurRows<T>(table: 'patients' | 'appointments' | 'invoices' | 'payments' | 'clinics' | 'package_sessions', columns: string): Promise<T[]> {
  const PAGE = 1000
  const rows: T[] = []
  for (let page = 0; ; page++) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .order('id').range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) throw new Error(error.message)
    const batch = (data ?? []) as unknown as T[]
    rows.push(...batch)
    if (batch.length < PAGE) break
  }
  return rows
}

async function run(conn: { baseUrl: string; apiKey: string; appDetails: string }) {
  lastConn.value = conn
  stage.value = 'scanning'
  runError.value = ''
  importErrors.value = []
  skipped.value = emptyLedgerSkipped()
  const api = usePracticeHubApi(conn)

  try {
    phase.value = t('Loading payment methods…', 'Cargando métodos de pago…')
    const methods = await api.fetchAll<PHPaymentMethod>('/payment_methods')
    // See practiceHubPaymentMethodKey: payments.method takes card | cash | other.
    const methodById = new Map(methods.map((m) => [String(m.id), practiceHubPaymentMethodKey(m.name)] as const))

    phase.value = t('Matching patients…', 'Emparejando pacientes…')
    const phPatients = await api.fetchAll<PHPatient>('/patients', (done, total) => (progress.value = { done, total }))
    // PracticeHub's own id is not what we store: every importer keys on
    // patient_number, the "Patient Number" the CSV exports.
    const numberByPhId = new Map(phPatients.map((p) => [String(p.id), p.patient_number]))

    const ourPatients = await loadAllOurRows<{ id: string; external_reference: string | null }>('patients', 'id, external_reference')
    const patientByRef = new Map(ourPatients.filter((p) => p.external_reference).map((p) => [p.external_reference as string, p.id]))

    const ourAppointments = await loadAllOurRows<{ id: string; external_reference: string | null; patient_id: string; starts_at: string; status: string; clinic_id: string | null }>(
      'appointments',
      'id, external_reference, patient_id, starts_at, status, clinic_id',
    )
    const clinics = await loadAllOurRows<{ id: string; timezone: string | null }>('clinics', 'id, timezone')
    const timezoneByClinic = new Map(clinics.map((c) => [c.id, c.timezone]))

    phase.value = t('Reading what is already imported…', 'Leyendo lo ya importado…')
    const ourInvoices = await loadAllOurRows<{ id: string; external_reference: string | null; appointment_id: string | null; patient_id: string; created_at: string; status: string | null }>(
      'invoices',
      'id, external_reference, appointment_id, patient_id, created_at, status',
    )
    // A visit drawn from a bono here was charged here too (see appointmentsChargedHere).
    const ourBonoSessions = await loadAllOurRows<PracticeHubLedgerOurBonoSession>('package_sessions', 'appointment_id, external_reference')
    const haveInvoiceRefs = new Set(ourInvoices.map((i) => i.external_reference).filter(Boolean) as string[])
    const ourPayments = await loadAllOurRows<StripeBookedCharge & { external_reference: string | null; stripe_invoice_id: string | null; gocardless_payment_id: string | null }>(
      'payments',
      'id, external_reference, stripe_invoice_id, gocardless_payment_id, patient_id, amount_cents, paid_at, method',
    )
    // Charges a webhook booked (a Stripe invoice or a GoCardless collection)
    // that no PracticeHub payment has claimed yet.
    const stripeBooked = ourPayments.filter((p) => (p.stripe_invoice_id || p.gocardless_payment_id) && !p.external_reference)
    const havePaymentRefs = new Set(ourPayments.map((p) => p.external_reference).filter(Boolean) as string[])

    phase.value = t('Loading PracticeHub invoices…', 'Cargando facturas de PracticeHub…')
    const phInvoices = await api.fetchAll<PHInvoice>('/invoices', (done, total) => (progress.value = { done, total }))
    phase.value = t('Loading PracticeHub payments…', 'Cargando pagos de PracticeHub…')
    const phPayments = await api.fetchAll<PHPayment>('/payments', (done, total) => (progress.value = { done, total }))

    phTotals.value = {
      invoicedCents: phInvoices.reduce((sum, i) => sum + centsOf(i.total), 0),
      paidCents: phPayments.reduce((sum, p) => sum + centsOf(p.amount), 0),
    }

    const invoices: InvoiceCandidate[] = []
    for (const inv of phInvoices) {
      const ref = `phinv-${inv.id}`
      if (haveInvoiceRefs.has(ref)) {
        skipped.value.invoicesAlready++
        continue
      }
      const patientId = patientByRef.get(numberByPhId.get(String(inv.patient_id)) ?? '')
      if (!patientId) {
        skipped.value.invoicesUnmatched++
        continue
      }
      invoices.push({
        ref,
        patientId,
        appointmentId: null,
        totalCents: centsOf(inv.total),
        createdAt: inv.created,
      })
    }

    // Which visit each invoice belongs to: PracticeHub's own link, else the
    // patient's one chargeable visit that day -- see utils/importInvoiceLink.
    // Invoices imported by an earlier run without a visit go through the same
    // rule, so a visit imported since, or one the date now identifies, is
    // linked on this run rather than never.
    const phAppointmentByRef = new Map(phInvoices.map((inv) => [`phinv-${inv.id}`, inv.appointment_id ? String(inv.appointment_id) : null]))
    const unlinkedImported = ourInvoices.filter((i) => i.external_reference?.startsWith('phinv-') && !i.appointment_id)
    const linkable: LinkableInvoice[] = [
      ...invoices.map((c) => ({ ref: c.ref, patientId: c.patientId, phAppointmentId: phAppointmentByRef.get(c.ref) ?? null, createdAt: c.createdAt })),
      ...unlinkedImported.map((i) => ({
        ref: i.external_reference!,
        patientId: i.patient_id,
        phAppointmentId: phAppointmentByRef.get(i.external_reference!) ?? null,
        createdAt: i.created_at,
      })),
    ]
    const appointments: LinkableAppointment[] = ourAppointments.map((a) => ({
      id: a.id,
      patientId: a.patient_id,
      externalReference: a.external_reference,
      startsAt: a.starts_at,
      status: a.status,
      clinicId: a.clinic_id,
    }))
    const invoiced = new Set(ourInvoices.map((i) => i.appointment_id).filter((id): id is string => !!id))
    const links = linkInvoicesToAppointments(linkable, appointments, invoiced, (clinicId) => (clinicId ? timezoneByClinic.get(clinicId) : null))
    for (const c of invoices) c.appointmentId = links.get(c.ref) ?? null
    // A visit QuiroFlow charged is not charged again from PracticeHub's copy.
    const copies = invoicesChargedHere(
      invoices,
      phAppointmentByRef,
      appointments,
      appointmentsChargedHere(ourInvoices, ourBonoSessions),
      (clinicId) => (clinicId ? timezoneByClinic.get(clinicId) : null),
    )
    skipped.value.invoicesChargedHere = copies.size
    invoicesToLink.value = unlinkedImported
      .filter((i) => links.has(i.external_reference!))
      .map((i) => ({ id: i.id, appointmentId: links.get(i.external_reference!)! }))

    const payments: PaymentCandidate[] = []
    for (const pay of phPayments) {
      const ref = `phpay-${pay.id}`
      if (havePaymentRefs.has(ref)) {
        skipped.value.paymentsAlready++
        continue
      }
      const patientId = patientByRef.get(numberByPhId.get(String(pay.patient_id)) ?? '')
      if (!patientId) {
        skipped.value.paymentsUnmatched++
        continue
      }
      payments.push({
        ref,
        patientId,
        amountCents: centsOf(pay.amount),
        method: methodById.get(pay.payment_type_id) ?? 'other',
        paidAt: pay.created,
        note: pay.note,
      })
    }

    invoicesToCreate.value = invoices.filter((c) => !copies.has(c.ref))
    // Webhook-booked charges first: those are adopted, then what the desk
    // already took here is left out (skipPaymentsRecordedHere).
    const { adopt, rest } = adoptBookedStripeCharges(payments, stripeBooked)
    const { recordedHere, rest: toCreate } = skipPaymentsRecordedHere(rest, ourPayments)
    skipped.value.paymentsRecordedHere = recordedHere.length
    paymentsToCreate.value = toCreate
    paymentsToAdopt.value = adopt
    stage.value = 'preview'
  } catch (err) {
    runError.value = importErrorText(err, t, { en: 'Could not read PracticeHub. Nothing was written; try again.', es: 'No se pudo leer PracticeHub. No se escribió nada; vuelve a intentarlo.' })
    stage.value = 'error'
  }
}

const previewInvoicedCents = computed(() => invoicesToCreate.value.reduce((sum, i) => sum + i.totalCents, 0))
const previewPaidCents = computed(() => paymentsToCreate.value.reduce((sum, p) => sum + p.amountCents, 0))
const previewPatients = computed(
  () => new Set([...invoicesToCreate.value.map((i) => i.patientId), ...paymentsToCreate.value.map((p) => p.patientId)]).size,
)

async function runImport() {
  // Sample data goes first (Settings › Import); a refusal writes nothing.
  await beforeWrite()
  stage.value = 'importing'
  importedInvoices.value = 0
  importedPayments.value = 0
  linkedInvoices.value = 0
  allocatedInvoices.value = 0
  importErrors.value = []
  progress.value = { done: 0, total: invoicesToCreate.value.length + paymentsToCreate.value.length }

  try {
    phase.value = t('Creating invoices…', 'Creando facturas…')
    for (let i = 0; i < invoicesToCreate.value.length; i += CHUNK) {
      const chunk = invoicesToCreate.value.slice(i, i + CHUNK)
      const { data, error } = await supabase
        .from('invoices')
        .insert(
          chunk.map((c) => ({
            account_id: store.accountId!,
            patient_id: c.patientId,
            appointment_id: c.appointmentId,
            // Its own series (PHI-), clear of INV- and the old PH- rows; see
            // practiceHubInvoiceNumber.
            invoice_number: practiceHubInvoiceNumber(c.ref),
            external_reference: c.ref,
            // Nothing is allocated yet; the pass below settles what the
            // patient's own payments cover.
            status: 'unpaid',
            total_cents: c.totalCents,
            created_at: c.createdAt,
          })),
        )
        .select('id')
      if (error) importErrors.value.push(t(`Invoices from PracticeHub reference ${chunk[0]?.ref} on were not created: ${error.message}`, `No se crearon las facturas desde la referencia de PracticeHub ${chunk[0]?.ref}: ${error.message}`))
      else importedInvoices.value += data?.length ?? 0
      progress.value = { ...progress.value, done: progress.value.done + chunk.length }
    }

    phase.value = t('Linking invoices to their visits…', 'Vinculando facturas a sus visitas…')
    for (const link of invoicesToLink.value) {
      // Only where it is still unlinked, so a link someone made by hand since
      // the preview is never overwritten.
      const { error } = await supabase.from('invoices').update({ appointment_id: link.appointmentId }).eq('id', link.id).is('appointment_id', null)
      if (error) importErrors.value.push(t(`An invoice was not linked to its visit: ${error.message}`, `Una factura no se vinculó a su visita: ${error.message}`))
      else linkedInvoices.value++
    }

    phase.value = t('Creating payments…', 'Creando pagos…')
    for (let i = 0; i < paymentsToCreate.value.length; i += CHUNK) {
      const chunk = paymentsToCreate.value.slice(i, i + CHUNK)
      const { data, error } = await supabase
        .from('payments')
        .insert(
          chunk.map((c) => ({
            account_id: store.accountId!,
            patient_id: c.patientId,
            // Unallocated on arrival. This is the row shape 0170 made
            // possible, and the reason this importer does not have to invent
            // an invoice to hang the money on.
            invoice_id: null,
            external_reference: c.ref,
            amount_cents: c.amountCents,
            method: c.method,
            paid_at: c.paidAt,
          })),
        )
        .select('id')
      if (error) importErrors.value.push(t(`Payments from PracticeHub reference ${chunk[0]?.ref} on were not created: ${error.message}`, `No se crearon los pagos desde la referencia de PracticeHub ${chunk[0]?.ref}: ${error.message}`))
      else importedPayments.value += data?.length ?? 0
      progress.value = { ...progress.value, done: progress.value.done + chunk.length }
    }

    for (const adopt of paymentsToAdopt.value) {
      const { error } = await supabase.from('payments').update({ external_reference: adopt.ref }).eq('id', adopt.paymentId).is('external_reference', null)
      if (error) importErrors.value.push(t(`A Stripe charge was not matched to PracticeHub payment ${adopt.ref}: ${error.message}`, `Un cobro de Stripe no se emparejó con el pago de PracticeHub ${adopt.ref}: ${error.message}`))
    }

    phase.value = t('Settling what the payments cover…', 'Saldando lo que cubren los pagos…')
    // Sets invoice status only -- no payment is allocated, split or otherwise
    // touched. See the migration for why the pairing is deliberately not made.
    //
    // In batches: every changed invoice writes an audit row, and a clinic's
    // whole history in one call outran the 8 s a signed-in request is allowed
    // (10,251 invoices did). Each call changes at most SETTLE_BATCH and the
    // rest are left for the next, so a call changing fewer means it is done.
    // The cap on calls is only a guard against looping forever.
    progress.value = { done: 0, total: 0 }
    for (let call = 0; call < 200; call++) {
      const { data: settled, error: allocError } = await supabase.rpc('settle_imported_invoices', {
        p_account_id: store.accountId!,
        p_limit: SETTLE_BATCH,
      })
      if (allocError) {
        importErrors.value.push(t(`Some invoice statuses were not updated from the payments: ${allocError.message}`, `Algunos estados de factura no se actualizaron con los pagos: ${allocError.message}`))
        break
      }
      allocatedInvoices.value += settled ?? 0
      phase.value = t(
        `Settling what the payments cover… ${allocatedInvoices.value} so far`,
        `Saldando lo que cubren los pagos… ${allocatedInvoices.value} hasta ahora`,
      )
      if ((settled ?? 0) < SETTLE_BATCH) break
    }

    stage.value = 'done'
  } catch (err) {
    runError.value = err instanceof Error ? err.message : String(err)
    stage.value = 'error'
  }
}

function retry() {
  if (lastConn.value) run(lastConn.value)
  else stage.value = 'connect'
}

const money = (cents: number) => `${formatMoney(cents)}`
</script>

<template>
  <div>
    <ImportIntro :lead="introLead" :notes="introNotes" />

    <div v-if="stage === 'connect'" class="mt-4 max-w-md">
      <ImportPracticeHubConnectForm @connect="run" />
    </div>

    <div v-else-if="stage === 'scanning' || stage === 'importing'" class="mt-4 rounded-lg border border-line bg-surface p-8 text-center">
      <p class="text-sm text-ink-600">{{ phase }}</p>
      <p v-if="progress.total > 0" class="mt-1 text-xs text-ink-faint">{{ progress.done }} / {{ progress.total }}</p>
    </div>

    <div v-else-if="stage === 'preview'" class="mt-4 space-y-4">
      <div class="grid gap-3 sm:grid-cols-3">
        <div class="rounded-ctl border border-line bg-surface p-3">
          <p class="text-[12px] uppercase tracking-wide text-ink-faint">{{ t('Invoices to create', 'Facturas a crear') }}</p>
          <p class="mt-0.5 text-[20px] font-semibold text-ink-900">{{ invoicesToCreate.length }}</p>
          <p class="text-[12.5px] text-ink-muted2">{{ money(previewInvoicedCents) }}</p>
        </div>
        <div class="rounded-ctl border border-line bg-surface p-3">
          <p class="text-[12px] uppercase tracking-wide text-ink-faint">{{ t('Payments to create', 'Pagos a crear') }}</p>
          <p class="mt-0.5 text-[20px] font-semibold text-ink-900">{{ paymentsToCreate.length }}</p>
          <p class="text-[12.5px] text-ink-muted2">{{ money(previewPaidCents) }}</p>
        </div>
        <div class="rounded-ctl border border-line bg-surface p-3">
          <p class="text-[12px] uppercase tracking-wide text-ink-faint">{{ t('Patients affected', 'Pacientes afectados') }}</p>
          <p class="mt-0.5 text-[20px] font-semibold text-ink-900">{{ previewPatients }}</p>
          <p class="text-[12.5px] text-ink-muted2">
            {{ t(`Paid minus invoiced: ${money(previewPaidCents - previewInvoicedCents)}`, `Pagado menos facturado: ${money(previewPaidCents - previewInvoicedCents)}`) }}
          </p>
        </div>
      </div>

      <div class="rounded-ctl border border-line-divider bg-surface-subtle p-3 text-[12.5px] text-ink-muted2">
        <p>
          {{ t(`PracticeHub holds ${money(phTotals.invoicedCents)} invoiced and ${money(phTotals.paidCents)} paid.`, `PracticeHub tiene ${money(phTotals.invoicedCents)} facturado y ${money(phTotals.paidCents)} pagado.`) }}
        </p>
        <p v-if="skipped.invoicesAlready || skipped.paymentsAlready" class="mt-1">
          {{ t(`Already imported, so skipped: ${skipped.invoicesAlready} invoices, ${skipped.paymentsAlready} payments.`, `Ya importados, se omiten: ${skipped.invoicesAlready} facturas, ${skipped.paymentsAlready} pagos.`) }}
        </p>
        <p v-if="skipped.invoicesChargedHere || skipped.paymentsRecordedHere" class="mt-1" data-cy="ph-ledger-recorded-here">
          {{
            t(
              `Already recorded in QuiroFlow, so skipped: ${skipped.invoicesChargedHere} invoices for visits charged here, ${skipped.paymentsRecordedHere} payments taken here.`,
              `Ya registrados en QuiroFlow, se omiten: ${skipped.invoicesChargedHere} facturas de visitas cobradas aquí, ${skipped.paymentsRecordedHere} pagos cobrados aquí.`,
            )
          }}
        </p>
        <p v-if="paymentsToAdopt.length" class="mt-1">
          {{ t(`${paymentsToAdopt.length} payments are charges already recorded here by the Stripe or GoCardless sync, so they are matched to those instead of created again.`, `${paymentsToAdopt.length} pagos son cobros ya registrados aquí por la sincronización de Stripe o GoCardless, así que se emparejan con ellos en vez de crearse otra vez.`) }}
        </p>
        <p v-if="invoicesToLink.length" class="mt-1" data-cy="ledger-invoices-to-link">
          {{ t(`${invoicesToLink.length} invoices already imported without their visit will be linked to it now.`, `${invoicesToLink.length} facturas ya importadas sin su visita se vincularán ahora a ella.`) }}
        </p>
        <p v-if="skipped.invoicesUnmatched || skipped.paymentsUnmatched" class="mt-1">
          {{ t(`Skipped because their patient is not here yet: ${skipped.invoicesUnmatched} invoices, ${skipped.paymentsUnmatched} payments. Run Patients first.`, `Se omiten porque su paciente aún no está aquí: ${skipped.invoicesUnmatched} facturas, ${skipped.paymentsUnmatched} pagos. Ejecuta antes Pacientes.`) }}
        </p>
      </div>

      <p class="text-[12.5px] text-ink-muted2">
        {{
          t(
            'Nothing is deleted. Invoices and payments already here stay exactly as they are.',
            'No se elimina nada. Las facturas y pagos que ya están aquí se quedan tal cual.',
          )
        }}
      </p>

      <UiBtn variant="primary" :disabled="invoicesToCreate.length === 0 && paymentsToCreate.length === 0 && invoicesToLink.length === 0" @click="runImport">
        {{ t('Import', 'Importar') }}
      </UiBtn>
    </div>

    <div v-else-if="stage === 'done'" class="mt-4 space-y-3">
      <div class="rounded-ctl border border-line bg-surface p-4">
        <p class="text-[15px] font-semibold text-ink-900">{{ t('Imported', 'Importado') }}</p>
        <ul class="mt-1 space-y-0.5 text-[13px] text-ink-muted2">
          <li>{{ t(`${importedInvoices} invoices`, `${importedInvoices} facturas`) }}</li>
          <li v-if="linkedInvoices">{{ t(`${linkedInvoices} earlier invoices linked to their visit`, `${linkedInvoices} facturas anteriores vinculadas a su visita`) }}</li>
          <li>{{ t(`${importedPayments} payments`, `${importedPayments} pagos`) }}</li>
          <li>{{ t(`${allocatedInvoices} invoices set to paid or unpaid from those payments`, `${allocatedInvoices} facturas marcadas como pagadas o pendientes según esos pagos`) }}</li>
        </ul>
      </div>
      <div v-if="importErrors.length > 0" class="rounded-ctl border border-danger-border bg-danger-bg p-3">
        <p class="text-[13px] font-normal text-danger-text">{{ t('Some rows were not saved', 'Algunas filas no se guardaron') }}</p>
        <ul class="mt-1 space-y-0.5 text-[12.5px] text-danger-text">
          <li v-for="(e, i) in importErrors" :key="i">{{ e }}</li>
        </ul>
      </div>
    </div>

    <div v-else-if="stage === 'error'" class="mt-4 rounded-ctl border border-danger-border bg-danger-bg p-4">
      <p class="text-[13px] font-normal text-danger-text">{{ t('The ledger import stopped before it finished. What was written is kept; Retry reads PracticeHub again and adds only what is missing.', 'La importación del libro mayor se detuvo antes de terminar. Lo escrito se conserva; Reintentar vuelve a leer PracticeHub y solo añade lo que falta.') }}</p>
      <p class="mt-1 text-[12.5px] text-danger-text opacity-80">{{ runError }}</p>
      <UiBtn class="mt-2" size="sm" @click="retry">{{ t('Retry', 'Reintentar') }}</UiBtn>
    </div>
  </div>
</template>
