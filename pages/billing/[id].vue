<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import type { Tables } from '~/types/database.types'
import { invoiceDueCents, settleInvoiceIfCovered } from '~/utils/settleInvoice'
import { creditTheExcess, paymentRowsOf, splitAtDue } from '~/utils/paymentExcess'
import { receiptRefusal } from '~/utils/receiptNow'
import { openWhenReady } from '~/utils/openWhenReady'
import { practiceHubInvoicePdfReferenceForInvoice } from '~/utils/practicehubWebPages'

const route = useRoute()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { taxName } = useFacturaTaxType(() => store.accountId)
const t = useT()
const { formatShortDateYear, formatDateTime } = useDates()
const invoiceId = route.params.id as string

interface InvoiceWithPatient extends Tables<'invoices'> {
  patients: {
    first_name: string
    last_name: string | null
    email: string | null
    address: string | null
    city: string | null
    postal_code: string | null
    country: string | null
    national_id: string | null
  } | null
  appointments: { clinic_id: string } | null
}

const invoice = ref<InvoiceWithPatient | null>(null)
const lineItems = ref<Pick<Tables<'invoice_line_items'>, 'id' | 'description' | 'quantity' | 'price_cents'>[]>([])
const payments = ref<Pick<Tables<'payments'>, 'id' | 'paid_at' | 'method' | 'amount_cents'>[]>([])
const loading = ref(true)
const notFound = ref(false)

const paymentAmount = ref('')
const { methods: paymentMethods, ensureLoaded: ensurePaymentMethodsLoaded, defaultMethod, labelFor: paymentMethodLabel } = usePaymentMethods()
const paymentMethod = ref<string>('card')
const savingPayment = ref(false)
const error = ref('')
const sending = ref(false)
const sendMessage = ref('')

const { balanceCents, creditLedgerCents, spendableCreditCents, refresh: refreshCreditSummary } = usePatientFinancialSummary(() => invoice.value?.patient_id ?? '')
const { issueFactura } = useFacturas()
const { nextAppointmentDate } = useNextAppointment(() => invoice.value?.patient_id ?? '')
const hideNextVisit = ref(false)

async function load() {
  loading.value = true
  // All four at once: the line items and payments key off the route's id, not
  // off the invoice row, so they never needed to wait for it.
  const [{ data }, { data: account }, { data: lines }, { data: pays }] = await Promise.all([
    supabase
      .from('invoices')
      .select('*, patients(first_name, last_name, email, address, city, postal_code, country, national_id), appointments(clinic_id)')
      .eq('id', invoiceId)
      .maybeSingle(),
    supabase.from('accounts').select('hide_next_visit_on_invoices').eq('id', store.accountId!).maybeSingle(),
    supabase.from('invoice_line_items').select('id, description, quantity, price_cents').eq('invoice_id', invoiceId),
    supabase.from('payments').select('id, paid_at, method, amount_cents').eq('invoice_id', invoiceId).order('paid_at', { ascending: false }),
  ])
  hideNextVisit.value = !!account?.hide_next_visit_on_invoices

  if (!data) {
    notFound.value = true
    loading.value = false
    return
  }
  invoice.value = data as unknown as InvoiceWithPatient
  lineItems.value = lines ?? []
  payments.value = pays ?? []
  paymentAmount.value = (balanceDueCents.value / 100).toFixed(2)
  loading.value = false
  findOriginal()
}

// An invoice imported from PracticeHub: the receipt QuiroFlow prints from its
// figures is not the document that was issued. Settings > Import > Invoice
// originals files PracticeHub's own PDF with the patient, and this is the way
// to it from the invoice. Absent until that step has run, and for anyone
// whose role cannot see the patient's files.
const logAccess = useAccessLog()
const original = ref<{ storage_path: string; file_name: string } | null>(null)
async function findOriginal() {
  const reference = practiceHubInvoicePdfReferenceForInvoice(invoice.value?.invoice_number)
  if (!reference) return
  const { data } = await supabase.from('patient_files').select('storage_path, file_name').eq('external_reference', reference).not('storage_path', 'is', null).maybeSingle()
  original.value = data?.storage_path ? { storage_path: data.storage_path, file_name: data.file_name } : null
}
function openOriginal() {
  const file = original.value
  if (!file || !invoice.value) return
  logAccess('file_viewed', invoice.value.patient_id, { file: file.file_name })
  openWhenReady(async () => {
    const { data } = await supabase.storage.from('patient-files').createSignedUrl(file.storage_path, 60 * 5)
    return data?.signedUrl
  })
}
onMounted(async () => {
  load()
  await ensurePaymentMethodsLoaded()
  paymentMethod.value = defaultMethod.value
})

