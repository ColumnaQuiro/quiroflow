<script setup lang="ts">
const t = useT()
const month = useMonthParam('this')
const { data, loading, failed, load } = useCollabMonth(month)
const exportsBlocked = useExportsBlocked()
const list = ref<{ exportCsv: () => void } | null>(null)
</script>

<template>
  <CollabFrame v-model:month="month" :title="t('Collections', 'Cobros')" :loading="loading" :failed="failed" cy="collections" @retry="load">
    <template #actions><UiBtn :disabled="loading || failed || exportsBlocked" data-cy="collections-csv" @click="list?.exportCsv()">{{ t('Export', 'Exportar') }}</UiBtn><ExportTrialTip /></template>
    <CollabCollections v-if="data" ref="list" :data="data" />
  </CollabFrame>
</template>
