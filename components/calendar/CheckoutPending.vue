<script setup lang="ts">
import { formatEur } from '../../utils/billing'
import { readInstallmentOptions } from '../../utils/bonoInstallments'
import { bonoSaleDefaultCents, specialBonoPriceCents } from '../../utils/bonoSale'
import { docAsksSomething, formToFillMessage } from '../../utils/formToFillMessage'
import { toE164 } from '../../utils/phone'

// The checkout's "Pendiente" (CheckoutDialog, column 3): what is still open
// with this patient that the desk can sort while they are standing there.
//
//   Forms        sent and not filled in (patient_docs with completed_at null,
//                the same rule the calendar's pending_forms counts by), sent
//                again by WhatsApp the way the record's Docs tab sends them
//   The bono     running out: "Le quedarán N sesiones", and "Renovar bono"
//                opens the checkout's own bono sale (BonoSaleFields). The
//                sale is not made on its own button: the dialog's one button
//                makes it, AFTER charging this visit -- sold first, the new
//                bono would join the old one in the visit's checkout and that
//                stops pre-ticking either (utils/bonoOrder), so the charge
//                would silently drop out of the button.
//   The note     the patient's sticky note, the one every appointment shows

const props = defineProps<{
  appointmentId: string
  patientId: string
  firstName: string | null
  stickyNote: string | null
  /** This visit is still to be charged, so a bono paying it is one session lower afterwards. */
  visitToCharge: boolean
  readOnly?: boolean
  /**
   * Only these parts, with no "Pendiente" heading. The visit's window draws the
   * forms in its "La cita" column and the bono's renewal in its "Cobro" column
   * (canvas "Popup de la cita en una sola vista"); its own note box already
   * shows the sticky note. Absent, everything, under the heading.
   */
  parts?: readonly ('forms' | 'bono' | 'note')[]
}>()
const shows = (part: 'forms' | 'bono' | 'note') => !props.parts || props.parts.includes(part)

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { can } = usePermission()
const { formatShortDate } = useDates()
const { showToast } = useToast()

// How "running out" is read: two sessions or fewer once this visit is paid.
// The calendar's block turns amber at one (AppointmentBlock lowBono); this is
// one visit earlier, so the renewal can be offered while there is still a
// visit to spare.
const RUNNING_OUT_AT = 2

// ---- Forms --------------------------------------------------------------
interface PendingDoc { id: string; title: string; language: string | null; public_token: string; created_at: string }
const docs = ref<PendingDoc[]>([])
const phone = ref<string | null>(null)
const isMinor = ref(false)
const sentIds = ref<string[]>([])
const sendingId = ref<string | null>(null)
const sendError = ref<{ id: string; message: string } | null>(null)

onMounted(async () => {
  if (!shows('forms')) return
  const [docRows, patient, number] = await Promise.all([
    supabase.from('patient_docs').select('id, title, language, public_token, created_at, fields').eq('patient_id', props.patientId).is('completed_at', null).order('created_at', { ascending: false }).limit(10),
    supabase.from('patients').select('is_minor').eq('id', props.patientId).maybeSingle<{ is_minor: boolean | null }>(),
    supabase.from('patient_contact_numbers').select('country_code, number').eq('patient_id', props.patientId).order('created_at').limit(1).maybeSingle<{ country_code: string; number: string }>(),
  ])
  docs.value = ((docRows.data ?? []) as (PendingDoc & { fields: unknown })[]).filter((d) => docAsksSomething(d.fields)).map((d) => ({ id: d.id, title: d.title, language: d.language, public_token: d.public_token, created_at: d.created_at }))
  isMinor.value = !!patient.data?.is_minor
  phone.value = number.data ? toE164(number.data.number, number.data.country_code) : null
})

