<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import type { FacturaAnnulQuestion, FacturaPerson, FacturaRow } from '../../types/patientFacturas'
import type { UiMenuItemDef } from '../ui/Menu.vue'
import { correctionErrorText, paidWithPhrase, type PaymentOutcome } from '../../utils/corrections'
import { canAnnulFactura, facturaInForce, facturaReplacedBy } from '../../utils/facturaOutstanding'
import { validSpanishTaxId } from '../../utils/spanishTaxId'

// Dinero › Facturas y recibos: the documents the patient has been given, one
// line each with everything done to one behind its ⋯ (canvas «Corregir cobros
// y facturas»). The ledger and the refund a factura's annulment may record
// are the Money tab's, so it answers for both.
const props = defineProps<{
  patientId: string
  facturas: FacturaRow[]
  patient: FacturaPerson | null
  addressees: Map<string, FacturaPerson>
  /** Null when there is nothing left to say about its payment. */
  annulQuestion: (f: FacturaRow) => FacturaAnnulQuestion | null
  /** Records the refund with its rectificativa; false when it was not. */
  refund: (q: FacturaAnnulQuestion, method: string, reason: string) => Promise<boolean>
  /** The app (mobile/components/PatientMoneyDetail.vue): a line each instead of the table, which a phone has no width for. */
  list?: boolean
  /** With `list`: how many show before «Ver todas». */
  few?: number
  /** The app hands the PDF to the phone's share sheet: its web view opens no tab. */
  openPdf?: (f: FacturaRow) => void
}>()
const emit = defineEmits<{ changed: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const { showToast } = useToast()
const { can } = usePermission()
const { formatShortDate, formatShortDateYear } = useDates()
const { ensureLoaded: ensurePaymentMethodsLoaded, labelFor: methodName } = usePaymentMethods()
onMounted(ensurePaymentMethodsLoaded)
const sendingFacturaId = ref('')

// The table under Facturas: the ones left standing with their payment gone
// first, because those need somebody, then the newest. What each one still
// documents is utils/facturaOutstanding's to say.
const facturaRows = computed(() =>
  props.facturas
    .map((f) => ({ f, pending: canAnnulFactura(f, props.facturas), replacedBy: facturaReplacedBy(f, props.facturas) }))
    .sort((a, b) => Number(b.pending) - Number(a.pending)),
)
const showAll = ref(false)
const listed = computed(() => (props.list && props.few && !showAll.value ? facturaRows.value.slice(0, props.few) : facturaRows.value))
const canCorrectFacturas = computed(() => can('financials_edit_all') && can('payments_allocate'))

/** Under the number: when it was issued, or what became of it. */
function facturaDateLine(f: FacturaRow, replacedBy: FacturaRow | null): string {
  if (f.annulled_at) return t(`Annulled on ${formatShortDateYear(f.annulled_at)}`, `Anulada el ${formatShortDateYear(f.annulled_at)}`)
  if (replacedBy) return t(`Rectified on ${formatShortDateYear(replacedBy.issued_at)}`, `Rectificada el ${formatShortDateYear(replacedBy.issued_at)}`)
  return formatShortDateYear(f.issued_at)
}
/** Under the concept: only what is out of the ordinary. */
function facturaNote(f: FacturaRow, pending: boolean, replacedBy: FacturaRow | null): string {
  if (pending) return t('Its payment was removed; the factura still stands', 'Se eliminó el pago, la factura sigue en vigor')
  if (f.annulled_at) return ''
  if (replacedBy) return t(`Replaced by ${replacedBy.number}`, `Sustituida por la ${replacedBy.number}`)
  if (f.rectification_type === 'S' && f.recipient_name) return t(`In the name of ${f.recipient_name}`, `A nombre de ${f.recipient_name}`)
  const addressee = f.recipient_patient_id ? props.addressees.get(f.recipient_patient_id) : null
  return addressee ? t(`In the name of ${fullNameOf(addressee)}`, `A nombre de ${fullNameOf(addressee)}`) : ''
}
function facturaMenu(f: FacturaRow, pending: boolean): UiMenuItemDef[] {
  const inForce = canCorrectFacturas.value && facturaInForce(f, props.facturas)
  return [
    { label: t('Download PDF', 'Descargar PDF'), ...(props.openPdf ? { action: () => props.openPdf!(f) } : { href: `/api/facturas/${f.id}/pdf`, newTab: true }), cy: 'factura-pdf' },
    { label: t('Send by email', 'Enviar por correo'), action: () => void sendFactura(f), disabled: sendingFacturaId.value === f.id, cy: 'factura-send' },
    { label: t('Send by WhatsApp', 'Enviar por WhatsApp'), action: () => void whatsapp.send('factura', f.id), disabled: !whatsapp.canSend.value || whatsapp.sendingId.value === f.id, note: whatsapp.reason.value || undefined, cy: 'factura-send-whatsapp' },
    ...(inForce ? [{ label: t('Correct factura', 'Corregir factura'), action: () => openCorrectFactura(f), divider: true, cy: 'factura-correct' }] : []),
    ...(inForce && !pending && props.annulQuestion(f) ? [{ label: t('Annul factura', 'Anular factura'), action: () => openAnnul(f), cy: 'factura-annul' }] : []),
  ]
}

// «Corregir factura»: a rectificativa with the right name, NIF, address or
// concept that replaces it (PatientsCorrectFacturaDialog). It starts from what
// the document says now: its own details once fixed, else the record's.
const correctingFactura = ref<{ factura: FacturaRow; initial: { name: string; nif: string; address: string; concept: string } } | null>(null)
function openCorrectFactura(f: FacturaRow) {
  const person = (f.recipient_patient_id ? props.addressees.get(f.recipient_patient_id) : null) ?? props.patient
  const town = [person?.postal_code, person?.city].filter(Boolean).join(' ')
  correctingFactura.value = {
    factura: f,
    initial: {
      name: f.recipient_name ?? (person ? fullNameOf(person) : ''),
      nif: f.recipient_nif ?? person?.national_id ?? '',
      address: f.recipient_address ?? [person?.address, town, person?.country].filter(Boolean).join(', '),
      concept: f.description,
    },
  }
}
async function onFacturaCorrected(number: string) {
  const old = correctingFactura.value?.factura.number ?? ''
  correctingFactura.value = null
  showToast(t(`${number} issued; it replaces ${old}.`, `Emitida la ${number}, que sustituye a la ${old}.`))
  emit('changed')
}

const annulling = ref<{
  factura: FacturaRow
  question: FacturaAnnulQuestion | null
  payment: { text: string; method: string; notMadePossible: boolean; refundableCents: number; isBono: boolean } | null
} | null>(null)
const annulBusy = ref(false)
const annulError = ref('')
function openAnnul(f: FacturaRow) {
  const q = props.annulQuestion(f)
  annulError.value = ''
  annulling.value = {
    factura: f,
    question: q,
    payment: q
      ? {
          text: t(
            `${f.description}, ${formatMoney(q.pay.amount_cents)} ${paidWithPhrase(q.pay.method, methodName(q.pay.method), t)} on ${formatShortDate(q.pay.paid_at)}.`,
            `${f.description}, ${formatMoney(q.pay.amount_cents)} ${paidWithPhrase(q.pay.method, methodName(q.pay.method), t)} el ${formatShortDate(q.pay.paid_at)}.`,
          ),
          method: q.pay.method,
          notMadePossible: q.notMadePossible,
          refundableCents: q.refundableCents,
          isBono: !!q.pay.package_purchase_id,
        }
      : null,
  }
}
async function onAnnulConfirm(answer: { choice: PaymentOutcome; method: string | null; reason: string }) {
  const open = annulling.value
  if (!open || annulBusy.value) return
  annulBusy.value = true
  annulError.value = ''
  const reason = answer.reason || undefined
  let failed: { hint?: string | null; message?: string } | null = null
  const q = open.question
  if (!q) {
    failed = (await supabase.rpc('annul_factura', { p_factura_id: open.factura.id, p_reason: reason })).error
  } else if (answer.choice === 'not_made') {
    failed = (await supabase.rpc('remove_payment_and_annul', { p_payment_id: q.pay.id, p_reason: reason })).error
  } else if (q.pay.package_purchase_id) {
    failed = (await supabase.rpc('refund_bono_payment', { p_payment_id: q.pay.id, p_method: answer.method!, p_reason: reason })).error
  } else if (!(await props.refund(q, answer.method!, answer.reason))) {
    // createRefund has said why, unless the payment moved under this dialog.
    failed = { message: t('Nothing was refunded. Close this and open it again.', 'No se ha devuelto nada. Cierra esto y vuelve a abrirlo.') }
  }
  annulBusy.value = false
  if (failed) {
    annulError.value = correctionErrorText(failed, t)
    return
  }
  annulling.value = null
  showToast(
    q && answer.choice === 'refunded'
      ? t(`Refund recorded and ${open.factura.number} rectified.`, `Devolución apuntada y ${open.factura.number} rectificada.`)
      : t(`${open.factura.number} annulled`, `${open.factura.number} anulada`),
  )
  emit('changed')
}

// A factura by WhatsApp, beside the email: disabled, saying why, until the clinic has chosen its template and the patient has a number.
const whatsapp = useInvoiceWhatsApp(() => props.patientId)

async function sendFactura(f: FacturaRow) {
  sendingFacturaId.value = f.id
  try {
    await useStaffFetch(`/api/facturas/${f.id}/send`, { method: 'POST' })
    showToast(t(`${f.number} sent by email.`, `${f.number} enviada por correo.`))
  } catch (e: any) {
    showToast(e?.data?.statusMessage ?? t(`${f.number} could not be sent.`, `No se ha podido enviar la ${f.number}.`), 'error')
  }
  sendingFacturaId.value = ''
}

// A full invoice needs a NIF. It is deliberately not collected at the counter
// -- nothing should stop a payment being taken -- so this is where reception
// is told it is still missing, and the document picks it up the moment it is
// added to the patient record.
// A valid one: an ID on file that the AEAT would not take as a NIF -- a wrong
// check letter, a passport -- is sent as no recipient at all (registroAlta),
// so for this purpose it is still missing.
// The NIF a factura is sent with: the tutor's when it is in their name.
const facturaNif = (f: FacturaRow) => f.recipient_nif ?? (f.recipient_patient_id ? (props.addressees.get(f.recipient_patient_id)?.national_id ?? null) : props.patient?.national_id ?? null)
const facturasMissingNif = computed(() => props.facturas.filter((f) => f.kind === 'full' && !f.annulled_at && !facturaReplacedBy(f, props.facturas) && !validSpanishTaxId(facturaNif(f))))
const missingNifIsTutors = computed(() => facturasMissingNif.value.length > 0 && facturasMissingNif.value.every((f) => !!f.recipient_patient_id))
</script>

<template>
  <div>
    <h2 v-if="list" class="pb-1.5 text-[13px] font-normal text-ink-muted">{{ t('Facturas', 'Facturas') }}</h2>
    <p v-else class="text-[13.5px] font-semibold text-ink-700">{{ t('Facturas', 'Facturas') }}</p>
    <p v-if="!list" class="mt-0.5 text-[12px] text-ink-muted2">
      {{ t('One for each payment received. The balance comes from the charges in the account ledger, not from these.', 'Una por cada pago recibido. El saldo sale de los cargos del libro de cuenta, no de estas.') }}
    </p>

    <p v-if="facturasMissingNif.length > 0" class="mt-2 rounded-ctl border border-amber-border bg-amber-bg px-2.5 py-1.5 text-[12px] text-amber-text">
      {{
        missingNifIsTutors
          ? t(
              `${facturasMissingNif.length} of these are in the tutor's name and need their NIF (a valid Spanish DNI/NIE/NIF). Add or correct it on the tutor's record and they will pick it up.`,
              `${facturasMissingNif.length} de estas van a nombre del tutor y necesitan su NIF (un DNI/NIE/NIF español válido). Añádelo o corrígelo en la ficha del tutor y se actualizarán solas.`,
            )
          : t(
              `${facturasMissingNif.length} of these need the patient's NIF (a valid Spanish DNI/NIE/NIF). Add or correct it in the patient's details and they will pick it up.`,
              `${facturasMissingNif.length} de estas necesitan el NIF del paciente (un DNI/NIE/NIF español válido). Añádelo o corrígelo en los datos del paciente y se actualizarán solas.`,
            )
      }}
    </p>

    <p v-if="props.facturas.length === 0" class="mt-3 text-[12.5px] text-ink-faint">
      {{ t('None yet — the next payment will issue one.', 'Ninguna todavía: el próximo pago generará una.') }}
    </p>
    <ul v-else-if="list">
      <li v-for="{ f, pending, replacedBy } in listed" :key="f.id" class="flex items-start gap-2 border-t border-line-divider py-2.5" data-cy="factura-row" :data-number="f.number">
        <div class="min-w-0 flex-1">
          <p class="text-[14px] leading-normal tabular-nums text-ink-900">{{ f.number }}</p>
          <p class="break-words text-[12.5px] leading-normal text-ink-muted">{{ f.description }}</p>
          <p class="text-[12.5px] leading-normal text-ink-muted" data-cy="factura-date">{{ facturaDateLine(f, replacedBy) }}</p>
          <p v-if="facturaNote(f, pending, replacedBy)" class="break-words text-[12.5px] leading-normal text-ink-muted" data-cy="factura-note">{{ facturaNote(f, pending, replacedBy) }}</p>
          <p v-if="whatsapp.results.value[f.id]" class="text-[12.5px] leading-normal" :class="whatsapp.results.value[f.id]!.ok ? 'text-ink-muted' : 'text-danger-text'" data-cy="factura-whatsapp-result">{{ whatsapp.results.value[f.id]!.message }}</p>
        </div>
        <span class="shrink-0 text-[14px] leading-normal tabular-nums" :class="f.annulled_at || replacedBy ? 'text-ink-muted line-through' : 'text-ink-900'" data-cy="factura-amount">{{ formatMoney(f.amount_cents) }}</span>
        <UiBtn v-if="pending && canCorrectFacturas" size="sm" data-cy="factura-annul" @click="openAnnul(f)">{{ t('Annul', 'Anular') }}</UiBtn>
        <UiMenu v-else class="-my-1.5 -mr-2" :name="f.number" :items="facturaMenu(f, pending)" cy="factura-menu" />
      </li>
    </ul>
    <table v-else class="mt-2 w-full table-fixed border-separate border-spacing-0" data-cy="facturas-table">
      <thead>
        <tr class="text-[12.5px] text-ink-muted">
          <th scope="col" class="w-[31%] border-b border-line py-2 pr-2 text-left font-normal">{{ t('Factura', 'Factura') }}</th>
          <th scope="col" class="border-b border-line py-2 pr-2 text-left font-normal">{{ t('Concept', 'Concepto') }}</th>
          <th scope="col" class="w-[92px] border-b border-line py-2 pr-2 text-right font-normal">{{ t('Amount', 'Importe') }}</th>
          <th scope="col" class="border-b border-line py-2" :class="facturaRows.some((r) => r.pending) ? 'w-[82px]' : 'w-[42px]'"><span class="sr-only">{{ t('Actions', 'Acciones') }}</span></th>
        </tr>
      </thead>
      <tbody class="text-[13px] leading-normal text-ink-700">
        <tr v-for="{ f, pending, replacedBy } in facturaRows" :key="f.id" data-cy="factura-row" :data-number="f.number">
          <td class="border-b border-line-divider py-2.5 pr-2 align-top">
            <span class="tabular-nums">{{ f.number }}</span>
            <span class="block text-[12.5px] text-ink-muted" data-cy="factura-date">{{ facturaDateLine(f, replacedBy) }}</span>
          </td>
          <td class="border-b border-line-divider py-2.5 pr-2 align-top">
            <span class="block break-words">{{ f.description }}</span>
            <span v-if="facturaNote(f, pending, replacedBy)" class="block break-words text-[12.5px] text-ink-muted" data-cy="factura-note">{{ facturaNote(f, pending, replacedBy) }}</span>
            <span v-if="whatsapp.results.value[f.id]" class="block text-[12.5px]" :class="whatsapp.results.value[f.id]!.ok ? 'text-ink-muted' : 'text-danger-text'" data-cy="factura-whatsapp-result">{{ whatsapp.results.value[f.id]!.message }}</span>
          </td>
          <td class="border-b border-line-divider py-2.5 pr-2 text-right align-top tabular-nums"><span :class="f.annulled_at || replacedBy ? 'text-ink-muted line-through' : ''" data-cy="factura-amount">{{ formatMoney(f.amount_cents) }}</span></td>
          <td class="border-b border-line-divider py-1.5 text-right align-top">
            <UiBtn v-if="pending && canCorrectFacturas" size="sm" data-cy="factura-annul" @click="openAnnul(f)">{{ t('Annul', 'Anular') }}</UiBtn>
            <UiMenu v-else :name="f.number" :items="facturaMenu(f, pending)" cy="factura-menu" />
          </td>
        </tr>
      </tbody>
    </table>
    <button v-if="listed.length < facturaRows.length" type="button" class="flex h-11 w-full items-center border-t border-line-divider text-[13px] font-normal text-ink-700" data-cy="facturas-show-all" @click="showAll = true">
      {{ t(`Show all (${facturaRows.length})`, `Ver todas (${facturaRows.length})`) }}
    </button>

    <PatientsAnnulFacturaDialog
      v-if="annulling"
      :key="annulling.factura.id"
      :factura="annulling.factura"
      :payment="annulling.payment"
      :busy="annulBusy"
      :error="annulError"
      @confirm="onAnnulConfirm"
      @close="annulling = null"
    />
    <PatientsCorrectFacturaDialog v-if="correctingFactura" :factura="correctingFactura.factura" :initial="correctingFactura.initial" @done="onFacturaCorrected" @close="correctingFactura = null" />
  </div>
</template>