const paidCents = computed(() => payments.value.reduce((sum, p) => sum + p.amount_cents, 0))
// Nothing is due on a paid or void receipt, payment rows or not -- a bono
// visit is raised paid with none. See invoiceDueCents.
const balanceDueCents = computed(() => invoiceDueCents(invoice.value, paidCents.value))

// Which clinic issued this invoice, for the fiscal letterhead -- most
// invoices come from an appointment (which has a clinic_id), but a
// package/membership sale invoice doesn't, so this falls back to the
// account's first clinic (accurate for the common single-clinic case;
// a multi-clinic account selling packages would need to record which
// clinic made the sale to do better than this).
const invoiceClinic = computed(() => {
  const clinicId = invoice.value?.appointments?.clinic_id
  return (clinicId && store.clinics.find((c) => c.id === clinicId)) || store.clinics[0] || null
})
const invoiceClinicLogoUrl = computed(() => {
  const path = invoiceClinic.value?.logo_storage_path
  return path ? supabase.storage.from('clinic-logos').getPublicUrl(path).data.publicUrl : null
})

// "123 Main St" + "28001 Madrid, Spain" on separate lines, skipping any that
// are empty rather than leaving blank lines or stray commas -- mirrors
// server/utils/invoiceData.ts's addressLines() so the PDF and the on-screen
// invoice can't drift apart.
function patientAddressLines(p: InvoiceWithPatient['patients']): string[] {
  if (!p) return []
  const lines: string[] = []
  if (p.address) lines.push(p.address)
  const cityLine = [p.postal_code, p.city].filter(Boolean).join(' ')
  const cityCountry = [cityLine, p.country].filter(Boolean).join(', ')
  if (cityCountry) lines.push(cityCountry)
  return lines
}

const STATUS_TONE: Record<string, 'success' | 'danger' | 'neutral'> = {
  paid: 'success',
  unpaid: 'danger',
  void: 'neutral',
}
// The stored status is a key ("paid"), and the pill used to show it as is.
// Same words as the patient's own billing page.
function statusLabel(status: string) {
  const label = PATIENT_INVOICE_STATUS[status]?.label
  return label ? t(label[0], label[1]) : status
}

