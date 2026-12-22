<script setup lang="ts">
// Moving an amount from this patient's credit to another patient's (e.g. a
// cancelled package's refund redirected to a family member), from the
// patient's ledger (AccountLedger): a linked pair of account_credits rows,
// mirroring the package-sharing search pattern in BillingTab.vue.
import { formatMoney } from '~/utils/money'

const props = defineProps<{ patientId: string; spendableCreditCents: number }>()
const emit = defineEmits<{ transferred: []; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()

interface PatientOption { id: string; first_name: string; last_name: string | null }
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
  if (amountCents <= 0 || amountCents > props.spendableCreditCents) {
    error.value = t(
      `Enter an amount above 0, up to the ${formatMoney(props.spendableCreditCents)} available.`,
      `Escribe un importe mayor que 0 y de hasta ${formatMoney(props.spendableCreditCents)}, lo disponible.`,
    )
    return
  }
  transferring.value = true
  const targetName = fullNameOf(target.value)
  await supabase.from('account_credits').insert({
    account_id: store.accountId!,
    patient_id: props.patientId,
    amount_cents: -amountCents,
    reason: `Transferred to ${targetName}`,
    created_by: store.teamMember?.id ?? null,
  })
  await supabase.from('account_credits').insert({
    account_id: store.accountId!,
    patient_id: target.value.id,
    amount_cents: amountCents,
    reason: 'Transferred credit',
    created_by: store.teamMember?.id ?? null,
  })
  transferring.value = false
  emit('transferred')
}

const fieldId = useId()
const titleId = useId()
const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))
</script>

<template>
  <div class="fixed inset-0 z-20 flex items-center justify-center bg-scrim/40 p-4" v-backdrop-close="() => emit('close')">
    <div ref="panel" role="dialog" aria-modal="true" :aria-labelledby="titleId" class="max-h-full w-full max-w-sm overflow-y-auto rounded-card border border-line bg-surface p-4 shadow-popover">
      <p :id="titleId" class="text-[13.5px] font-semibold text-ink-700">{{ t('Transfer credit', 'Transferir crédito') }}</p>
      <p class="mt-1 text-[12px] text-ink-faint">{{ t('Moves an amount from this patient\'s credit', 'Mueve un importe del crédito de este paciente') }} ({{ formatMoney(spendableCreditCents) }} {{ t('available', 'disponible') }}) {{ t('to another patient\'s account.', 'a la cuenta de otro paciente.') }}</p>

      <div class="mt-3">
        <label class="block text-[11px] text-ink-muted">{{ t('To patient', 'Al paciente') }}</label>
        <div v-if="target" class="mt-0.5 flex items-center justify-between rounded-ctlSm border border-line-control px-2 py-1.5 text-[13px]">
          <span><span class="pii">{{ target.first_name }} {{ target.last_name }}</span></span>
          <button type="button" :aria-label="t('Choose another patient', 'Elegir otro paciente')" class="flex h-6 w-6 shrink-0 items-center justify-center rounded-ctlSm text-ink-faint outline-none hover:text-danger-text focus-visible:shadow-focus touch:h-10 touch:w-10" @click="target = null"><UiCloseIcon /></button>
        </div>
        <div v-else class="relative mt-0.5">
          <input
            v-model="search"
            type="search"
            autocomplete="off"
            name="search"
            data-1p-ignore
            data-lpignore="true"
            :placeholder="t('Search a patient…', 'Buscar un paciente…')"
            class="w-full rounded-ctlSm border border-line-control px-2 py-1.5 text-[13px]"
          />
          <ul v-if="results.length" class="absolute z-10 mt-1 w-full rounded-ctlSm border border-line bg-surface shadow-popover">
            <li v-for="p in results" :key="p.id" class="cursor-pointer px-2 py-1.5 text-[13px] text-ink-700 hover:bg-surface-subtle" @click="selectTarget(p)">
              <span class="pii">{{ p.first_name }} {{ p.last_name }}</span>
            </li>
          </ul>
        </div>
      </div>

      <div class="mt-3">
        <label :for="`${fieldId}-amount`" class="block text-[11px] text-ink-muted">{{ withCurrencySymbol(t('Amount (€)', 'Importe (€)')) }}</label>
        <input :id="`${fieldId}-amount`" v-model="amount" type="number" min="0" step="0.01" class="mt-0.5 w-32 rounded-ctlSm border border-line-control px-2 py-1.5 text-[13px]" />
      </div>

      <p v-if="error" class="mt-2 text-[12px] text-danger-text">{{ error }}</p>

      <div class="mt-4 flex items-center justify-end gap-2">
        <button type="button" class="text-[12.5px] text-ink-faint hover:text-ink-muted" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</button>
        <UiBtn variant="primary" size="sm" :disabled="!target || !amount || transferring" @click="submit">
          {{ transferring ? t('Transferring…', 'Transfiriendo…') : t('Transfer', 'Transferir') }}
        </UiBtn>
      </div>
    </div>
  </div>
</template>
