<script setup lang="ts">
// "+ Nuevo › Nuevo recibo": a receipt for anyone, from any screen, without
// going into the patient's record first (PracticeHub's New › Invoice).
// The form is the Quick receipt page's own (BillingReceiptForm), so the
// receipt is made exactly as it is there. What differs is the ending: the
// page opens the receipt, this stays where you were and says where it went.
const emit = defineEmits<{ close: [] }>()
const t = useT()
const { showToast } = useToast()

const panel = ref<HTMLElement | null>(null)
useFocusTrap(panel, () => emit('close'))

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

const titleId = useId()
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-end justify-center bg-scrim/40 p-4 sm:items-center" v-backdrop-close="() => emit('close')">
    <div
      ref="panel"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      data-cy="new-receipt-dialog"
      class="flex max-h-full w-full max-w-[680px] flex-col overflow-hidden rounded-card border border-line bg-surface-page shadow-popover"
    >
      <div class="flex items-center justify-between gap-3 border-b border-line bg-surface px-5 py-4">
        <h2 :id="titleId" class="text-[18px] font-semibold text-ink-900">{{ t('New receipt', 'Nuevo recibo') }}</h2>
        <button
          type="button"
          class="inline-flex h-8 w-8 items-center justify-center rounded-ctl text-ink-faint hover:bg-surface-subtle hover:text-ink-700 touch:h-11 touch:w-11"
          :aria-label="t('Close', 'Cerrar')"
          @click="emit('close')"
        >
          <UiCloseIcon />
        </button>
      </div>
      <div class="flex-1 overflow-y-auto p-4 sm:p-5">
        <BillingReceiptForm ref="form" autofocus />
      </div>
      <div class="flex flex-wrap justify-end gap-2 border-t border-line bg-surface px-5 py-4">
        <UiBtn variant="secondary" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <UiBtn variant="primary" data-cy="new-receipt-save" :disabled="saving" @click="save">{{ saving ? t('Saving…', 'Guardando…') : t('Create receipt', 'Crear recibo') }}</UiBtn>
      </div>
    </div>
  </div>
</template>