// What the last payment left over (PatientsExcessCreditNotice).
const excessCents = ref(0)
async function recordPayment() {
  error.value = ''
  const amountCents = Math.round((parseFloat(paymentAmount.value) || 0) * 100)
  if (amountCents <= 0) return
  // Spendable credit, not balance -- a balance carries prepaid bono money that
  // buys sessions, and must not be spendable here as well. Not the credit
  // ledger alone either, which misses imported prepayments. See
  // utils/owing spendableCreditOf.
  if (paymentMethod.value === 'credit' && amountCents > spendableCreditCents.value) {
    error.value = t('Amount exceeds available credit.', 'El importe supera el crédito disponible.')
    return
  }
  // More than is due stays as the patient's credit: utils/paymentExcess.
  excessCents.value = 0
  const dueCents = balanceDueCents.value
  const split = splitAtDue([{ method: paymentMethod.value, cents: amountCents }], dueCents)
  if (split.creditOver) {
    error.value = t(`Credit can only pay the ${formatMoney(dueCents)} still owed on this receipt.`, `El saldo a favor solo puede pagar los ${formatMoney(dueCents)} pendientes de este recibo.`)
    return
  }
  savingPayment.value = true
  // Again from the database: it may have been paid, or the credit spent, on
  // another screen since this one opened (utils/receiptNow).
  if (paymentMethod.value === 'credit') await refreshCreditSummary()
  const refusal = paymentMethod.value === 'credit' && amountCents > spendableCreditCents.value
    ? t('Amount exceeds available credit.', 'El importe supera el crédito disponible.')
    : await receiptRefusal(supabase, invoiceId, split.receipt.reduce((sum, r) => sum + r.cents, 0), t)
  if (refusal) {
    await load()
    error.value = refusal
    savingPayment.value = false
    return
  }

  const { data: inserted, error: paymentError } = await supabase
    .from('payments')
    .insert(paymentRowsOf(split, { accountId: store.accountId!, patientId: invoice.value!.patient_id, invoiceId }))
    .select('id, amount_cents, method, invoice_id')
  // Refused (RLS wants payments_allocate): say so, and never go on to draw
  // credit down for a payment that does not exist.
  if (paymentError || !inserted?.length) {
    error.value = t('The payment could not be recorded', 'No se pudo registrar el pago') + (paymentError?.message ? `: ${paymentError.message}` : '.')
    savingPayment.value = false
    return
  }

  // No factura for a credit payment: that money was documented when it was
  // paid in, and issuing a second one would double it in the series.
  for (const p of paymentMethod.value === 'credit' ? [] : inserted) {
    await issueFactura({
      accountId: store.accountId!,
      patientId: invoice.value!.patient_id,
      paymentId: p.id,
      amountCents: p.amount_cents,
      purpose: p.invoice_id ? 'visit' : 'on_account',
    })
  }
  const excessProblem = await creditTheExcess(supabase, inserted, { accountId: store.accountId!, patientId: invoice.value!.patient_id, teamMemberId: store.teamMember?.id ?? null })
  if (excessProblem) error.value = t('The payment was recorded but the credit could not be added', 'El pago se registró, pero no se pudo añadir el crédito') + `: ${excessProblem}`
  // Only the part drawn from the ledger gets a row: the rest was paid ahead
  // and has no row to take it off -- see utils/owing ledgerDrawCents.
  const fromLedgerCents = paymentMethod.value === 'credit' ? ledgerDrawCents(amountCents, creditLedgerCents.value) : 0
  if (fromLedgerCents > 0) {
    const { error: creditRowError } = await supabase.from('account_credits').insert({
      account_id: store.accountId!,
      patient_id: invoice.value!.patient_id,
      amount_cents: -fromLedgerCents,
      // A spend: in the credit ledger, never in the balance (utils/owing balanceCreditCentsOf).
      is_spend: true,
      reason: `Applied to invoice ${invoice.value!.invoice_number}`,
      invoice_id: invoiceId,
      created_by: store.teamMember?.id ?? null,
    })
    if (creditRowError) error.value = t('The payment was recorded but the credit could not be drawn down', 'El pago se registró, pero no se pudo descontar el crédito') + `: ${creditRowError.message}`
  }

  // Decided from the database, not from the totals this page loaded when it
  // opened -- see utils/settleInvoice.
  await settleInvoiceIfCovered(supabase, invoiceId)

  savingPayment.value = false
  await Promise.all([load(), refreshCreditSummary()])
  if (!excessProblem) excessCents.value = split.accountCents
}

// Footer quick action from the design spec -- settles the remaining balance
// in one click by driving the same recordPayment() path a manual full
// payment would take, so status flips to "paid" through the normal logic.
async function markAsPaid() {
  paymentAmount.value = (balanceDueCents.value / 100).toFixed(2)
  await recordPayment()
}

// Voiding only flips status -- it deliberately does NOT touch payments, and
// that asymmetry is why an invoice with money on it must not be voidable.
// Every total that reads a patient's finances drops a void invoice's debit
// (usePatientFinancialSummary's .neq('status', 'void'), AccountLedger's
// debitCents, statementData) but still counts its payments, so voiding a paid
// invoice leaves the money in with nothing billed against it and inflates the
// patient's balance by exactly that amount -- silently, forever. One such row
// left a patient reading 528 EUR of credit instead of 264 EUR for a month.
//
// Excluding those payments from the totals instead would be the wrong fix: if
// money really was collected and the charge then cancelled, the clinic really
// does owe it back and the credit is honest. So the state itself is what has to
// be unreachable -- refund the payment (which records the money going back out)
// and void the empty invoice, rather than voiding around the payment.
const hasPayments = computed(() => payments.value.length > 0)

// Refunding lives on the patient's Money tab, which owns the modal -- this
// only takes you there with the receipt already selected.
//
// Not duplicated here on purpose: a refund writes a negative invoice, a
// matching negative payment AND a VeriFactu rectificativa, and a second
// implementation of that drifting from the first is a fiscal problem, not a
// UI one.
//
// It is a button rather than nothing because this page was a dead end: on a
// paid receipt the Void action is disabled with a tooltip telling staff to
// "refund the payments first", and then offered no refund and no way to
// reach one. It named an action it did not provide.
const { can } = usePermission()
// Recording a payment writes to `payments`, which RLS only allows with
// payments_allocate.
const canTakePayments = computed(() => can('payments_allocate'))
const canRefund = computed(() => can('financials_edit_all'))
const showRefund = computed(() => !!invoice.value && invoice.value.status !== 'void' && hasPayments.value && canRefund.value)

