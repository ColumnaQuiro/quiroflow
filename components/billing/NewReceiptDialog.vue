<script setup lang="ts">
// "+ Nuevo › Nuevo recibo": a receipt for anyone, from any screen, without
// going into the patient's record first (PracticeHub's New › Invoice).
// The form is the Quick receipt page's own (BillingReceiptForm), so the
// receipt is made exactly as it is there. What differs is the ending: the
// page opens the receipt, this stays where you were and says where it went.
const emit = defineEmits<{ close: [] }>()
const t = useT()
const { showToast } = useToast()

const form = ref<{ save: () => Promise<{ invoiceNumber: string; patient: { id: string; first_name: string; last_name: string | null } } | null>; saving: boolean } | null>(null)
const saving = computed(() => !!form.value?.saving)

async function save() {
  const created = await form.value?.save()
  if (!created) return
  const name = `${created.patient.first_name} ${created.patient.last_name ?? ''}`.trim()
  showToast(
    t(`Receipt ${created.invoiceNumber} created for ${name}.`, `Recibo ${created.invoiceNumber} creado para ${name}.`),
    'success',
    8000,
    { label: t('View patient', 'Ver paciente'), to: `/patients/${created.patient.id}?tab=money` },
  )
  emit('close')
}
</script>

<template>
  <UiModal :title="t('New receipt', 'Nuevo recibo')" size="lg" :busy="saving" flush cy="new-receipt-dialog" @close="emit('close')">
    <div class="border-y border-line bg-surface-page p-4 sm:p-5">
      <BillingReceiptForm ref="form" autofocus />
    </div>
    <template #footer>
      <UiBtn variant="secondary" :disabled="saving" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" data-cy="new-receipt-save" :disabled="saving" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Create receipt', 'Crear recibo') }}</UiBtn>
    </template>
  </UiModal>
</template>
