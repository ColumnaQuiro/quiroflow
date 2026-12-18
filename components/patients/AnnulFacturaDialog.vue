<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { canAnnulFactura, facturaOutstandingCents, type FacturaForOutstanding } from '~/utils/facturaOutstanding'

// Annul a factura whose payment was recorded in error -- one of two ways.
//
// 'anulacion' (the default): a VERI*FACTU registro de anulación, through
// annul_factura(). The AEAT's own procedure for a factura that should never
// have been issued: the alta is marked annulled, nothing negative is issued.
//
// 'rectificativa': the original route. A rectificativa for the outstanding
// amount that cancels it, kept for when the clinic prefers the correction to
// be a document of its own.
//
// Removing the payment (deletePayment) leaves its factura on the series --
// numbers in a correlative series cannot disappear -- documenting money that
// never came in. Until then the only rectificativa the app could issue was a
// refund's, and a refund needs a payment to refund and records money going
// back to the patient, which here never left. So this was done by hand in the
// database (R-2026-0006, R-2026-0007).
//
// It issues the rectificativa alone: no payment, no receipt, nothing on the
// balance, because no money moves. Opened from the Billing tab's facturas
// list; `done` once it has annulled, so the tab reloads the list.
const props = defineProps<{
  factura: FacturaForOutstanding & { number: string }
  /** The patient's facturas, for what this one still documents. */
  facturas: FacturaForOutstanding[]
  patientId: string
}>()
const emit = defineEmits<{ done: []; close: [] }>()

const t = useT()
const store = useAccountStore()
const { showToast } = useToast()
const { issueRectificativa, annulFactura } = useFacturas()

const reason = ref('')
const busy = ref(false)
const mode = ref<'anulacion' | 'rectificativa'>('anulacion')
const outstandingCents = computed(() => facturaOutstandingCents(props.factura, props.facturas))

async function confirm() {
  const f = props.factura
  if (!canAnnulFactura(f, props.facturas)) return
  busy.value = true
  if (mode.value === 'anulacion') {
    const ok = await annulFactura(f.id, reason.value.trim() || null)
    busy.value = false
    if (!ok) return
    showToast(t(`${f.number} annulled`, `${f.number} anulada`))
    emit('done')
    return
  }
  const issued = await issueRectificativa({
    accountId: store.accountId!,
    patientId: props.patientId,
    paymentId: null,
    amountCents: outstandingCents.value,
    rectifiesFacturaId: f.id,
    rectifiesNumber: f.number,
    reason: reason.value || t('payment recorded in error, no money was taken', 'cobro registrado por error, no se cobró nada'),
  })
  busy.value = false
  // useFacturas has already said why, on screen.
  if (!issued) return
  showToast(t(`${f.number} annulled with ${issued.number}`, `${f.number} anulada con ${issued.number}`))
  emit('done')
}
</script>

<template>
  <UiConfirmDialog
    tone="danger"
    :title="t(`Annul ${factura.number}?`, `¿Anular ${factura.number}?`)"
    :confirm-label="mode === 'anulacion' ? t('Annul factura', 'Anular factura') : t('Issue rectifying factura', 'Emitir rectificativa')"
    :cancel-label="t('Cancel', 'Cancelar')"
    :busy="busy"
    @confirm="confirm"
    @cancel="emit('close')"
  >
    <p class="text-[14px] leading-snug text-ink-700">
      {{
        t(
          'Use this only when the payment was recorded in error and no money was taken. If money went back to the patient, record a refund instead.',
          'Úsalo solo si el cobro se registró por error y no se cobró nada. Si se devolvió dinero al paciente, registra un reembolso.',
        )
      }}
    </p>
    <fieldset class="mt-3 space-y-2" data-cy="factura-annul-mode">
      <legend class="sr-only">{{ t('How to annul it', 'Cómo anularla') }}</legend>
      <label class="flex cursor-pointer gap-2.5 rounded-ctl border px-3 py-2.5" :class="mode === 'anulacion' ? 'border-brand bg-brand-tint' : 'border-line-control'">
        <input v-model="mode" type="radio" value="anulacion" class="mt-0.5" data-cy="factura-annul-mode-anulacion" />
        <span class="text-[13px] leading-snug text-ink-700">
          <span class="block font-normal text-ink-900">{{ t('Annul it (recommended)', 'Anularla (recomendado)') }}</span>
          {{
            t(
              'The factura should never have been issued. An annulment record goes to the AEAT and the number stays on the series, marked annulled.',
              'La factura no debió emitirse. Se envía a la AEAT un registro de anulación y el número queda en la serie, marcado como anulado.',
            )
          }}
        </span>
      </label>
      <label class="flex cursor-pointer gap-2.5 rounded-ctl border px-3 py-2.5" :class="mode === 'rectificativa' ? 'border-brand bg-brand-tint' : 'border-line-control'">
        <input v-model="mode" type="radio" value="rectificativa" class="mt-0.5" data-cy="factura-annul-mode-rectificativa" />
        <span class="text-[13px] leading-snug text-ink-700">
          <span class="block font-normal text-ink-900">{{ t('Issue a rectifying factura', 'Emitir una rectificativa') }}</span>
          {{
            t(
              `A rectifying factura for ${formatMoney(outstandingCents)} that cancels it, as its own document in the R series.`,
              `Una factura rectificativa por ${formatMoney(outstandingCents)} que la anula, como documento propio en la serie R.`,
            )
          }}
        </span>
      </label>
    </fieldset>
    <label class="mt-3 block text-[12.5px] font-normal text-ink-700">
      {{ mode === 'anulacion' ? t('Reason (kept with the factura)', 'Motivo (se guarda con la factura)') : t('Reason (on the rectifying factura)', 'Motivo (aparece en la rectificativa)') }}
      <input
        v-model="reason"
        type="text"
        data-cy="factura-annul-reason"
        class="mt-1 w-full rounded-ctl border border-line-control px-2.5 py-1.5 text-[13px] focus:border-brand focus:outline-none"
        :placeholder="t('payment recorded in error, no money was taken', 'cobro registrado por error, no se cobró nada')"
      />
    </label>
  </UiConfirmDialog>
</template>
