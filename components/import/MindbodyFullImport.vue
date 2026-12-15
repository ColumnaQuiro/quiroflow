<script setup lang="ts">
import { MINDBODY_STEPS } from '~/utils/mindbodyImport'

// "Import everything": reads Mindbody and runs every import step after it --
// patients, appointments, sales and payments, then packages and memberships --
// as one job on QuiroFlow's server (server/utils/mindbodyImportJob.ts).
// Pressed again later it brings across only what changed in Mindbody since,
// which is how a clinic still working there for a few days is kept up to date.
//
// "Preview" runs the same job with dryRun: every step plans against what is
// here and writes nothing, and the result says what each would have written.
const t = useT()
const store = useAccountStore()
const connection = useMindbodyConnection()
const { job, start, cancel } = useImportJob('mindbody')

const who = ref<'patients' | 'everyone'>('patients')
const quietUpcoming = ref(true)
const confirming = ref<'import' | 'preview' | null>(null)
const error = ref('')
const starting = ref(false)

onMounted(() => { loadMindbodyConnection() })

const running = computed(() => importJobActive(job.value))
const imported = computed(() => job.value?.status === 'done' && !(job.value.options as { dryRun?: boolean } | null)?.dryRun)
const clinicName = computed(() => store.currentClinic?.name ?? '')

async function go(dryRun: boolean) {
  confirming.value = null
  starting.value = true
  error.value = ''
  try {
    await start(['read', ...MINDBODY_STEPS], { dryRun, who: who.value, quietUpcoming: quietUpcoming.value })
  } catch (e: any) {
    error.value = importErrorText(e, t, { en: 'The import could not start.', es: 'No se pudo empezar la importación.' })
  } finally {
    starting.value = false
  }
}
</script>

