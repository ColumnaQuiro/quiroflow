<script setup lang="ts">
const t = useT()
const month = useMonthParam('this')
const { data, loading, failed, load } = useCollabMonth(month)
</script>

<template>
  <CollabFrame v-model:month="month" :title="t('My month', 'Mi mes')" :loading="loading" :failed="failed" cy="report-my-month" @retry="load">
    <CollabMyMonth v-if="data" :data="data" />
  </CollabFrame>
</template>
