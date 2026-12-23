<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { bonoAfterRefund, bonoRefundAmountValid, type BonoRefundMode, type BonoRefundPlan } from '~/utils/bonoRefund'

// Refunding a bono (canvas «Reembolsar bono», 14 Dec 2026). Two ways, and the
// rules behind both are utils/bonoRefund:
//
//   * Se cierra: up to everything unused goes back. Handing back less leaves
//     the rest as the patient's credit -- the clinic keeps none of it.
//   * Sigue, con menos sesiones: the sessions taken off go back at the bono's
//     own rate; the amount follows the sessions and is not typed.
//
// BillingTab's createRefund writes it, and checks it all again first.

const props = defineProps<{
  bono: { id: string; package_name: string; price_cents: number; sessions_total: number; sessions_used: number; charged_at_purchase?: boolean | null }
  plan: BonoRefundPlan
}>()
const emit = defineEmits<{ submit: [payload: { amountCents: number; mode: BonoRefundMode; sessionsRemoved: number; method: string; reason: string }]; cancel: [] }>()

const t = useT()
const { methods: paymentMethods, ensureLoaded: ensurePaymentMethodsLoaded } = usePaymentMethods()
onMounted(() => ensurePaymentMethodsLoaded())

const sessionsWord = (n: number) => (n === 1 ? t('1 session', '1 sesión') : t(`${n} sessions`, `${n} sesiones`))

const mode = ref<BonoRefundMode>('close')
// Fewer sessions keeps at least one, and takes off no more than the payment
// it names can still give back.
const maxRemovable = computed(() => {
  let n = props.plan.sessionsLeft - 1
  while (n > 0 && (bonoAfterRefund(props.bono, 'fewer', n)?.removedValueCents ?? Infinity) > props.plan.capCents) n--
  return n
})
const sessionsRemoved = ref(1)
const after = computed(() => bonoAfterRefund(props.bono, mode.value, mode.value === 'close' ? 0 : sessionsRemoved.value))
const keptSessions = computed(() => props.bono.sessions_total - sessionsRemoved.value)
const keptPriceCents = computed(() => (after.value && 'price_cents' in after.value.update ? after.value.update.price_cents : 0))

const amountText = ref((props.plan.capCents / 100).toFixed(2))
watch([mode, sessionsRemoved], () => {
  amountText.value = ((mode.value === 'close' ? props.plan.capCents : (after.value?.removedValueCents ?? 0)) / 100).toFixed(2)
})
const amountCents = computed(() => Math.round((parseFloat(String(amountText.value).replace(',', '.')) || 0) * 100))
const valid = computed(() => !!after.value && bonoRefundAmountValid(props.plan, mode.value, amountCents.value, after.value.removedValueCents))
// Closing with less than everything unused: the rest stays the patient's.
const leftAsCredit = computed(() => (mode.value === 'close' && valid.value ? props.plan.unusedValueCents - amountCents.value : 0))

const method = ref(props.plan.method)
const reason = ref('')

const amountTip = computed(() =>
  t(
    `${sessionsWord(sessionsRemoved.value)} × ${formatMoney(props.plan.rateCents)}. Change the sessions to change the amount.`,
    `${sessionsWord(sessionsRemoved.value)} × ${formatMoney(props.plan.rateCents)}. Cambia las sesiones para cambiar el importe.`,
  ),
)
const capHint = computed(() =>
  props.plan.capCents < props.plan.unusedValueCents
    ? t(`Up to ${formatMoney(props.plan.capCents)}: what is left on the payment it was paid with.`, `Máximo ${formatMoney(props.plan.capCents)}: lo que queda del pago con el que se pagó.`)
    : t(`Up to ${formatMoney(props.plan.capCents)}: everything unused.`, `Máximo ${formatMoney(props.plan.capCents)}: todo lo que no se ha usado.`),
)

const outcome = computed(() => {
  if (!valid.value) return ''
  const amount = formatMoney(amountCents.value)
  if (mode.value === 'close') {
    const used = t(`${props.bono.sessions_used} of ${props.bono.sessions_total} sessions used`, `${props.bono.sessions_used} de ${props.bono.sessions_total} sesiones usadas`)
    return leftAsCredit.value > 0
      ? t(`A refund of ${amount} is recorded, the bono is closed with ${used} and the account keeps ${formatMoney(leftAsCredit.value)} in credit.`, `Se registra un reembolso de ${amount}, el bono queda cerrado con ${used} y la cuenta con ${formatMoney(leftAsCredit.value)} a favor.`)
      : t(`A refund of ${amount} is recorded and the bono is closed with ${used}.`, `Se registra un reembolso de ${amount} y el bono queda cerrado con ${used}.`)
  }
  return t(`A refund of ${amount} is recorded and the bono stays open.`, `Se registra un reembolso de ${amount} y el bono sigue abierto.`)
})

