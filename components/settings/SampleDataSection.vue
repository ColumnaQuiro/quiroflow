<script setup lang="ts">
// Settings › Import › «Datos de ejemplo»: where the sample practice is loaded
// again after deleting it (useSampleData), and deleted if the dashboard's
// banner has been missed. The same two RPCs the onboarding and the banner use.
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
  <section class="flex flex-col gap-1 border-t border-line-divider pt-5" data-cy="sample-data-section">
    <h2 class="text-[16px] font-semibold text-ink-900">{{ t('Sample data', 'Datos de ejemplo') }}</h2>
    <p class="max-w-[640px] text-[13.5px] text-ink-muted">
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
            'Twelve invented patients with visits, payments and notes, to try QuiroFlow before your own records are in. Nothing is sent to them and no invoice is issued; you delete them in one go.',
            'Doce pacientes inventados con citas, cobros y notas, para probar QuiroFlow antes de tener tus propios registros. No se les envía nada ni se emite ninguna factura; se borran de una vez.',
          )
        }}
      </template>
    </p>
    <div class="mt-2">
      <button
        v-if="sample.present.value"
        type="button"
        class="h-9 rounded-ctl border border-line-control bg-surface px-4 text-[14px] text-ink-900 hover:bg-surface-subtle disabled:cursor-wait disabled:opacity-60"
        data-cy="sample-data-section-clear"
        :disabled="busy || !ready"
        @click="confirming = true"
      >
        {{ t('Delete sample data', 'Borrar datos de ejemplo') }}
      </button>
      <button
        v-else
        type="button"
        class="h-9 rounded-ctl border border-line-control bg-surface px-4 text-[14px] text-ink-900 hover:bg-surface-subtle disabled:cursor-wait disabled:opacity-60"
        data-cy="sample-data-section-load"
        :disabled="busy || !ready"
        @click="load"
      >
        {{ busy ? t('Loading sample data…', 'Cargando datos de ejemplo…') : t('Load sample data', 'Cargar datos de ejemplo') }}
      </button>
    </div>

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