// Both senders refuse a minor (inboxSend), so the button is not offered for one.
const canSendForms = computed(() => !props.readOnly && !!phone.value && !isMinor.value && can('inbox_access'))
function docLink(doc: PendingDoc) {
  return `${window.location.origin}/doc/${doc.public_token}`
}
async function sendDoc(doc: PendingDoc) {
  if (sendingId.value) return
  sendingId.value = doc.id
  sendError.value = null
  try {
    await useStaffFetch('/api/whatsapp/inbox-send', { method: 'POST', body: { patientId: props.patientId, text: formToFillMessage(doc, props.firstName, docLink(doc)).text } })
    sentIds.value = [...sentIds.value, doc.id]
    showToast(t('Form sent by WhatsApp', 'Formulario enviado por WhatsApp'))
  } catch (err: any) {
    // Most often WhatsApp's 24-hour window: free text only goes to someone
    // who wrote in the last day. The fallback is WhatsApp on this computer.
    sendError.value = { id: doc.id, message: err?.data?.statusMessage ?? t('The form could not be sent.', 'No se ha podido enviar el formulario.') }
  } finally {
    sendingId.value = null
  }
}
function waMeLink(doc: PendingDoc) {
  return `https://wa.me/${(phone.value ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(formToFillMessage(doc, props.firstName, docLink(doc)).text)}`
}

// ---- The bono -----------------------------------------------------------
const {
  activePackages,
  spendableCreditCents,
  paymentMethods,
  bonoTemplates,
  loadBonoTemplates,
  canSellBono,
  sellNextBono,
  saving,
  error: saleError,
} = useVisitCharging({
  appointmentId: () => props.appointmentId,
  patientId: () => props.patientId,
  appointmentTypeName: () => null,
  appointmentTypePriceCents: () => null,
  accountId: () => store.accountId,
  teamMemberId: () => store.teamMember?.id ?? null,
  can,
})

// Only when there is one bono to speak of, and it is their own: with two,
// which one runs out is the checkout's question (it asks which to draw from),
// and a family bono shared to them is renewed by whoever holds it.
const bono = computed(() => {
  if (!shows('bono')) return null
  const live = activePackages.value
  if (live.length !== 1 || live[0]!.shared) return null
  const p = live[0]!
  const left = p.sessions_total - p.sessions_used
  const after = Math.max(0, left - (props.visitToCharge ? 1 : 0))
  return after <= RUNNING_OUT_AT ? { ...p, after } : null
})

const renewOpen = ref(false)
const sellId = ref('')
const sellInstallments = ref(1)
const sellAmount = ref('')
const sellPrice = ref('')
const sellDiscounting = ref(false)
const sellMethod = ref('cash')
const sold = ref<string | null>(null)
const sellTemplate = computed(() => bonoTemplates.value.find((b) => b.id === sellId.value) ?? null)
const sellOptions = computed(() => (sellTemplate.value ? readInstallmentOptions(sellTemplate.value.installment_options) : []))
const sellAmountCents = computed(() => Math.round((parseFloat(sellAmount.value) || 0) * 100))
const sellSpecialPriceCents = computed(() =>
  sellDiscounting.value && sellTemplate.value && sellInstallments.value === 1 ? specialBonoPriceCents(sellTemplate.value.price_cents, sellPrice.value) : null,
)
const sellTotalCents = computed(() => {
  const option = sellOptions.value.find((o) => o.installments === sellInstallments.value)
  return option ? option.installments * option.installmentCents : (sellSpecialPriceCents.value ?? sellTemplate.value?.price_cents ?? 0)
})
function prefillSale() {
  const cents = bonoSaleDefaultCents(sellTemplate.value, sellInstallments.value)
  sellAmount.value = sellTemplate.value ? (cents / 100).toFixed(2) : ''
  sellPrice.value = sellTemplate.value ? (sellTemplate.value.price_cents / 100).toFixed(2) : ''
}
watch(sellPrice, (value) => {
  if (sellDiscounting.value && sellTemplate.value && sellInstallments.value === 1) sellAmount.value = value
})
watch(sellDiscounting, (on) => {
  if (!on) prefillSale()
})
watch(sellId, () => {
  sellInstallments.value = 1
  sellDiscounting.value = false
  sellMethod.value = paymentMethods.value.some((m) => m.key === 'card') ? 'card' : (paymentMethods.value[0]?.key ?? 'cash')
  prefillSale()
})
watch(sellInstallments, prefillSale)