function submit() {
  if (!valid.value) return
  emit('submit', { amountCents: amountCents.value, mode: mode.value, sessionsRemoved: mode.value === 'close' ? 0 : sessionsRemoved.value, method: method.value, reason: reason.value })
}
</script>

<template>
  <UiConfirmDialog
    :title="t('Refund bono', 'Reembolsar bono')"
    :confirm-label="valid ? t(`Refund ${formatMoney(amountCents)}`, `Reembolsar ${formatMoney(amountCents)}`) : t('Refund', 'Reembolsar')"
    :cancel-label="t('Cancel', 'Cancelar')"
    :disabled="!valid"
    @confirm="submit"
    @cancel="emit('cancel')"
  >
    <div data-cy="bono-refund-dialog" class="flex flex-col gap-5 text-[14px] text-ink-700">
      <p class="-mt-2 text-[13px] text-ink-500">{{ bono.package_name }}</p>

      <dl class="flex flex-col gap-2">
        <div class="flex justify-between gap-4">
          <dt class="text-ink-500">{{ t('Paid', 'Pagado') }}</dt>
          <dd>{{ formatMoney(plan.paidCents) }}</dd>
        </div>
        <div class="flex justify-between gap-4">
          <dt class="text-ink-500">{{ t(`Used · ${bono.sessions_used} × ${formatMoney(plan.rateCents)}`, `Usado · ${bono.sessions_used} × ${formatMoney(plan.rateCents)}`) }}</dt>
          <dd>−{{ formatMoney(plan.usedValueCents) }}</dd>
        </div>
        <div v-if="plan.refundedCents > 0" class="flex justify-between gap-4">
          <dt class="text-ink-500">{{ t('Already refunded', 'Ya devuelto') }}</dt>
          <dd>−{{ formatMoney(plan.refundedCents) }}</dd>
        </div>
        <div class="flex justify-between gap-4 border-t border-line-divider pt-2 font-semibold text-ink-900" data-cy="bono-refund-unused">
          <dt>{{ t('Unused', 'Sin usar') }}</dt>
          <dd>{{ formatMoney(plan.unusedValueCents) }}</dd>
        </div>
      </dl>

      <fieldset class="flex flex-col gap-2">
        <legend class="mb-2 text-[13px] text-ink-500">{{ t('What happens to the bono', 'Qué pasa con el bono') }}</legend>
        <label class="flex cursor-pointer items-start gap-3 rounded-ctl border px-4 py-3" :class="mode === 'close' ? 'border-ink-900' : 'border-line-control'">
          <input v-model="mode" type="radio" value="close" class="mt-0.5 size-4 accent-ink-900" data-cy="bono-refund-close" />
          <span class="flex flex-col gap-0.5">
            <span class="font-medium text-ink-900">{{ t('It closes', 'Se cierra') }}</span>
            <span class="text-[13px] text-ink-500">{{ t(`The ${sessionsWord(plan.sessionsLeft)} left can no longer be used.`, `Las ${sessionsWord(plan.sessionsLeft)} que quedan dejan de poder usarse.`) }}</span>
          </span>
        </label>
        <div v-if="maxRemovable > 0" class="flex flex-col gap-3 rounded-ctl border px-4 py-3" :class="mode === 'fewer' ? 'border-ink-900' : 'border-line-control'">
          <label class="flex cursor-pointer items-start gap-3">
            <input v-model="mode" type="radio" value="fewer" class="mt-0.5 size-4 accent-ink-900" data-cy="bono-refund-fewer" />
            <span class="flex flex-col gap-0.5">
              <span class="font-medium text-ink-900">{{ t('It keeps going, with fewer sessions', 'Sigue, con menos sesiones') }}</span>
              <span class="text-[13px] text-ink-500">{{ t(`The sessions you take off go back, at ${formatMoney(plan.rateCents)} each.`, `Se devuelven las sesiones que quitas, a ${formatMoney(plan.rateCents)} cada una.`) }}</span>
            </span>
          </label>
          <template v-if="mode === 'fewer'">
            <div class="flex items-center gap-3 pl-7">
              <span>{{ t('Take off', 'Quitar') }}</span>
              <div class="inline-flex items-center rounded-ctl border border-line-control">
                <button type="button" class="size-10 text-[18px] text-ink-900 disabled:text-ink-faint" :aria-label="t('One session fewer', 'Una sesión menos')" :disabled="sessionsRemoved <= 1" data-cy="bono-refund-minus" @click="sessionsRemoved--">−</button>
                <span class="min-w-7 text-center font-semibold" data-cy="bono-refund-sessions">{{ sessionsRemoved }}</span>
                <button type="button" class="size-10 text-[18px] text-ink-900 disabled:text-ink-faint" :aria-label="t('One session more', 'Una sesión más')" :disabled="sessionsRemoved >= maxRemovable" data-cy="bono-refund-plus" @click="sessionsRemoved++">+</button>
              </div>
              <span class="text-ink-500">{{ t(`of ${plan.sessionsLeft} unused`, `de ${plan.sessionsLeft} sin usar`) }}</span>
            </div>
            <p class="pl-7 text-[13px] text-ink-500" data-cy="bono-refund-kept">
              {{
                t(
                  `The bono becomes ${sessionsWord(keptSessions)} for ${formatMoney(keptPriceCents)}, with ${bono.sessions_used} used and ${keptSessions - bono.sessions_used} to go.`,
                  `El bono pasa a ${sessionsWord(keptSessions)} y ${formatMoney(keptPriceCents)}, con ${bono.sessions_used} usadas y ${keptSessions - bono.sessions_used} por usar.`,
                )
              }}
            </p>
          </template>
        </div>
      </fieldset>

      <div class="flex flex-col gap-1.5">
        <div class="flex items-center gap-1">
          <label for="bono-refund-amount" class="text-[13px] text-ink-500">{{ withCurrencySymbol(t('Amount to refund (€)', 'Importe a devolver (€)')) }}</label>
          <UiInfoTip v-if="mode === 'fewer'" :text="amountTip" />
        </div>
        <input
          id="bono-refund-amount"
          v-model="amountText"
          type="number"
          min="0"
          step="0.01"
          :max="plan.capCents / 100"
          :readonly="mode === 'fewer'"
          data-cy="bono-refund-amount"
          class="h-11 rounded-ctl border border-line-control px-3 text-[15px] text-ink-900 read-only:bg-surface-subtle focus:border-ink-500 focus:outline-none"
        />
        <span v-if="mode === 'close'" class="text-[13px] text-ink-500">{{ capHint }}</span>
      </div>

      <div v-if="leftAsCredit > 0" class="flex flex-col gap-1 rounded-ctl bg-surface-subtle px-4 py-3" data-cy="bono-refund-credit">
        <span class="font-medium text-ink-900">{{ t(`${formatMoney(leftAsCredit)} stays as credit`, `${formatMoney(leftAsCredit)} quedan como saldo a favor`) }}</span>
        <span class="text-[13px] leading-snug text-ink-500">{{ t("The clinic keeps none of it. What is not refunded is still the patient's and comes off their next visits.", 'La clínica no se queda nada. Lo que no se devuelve sigue siendo del paciente y se descuenta en sus próximas visitas.') }}</span>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <label class="flex flex-col gap-1.5">
          <span class="text-[13px] text-ink-500">{{ t('Method', 'Método') }}</span>
          <select v-model="method" data-cy="bono-refund-method" class="h-11 rounded-ctl border border-line-control bg-surface px-3 text-[15px] text-ink-900">
            <option v-for="m in paymentMethods" :key="m.key" :value="m.key">{{ m.name }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-[13px] text-ink-500">{{ t('Reason', 'Motivo') }}</span>
          <input v-model="reason" type="text" :placeholder="t('Optional', 'Opcional')" class="h-11 rounded-ctl border border-line-control px-3 text-[15px] text-ink-900 focus:border-ink-500 focus:outline-none" />
        </label>
      </div>

      <p v-if="outcome" class="text-[13px] leading-snug text-ink-500" data-cy="bono-refund-outcome">{{ outcome }}</p>
    </div>
  </UiConfirmDialog>
</template>
