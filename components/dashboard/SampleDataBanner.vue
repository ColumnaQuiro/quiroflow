<script setup lang="ts">
// The strip across the dashboard while the clinic's sample data is loaded
// (useSampleData): what it is, that nothing is sent or invoiced for it, and
// the way to delete it. Deleting takes only the sample patients and what hangs
// off them; whatever the clinic created stays.
const emit = defineEmits<{ cleared: [] }>()
const t = useT()
const { can } = usePermission()
const { showToast } = useToast()
const sample = useSampleData()
onMounted(() => sample.ensure())

const s = computed(() => sample.summary.value)
const confirming = ref(false)
const busy = ref(false)

async function clear() {
  busy.value = true
  try {
    await sample.clear()
    confirming.value = false
    emit('cleared')
    showToast(t('Sample data deleted', 'Datos de ejemplo borrados'))
  } catch {
    showToast(t('The sample data wasn’t deleted. Try again.', 'No se han borrado los datos de ejemplo. Inténtalo de nuevo.'), 'error')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="sample.present.value" class="flex items-center gap-3 border-b border-line-divider px-4 py-[11px] sm:px-10" data-cy="sample-data-banner">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="shrink-0 text-ink-900">
      <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3" />
      <path d="M7.5 15h9" />
    </svg>
    <p class="min-w-0 flex-1 text-[14px] text-ink-900">
      {{
        t(
          `You're looking at sample data: ${s.patients} patients, ${s.appointments} visits and ${s.payments} payments, all invented. No message is sent and no invoice is issued.`,
          `Estás viendo datos de ejemplo: ${s.patients} pacientes, ${s.appointments} citas y ${s.payments} cobros inventados. No se envía ningún mensaje ni se emite ninguna factura.`,
        )
      }}
    </p>
    <button
      v-if="can('data_admin')"
      type="button"
      class="shrink-0 whitespace-nowrap text-[14px] text-ink-900 underline decoration-line-controlHover underline-offset-[3px] hover:decoration-ink-900"
      data-cy="sample-data-clear"
      @click="confirming = true"
    >
      {{ t('Delete sample data', 'Borrar datos de ejemplo') }}
    </button>

    <UiConfirmDialog
      v-if="confirming"
      :title="t('Delete the sample data?', '¿Borrar los datos de ejemplo?')"
      :confirm-label="t('Delete sample data', 'Borrar datos de ejemplo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="busy"
      @confirm="clear"
      @cancel="confirming = false"
    >
      <p class="text-[14.5px] leading-[1.55] text-ink-700">
        {{
          t(
            `The ${s.patients} sample patients are deleted with their visits, payments and notes. Anything you created yourself stays as it is.`,
            `Se borran los ${s.patients} pacientes de ejemplo con sus citas, cobros y notas. Lo que hayas creado tú se queda como está.`,
          )
        }}
      </p>
      <p class="text-[13px] text-ink-muted">{{ t('You can load them again from Settings › Import.', 'Puedes volver a cargarlos desde Ajustes › Importar.') }}</p>
    </UiConfirmDialog>
  </div>
</template>
