<script setup lang="ts">
// Sent forms: who was sent what, how, and whether they have filled it in
// (components/reports/SentForms.vue, shared with the staff app).
const t = useT()
const store = useAccountStore()
const { can } = usePermission()
const canSend = computed(() => can('inbox_access') || can('recalls_access'))
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Sent forms', 'Formularios enviados')">
      <ReportsBackLink />
    </UiPageHeader>
    <div data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8">
      <ReportsSentForms :clinic-name="store.currentClinic?.name ?? ''" :can-send="canSend" @answers="navigateTo(`/patients/docs/${$event}`)" />
    </div>
  </div>
</template>