<template>
  <div class="space-y-4" data-cy="mb-full">
    <ImportIntro
      :lead="t('Reads Mindbody and brings it across: clients as patients, their appointments and class visits, sales and payments, then the packages and memberships they still have running, in that order. It runs on QuiroFlow\'s server, so you can close this page; you get an email when it is done.', 'Lee Mindbody y lo trae: los clientes como pacientes, sus citas y visitas a clases, las ventas y los pagos, y después los bonos y membresías que siguen activos, en ese orden. Se hace en el servidor de QuiroFlow, así que puedes cerrar esta página; te llega un email cuando termine.')"
      :notes="[
        { title: t('Safe to run again.', 'Se puede repetir.'), body: t('Running it again brings across only what changed in Mindbody since: nothing is duplicated, and what QuiroFlow has already changed (a visit moved or checked in here) is kept.', 'Al repetirla solo trae lo que haya cambiado en Mindbody desde entonces: no se duplica nada, y se respeta lo que ya se haya cambiado en QuiroFlow (una visita movida o registrada aquí).') },
        { title: t('Packages and memberships.', 'Bonos y membresías.'), body: t('Packages with visits left become bonos with those visits. Autopay contracts still running become memberships, but QuiroFlow does not charge them: Mindbody keeps collecting until you end the autopay there.', 'Los paquetes con visitas pendientes llegan como bonos con esas visitas. Los contratos con cobro automático activos llegan como membresías, pero QuiroFlow no los cobra: Mindbody sigue cobrando hasta que termines el cobro automático allí.') },
        { title: t('No clinical notes.', 'Sin notas clínicas.'), body: t('Mindbody\'s API does not give out SOAP or other clinical notes, so they do not come in. Export them from Mindbody as PDFs and add them to each patient\'s files.', 'La API de Mindbody no da las notas SOAP ni otras notas clínicas, así que no llegan. Expórtalas de Mindbody en PDF y añádelas a los archivos de cada paciente.') },
      ]"
    />

    <p v-if="!mindbodyConnected(connection)" class="rounded-ctl border border-warning-border bg-warning-bg p-3 text-[13px] text-warning-text">
      {{ t('Save the Mindbody connection first, in Connection.', 'Guarda antes la conexión con Mindbody, en Conexión.') }}
    </p>
    <p v-else-if="!store.currentClinicId" class="rounded-ctl border border-warning-border bg-warning-bg p-3 text-[13px] text-warning-text">
      {{ t('Choose the clinic to import into, in the clinic switcher in the sidebar.', 'Elige la clínica a la que importar, en el selector de clínica de la barra lateral.') }}
    </p>

    <template v-else-if="!running">
      <fieldset class="space-y-2" data-cy="mb-who">
        <legend class="text-sm font-normal text-ink-700">{{ t('Who comes in', 'A quién se importa') }}</legend>
        <label class="flex items-start gap-2 text-[13px] text-ink-700">
          <input v-model="who" type="radio" value="patients" class="mt-0.5" data-cy="mb-who-patients" />
          <span>
            <strong class="font-normal text-ink-900">{{ t('Only patients', 'Solo pacientes') }}</strong>
            · {{ t('clients who have booked, visited or bought something. Prospects nobody ever saw stay out.', 'los clientes que han reservado, venido o comprado algo. Los prospectos que nunca vinieron se quedan fuera.') }}
          </span>
        </label>
        <label class="flex items-start gap-2 text-[13px] text-ink-700">
          <input v-model="who" type="radio" value="everyone" class="mt-0.5" data-cy="mb-who-everyone" />
          <span>
            <strong class="font-normal text-ink-900">{{ t('Everyone', 'Todos') }}</strong>
            · {{ t('every client, prospects included, as patients here.', 'todos los clientes, prospectos incluidos, como pacientes aquí.') }}
          </span>
        </label>
      </fieldset>
      <label class="flex items-start gap-2 text-[13px] text-ink-700">
        <input v-model="quietUpcoming" type="checkbox" class="mt-0.5" data-cy="mb-full-quiet-upcoming" />
        <span>{{ t('Mindbody is still sending reminders: do not send them from QuiroFlow for the upcoming visits imported now.', 'Mindbody aún envía los recordatorios: no enviarlos desde QuiroFlow para las próximas visitas que se importan ahora.') }}</span>
      </label>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="rounded-md border border-line-control bg-surface px-4 py-2 text-sm font-normal text-ink-700 hover:bg-surface-subtle disabled:opacity-50" :disabled="starting" data-cy="mb-full-preview" @click="confirming = 'preview'">
          {{ t('Preview (writes nothing)', 'Vista previa (no escribe nada)') }}
        </button>
        <button type="button" class="rounded-md bg-brand px-4 py-2 text-sm font-normal text-brand-on hover:bg-brand-hover disabled:opacity-50" :disabled="starting" data-cy="mb-full-start" @click="confirming = 'import'">
          {{ imported ? t('Import everything again (sync)', 'Volver a importar todo (sincronizar)') : t('Import everything', 'Importar todo') }}
        </button>
      </div>
      <p v-if="error" class="text-sm text-danger-text">{{ error }}</p>
    </template>

    <ImportQuirocitasJob v-if="job" :job="job" @cancel="cancel" />

    <UiConfirmDialog
      v-if="confirming"
      :title="confirming === 'preview' ? t('Preview an import from Mindbody?', '¿Ver qué cambiaría una importación de Mindbody?') : t('Import everything from Mindbody?', '¿Importar todo de Mindbody?')"
      :confirm-label="confirming === 'preview' ? t('Preview', 'Ver vista previa') : t('Import everything', 'Importar todo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="go(confirming === 'preview')"
      @cancel="confirming = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        <template v-if="confirming === 'preview'">
          {{ t('Reads everything from Mindbody and works out, step by step, what an import would change here. Nothing is written. A large site can take half an hour or more; you can close this page.', 'Lee todo de Mindbody y calcula, paso a paso, qué cambiaría aquí una importación. No se escribe nada. Un centro grande puede tardar media hora o más; puedes cerrar esta página.') }}
        </template>
        <!-- The button only shows once a clinic is chosen, so there is always a name. -->
        <template v-else-if="who === 'everyone'">
          {{ t(`Reads Mindbody and brings every client, prospects included, with their appointments, sales, packages and memberships, into ${clinicName}. A large site can take half an hour or more; you can close this page.`, `Lee Mindbody y trae todos sus clientes, prospectos incluidos, con sus citas, ventas, bonos y membresías, a ${clinicName}. Un centro grande puede tardar media hora o más; puedes cerrar esta página.`) }}
        </template>
        <template v-else>
          {{ t(`Reads Mindbody and brings its patients, with their appointments, sales, packages and memberships, into ${clinicName}. A large site can take half an hour or more; you can close this page.`, `Lee Mindbody y trae sus pacientes, con sus citas, ventas, bonos y membresías, a ${clinicName}. Un centro grande puede tardar media hora o más; puedes cerrar esta página.`) }}
        </template>
      </p>
    </UiConfirmDialog>
  </div>
</template>
