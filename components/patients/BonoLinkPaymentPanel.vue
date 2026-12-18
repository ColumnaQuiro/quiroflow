<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { fullNameOf } from '~/utils/people'
import { recordBonoPayment } from '~/utils/bonoSale'

// Linking an EXISTING payment to a bono, from its card on the Billing tab --
// for the cases utils/bonoOwed can't infer automatically (an imported payment,
// one taken against the wrong invoice, or a bono with no invoice at all).
// Which payments the bono already counts and which can be offered is the
// tab's to say (it reads the same figures for "paid of"); this lists them,
// links and unlinks. `changed` after anything that reached the database.
interface BonoPaymentRow {
  id: string
  invoice_id: string | null
  amount_cents: number
  method: string
  paid_at: string
  purpose: string | null
  // Set on a payment taken on ANOTHER patient's record (see the tab's
  // fetchLedger): it names who paid.
  patient_id?: string
  patients?: { first_name: string; last_name: string | null } | null
}
const props = defineProps<{
  patientId: string
  purchase: { id: string; package_name: string; price_cents: number; sessions_total: number }
  // Every payment the bono counts, whoever's record it was taken on -- the
  // list has to add up to the "paid of" figure on the card.
  linked: BonoPaymentRow[]
  candidates: BonoPaymentRow[]
  invoices: { id: string; invoice_number: string }[]
  creditLedgerCents: number
}>()
const emit = defineEmits<{ changed: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()
const { issueFactura } = useFacturas()
const { labelFor: methodLabel } = usePaymentMethods()
const { formatShortDateYear } = useDates()

const selection = ref('')
const linking = ref(false)

function paidByOtherPatient(pay: BonoPaymentRow): string | null {
  if (!('patient_id' in pay) || !pay.patients) return null
  return fullNameOf(pay.patients)
}

function invoiceNumberFor(invoiceId: string | null): string {
  if (!invoiceId) return t('on account', 'a cuenta')
  return props.invoices.find((i) => i.id === invoiceId)?.invoice_number ?? invoiceId
}

async function link() {
  if (!selection.value) return
  linking.value = true
  const { purchase } = props
  const payment = props.candidates.find((p) => p.id === selection.value)

  // Money taken ON ACCOUNT is not moved by relabelling it. Adding credit wrote
  // two rows for the same euros -- this payment, and a credit row saying the
  // patient still has it to direct somewhere -- so pointing the payment at a
  // bono while that credit row stands spends it twice: one patient's 115
  // EUR paid down their bono AND sat in their credit, and "available" read
  // 292 where they had 177.
  //
  // Putting it on the bono is therefore the same operation as Collect with
  // method Credit, and is done the same way: the credit is drawn down and a
  // payment of method 'credit' records where it went. No factura -- that money
  // was documented when the cash came in.
  //
  // The original payment is still marked against the bono, because that is
  // what the front desk asked for and the card should show it. It is the
  // credit-method payment that pays the bono down; utils/bonoOwed skips
  // on-account money for exactly this reason, so the two cannot both count.
  if (payment?.purpose === 'on_account') {
    const problem = await recordBonoPayment(supabase, { issueFactura, t }, {
      accountId: store.accountId!,
      patientId: props.patientId,
      teamMemberId: store.teamMember?.id ?? null,
      packagePurchaseId: purchase.id,
      amountCents: payment.amount_cents,
      method: 'credit',
      description: purchase.package_name,
      bono: { priceCents: purchase.price_cents, sessionsTotal: purchase.sessions_total },
      creditLedgerCents: props.creditLedgerCents,
    })
    // Not relabelled either: the credit was not drawn down, so pointing the
    // payment at the bono would show it paid with the credit still standing.
    if (problem) {
      linking.value = false
      showToast(problem, 'error', 10000)
      emit('changed')
      return
    }
  }
  const { error: linkError } = await supabase.from('payments').update({ package_purchase_id: purchase.id }).eq('id', selection.value)
  if (linkError) {
    linking.value = false
    showToast(t('The payment was not linked to the bono. Try again.', 'No se ha vinculado el pago al bono. Inténtalo de nuevo.') + ` (${linkError.message})`, 'error')
    // Reloaded all the same: an on-account payment has already been spent
    // towards the bono above.
    emit('changed')
    return
  }

  selection.value = ''
  linking.value = false
  emit('changed')
}

async function unlink(paymentId: string) {
  const { error } = await supabase.from('payments').update({ package_purchase_id: null }).eq('id', paymentId)
  if (error) {
    showToast(t('The payment was not unlinked from the bono. Try again.', 'No se ha desvinculado el pago del bono. Inténtalo de nuevo.') + ` (${error.message})`, 'error')
    return
  }
  emit('changed')
}
</script>

<template>
  <div class="mt-2.5 rounded-ctl border border-line-divider bg-surface-subtle p-2.5">
    <ul v-if="linked.length" class="space-y-1">
      <li v-for="pay in linked" :key="pay.id" class="flex items-center justify-between text-[11.5px] text-ink-600">
        <span>{{ formatMoney(pay.amount_cents) }} &middot; {{ methodLabel(pay.method) }} &middot; {{ formatShortDateYear(pay.paid_at) }}<template v-if="paidByOtherPatient(pay)"> &middot; {{ t('paid by', 'pagado por') }} {{ paidByOtherPatient(pay) }}</template></span>
        <button type="button" class="flex h-6 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-faint outline-none hover:text-danger-text focus-visible:shadow-focus touch:h-10 touch:w-10" :aria-label="t('Unlink this payment from the bono', 'Desvincular este pago del bono')" :title="t('Unlink', 'Desvincular')" @click="unlink(pay.id)"><UiCloseIcon /></button>
      </li>
    </ul>
    <div v-if="candidates.length" class="mt-1.5 flex flex-wrap items-center gap-1.5">
      <select v-model="selection" class="w-full max-w-sm rounded-ctlSm border border-line-control bg-surface px-2.5 py-1.5 text-[12px] focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand">
        <option value="" disabled>{{ t('Select a payment…', 'Selecciona un pago…') }}</option>
        <option v-for="pay in candidates" :key="pay.id" :value="pay.id">
          {{ formatMoney(pay.amount_cents) }} &middot; {{ methodLabel(pay.method) }} &middot; {{ formatShortDateYear(pay.paid_at) }} &middot; {{ invoiceNumberFor(pay.invoice_id) }}
        </option>
      </select>
      <UiBtn size="sm" variant="primary" :disabled="!selection || linking" @click="link">
        {{ t('Link', 'Vincular') }}
      </UiBtn>
    </div>
    <p v-else-if="!linked.length" class="mt-1.5 text-[11.5px] text-ink-faint">
      {{ t('No unlinked payments to link.', 'No hay pagos sin vincular.') }}
    </p>
  </div>
</template>
