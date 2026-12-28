<script setup lang="ts">
// Moving an amount from this patient's credit to another patient's (e.g. a
// cancelled package's refund redirected to a family member), from the
// patient's ledger (AccountLedger): a linked pair of account_credits rows,
// mirroring the package-sharing search pattern in BillingTab.vue.
import { formatMoney } from '../../utils/money'

const props = defineProps<{ patientId: string; spendableCreditCents: number }>()
const emit = defineEmits<{ transferred: []; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()

interface PatientOption { id: string; first_name: string; last_name: string | null }
const { spendableCreditCents: spendableNow, refresh: refreshSummary } = usePatientFinancialSummary(() => props.patientId, { manual: true })
const search = ref('')
const target = ref<PatientOption | null>(null)
const amount = ref('')
const transferring = ref(false)
const error = ref('')

const { results } = usePatientSearch<PatientOption>(search, { exclude: () => [props.patientId] })
function selectTarget(patient: PatientOption) {
  target.value = patient
  search.value = ''
  results.value = []
}

async function submit() {
  error.value = ''
  if (!target.value) return
  const amountCents = Math.round((parseFloat(amount.value) || 0) * 100)
  transferring.value = true
  // Read again: the credit may have been spent on another screen since.
  await refreshSummary()
  if (amountCents <= 0 || amountCents > spendableNow.value) {
    error.value = t(
      `Enter an amount above 0, up to the ${formatMoney(spendableNow.value)} available.`,
      `Escribe un importe mayor que 0 y de hasta ${formatMoney(spendableNow.value)}, lo disponible.`,
    )
    transferring.value = false
    return
  }
  const targetName = fullNameOf(target.value)
  // Both rows in one insert, so it is all or nothing: as two, a second one
  // that failed took the credit from this patient and gave it to nobody.
  const { error: insertError } = await supabase.from('account_credits').insert([
    {
      account_id: store.accountId!,
      patient_id: props.patientId,
      amount_cents: -amountCents,
      reason: `Transferred to ${targetName}`,
      created_by: store.teamMember?.id ?? null,
    },
    {
      account_id: store.accountId!,
      patient_id: target.value.id,
      amount_cents: amountCents,
      reason: 'Transferred credit',
      created_by: store.teamMember?.id ?? null,
    },
  ])
  transferring.value = false
  if (insertError) {
    error.value = t('Could not transfer the credit. Nothing was moved.', 'No se ha podido transferir el crédito. No se ha movido nada.')
    return
  }
  emit('transferred')
}
</script>

<template>
  <UiModal :title="t('Transfer credit', 'Transferir crédito')" size="sm" :busy="transferring" cy="credit-transfer-modal" @close="emit('close')">
    <div class="flex flex-col gap-4">
      <p class="text-[13px] leading-snug text-ink-muted">{{ t('Moves an amount from this patient\'s credit', 'Mueve un importe del crédito de este paciente') }} ({{ formatMoney(spendableCreditCents) }} {{ t('available', 'disponible') }}) {{ t('to another patient\'s account.', 'a la cuenta de otro paciente.') }}</p>

      <div v-if="target" class="flex flex-col gap-1.5">
        <p class="text-[14px] text-ink-900">{{ t('To patient', 'Al paciente') }}</p>
        <div class="flex min-h-9 items-center justify-between rounded-ctl border border-line-control pl-3 pr-1.5 text-[14px] text-ink-900 touch:min-h-11">
          <span class="pii">{{ target.first_name }} {{ target.last_name }}</span>
          <UiIconBtn icon="close" tone="danger" :label="t('Choose another patient', 'Elegir otro paciente')" @click="target = null" />
        </div>
      </div>
      <UiField v-else :label="t('To patient', 'Al paciente')">
        <UiInput v-model="search" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" data-autofocus :placeholder="t('Search a patient…', 'Buscar un paciente…')" />
        <!-- In the flow, not floating: the dialog grows with the results
             instead of cutting them off at its edge. -->
        <ul v-if="results.length" class="overflow-hidden rounded-ctl border border-line">
          <li v-for="p in results" :key="p.id" class="cursor-pointer px-3 py-2 text-[14px] text-ink-700 hover:bg-surface-subtle" @click="selectTarget(p)">
            <span class="pii">{{ p.first_name }} {{ p.last_name }}</span>
          </li>
        </ul>
      </UiField>

      <UiField :label="withCurrencySymbol(t('Amount (€)', 'Importe (€)'))">
        <UiInput v-model="amount" type="number" min="0" step="0.01" class="w-32" />
      </UiField>

      <p v-if="error" role="alert" class="text-[12.5px] text-danger-text">{{ error }}</p>
    </div>
    <template #footer>
      <UiBtn :disabled="transferring" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :disabled="!target || !amount || transferring" @click="submit">
        {{ transferring ? t('Transferring…', 'Transfiriendo…') : t('Transfer', 'Transferir') }}
      </UiBtn>
    </template>
  </UiModal>
</template>
