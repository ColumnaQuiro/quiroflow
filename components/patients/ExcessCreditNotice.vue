<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { recordBonoPayment } from '../../utils/bonoSale'
import { excessForBonoCents } from '../../utils/paymentExcess'

// After a payment bigger than its receipt (utils/paymentExcess): the rest is
// already the patient's credit, and this offers to put it on a bono they still
// owe. Nothing is waiting on an answer: closed, the money stays as credit.
// `used` once it is on a bono, for the screen to reload; `close` when there is
// nothing more to offer.
const props = defineProps<{ patientId: string; cents: number }>()
const emit = defineEmits<{ used: []; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()
const { issueFactura } = useFacturas()
const { owingPackages, spendableCreditCents, creditLedgerCents, refresh } = usePatientFinancialSummary(() => props.patientId, { manual: true })

const saving = ref(false)
const bonos = computed(() => owingPackages.value.map((p) => ({ ...p, useCents: excessForBonoCents(props.cents, p.owedCents, spendableCreditCents.value) })).filter((p) => p.useCents > 0))

async function putOn(id: string) {
  if (saving.value) return
  saving.value = true
  // Read again: somebody may have collected on it since.
  await refresh()
  const bono = bonos.value.find((p) => p.id === id)
  if (!bono) {
    saving.value = false
    showToast(t('That bono is no longer owed. The money stays as credit.', 'Ese bono ya no tiene nada pendiente. El dinero sigue como saldo a favor.'), 'error')
    return
  }
  const problem = await recordBonoPayment(supabase, { issueFactura, t }, {
    accountId: store.accountId!,
    patientId: props.patientId,
    teamMemberId: store.teamMember?.id ?? null,
    packagePurchaseId: bono.id,
    amountCents: bono.useCents,
    method: 'credit',
    description: bono.package_name,
    bono: { priceCents: bono.price_cents, sessionsTotal: bono.sessions_total },
    creditLedgerCents: creditLedgerCents.value,
  })
  saving.value = false
  if (problem) showToast(problem, 'error', 10000)
  else showToast(t(`${formatMoney(bono.useCents)} paid towards ${bono.package_name}.`, `${formatMoney(bono.useCents)} pagados del ${bono.package_name}.`))
  emit('used')
  emit('close')
}
</script>

<template>
  <div role="status" class="flex items-start gap-3 rounded-card border border-line bg-surface p-4" data-cy="excess-credit">
    <div class="min-w-0 flex-1">
      <p class="text-[13.5px] text-ink-900">{{ t(`${formatMoney(cents)} was left over and is now the patient’s credit.`, `Han sobrado ${formatMoney(cents)} y han quedado como saldo a favor.`) }}</p>
      <div v-for="p in bonos" :key="p.id" class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span class="text-[12.5px] text-ink-muted">{{ t(`${p.package_name} has ${formatMoney(p.owedCents)} still to pay.`, `${p.package_name}: quedan ${formatMoney(p.owedCents)} por pagar.`) }}</span>
        <UiBtn size="sm" variant="secondary" :disabled="saving" data-cy="excess-use-on-bono" @click="putOn(p.id)">{{ t(`Use ${formatMoney(p.useCents)} on the bono`, `Usar ${formatMoney(p.useCents)} en el bono`) }}</UiBtn>
      </div>
    </div>
    <UiIconBtn icon="close" :label="t('Close', 'Cerrar')" data-cy="excess-close" @click="emit('close')" />
  </div>
</template>
