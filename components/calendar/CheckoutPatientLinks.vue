<script setup lang="ts">
// The checkout window's two ways out to the patient: their conversation in the
// Inbox (for whoever can open it) and their record.
defineProps<{ patientId: string }>()
const { can } = usePermission()
const t = useT()
</script>

<template>
  <UiIconBtn v-if="can('inbox_access')" size="md" :to="{ path: '/inbox', query: { open: patientId } }" :label="t('Open in Inbox', 'Ver en la Bandeja')" data-cy="checkout-dialog-inbox">
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 2.5h9A1.5 1.5 0 0 1 14 4v6a1.5 1.5 0 0 1-1.5 1.5H7.5L4.5 14v-2.5h-1A1.5 1.5 0 0 1 2 10V4a1.5 1.5 0 0 1 1.5-1.5z" /></svg>
  </UiIconBtn>
  <UiIconBtn size="md" :to="`/patients/${patientId}`" :label="t('Chart', 'Ficha')" data-cy="checkout-dialog-chart">
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="5.5" r="2.75" /><path d="M2.75 13.5c.7-2.6 2.8-4 5.25-4s4.55 1.4 5.25 4" /></svg>
  </UiIconBtn>
</template>