async function openRenew() {
  renewOpen.value = true
  if (bonoTemplates.value.length === 0) await loadBonoTemplates()
  // The same bono again, when the clinic still sells one by that name.
  if (!sellId.value && bono.value) sellId.value = bonoTemplates.value.find((b) => b.name === bono.value!.package_name)?.id ?? ''
}
function cancelRenew() {
  renewOpen.value = false
  sellId.value = ''
}

/** What the dialog's button adds to its label, or null when no sale is ticked. */
const renewal = computed(() => (renewOpen.value && sellTemplate.value && !sold.value ? { name: sellTemplate.value.name } : null))

/**
 * Sell the renewal, when one is ticked. True when there was nothing to sell
 * or it was sold -- also when the bono went in and its payment did not: it
 * exists then, and selling again would sell it twice (the error says where
 * to record the payment).
 */
async function sellRenewal(): Promise<boolean> {
  if (!renewal.value || !sellTemplate.value) return true
  const purchase = await sellNextBono({
    packageId: sellTemplate.value.id,
    installments: sellInstallments.value,
    amountCents: sellAmountCents.value,
    priceCents: sellSpecialPriceCents.value,
    method: sellMethod.value,
  })
  if (!purchase) return false
  sold.value = purchase.package_name
  renewOpen.value = false
  return !saleError.value
}
defineExpose({ renewal, sellRenewal, busy: saving })

const nothing = computed(() => !props.parts && !docs.value.length && !bono.value && !sold.value && !props.stickyNote?.trim())
const showNote = computed(() => shows('note') && !!props.stickyNote?.trim())
</script>

