<script setup lang="ts">
// The Quick receipt page. The form itself is BillingReceiptForm, shared with
// "+ Nuevo" in the top bar, so a receipt made from either is the same receipt.
const route = useRoute()
const t = useT()

// ?patient_id=: arriving from the patient's own Account Ledger ("Nuevo
// recibo" there links here), so the form starts with them chosen.
const requestedId = typeof route.query.patient_id === 'string' ? route.query.patient_id : null

const form = ref<{ save: () => Promise<{ invoiceId: string } | null>; saving: boolean } | null>(null)
const saving = computed(() => !!form.value?.saving)

async function save() {
  const created = await form.value?.save()
  if (created) await navigateTo(`/billing/${created.invoiceId}`)
}
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Quick receipt', 'Recibo rápido')">
      <UiBtn variant="secondary" @click="navigateTo('/billing')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :disabled="saving" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Create receipt', 'Crear recibo') }}</UiBtn>
    </UiPageHeader>

    <div class="flex-1 overflow-y-auto bg-surface-page p-4 sm:p-6">
      <div class="mx-auto max-w-2xl">
        <BillingReceiptForm ref="form" :patient-id="requestedId" />
      </div>
    </div>
  </div>
</template>
