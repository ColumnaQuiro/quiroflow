<script setup lang="ts">
const t = useT()
const month = useMonthParam('this')
const { data, loading, failed, load } = useCollabMonth(month)
</script>

<template>
  <CollabFrame v-model:month="month" :title="t('Missing receipts', 'Justificantes pendientes')" :loading="loading" :failed="failed" cy="report-receipts" @retry="load">
    <CollabReceipts v-if="data" :data="data" />
  </CollabFrame>
</template>
