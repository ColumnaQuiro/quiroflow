<script setup lang="ts">
// The «i» beside an export that is switched off because the clinic is on its
// free trial (store.exportsBlocked / dataExportBlocked in utils/billing.ts).
// The button stays where it is, disabled, so the page looks as it will once
// the clinic subscribes; this says why it does nothing.
//
// Renders nothing for an account that may export, so a call site writes
// `<ExportTrialTip />` beside the button and `:disabled="… || store.exportsBlocked"`
// on it, and nothing else.
const store = useAccountStore()
const t = useT()
</script>

<template>
  <SettingsInfoTip
    v-if="store.exportsBlocked"
    :text="t('Data cannot be exported during the free trial. Exports turn on when you subscribe.', 'Durante la prueba gratuita no se pueden exportar datos. Se activan al suscribirte.')"
    data-cy="export-trial-tip"
  />
</template>