<template>
  <div class="flex flex-col gap-2" data-cy="checkout-pending">
    <h4 v-if="!parts" class="text-[11px] font-semibold uppercase tracking-[.07em] text-ink-muted">{{ t('Pending', 'Pendiente') }}</h4>

    <div v-for="doc in docs" :key="doc.id" class="flex flex-col gap-1.5 rounded-ctl border border-line bg-surface px-3 py-2.5" data-cy="checkout-pending-form">
      <div class="flex items-center gap-2">
        <div class="min-w-0 flex-1">
          <p class="truncate text-[13px] font-normal text-ink-900">{{ doc.title }}</p>
          <p class="text-[12px] text-ink-muted">
            <template v-if="sentIds.includes(doc.id)">{{ t('Sent by WhatsApp just now', 'Enviado por WhatsApp ahora') }}</template>
            <template v-else>{{ t(`Not filled in · since ${formatShortDate(doc.created_at)}`, `Sin rellenar · desde el ${formatShortDate(doc.created_at)}`) }}</template>
          </p>
        </div>
        <UiBtn v-if="canSendForms && !sentIds.includes(doc.id)" size="sm" :disabled="sendingId === doc.id" data-cy="checkout-pending-form-send" @click="sendDoc(doc)">
          {{ sendingId === doc.id ? t('Sending…', 'Enviando…') : t('Send by WhatsApp', 'Enviar por WhatsApp') }}
        </UiBtn>
        <NuxtLink v-else-if="!sentIds.includes(doc.id)" :to="`/patients/${patientId}?tab=attachments`" class="inline-flex h-8 shrink-0 items-center rounded-ctl border border-line-control bg-surface px-2.5 text-[12.5px] font-normal text-ink-500 hover:border-line-controlHover">
          {{ t('See', 'Ver') }}
        </NuxtLink>
      </div>
      <p v-if="sendError?.id === doc.id" role="alert" class="text-[12px] text-danger-text">
        {{ sendError.message }}
        <a :href="waMeLink(doc)" target="_blank" rel="noopener" class="ml-1 font-normal underline">{{ t('Open WhatsApp on this computer', 'Abrir WhatsApp en este ordenador') }}</a>
      </p>
    </div>

    <div v-if="bono && !sold" class="flex flex-col gap-2 rounded-ctl border border-line bg-surface px-3 py-2.5" data-cy="checkout-pending-bono">
      <div class="flex items-center gap-2">
        <div class="min-w-0 flex-1">
          <p class="text-[13px] font-normal text-ink-900">
            <template v-if="visitToCharge">{{ bono.after === 0 ? t('Their bono ends with this visit', 'Con esta visita se le acaba el bono') : t(`${bono.after} sessions left after this visit`, `Le quedarán ${bono.after} ${bono.after === 1 ? 'sesión' : 'sesiones'}`) }}</template>
            <template v-else>{{ t(`${bono.after} sessions left`, `Le ${bono.after === 1 ? 'queda' : 'quedan'} ${bono.after} ${bono.after === 1 ? 'sesión' : 'sesiones'}`) }}</template>
          </p>
          <p class="truncate text-[12px] text-ink-muted">{{ bono.package_name }} · <span class="tabular-nums">{{ formatEur(bono.price_cents) }}</span></p>
        </div>
        <UiBtn v-if="canSellBono && !readOnly && !renewOpen" size="sm" data-cy="checkout-pending-renew" @click="openRenew">{{ t('Renew bono', 'Renovar bono') }}</UiBtn>
      </div>
      <template v-if="renewOpen">
        <CalendarBonoSaleFields
          v-model:id="sellId"
          v-model:installments="sellInstallments"
          v-model:amount="sellAmount"
          v-model:price="sellPrice"
          v-model:discounting="sellDiscounting"
          v-model:method="sellMethod"
          data-cy="checkout-renew"
          :templates="bonoTemplates"
          :template="sellTemplate"
          :options="sellOptions"
          :amount-cents="sellAmountCents"
          :total-cents="sellTotalCents"
          :special-price-cents="sellSpecialPriceCents"
          :payment-methods="paymentMethods"
          :spendable-credit-cents="spendableCreditCents"
          :disabled="saving"
        />
        <p class="text-[11.5px] text-ink-muted">
          {{ t('Sold with the button below, after this visit is charged. Its first session is their next visit.', 'Se vende con el botón de abajo, después de cobrar esta visita. Su primera sesión será la próxima visita.') }}
          <button type="button" class="ml-1 font-normal text-brand-text hover:underline" :disabled="saving" @click="cancelRenew">{{ t('Don\'t renew', 'No renovar') }}</button>
        </p>
      </template>
      <p v-if="saleError" role="alert" class="text-[12px] text-danger-text" data-cy="checkout-renew-error">{{ saleError }}</p>
    </div>
    <p v-if="sold" class="rounded-ctl border border-success-border bg-success-bg px-3 py-2 text-[12.5px] font-normal text-success-text" data-cy="checkout-renew-sold">
      {{ t(`${sold} sold. Its first session is the next visit.`, `${sold} vendido. Su primera sesión será la próxima visita.`) }}
      <span v-if="saleError" class="block font-normal text-danger-text">{{ saleError }}</span>
    </p>

    <p v-if="showNote" class="whitespace-pre-line rounded-ctl border border-warning-border bg-warning-bg px-3 py-2 text-[12.5px] text-warning-text" :title="t('Patient note · shows on every appointment', 'Nota del paciente · se ve en todas sus citas')" data-cy="checkout-pending-note">{{ stickyNote }}</p>

    <p v-if="nothing" class="text-[12.5px] text-ink-muted">{{ t('Nothing pending.', 'Nada pendiente.') }}</p>
  </div>
</template>
