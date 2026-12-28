<script setup lang="ts">
// The web's pages/reports/accounts.vue on the phone, from the same component.
definePageMeta({ layout: 'practitioner' })
const { t, monthOptions } = useCollabText()
const month = useMonthParam('last')
const { data, loading, failed, load } = useCollabMonth(month)
</script>

<template>
  <ReportScreen :title="t('Month accounts', 'Cuentas del mes')" path="/reports/accounts">
    <template #filters><ReportSelect v-model="month" :options="monthOptions" :label="t('Month', 'Mes')" data-cy="report-month" /></template>
    <p v-if="failed" class="px-1 text-[13.5px] text-danger-text" role="alert">
      {{ t('Could not load the report.', 'No se ha podido cargar el informe.') }}
      <button type="button" class="ml-1 min-h-11 underline" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <AppSkeletonList v-else-if="loading" :rows="6" />
    <div v-else-if="data" class="rounded-card bg-surface px-4 py-5"><CollabAccounts :data="data" compact /></div>
  </ReportScreen>
</template>
