<script setup lang="ts">
import { formatEur } from '~/utils/billing'
import {
  bonoVoidArgs,
  bonoVoidRefusal,
  defaultBonoVoidChoice,
  planBonoVoid,
  type BonoVoidCandidate,
  type BonoVoidChoice,
  type BonoVoidPlan,
} from '~/utils/bonoVoid'

// Deleting a bono, the way PracticeHub voids one: when money was paid towards
// it or sessions were drawn from it, say so and ask where they go, instead of
// leaving the money behind as credit and the sessions covering visits for no
// bono. The choice is applied by void_bono in one transaction
// (20261201085241_void_bono.sql); utils/bonoVoid decides what is offered.

const props = defineProps<{
  bono: { id: string; package_name: string; sessions_used: number; sessions_total: number }
  // The bono's owner: only the owner's Billing tab offers Delete.
  patientId: string
  // The bonos already on this Billing tab: the patient's own and any shared
  // with them. Family members' bonos are looked up here.
  candidates: BonoVoidCandidate[]
  canChangePayments: boolean
  canDeletePayments: boolean
}>()
const emit = defineEmits<{ done: []; cancel: [] }>()

const supabase = useSupabaseClient()
const t = useT()

const loading = ref(true)
const busy = ref(false)
const error = ref<string | null>(null)
const plan = ref<BonoVoidPlan | null>(null)
const choice = ref<BonoVoidChoice>({ payments: null, paymentsTo: null, sessions: null, sessionsTo: null })

const money = (cents: number) => formatEur(cents)

// Bonos of the patient's family (patient_relations, either way) and of
// whoever this bono was shared with -- the same people void_bono accepts.
async function familyBonos(): Promise<BonoVoidCandidate[]> {
  const ownerId = props.patientId
  const [{ data: rels }, { data: shares }] = await Promise.all([
    supabase.from('patient_relations').select('patient_id, related_patient_id').or(`patient_id.eq.${ownerId},related_patient_id.eq.${ownerId}`),
    supabase.from('package_purchase_shares').select('patient_id').eq('package_purchase_id', props.bono.id),
  ])
  const ids = new Set<string>()
  for (const r of rels ?? []) ids.add(r.patient_id === ownerId ? r.related_patient_id : r.patient_id)
  for (const s of shares ?? []) ids.add(s.patient_id)
  ids.delete(ownerId)
  if (!ids.size) return []
  const { data } = await supabase
    .from('package_purchases')
    .select('id, package_name, sessions_used, sessions_total, is_closed, patients(first_name, last_name)')
    .in('patient_id', [...ids])
    .order('purchased_at', { ascending: false })
  return (data ?? []).map(({ patients: owner, ...b }) => ({
    ...b,
    ownerName: owner ? `${owner.first_name} ${owner.last_name ?? ''}`.trim() : undefined,
  }))
}

onMounted(async () => {
  const [{ data: payments, error: paymentsError }, { count: sessionCount, error: sessionsError }, family] = await Promise.all([
    supabase.from('payments').select('amount_cents, invoice_id').eq('package_purchase_id', props.bono.id),
    supabase.from('package_sessions').select('id', { count: 'exact', head: true }).eq('package_purchase_id', props.bono.id),
    familyBonos(),
  ])
  if (paymentsError || sessionsError) {
    error.value = t('What is linked to this bono could not be read. Close this and try again.', 'No se ha podido leer lo vinculado a este bono. Cierra y vuelve a intentarlo.')
    loading.value = false
    return
  }
  const rows = sessionCount ?? 0
  // Counter-only sessions (imported from PracticeHub) have no row; they are
  // carried as a count (void_bono, 20261216063014).
  const importedSessions = Math.max(props.bono.sessions_used - rows, 0)
  plan.value = planBonoVoid(props.bono.id, { payments: payments ?? [], sessionCount: rows, importedSessions }, [...props.candidates, ...family], {
    canChangePayments: props.canChangePayments,
    canDeletePayments: props.canDeletePayments,
  })
  choice.value = defaultBonoVoidChoice(plan.value)
  loading.value = false
})

const ready = computed(() => !!plan.value && bonoVoidArgs(props.bono.id, plan.value, choice.value).ok)

