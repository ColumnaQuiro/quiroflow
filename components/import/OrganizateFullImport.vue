<script setup lang="ts">
import { ORGANIZATE_STEPS } from '~/utils/organizateImport'

// "Import everything": reads Organízate and runs every import step after it as
// one job on QuiroFlow's server (server/utils/organizateImportJob.ts).
// Pressed again later it brings across only what changed in Organízate since,
// which is how a clinic still working there is kept up to date.
//
// "Preview" runs the same job with dryRun: every step plans against what is
// here and writes nothing, and the result says what each would have written.
const t = useT()
const store = useAccountStore()
const connection = useOrganizateConnection()
const { job, start, cancel } = useImportJob('organizate')

const quietUpcoming = ref(true)
const confirming = ref<'import' | 'preview' | null>(null)
const error = ref('')
const starting = ref(false)

onMounted(() => { loadOrganizateConnection() })

const running = computed(() => importJobActive(job.value))
const imported = computed(() => job.value?.status === 'done' && !(job.value.options as { dryRun?: boolean } | null)?.dryRun)
const clinicName = computed(() => store.currentClinic?.name ?? '')

async function go(dryRun: boolean) {
  confirming.value = null
  starting.value = true
  error.value = ''
  try {
    await start(['read', ...ORGANIZATE_STEPS], { dryRun, quietUpcoming: quietUpcoming.value })
  } catch (e: any) {
    error.value = importErrorText(e, t, { en: 'The import could not start.', es: 'No se pudo empezar la importación.' })
  } finally {
    starting.value = false
  }
}
</script>

<template>
  <div class="space-y-4" data-cy="oz-full">
    <ImportIntro
      :lead="t('Reads Organízate and brings it across: patients, their appointments, charges and payments, bonos, then documents, in that order. It runs on QuiroFlow\'s server, so you can close this page; you get an email when it is done.', 'Lee Organízate y lo trae: los pacientes, sus citas, los cargos y los pagos, los bonos, y después los documentos, en ese orden. Se hace en el servidor de QuiroFlow, así que puedes cerrar esta página; te llega un email cuando termine.')"
      :notes="[
        { title: t('Safe to run again.', 'Se puede repetir.'), body: t('Running it again brings across only what changed in Organízate since: nothing is duplicated, and what QuiroFlow has already changed (a visit moved or checked in here) is kept.', 'Al repetirla solo trae lo que haya cambiado en Organízate desde entonces: no se duplica nada, y se respeta lo que ya se haya cambiado en QuiroFlow (una visita movida o registrada aquí).') },
        { title: t('It reads slowly on purpose.', 'Lee despacio a propósito.'), body: t('Organízate limits how many pages it opens for a clinic, and your team shares that limit while the import reads. Start it when nobody is working in Organízate. If the limit is reached, the import waits and carries on by itself.', 'Organízate limita cuántas páginas abre para una clínica, y tu equipo comparte ese límite mientras la importación lee. Empiézala cuando nadie esté trabajando en Organízate. Si se llega al límite, la importación espera y sigue sola.') },
      ]"
    />

    <p v-if="!organizateConnected(connection)" class="rounded-ctl border border-warning-border bg-warning-bg p-3 text-[13px] text-warning-text">
      {{ t('Save the Organízate connection first, in Connection.', 'Guarda antes la conexión con Organízate, en Conexión.') }}
    </p>
    <p v-else-if="!store.currentClinicId" class="rounded-ctl border border-warning-border bg-warning-bg p-3 text-[13px] text-warning-text">
      {{ t('Choose the clinic to import into, in the clinic switcher in the sidebar.', 'Elige la clínica a la que importar, en el selector de clínica de la barra lateral.') }}
    </p>

    <template v-else-if="!running">
      <label class="flex items-start gap-2 text-[13px] text-ink-700">
        <input v-model="quietUpcoming" type="checkbox" class="mt-0.5" data-cy="oz-full-quiet-upcoming" />
        <span>{{ t('Organízate is still sending reminders: do not send them from QuiroFlow for the upcoming visits imported now.', 'Organízate aún envía los recordatorios: no enviarlos desde QuiroFlow para las próximas visitas que se importan ahora.') }}</span>
      </label>
      <div class="flex flex-wrap gap-2">
        <UiBtn :disabled="starting" data-cy="oz-full-preview" @click="confirming = 'preview'">
          {{ t('Preview (writes nothing)', 'Vista previa (no escribe nada)') }}
        </UiBtn>
        <UiBtn variant="primary" :disabled="starting" data-cy="oz-full-start" @click="confirming = 'import'">
          {{ imported ? t('Import everything again (sync)', 'Volver a importar todo (sincronizar)') : t('Import everything', 'Importar todo') }}
        </UiBtn>
      </div>
      <p v-if="error" class="text-sm text-danger-text">{{ error }}</p>
    </template>

    <ImportQuirocitasJob v-if="job" :job="job" @cancel="cancel" />

    <UiConfirmDialog
      v-if="confirming"
      :title="confirming === 'preview' ? t('Preview an import from Organízate?', '¿Ver qué cambiaría una importación de Organízate?') : t('Import everything from Organízate?', '¿Importar todo de Organízate?')"
      :confirm-label="confirming === 'preview' ? t('Preview', 'Ver vista previa') : t('Import everything', 'Importar todo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="go(confirming === 'preview')"
      @cancel="confirming = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        <template v-if="confirming === 'preview'">
          {{ t('Reads everything from Organízate and works out, step by step, what an import would change here. Nothing is written. It can take an hour or more; you can close this page.', 'Lee todo de Organízate y calcula, paso a paso, qué cambiaría aquí una importación. No se escribe nada. Puede tardar una hora o más; puedes cerrar esta página.') }}
        </template>
        <!-- The button only shows once a clinic is chosen, so there is always a name. -->
        <template v-else>
          {{ t(`Reads Organízate and brings its patients, with their appointments, payments, bonos and documents, into ${clinicName}. It can take an hour or more; you can close this page.`, `Lee Organízate y trae sus pacientes, con sus citas, pagos, bonos y documentos, a ${clinicName}. Puede tardar una hora o más; puedes cerrar esta página.`) }}
        </template>
      </p>
    </UiConfirmDialog>
  </div>
</template>