function goToRefund() {
  const patientId = (invoice.value as { patient_id?: string } | null)?.patient_id
  if (!patientId) return
  navigateTo(`/patients/${patientId}?tab=money&refund=${invoiceId}`)
}

const { showToast } = useToast()
async function voidInvoice() {
  // A re-check: the button is disabled with a tooltip while there are
  // payments, so this is only reached if that state is stale.
  if (hasPayments.value) sayHasPayments()
  else confirmingVoid.value = true
}
// A toast, not a dialog -- there is nothing to choose.
function sayHasPayments() {
  showToast(
    t(
      'This invoice has payments recorded against it and cannot be voided. Refund or remove the payments first, then void it.',
      'Esta factura tiene pagos registrados y no se puede anular. Reembolsa o elimina primero los pagos y después anúlala.',
    ),
    'error',
    8000,
  )
}
// window.confirm() could not be translated, styled or put in dark mode.
const confirmingVoid = ref(false)
const voiding = ref(false)
async function confirmVoid() {
  voiding.value = true
  // Read now: a payment taken on another screen since this one opened would
  // be left on a void receipt, the very state described above.
  const { data: paid, error: paidError } = await supabase.from('payments').select('id').eq('invoice_id', invoiceId).limit(1)
  let problem = paidError?.message ?? ''
  if (!problem && !paid?.length) {
    // Checked for a row: a policy refuses an update by matching nothing.
    const { data: voided, error: voidError } = await supabase.from('invoices').update({ status: 'void' }).eq('id', invoiceId).select('id')
    if (voidError || !voided?.length) problem = voidError?.message ?? t('your role may not allow it', 'puede que tu rol no lo permita')
  }
  voiding.value = false
  confirmingVoid.value = false
  await load()
  if (problem) showToast(t('This receipt was not voided', 'No se ha anulado este recibo') + `: ${problem}`, 'error', 10000)
  else if (paid?.length) sayHasPayments()
}

// The same receipt, by WhatsApp: disabled, saying why, until the clinic has
// chosen its template and this patient has a number (useInvoiceWhatsApp).
const whatsapp = useInvoiceWhatsApp(() => invoice.value?.patient_id)

async function sendEmail() {
  sendMessage.value = ''
  sending.value = true
  try {
    await useStaffFetch(`/api/invoices/${invoiceId}/send`, { method: 'POST' })
    sendMessage.value = t('Receipt emailed.', 'Recibo enviado por correo.')
  } catch (e: any) {
    sendMessage.value = e?.data?.message ?? t('Failed to send email.', 'No se pudo enviar el correo.')
  }
  sending.value = false
}

