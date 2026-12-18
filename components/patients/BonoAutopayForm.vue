<script setup lang="ts">
// Putting the rest of a bono on autopay (Stripe, the patient's saved card),
// from its card on the Billing tab. `started` once the schedule exists, for
// the tab to close the form and reload; `cancel` to close it.
const props = defineProps<{
  patientId: string
  purchase: { id: string; package_name: string; price_cents: number; installments?: number | null; installment_cents?: number | null }
  owedCents: number
}>()
const emit = defineEmits<{ started: []; cancel: [] }>()

const t = useT()

// A bono sold in plazos starts its autopay from its own plan: that many
// plazos, the ones already paid skipped, so Stripe charges the plazo price.
const { purchase } = props
const planned = !!(purchase.installments && purchase.installment_cents)
const installments = ref(planned ? purchase.installments! : 1)
const intervalCount = ref(1)
const interval = ref<'day' | 'week' | 'month' | 'year'>('month')
const alreadyPaid = ref(planned ? Math.min(purchase.installments!, Math.floor((purchase.price_cents - props.owedCents) / purchase.installment_cents!)) : 0)
const saving = ref(false)
const error = ref('')

async function start() {
  error.value = ''
  saving.value = true
  try {
    await useStaffFetch('/api/stripe/create-schedule', {
      method: 'POST',
      body: {
        patientId: props.patientId,
        packagePurchaseId: props.purchase.id,
        description: props.purchase.package_name,
        totalAmountCents: props.purchase.price_cents,
        installments: installments.value,
        interval: interval.value,
        intervalCount: intervalCount.value,
        installmentsAlreadyPaid: alreadyPaid.value,
      },
    })
    emit('started')
  } catch (err: any) {
    error.value = err?.data?.statusMessage ?? t('Could not set up autopay', 'No se pudo configurar el pago automático')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <form class="flex flex-wrap items-end gap-1.5 rounded-ctl border border-line-divider bg-surface-subtle p-2.5" @submit.prevent="start">
    <input v-model.number="installments" type="number" min="1" :title="t('Installments', 'Plazos')" class="h-8 touch:h-11 w-14 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" />
    <input v-model.number="intervalCount" type="number" min="1" :title="t('Every', 'Cada')" class="h-8 touch:h-11 w-12 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" />
    <select v-model="interval" class="h-8 touch:h-11 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]">
      <option value="day">{{ t('day(s)', 'día(s)') }}</option>
      <option value="week">{{ t('week(s)', 'semana(s)') }}</option>
      <option value="month">{{ t('month(s)', 'mes(es)') }}</option>
      <option value="year">{{ t('year(s)', 'año(s)') }}</option>
    </select>
    <input v-model.number="alreadyPaid" type="number" min="0" :title="t('Already paid', 'Ya pagado')" class="h-8 touch:h-11 w-14 rounded-ctlSm border border-line-control bg-surface px-1.5 text-[12px]" />
    <UiBtn type="submit" size="sm" variant="primary" :disabled="saving">
      {{ saving ? '…' : t('Start', 'Iniciar') }}
    </UiBtn>
    <UiBtn size="sm" variant="ghost" @click="emit('cancel')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
    <p v-if="error" class="w-full text-[11px] text-danger-text">{{ error }}</p>
  </form>
</template>
