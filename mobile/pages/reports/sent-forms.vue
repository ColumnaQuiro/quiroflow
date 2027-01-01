<script setup lang="ts">
// Formularios enviados, on the phone: the web's report
// (components/reports/SentForms.vue), with the answers in a sheet.
definePageMeta({ layout: 'practitioner' })

const PATH = '/reports/sent-forms'
const t = useT()
const { context } = usePractitionerContext()
const canSend = computed(() => !!context.value && (context.value.isOwner || context.value.permissions.inbox_access === true || context.value.permissions.recalls_access === true))
const viewDocId = ref<string | null>(null)
</script>

<template>
  <ReportScreen :title="t('Sent forms', 'Formularios enviados')" :path="PATH">
    <ReportsSentForms :clinic-name="context?.accountName ?? ''" :can-send="canSend" @answers="viewDocId = $event" />
    <DocViewSheet v-if="viewDocId" :doc-id="viewDocId" @close="viewDocId = null" />
  </ReportScreen>
</template>