async function downloadPdf() {
  const blob = await useStaffFetch<Blob>(`/api/invoices/${invoiceId}/pdf`, { responseType: 'blob' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${invoice.value?.invoice_number ?? 'invoice'}.pdf`
  a.click()
  URL.revokeObjectURL(url)
}

function backToBilling() {
  navigateTo(`/billing?highlight=${invoiceId}`)
}

// In the staff member's language: these were fixed to en-GB, and a Spanish
// receipt read "Emitida el 1 Nov 2026".

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="print:hidden">
      <UiPageHeader :title="invoice ? invoice.invoice_number : t('Receipt', 'Recibo')" :meta="invoice ? `${invoice.patients?.first_name ?? ''} ${invoice.patients?.last_name ?? ''}`.trim() : undefined">
        <template v-if="invoice">
          <!-- Disabled rather than hidden when the invoice has payments: the
          action still needs to be findable, and the tooltip is what tells
          staff to refund instead. voidInvoice() re-checks anyway. -->
          <UiBtn
            v-if="invoice.status !== 'void'"
            variant="ghost"
            size="sm"
            :disabled="hasPayments"
            :title="hasPayments ? t('Refund or remove the payments on this receipt before voiding it — use Refund, beside this button', 'Reembolsa o elimina los pagos de este recibo antes de anularlo — usa Reembolsar, junto a este botón') : undefined"
            @click="voidInvoice"
          >
            {{ t('Void receipt', 'Anular recibo') }}
          </UiBtn>
          <UiBtn v-if="showRefund" variant="ghost" size="sm" @click="goToRefund">
            {{ t('Refund…', 'Reembolsar…') }}
          </UiBtn>
          <UiBtn variant="secondary" @click="backToBilling"><UiChevron />{{ t('Back to billing', 'Volver a facturación') }}</UiBtn>
        </template>
      </UiPageHeader>
    </div>

    <div class="flex-1 overflow-y-auto bg-surface-page p-4 sm:p-6">
      <div v-if="loading" class="mx-auto max-w-[720px] space-y-4">
        <div class="space-y-3 rounded-card border border-line bg-surface p-6">
          <UiSkeleton class="h-4 w-40 rounded-ctlSm" />
          <UiSkeleton class="h-3 w-56 rounded-ctlSm" />
          <UiSkeleton class="h-3 w-32 rounded-ctlSm" />
        </div>
      </div>
      <UiEmptyState
        v-else-if="notFound"
        :title="t('Receipt not found.', 'Recibo no encontrado.')"
      >
        <template #actions>
          <UiBtn variant="secondary" @click="navigateTo('/billing')"><UiChevron />{{ t('Back to billing', 'Volver a facturación') }}</UiBtn>
        </template>
      </UiEmptyState>

      <div v-else-if="invoice" class="mx-auto max-w-[720px] space-y-4">
        <div class="overflow-hidden rounded-card border border-line bg-surface">
          <div v-if="invoiceClinic" class="flex items-start gap-3 border-b border-line-divider px-4 py-4 sm:px-6">
            <img v-if="invoiceClinicLogoUrl" :src="invoiceClinicLogoUrl" class="h-12 w-12 shrink-0 rounded-ctlSm object-contain" alt="" />
            <div>
              <p class="text-[13.5px] font-normal text-ink-900">{{ invoiceClinic.name }}</p>
              <p v-if="invoiceClinic.legal_name" class="mt-0.5 text-[12px] text-ink-muted2">{{ invoiceClinic.legal_name }}</p>
              <p v-if="invoiceClinic.address" class="mt-0.5 text-[12px] text-ink-muted2">{{ invoiceClinic.address }}</p>
              <p v-if="invoiceClinic.tax_id" class="mt-0.5 text-[12px] text-ink-muted2">{{ t('Tax ID', 'NIF/CIF') }}: {{ invoiceClinic.tax_id }}</p>
            </div>
          </div>

          <div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 p-4 sm:p-6">
            <div class="min-w-0">
              <p class="tabular-nums text-[13px] text-ink-muted2">{{ invoice.invoice_number }}</p>
              <p class="mt-1 text-[17px] font-semibold text-ink-900">
                <span class="pii">{{ invoice.patients?.first_name }} {{ invoice.patients?.last_name }}</span>
              </p>
              <p v-for="(line, i) in patientAddressLines(invoice.patients)" :key="i" class="mt-0.5 text-[12.5px] text-ink-muted2">{{ line }}</p>
              <p v-if="invoice.patients?.national_id" class="mt-0.5 text-[12.5px] text-ink-muted2">{{ t('ID', 'DNI/NIE') }}: {{ invoice.patients.national_id }}</p>
              <p class="mt-1 text-[12.5px] text-ink-muted2">{{ t('Issued', 'Emitida el') }} {{ formatShortDateYear(invoice.created_at) }}</p>
            </div>
            <div class="text-right">
              <p class="tabular-nums text-[24px] font-semibold text-ink-900">{{ formatMoney(invoice.total_cents) }}</p>
              <div class="mt-1.5 flex justify-end">
                <UiPill :tone="STATUS_TONE[invoice.status] ?? 'neutral'">{{ statusLabel(invoice.status) }}</UiPill>
              </div>
            </div>
          </div>

          <div class="px-4 sm:px-6">
            <!-- The figure columns keep a gutter and never break: with none, a
                 four-digit price ran straight into the total ("1274,00 €1274,00 €"). -->
            <table class="w-full text-[13px]">
              <thead>
                <tr class="text-left text-[12.5px] font-normal text-ink-muted">
                  <th class="py-[11px]">{{ t('Item', 'Concepto') }}</th>
                  <th class="py-[11px] pl-2 text-right sm:pl-4">{{ t('Qty', 'Cant.') }}</th>
                  <th class="py-[11px] pl-2 text-right sm:pl-4">{{ t('Price', 'Precio') }}</th>
                  <th class="py-[11px] pl-2 text-right sm:pl-4">{{ t('Total', 'Total') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-line-row2 border-t border-line-row2">
                <tr v-for="line in lineItems" :key="line.id">
                  <td class="break-words py-[11px] text-ink-800">{{ line.description }}</td>
                  <td class="whitespace-nowrap py-[11px] pl-2 text-right tabular-nums text-ink-muted sm:pl-4">{{ line.quantity }}</td>
                  <td class="whitespace-nowrap py-[11px] pl-2 text-right tabular-nums text-ink-muted sm:pl-4">{{ formatMoney(line.price_cents) }}</td>
                  <td class="whitespace-nowrap py-[11px] pl-2 text-right tabular-nums text-ink-900 sm:pl-4">{{ formatMoney((line.price_cents * line.quantity)) }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="flex justify-end px-4 pb-6 pt-2 sm:px-6">
            <div class="w-48 space-y-1.5 text-[12.5px]">
              <div class="flex justify-between text-ink-muted">
                <span>{{ t('Subtotal', 'Subtotal') }}</span>
                <span class="tabular-nums">{{ formatMoney(invoice.total_cents) }}</span>
              </div>
              <div class="flex justify-between text-ink-muted">
                <span>{{ taxName === 'IVA' ? t('VAT', 'IVA') : taxName }}</span>
                <span class="tabular-nums">{{ formatMoney(0) }}</span>
              </div>
              <div class="flex justify-between border-t border-line-row2 pt-1.5 text-[14px] font-normal text-ink-900">
                <span>{{ t('Total due', 'Total a pagar') }}</span>
                <span class="tabular-nums">{{ formatMoney(balanceDueCents) }}</span>
              </div>
            </div>
          </div>

          <div class="border-t border-line-divider px-4 py-4 sm:px-6">
            <p v-if="invoiceClinic?.invoice_footer_text" class="whitespace-pre-line text-[12px] text-ink-faint2">{{ invoiceClinic.invoice_footer_text }}</p>
            <p v-if="!hideNextVisit" class="mt-1.5 text-[12px] text-ink-faint2">{{ t('Your next visit:', 'Tu próxima visita:') }} {{ nextAppointmentDate ? formatShortDateYear(nextAppointmentDate) : '—' }}</p>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-subtle2 px-4 py-4 sm:px-6 print:hidden">
            <div class="flex flex-wrap items-center gap-2">
              <UiBtn variant="secondary" :disabled="sending || !invoice.patients?.email" @click="sendEmail">
                {{ sending ? t('Sending…', 'Enviando…') : t('Send by email', 'Enviar por correo') }}
              </UiBtn>
              <!-- The span carries the tooltip: a disabled button does not show its own everywhere. -->
              <span :title="whatsapp.reason.value || undefined" data-cy="invoice-whatsapp-wrap">
                <UiBtn variant="secondary" data-cy="invoice-send-whatsapp" :disabled="!whatsapp.canSend.value || whatsapp.sendingId.value === invoiceId" @click="whatsapp.send('invoice', invoiceId)">
                  {{ whatsapp.sendingId.value === invoiceId ? t('Sending…', 'Enviando…') : t('Send by WhatsApp', 'Enviar por WhatsApp') }}
                </UiBtn>
              </span>
              <UiBtn variant="secondary" @click="downloadPdf">{{ t('Download PDF', 'Descargar PDF') }}</UiBtn>
              <UiBtn v-if="original" variant="secondary" data-cy="invoice-practicehub-original" @click="openOriginal">{{ t('PracticeHub original (PDF)', 'Original de PracticeHub (PDF)') }}</UiBtn>
              <span v-if="sendMessage" class="text-[12.5px] text-ink-muted2">{{ sendMessage }}</span>
              <span v-if="whatsapp.results.value[invoiceId]" class="text-[12.5px]" :class="whatsapp.results.value[invoiceId]!.ok ? 'text-ink-muted2' : 'font-semibold text-danger-text'" data-cy="invoice-whatsapp-result">{{ whatsapp.results.value[invoiceId]!.message }}</span>
            </div>
            <UiBtn
              v-if="canTakePayments"
              variant="primary"
              :disabled="savingPayment || invoice.status === 'paid' || invoice.status === 'void' || balanceDueCents <= 0"
              @click="markAsPaid"
            >
              {{ savingPayment ? t('Processing…', 'Procesando…') : t('Mark as paid', 'Marcar como pagada') }}
            </UiBtn>
          </div>
        </div>
        <p v-if="!invoice.patients?.email" class="text-[12px] text-ink-faint2 print:hidden">
          {{ t('Add an email address to this patient to enable sending.', 'Añade una dirección de correo a este paciente para poder enviarla.') }}
        </p>
        <p v-if="whatsapp.reason.value && !whatsapp.canSend.value" class="text-[12px] text-ink-faint2 print:hidden" data-cy="invoice-whatsapp-reason">
          {{ t('By WhatsApp:', 'Por WhatsApp:') }} {{ whatsapp.reason.value }}
          <NuxtLink v-if="whatsapp.needsSetup.value" to="/settings/messages?open=invoice" class="font-normal text-brand-text hover:text-brand-hover">{{ t('Open WhatsApp settings', 'Abrir ajustes de WhatsApp') }}</NuxtLink>
        </p>

        <div class="rounded-card border border-line bg-surface p-4 sm:p-6 print:hidden">
          <h2 class="text-[14px] font-semibold tracking-tightTitle text-ink-900">{{ t('Payments', 'Pagos') }}</h2>
          <ul v-if="payments.length > 0" class="mt-3 space-y-1.5 text-[13px]">
            <li v-for="p in payments" :key="p.id" class="flex justify-between gap-3">
              <span class="text-ink-muted">{{ formatDateTime(p.paid_at) }} &middot; {{ paymentMethodLabel(p.method) }}</span>
              <span class="shrink-0 whitespace-nowrap tabular-nums text-ink-900">{{ formatMoney(p.amount_cents) }}</span>
            </li>
          </ul>
          <p v-else class="mt-2 text-[13px] text-ink-muted2">{{ t('No payments recorded.', 'No hay pagos registrados.') }}</p>

          <form v-if="canTakePayments && invoice.status !== 'void' && balanceDueCents > 0" class="mt-4 flex flex-wrap items-end gap-2" @submit.prevent="recordPayment">
            <div>
              <label :for="`${fieldId}-paymentAmount`" class="block text-[12.5px] font-normal text-ink-500">{{ withCurrencySymbol(t('Amount (€)', 'Importe (€)')) }}</label>
              <UiInput :id="`${fieldId}-paymentAmount`"
                v-model="paymentAmount"
                type="number"
                step="0.01"
                min="0"
                class="mt-1 w-28 text-right tabular-nums"
              />
            </div>
            <div class="min-w-0 max-w-full">
              <label :for="`${fieldId}-paymentMethod`" class="block text-[12.5px] font-normal text-ink-500">{{ t('Method', 'Método') }}</label>
              <UiSelect :id="`${fieldId}-paymentMethod`" v-model="paymentMethod" class="mt-1 max-w-full">
                <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
                <option v-if="spendableCreditCents > 0" value="credit">{{ t('Credit on account', 'Crédito en cuenta') }} ({{ formatMoney(spendableCreditCents) }} {{ t('available', 'disponible') }})</option>
              </UiSelect>
            </div>
            <UiBtn type="submit" variant="primary" :disabled="savingPayment">
              {{ savingPayment ? t('Recording…', 'Registrando…') : t('Record payment', 'Registrar pago') }}
            </UiBtn>
          </form>
          <PatientsExcessCreditNotice v-if="excessCents > 0" class="mt-4 border-t border-line-divider pt-4" :patient-id="invoice.patient_id" :cents="excessCents" @used="refreshCreditSummary()" @close="excessCents = 0" />
          <p v-if="error" role="alert" class="mt-2 text-[12.5px] text-danger-text">{{ error }}</p>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="confirmingVoid"
      tone="danger"
      :title="t('Void this receipt?', '¿Anular este recibo?')"
      :confirm-label="t('Void receipt', 'Anular recibo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="voiding"
      @confirm="confirmVoid"
      @cancel="confirmingVoid = false"
    >
      <p class="text-[13px] text-ink-muted">{{ t('It stays in the list as void and no longer counts as owed.', 'Seguirá en la lista como anulado y dejará de contar como pendiente.') }}</p>
    </UiConfirmDialog>
  </div>
</template>
