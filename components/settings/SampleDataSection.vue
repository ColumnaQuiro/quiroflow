<script setup lang="ts">
// Settings › Import › «Probar antes de importar» (canvas «Ajustes 10», board
// Importar-B0, 18 Dec 2026): shown only to a clinic that has not chosen or
// connected a system to import from, below an «o», as the other way to start.
// The same RPCs the onboarding and the dashboard's banner use (useSampleData).
// Deleting is the banner's job; the first import step deletes them too
// (pages/settings/import.vue, provideImportGate).
const t = useT()
const { showToast } = useToast()
const sample = useSampleData()
// Disabled until mounted and read: the server renders «Load» before anyone
// knows whether sample data is there, and a click before hydration does
// nothing at all (the e2e spec clicked it in that gap and waited forever).
const ready = ref(false)
onMounted(async () => {
  await sample.ensure()
  ready.value = true
})

const s = computed(() => sample.summary.value)
const busy = ref(false)
const confirming = ref(false)

async function load() {
  busy.value = true
  try {
    await sample.load()
    showToast(t('Sample data loaded', 'Datos de ejemplo cargados'), 'success', 4000, { label: t('See the dashboard', 'Ver el panel'), to: '/dashboard' })
  } catch {
    showToast(t('The sample data wasn’t loaded. Try again.', 'No se han cargado los datos de ejemplo. Inténtalo de nuevo.'), 'error')
  } finally {
    busy.value = false
  }
}

async function clear() {
  busy.value = true
  try {
    await sample.clear()
    confirming.value = false
    showToast(t('Sample data deleted', 'Datos de ejemplo borrados'))
  } catch {
    showToast(t('The sample data wasn’t deleted. Try again.', 'No se han borrado los datos de ejemplo. Inténtalo de nuevo.'), 'error')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="flex flex-col items-start gap-1.5" data-cy="sample-data-section">
    <h2 class="text-[15px] font-medium text-ink-900">{{ t('Try before importing', 'Probar antes de importar') }}</h2>
    <p class="max-w-[560px] text-[14px] leading-snug text-ink-500">
      <template v-if="sample.present.value">
        {{
          t(
            `Loaded: ${s.patients} invented patients with ${s.appointments} visits and ${s.payments} payments. They carry the «Sample» mark, are never contacted and get no invoice.`,
            `Cargados: ${s.patients} pacientes inventados con ${s.appointments} citas y ${s.payments} cobros. Llevan la marca «Ejemplo», nunca se les contacta y no se les emite factura.`,
          )
        }}
      </template>
      <template v-else>
        {{
          t(
            'Load test patients with their visits, payments and notes to get to know QuiroFlow before bringing your data. They get no messages and no invoices, and you can delete them all whenever you like.',
            'Carga pacientes de prueba con sus citas, cobros y notas para conocer QuiroFlow antes de traer tus datos. No reciben mensajes ni generan facturas, y puedes eliminarlos todos cuando quieras.',
          )
        }}
      </template>
    </p>
    <UiBtn v-if="sample.present.value" class="mt-2.5" data-cy="sample-data-section-clear" :disabled="busy || !ready" @click="confirming = true">
      {{ t('Delete sample data', 'Borrar datos de ejemplo') }}
    </UiBtn>
    <UiBtn v-else class="mt-2.5" data-cy="sample-data-section-load" :disabled="!ready" :loading="busy" @click="load">
      {{ busy ? t('Loading sample data…', 'Cargando datos de ejemplo…') : t('Load sample data', 'Cargar datos de ejemplo') }}
    </UiBtn>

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
    </UiConfirmDialog>
  </section>
</template>
