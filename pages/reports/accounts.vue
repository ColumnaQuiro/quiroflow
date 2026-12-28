<script setup lang="ts">
const { t, monthTitle } = useCollabText()
const month = useMonthParam('last')
const { data, loading, failed, load } = useCollabMonth(month)
const body = ref<HTMLElement | null>(null)
</script>

<template>
  <CollabFrame v-model:month="month" :title="t('Month accounts', 'Cuentas del mes')" :loading="loading" :failed="failed" cy="report-accounts" @retry="load">
    <template #actions><ReportsPdfButton v-if="data" :target="body" :title="t('Month accounts', 'Cuentas del mes')" :extra="[monthTitle(month)]" /></template>
    <div ref="body"><CollabAccounts v-if="data?.reserve" :data="data" /></div>
  </CollabFrame>
</template>
