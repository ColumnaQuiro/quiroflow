<script setup lang="ts">
// Settings > Import > PracticeHub > Products: what the clinic sells over the
// counter, brought into Products & stock on the server
// (utils/practicehubImport/products.ts) -- the same step Sync everything
// runs, here on its own. It reads PracticeHub first, because the step plans
// from that copy.
const t = useT()
const connection = usePracticeHubConnection()
const { job, start, cancel } = useImportJob('practicehub')

const error = ref('')
const starting = ref(false)

onMounted(() => { loadSavedPracticeHubConnection() })

const running = computed(() => importJobActive(job.value))

async function go(dryRun: boolean) {
  starting.value = true
  error.value = ''
  try {
    await start(['read', 'products'], { dryRun })
  } catch (e: any) {
    error.value = importErrorText(e, t, { en: 'The import could not start.', es: 'No se pudo empezar la importación.' })
  } finally {
    starting.value = false
  }
}
</script>

<template>
  <div class="space-y-4" data-cy="ph-products">
    <ImportIntro
      :lead="t('Brings the products you sell in PracticeHub (supplements, pillows and the like) into Products & stock, with their price, so they can be sold from a patient\'s Money tab.', 'Trae los productos que vendes en PracticeHub (complementos, almohadas y similares) a Productos y stock, con su precio, para venderlos desde la pestaña Dinero del paciente.')"
      :notes="[
        { title: t('Needs PracticeHub 2.0.', 'Requiere PracticeHub 2.0.'), body: t('Only PracticeHub\'s 2.0 API lists products: save a 2.0 API key in Connection first.', 'Solo la API 2.0 de PracticeHub tiene los productos: guarda antes una clave de la API 2.0 en Conexión.') },
        { title: t('Check the IVA.', 'Revisa el IVA.'), body: t('PracticeHub\'s API does not give each product\'s tax rate, so they come in at 21 %. Change the ones that are 10 % or 4 % in Products & stock.', 'La API de PracticeHub no da el tipo de IVA de cada producto, así que llegan al 21 %. Cambia los que vayan al 10 % o al 4 % en Productos y stock.') },
        { title: t('Stock is not counted.', 'El stock no se cuenta.'), body: t('PracticeHub\'s API does not give stock either. Turn counting on for the products you keep on the shelf and record what you have.', 'La API de PracticeHub tampoco da el stock. Activa el recuento en los productos que tengas en la estantería y anota lo que hay.') },
        { title: t('Safe to run again.', 'Se puede repetir.'), body: t('It brings only what is new. A product of the same name already here is used, not doubled, and nothing you have changed here is overwritten. Retired products stay behind.', 'Solo trae lo nuevo. Si ya hay un producto con el mismo nombre, se usa ese y no se duplica, y no se sobrescribe nada que hayas cambiado aquí. Los productos retirados no se traen.') },
      ]"
    />

    <p v-if="!connection" class="rounded-ctl border border-warning-border bg-warning-bg p-3 text-[13px] text-warning-text">
      {{ t('Save the PracticeHub connection first, in Connection.', 'Guarda antes la conexión con PracticeHub, en Conexión.') }}
    </p>

    <template v-else-if="!running">
      <div class="flex flex-wrap gap-2">
        <button type="button" class="rounded-md border border-line-control bg-surface px-4 py-2 text-sm font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" :disabled="starting" data-cy="ph-products-preview" @click="go(true)">
          {{ t('Preview (writes nothing)', 'Vista previa (no escribe nada)') }}
        </button>
        <button type="button" class="rounded-md bg-brand px-4 py-2 text-sm font-normal text-brand-on hover:bg-brand-hover disabled:opacity-50" :disabled="starting" data-cy="ph-products-start" @click="go(false)">
          {{ t('Import products', 'Importar productos') }}
        </button>
      </div>
      <p class="text-[12.5px] text-ink-muted">
        {{ t('It reads PracticeHub again first, which takes a few minutes on a large clinic. You can close this page.', 'Primero vuelve a leer PracticeHub, que en una clínica grande tarda unos minutos. Puedes cerrar esta página.') }}
      </p>
      <p v-if="error" class="text-sm text-danger-text">{{ error }}</p>
    </template>

    <ImportQuirocitasJob v-if="job" :job="job" @cancel="cancel" />
  </div>
</template>
