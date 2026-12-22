<script setup lang="ts">
import { formatMoney } from '../../utils/money'
import type { UnpaidBono } from '../../composables/useUnpaidBonos'
defineProps<{ dateRange?: unknown; practitionerId?: string; clinicId?: string }>()

const t = useT()
const loadUnpaidBonos = useUnpaidBonos()
const loading = ref(true)
// Same answer as the Debtors report and the patient's Billing tab, because
// it is literally the same function -- see composables/useUnpaidBonos.
const debtors = ref<UnpaidBono[]>([])

onMounted(async () => {
  debtors.value = await loadUnpaidBonos()
  loading.value = false
})

const totalOwed = computed(() => debtors.value.reduce((sum, p) => sum + p.owedCents, 0))

function patientName(p: UnpaidBono) {
  return p.patients ? fullNameOf(p.patients) : t('Unknown patient', 'Paciente desconocido')
}
function euros(cents: number) {
  return `${formatMoney(cents)}`
}
</script>

<template>
  <div v-if="loading" class="space-y-2">
    <div v-for="i in 3" :key="i" class="flex items-center gap-2 py-1.5">
      <UiSkeleton class="h-3 w-32 rounded-ctlSm" />
      <UiSkeleton class="ml-auto h-3 w-12 rounded-ctlSm" />
    </div>
  </div>
  <div v-else>
    <p v-if="debtors.length === 0" class="text-[13px] text-ink-faint">{{ t('No unpaid bonos.', 'No hay bonos sin pagar.') }}</p>
    <template v-else>
      <ul class="divide-y divide-line-row2">
        <li v-for="p in debtors.slice(0, 5)" :key="p.id" class="flex items-center gap-2 py-1.5 text-[13px] first:pt-0">
          <span class="min-w-0 flex-1 truncate text-ink-700"><span class="pii">{{ patientName(p) }}</span></span>
          <span class="shrink-0 tabular-nums text-[12.5px] text-danger-text">{{ euros(p.owedCents) }}</span>
        </li>
      </ul>
      <!-- "Unpaid bonos", not "outstanding": this counts bono purchases only,
           and Billing's "outstanding" is unpaid receipts -- two different
           totals under one word. -->
      <p class="mt-1.5 border-t border-line-row2 pt-1.5 text-[11.5px] text-ink-muted2">{{ t(`${debtors.length} unpaid ${debtors.length === 1 ? 'bono' : 'bonos'} · ${euros(totalOwed)} total`, `${debtors.length} ${debtors.length === 1 ? 'bono' : 'bonos'} sin pagar · ${euros(totalOwed)} en total`) }}</p>
    </template>
  </div>
</template>
