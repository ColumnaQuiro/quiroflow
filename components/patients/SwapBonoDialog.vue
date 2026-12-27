<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import { correctionErrorText } from '../../utils/corrections'

// «Cambiar por otro bono» (canvas «Corregir cobros y facturas», row 4): the
// same bono takes the new one's name, price and sessions, so the sessions
// used and what was paid are already on it. swap_bono() with p_preview says
// what is left over or still owed before anything is written.
const props = defineProps<{
  bono: { id: string; package_name: string; price_cents: number; sessions_used: number; package_id?: string | null }
  templates: { id: string; name: string; price_cents: number; session_count: number }[]
  /** Paid towards it, for the sentence. */
  paidCents: number
  paidWith: string | null
  hasFacturas: boolean
}>()
const emit = defineEmits<{ done: []; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const packageId = ref('')
const leftover = ref<string>('credit')
const method = ref<string>()
const busy = ref(false)
const error = ref('')
const preview = ref<{ leftover_cents: number; owed_cents: number; refundable: boolean } | null>(null)
const choices = computed(() => props.templates.filter((p) => p.id !== props.bono.package_id))

let run = 0
watch(packageId, async (id) => {
  const mine = ++run
  preview.value = null
  error.value = ''
  if (!id) return
  const { data, error: e } = await supabase.rpc('swap_bono', { p_bono_id: props.bono.id, p_package_id: id, p_preview: true })
  if (mine !== run) return
  if (e) {
    error.value = correctionErrorText(e, t)
    return
  }
  preview.value = data as unknown as { leftover_cents: number; owed_cents: number; refundable: boolean }
  if (!preview.value.refundable) leftover.value = 'credit'
})

const summary = computed(() => {
  const p = preview.value
  if (!p) return ''
  const used = props.bono.sessions_used
  const paid = formatMoney(props.paidCents)
  const moves =
    used > 0 && props.paidCents > 0
      ? used === 1
        ? t(`The session used and the ${paid} paid move across.`, `Pasan la sesión usada y el pago de ${paid}.`)
        : t(`The ${used} sessions used and the ${paid} paid move across.`, `Pasan las ${used} sesiones usadas y el pago de ${paid}.`)
      : used > 0
        ? used === 1
          ? t('The session used moves across.', 'Pasa la sesión usada.')
          : t(`The ${used} sessions used move across.`, `Pasan las ${used} sesiones usadas.`)
        : props.paidCents > 0
          ? t(`The ${paid} paid moves across.`, `Pasa el pago de ${paid}.`)
          : ''
  const rest =
    p.leftover_cents > 0
      ? t(`${formatMoney(p.leftover_cents)} is left over.`, `Sobran ${formatMoney(p.leftover_cents)}.`)
      : p.owed_cents > 0
        ? t(`${formatMoney(p.owed_cents)} is still to be paid.`, `Quedan ${formatMoney(p.owed_cents)} por cobrar.`)
        : t('Nothing is left to pay.', 'No queda nada por cobrar.')
  return [moves, rest].filter(Boolean).join(' ')
})

const options = computed(() => {
  const cents = preview.value?.leftover_cents ?? 0
  return [
    { value: 'credit', cy: 'swap-leftover-credit', label: t('Leave it as credit', 'Dejar como saldo a favor'), note: t('For future visits.', 'Para próximas visitas.') },
    ...(preview.value?.refundable
      ? [
          {
            value: 'refund',
            cy: 'swap-leftover-refund',
            label: t('Return it', 'Devolver'),
            note: props.hasFacturas
              ? t(`The refund is recorded and a rectifying factura issued for −${formatMoney(cents)}.`, `Se apunta la devolución y se emite una rectificativa de −${formatMoney(cents)}.`)
              : t('The refund is recorded.', 'Se apunta la devolución.'),
          },
        ]
      : []),
  ]
})

async function save() {
  if (busy.value || !preview.value) return
  busy.value = true
  error.value = ''
  const { error: e } = await supabase.rpc('swap_bono', {
    p_bono_id: props.bono.id,
    p_package_id: packageId.value,
    p_leftover: preview.value.leftover_cents > 0 ? leftover.value : undefined,
    p_method: leftover.value === 'refund' ? method.value : undefined,
  })
  busy.value = false
  if (e) {
    error.value = correctionErrorText(e, t)
    return
  }
  emit('done')
}
</script>

<template>
  <UiModal :title="t('Swap for another bono', 'Cambiar por otro bono')" size="sm" cy="swap-bono-dialog" :busy="busy" @close="emit('close')">
    <div class="flex flex-col gap-3.5">
      <p class="-mt-2 text-[13px] leading-normal text-ink-muted">{{ bono.package_name }}, {{ formatMoney(bono.price_cents) }}.</p>
      <UiField :label="t('New bono', 'Bono nuevo')">
        <UiSelect v-model="packageId" data-cy="swap-bono-select" data-autofocus>
          <option value="" disabled>{{ t('Choose a bono', 'Elige un bono') }}</option>
          <option v-for="p in choices" :key="p.id" :value="p.id">{{ p.name }}, {{ formatMoney(p.price_cents) }}</option>
        </UiSelect>
      </UiField>
      <p v-if="summary" class="text-[13px] leading-normal text-ink-900" data-cy="swap-bono-summary">{{ summary }}</p>
      <UiRadioRows v-if="(preview?.leftover_cents ?? 0) > 0" v-model="leftover" :options="options" :label="t('What to do with what is left over', 'Qué hacer con lo que sobra')">
        <template #refund><PatientsRefundMethodButtons v-model="method" :paid-with="paidWith" /></template>
      </UiRadioRows>
      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    </div>
    <template #footer>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" data-cy="swap-bono-confirm" :loading="busy" :disabled="!preview" @click="save">{{ t('Swap bono', 'Cambiar bono') }}</UiBtn>
    </template>
  </UiModal>
</template>
