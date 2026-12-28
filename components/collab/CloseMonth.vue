<script setup lang="ts">
import { invoicesTheClinic } from '../../utils/collabMonth'
import type { CollabMonthData } from '../../composables/useCollabMonth'

// «Cerrar enero»: what to look at first, the drafts it leaves, and the total.
const props = defineProps<{ data: CollabMonthData }>()
const emit = defineEmits<{ close: []; closed: [] }>()
const { t, monthName, personName } = useCollabText()
const call = useCollabApi()
const busy = ref(false)
const error = ref('')
const month = computed(() => monthName(props.data.month))
const missing = computed(() => props.data.lines.reduce((s, l) => s + l.missing.length, 0))
const drafts = computed(() => props.data.people.filter(invoicesTheClinic))
const total = computed(() => props.data.people.filter((p) => p.hasPlan).reduce((s, p) => s + p.payableCents, 0))
const running = computed(() => props.data.month === new Date().toISOString().slice(0, 7))
async function close() {
  busy.value = true
  error.value = ''
  try {
    await call('close', { method: 'POST', body: { month: props.data.month } })
    emit('closed')
  } catch {
    error.value = t('Could not close the month. Try again.', 'No se ha podido cerrar el mes. Inténtalo de nuevo.')
  }
  busy.value = false
}
</script>

<template>
  <UiModal :title="t(`Close ${month}`, `Cerrar ${month}`)" size="md" :busy="busy" cy="close-month" @close="emit('close')">
    <p class="text-[14px] text-ink-muted">{{ t(`After closing, ${month}’s payments cannot be changed.`, `Después de cerrar, los cobros de ${month} no se pueden cambiar.`) }}</p>
    <p v-if="running" class="mt-2 text-[14px] text-warning-text" data-cy="close-month-running">{{ t(`${month} is not over: nothing more could be collected in it.`, `El mes no ha terminado: no se podrá cobrar nada más en ${month}.`) }}</p>
    <template v-if="data.pendingOwn || missing">
      <h3 class="mt-6 text-[14px] font-semibold text-ink-900">{{ t('Worth checking first', 'Antes conviene revisar') }}</h3>
      <CollabRow v-if="data.pendingOwn" :label="data.pendingOwn === 1 ? t('1 own patient to approve', '1 paciente propio por aprobar') : t(`${data.pendingOwn} own patients to approve`, `${data.pendingOwn} pacientes propios por aprobar`)" :hint="t(`If you close now, ${month} is paid as “the clinic’s”`, `Si cierras ahora, ${month} se paga como «del centro»`)"><UiBtn variant="link" to="/patients/own">{{ t('Review', 'Revisar') }}</UiBtn></CollabRow>
      <CollabRow v-if="missing" :label="missing === 1 ? t('1 payment without a receipt', '1 cobro sin justificante') : t(`${missing} payments without a receipt`, `${missing} cobros sin justificante`)"><UiBtn variant="link" :to="`/reports/collections?month=${data.month}&missing=1`">{{ t('See', 'Ver') }}</UiBtn></CollabRow>
    </template>
    <template v-if="drafts.length">
      <h3 class="mt-6 text-[14px] font-semibold text-ink-900">{{ drafts.length === 1 ? t('1 invoice draft is made', 'Se crea 1 borrador de factura') : t(`${drafts.length} invoice drafts are made`, `Se crean ${drafts.length} borradores de factura`) }}</h3>
      <CollabRow v-for="p in drafts" :key="p.id!" :label="personName(data, p.id)" :hint="p.irpfCents ? t(`${formatMoney(p.commissionCents)} less ${formatMoney(p.irpfCents)} withheld`, `${formatMoney(p.commissionCents)} menos ${formatMoney(p.irpfCents)} de retención`) : undefined" :value="formatMoney(p.payableCents)" />
    </template>
    <CollabRow class="mt-2" :label="t('Total to pay', 'Total a pagar')" :value="formatMoney(total)" strong cy="close-month-total" />
    <p v-if="error" role="alert" class="mt-3 text-[13px] text-danger-text">{{ error }}</p>
    <template #footer>
      <UiBtn :disabled="busy" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :loading="busy" data-cy="close-month-confirm" @click="close">{{ t(`Close ${month}`, `Cerrar ${month}`) }}</UiBtn>
    </template>
  </UiModal>
</template>
