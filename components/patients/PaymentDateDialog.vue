<script setup lang="ts">
// Moving a payment recorded on the wrong day to the day it was really made,
// from the patient's ledger (AccountLedger). change_payment_date() moves
// paid_at and nothing else, keeping the time of day. What the person needs to
// know before saving is what does NOT move with it, and that is read here when
// the dialog opens: a factura keeps its own issue date and VeriFactu record,
// and a cash count already closed on either day keeps the figures it was
// closed with. The two date limits (not before the payment a refund sends
// back, not after a refund of it) are the function's own; the ledger works
// them out and they are mirrored on the input so the picker cannot offer them.
const props = defineProps<{
  paymentId: string
  /** The day it is recorded on, 'YYYY-MM-DD'. */
  current: string
  method: string
  min?: string
  max: string
}>()
const emit = defineEmits<{ save: [paidOn: string]; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
// In the staff member's language, as the ledger's own dates are.
// A day key is read at noon, so no time zone can move it to the day before.
const { formatShortDateYear } = useDates()

const value = ref(props.current)
const factura = ref<{ number: string; issued_at: string } | null>(null)
const processor = ref(false)
const closedDays = ref<string[]>([])

async function loadFacts() {
  const [{ data: f }, { data: payment }] = await Promise.all([
    supabase.from('facturas').select('number, issued_at').eq('payment_id', props.paymentId).neq('kind', 'rectificativa').is('annulled_at', null).maybeSingle(),
    // Not on the ledger's own rows: what else ties a payment to a processor.
    supabase.from('payments').select('stripe_invoice_id, gocardless_refund_id').eq('id', props.paymentId).maybeSingle(),
  ])
  factura.value = (f as { number: string; issued_at: string } | null) ?? null
  const p = payment as { stripe_invoice_id: string | null; gocardless_refund_id: string | null } | null
  processor.value = !!(p?.stripe_invoice_id || p?.gocardless_refund_id)
}
void loadFacts()

// Cash only: whether the drawer of the day it leaves or the day it moves to
// was already counted and closed. A count is a fact about that moment and is
// never rewritten, so the closed day will no longer match its payments.
let closedToken = 0
async function loadClosedCashDays(days: string[]) {
  const token = ++closedToken
  if (props.method !== 'cash' || days.length === 0) {
    closedDays.value = []
    return
  }
  const bounds = days.map((d) => {
    const start = new Date(`${d}T00:00:00`)
    const end = new Date(start)
    end.setDate(end.getDate() + 1)
    return { d, start, end }
  })
  const from = new Date(Math.min(...bounds.map((b) => b.start.getTime()))).toISOString()
  const until = new Date(Math.max(...bounds.map((b) => b.end.getTime()))).toISOString()
  const { data } = await supabase
    .from('cash_shifts')
    .select('opened_at, closed_at')
    .eq('account_id', store.accountId!)
    .not('counted_cash_cents', 'is', null)
    .not('closed_at', 'is', null)
    .lt('opened_at', until)
    .gt('closed_at', from)
  if (token !== closedToken) return
  const shifts = (data as { opened_at: string; closed_at: string }[] | null) ?? []
  closedDays.value = bounds.filter((b) => shifts.some((s) => new Date(s.opened_at) < b.end && new Date(s.closed_at) > b.start)).map((b) => b.d)
}
watch(
  value,
  (v) => {
    void loadClosedCashDays([props.current, ...(v && v !== props.current ? [v] : [])])
  },
  { immediate: true },
)

const valid = computed(() => !processor.value && !!value.value && value.value !== props.current && value.value <= props.max && (!props.min || value.value >= props.min))

function save() {
  if (!valid.value) return
  emit('save', value.value)
}

const fieldId = useId()
const titleId = useId()
const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))
</script>

<template>
  <div class="fixed inset-0 z-20 flex items-center justify-center bg-scrim/40 p-4" v-backdrop-close="() => emit('close')">
    <div ref="panel" role="dialog" aria-modal="true" :aria-labelledby="titleId" class="max-h-full w-full max-w-sm overflow-y-auto rounded-card border border-line bg-surface p-4 shadow-popover" data-cy="payment-date-modal">
      <p :id="titleId" class="text-[13.5px] font-semibold text-ink-700">{{ t('Change payment date', 'Cambiar fecha del pago') }}</p>
      <p class="mt-1 text-[12px] text-ink-faint">
        {{
          t(
            'For a payment recorded on the wrong day. The amount, method and receipt stay as they are; reports move it to the new day, and the change is logged with your name.',
            'Para un pago registrado en un día equivocado. El importe, el método y el recibo no cambian; los informes lo pasan al nuevo día y el cambio queda registrado con tu nombre.',
          )
        }}
      </p>
      <p v-if="processor" class="mt-3 rounded-ctl border border-danger-border bg-danger-bg px-2.5 py-1.5 text-[12px] text-danger-text" data-cy="payment-date-processor">
        {{ t('This payment went through a payment processor, which dated it. Its date cannot be changed.', 'Este pago pasó por una pasarela de pago, que le puso la fecha. No se puede cambiar.') }}
      </p>
      <template v-else>
        <div class="mt-3">
          <label :for="`${fieldId}-value`" class="block text-[11px] text-ink-muted">
            {{ t(`Paid on (recorded: ${formatShortDateYear(`${current}T12:00:00`)})`, `Pagado el (registrado: ${formatShortDateYear(`${current}T12:00:00`)})`) }}
          </label>
          <input
            :id="`${fieldId}-value`"
            v-model="value"
            type="date"
            :min="min"
            :max="max"
            data-cy="payment-date-input"
            class="mt-0.5 w-44 rounded-ctlSm border border-line-control px-2 py-1.5 text-[13px]"
          />
        </div>
        <p v-if="factura" class="mt-3 text-[12px] text-ink-muted" data-cy="payment-date-factura">
          {{
            t(
              `Factura ${factura.number} of ${formatShortDateYear(factura.issued_at)} does not change: it keeps its issue date and its VeriFactu record.`,
              `La factura ${factura.number} del ${formatShortDateYear(factura.issued_at)} no cambia: conserva su fecha de expedición y su registro VeriFactu.`,
            )
          }}
        </p>
        <p v-for="day in closedDays" :key="day" class="mt-2 rounded-ctl border border-amber-border bg-amber-bg px-2.5 py-1.5 text-[12px] text-amber-text" data-cy="payment-date-closed-cash">
          {{
            t(
              `The cash for ${formatShortDateYear(`${day}T12:00:00`)} was already counted and closed. That close keeps the figures it was closed with; the day's report will no longer match it.`,
              `La caja del ${formatShortDateYear(`${day}T12:00:00`)} ya se contó y se cerró. Ese cierre conserva sus cifras; el informe del día dejará de cuadrar con él.`,
            )
          }}
        </p>
      </template>
      <div class="mt-4 flex items-center justify-end gap-2">
        <button type="button" class="text-[12.5px] text-ink-faint hover:text-ink-muted" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</button>
        <UiBtn variant="primary" size="sm" data-cy="payment-date-save" :disabled="!valid" @click="save">
          {{ t('Change date', 'Cambiar fecha') }}
        </UiBtn>
      </div>
    </div>
  </div>
</template>