function bonoLabel(b: BonoVoidCandidate) {
  const left = Math.max(b.sessions_total - b.sessions_used, 0)
  return `${b.package_name}${b.ownerName ? ` · ${b.ownerName}` : ''} (${t(`${left} left`, `quedan ${left}`)})`
}

async function confirm() {
  if (!plan.value || busy.value) return
  const built = bonoVoidArgs(props.bono.id, plan.value, choice.value)
  if (!built.ok) return
  busy.value = true
  error.value = null
  const { error: rpcError } = await supabase.rpc('void_bono', built.args)
  busy.value = false
  if (rpcError) {
    const known = bonoVoidRefusal(rpcError.hint)
    error.value = known ? t(known[0], known[1]) : t('This bono was not deleted.', 'No se ha eliminado este bono.') + ` (${rpcError.message})`
    return
  }
  emit('done')
}
</script>

<template>
  <UiConfirmDialog
    tone="danger"
    :title="t(`Delete ${bono.package_name}?`, `¿Eliminar ${bono.package_name}?`)"
    :confirm-label="t('Delete bono', 'Eliminar bono')"
    :cancel-label="t('Cancel', 'Cancelar')"
    :busy="busy"
    :disabled="loading || !ready"
    @confirm="confirm"
    @cancel="busy || emit('cancel')"
  >
    <div data-cy="void-bono-dialog" class="flex flex-col gap-3 text-[13px] text-ink-700">
      <p v-if="loading" class="text-ink-muted">{{ t('Checking what is linked to this bono…', 'Comprobando lo vinculado a este bono…') }}</p>

      <template v-else-if="plan">
        <p class="text-[14px] leading-snug">{{ t("This can't be undone.", 'Esta acción no se puede deshacer.') }}</p>

        <p v-if="plan.blocked === 'payments'" data-cy="void-bono-blocked" class="rounded-ctl bg-warning-bg px-3 py-2 text-[12.5px] text-warning-text">
          {{
            t(
              `${money(plan.paymentCents)} was paid towards this bono, and your role does not allow changing payments. Ask someone who can take payments to delete it.`,
              `Se han pagado ${money(plan.paymentCents)} por este bono y tu rol no permite cambiar pagos. Pide a alguien que pueda cobrar que lo elimine.`,
            )
          }}
        </p>

        <fieldset v-else-if="plan.paymentCount > 0" data-cy="void-bono-payments" class="flex flex-col gap-1.5">
          <legend class="mb-1 font-normal text-ink-900">
            {{
              plan.paymentCount === 1
                ? t(`1 payment of ${money(plan.paymentCents)} was made for this bono. Where does it go?`, `Se ha hecho 1 pago de ${money(plan.paymentCents)} por este bono. ¿Qué hacemos con él?`)
                : t(`${plan.paymentCount} payments, ${money(plan.paymentCents)} in all, were made for this bono. Where do they go?`, `Se han hecho ${plan.paymentCount} pagos, ${money(plan.paymentCents)} en total, por este bono. ¿Qué hacemos con ellos?`)
            }}
          </legend>
          <label v-if="plan.paymentOptions.includes('move')" class="flex items-start gap-2">
            <input v-model="choice.payments" type="radio" name="void-bono-payments" value="move" data-cy="void-bono-payments-move" class="mt-0.5" />
            <span class="flex flex-1 flex-col gap-1">
              <span>{{ t('Move to another bono', 'Pasar a otro bono') }}</span>
              <select
                v-if="choice.payments === 'move'"
                v-model="choice.paymentsTo"
                data-cy="void-bono-payments-to"
                :aria-label="t('Bono to move the payments to', 'Bono al que pasar los pagos')"
                class="bg-surface rounded-ctlSm border border-line-control px-2 py-1 text-[13px]"
              >
                <option v-for="b in plan.paymentTargets" :key="b.id" :value="b.id">{{ bonoLabel(b) }}</option>
              </select>
            </span>
          </label>
          <label class="flex items-start gap-2">
            <input v-model="choice.payments" type="radio" name="void-bono-payments" value="keep" data-cy="void-bono-payments-keep" class="mt-0.5" />
            <span>
              {{ t('Keep as credit on account', 'Dejar como saldo a favor') }}
              <span class="block text-[12px] text-ink-muted2">{{ t('The money stays on the patient’s balance for later visits.', 'El dinero queda en el saldo del paciente para próximas visitas.') }}</span>
            </span>
          </label>
          <label v-if="plan.paymentOptions.includes('delete')" class="flex items-start gap-2">
            <input v-model="choice.payments" type="radio" name="void-bono-payments" value="delete" data-cy="void-bono-payments-delete" class="mt-0.5" />
            <span>
              {{ t('Delete from the record', 'Eliminar del registro') }}
              <span class="block text-[12px] text-ink-muted2">{{ t('Only if no money was actually taken. This does not refund anything.', 'Solo si en realidad no se cobró. Esto no devuelve ningún importe.') }}</span>
            </span>
          </label>
        </fieldset>

        <fieldset v-if="plan.sessionTotal > 0" data-cy="void-bono-sessions" class="flex flex-col gap-1.5">
          <legend class="mb-1 font-normal text-ink-900">
            {{
              plan.sessionTotal === 1
                ? t('1 session was used from this bono. What happens to it?', 'Se ha usado 1 sesión de este bono. ¿Qué hacemos con ella?')
                : t(`${plan.sessionTotal} sessions were used from this bono. What happens to them?`, `Se han usado ${plan.sessionTotal} sesiones de este bono. ¿Qué hacemos con ellas?`)
            }}
          </legend>
          <p v-if="plan.importedSessions > 0" data-cy="void-bono-imported" class="-mt-0.5 mb-0.5 text-[12px] text-ink-muted2">
            {{
              plan.importedSessions === plan.sessionTotal
                ? t('They were imported with the bono, with no visit behind them. Counted on another bono, they add to its used sessions.', 'Vienen importadas con el bono, sin visita. Si las cuentas en otro bono, se suman a sus sesiones usadas.')
                : t(`${plan.importedSessions} of them were imported with the bono, with no visit behind them. Counted on another bono, they add to its used sessions.`, `${plan.importedSessions} vienen importadas con el bono, sin visita. Si las cuentas en otro bono, se suman a sus sesiones usadas.`)
            }}
          </p>
          <label v-if="plan.sessionOptions.includes('move')" class="flex items-start gap-2">
            <input v-model="choice.sessions" type="radio" name="void-bono-sessions" value="move" data-cy="void-bono-sessions-move" class="mt-0.5" />
            <span class="flex flex-1 flex-col gap-1">
              <span>{{ t('Count on another bono', 'Contar en otro bono') }}</span>
              <select
                v-if="choice.sessions === 'move'"
                v-model="choice.sessionsTo"
                data-cy="void-bono-sessions-to"
                :aria-label="t('Bono to count the sessions on', 'Bono en el que contar las sesiones')"
                class="bg-surface rounded-ctlSm border border-line-control px-2 py-1 text-[13px]"
              >
                <option v-for="b in plan.sessionTargets" :key="b.id" :value="b.id">{{ bonoLabel(b) }}</option>
              </select>
            </span>
          </label>
          <label class="flex items-start gap-2">
            <input v-model="choice.sessions" type="radio" name="void-bono-sessions" value="drop" data-cy="void-bono-sessions-drop" class="mt-0.5" />
            <span>
              {{ t('Take off any bono', 'Quitar de cualquier bono') }}
              <span v-if="plan.sessionCount > 0" class="block text-[12px] text-ink-muted2">{{ t('The visits keep their charge and can be logged on another bono later.', 'Las visitas conservan su cargo y se pueden registrar en otro bono más tarde.') }}</span>
              <span v-else class="block text-[12px] text-ink-muted2">{{ t('They are not counted on any bono.', 'No se cuentan en ningún bono.') }}</span>
            </span>
          </label>
        </fieldset>

      </template>

      <p v-if="error" data-cy="void-bono-error" class="rounded-ctl bg-danger-bg px-3 py-2 text-[12.5px] text-danger-text">{{ error }}</p>
    </div>
  </UiConfirmDialog>
</template>
