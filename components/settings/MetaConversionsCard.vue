<script setup lang="ts">
// Tells Meta what became of each lead: arrived, booked, came, became a
// patient (server/utils/metaConversions.ts). Without it a lead ad optimises
// for whoever fills in the form; with it, for whoever turns up -- what an
// agency's CRM did, and what a clinic loses by leaving one.
//
// A dataset id and a token generated for it in Events Manager. No Connect
// button: Meta's Conversions API token is made there, for one dataset, and
// never expires, so pasting it once is the whole setup.

interface Status {
  datasetId: string | null
  hasToken: boolean
  lastSentAt: string | null
  lastCount: number
  lastError: string | null
}

const t = useT()
const { showToast } = useToast()

const status = ref<Status | null>(null)
const loading = ref(true)
const loadError = ref('')
const datasetId = ref('')
const token = ref('')
const saving = ref(false)
const confirmingDisconnect = ref(false)
const disconnecting = ref(false)

const connected = computed(() => !!status.value?.datasetId && status.value.hasToken)
const lastSentLabel = computed(() =>
  status.value?.lastSentAt ? new Date(status.value.lastSentAt).toLocaleString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null,
)

async function load() {
  try {
    status.value = await useStaffFetch<Status>('/api/meta/conversions')
    datasetId.value = status.value.datasetId ?? ''
  } catch (err: any) {
    loadError.value = err?.data?.statusMessage ?? t('Could not load the connection.', 'No se pudo cargar la conexión.')
  } finally {
    loading.value = false
  }
}
onMounted(load)

async function save() {
  saving.value = true
  try {
    const result = await useStaffFetch<{ ok: boolean; name: string | null }>('/api/meta/conversions', { method: 'PUT', body: { datasetId: datasetId.value.trim(), token: token.value.trim() || undefined } })
    token.value = ''
    showToast(result.name ? t(`Connected to ${result.name}`, `Conectado a ${result.name}`) : t('Connected', 'Conectado'))
    await load()
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('Could not save.', 'No se pudo guardar.'), 'error')
  } finally {
    saving.value = false
  }
}

async function disconnect() {
  disconnecting.value = true
  try {
    await useStaffFetch('/api/meta/conversions', { method: 'DELETE' })
    confirmingDisconnect.value = false
    datasetId.value = ''
    await load()
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('Could not disconnect.', 'No se pudo desconectar.'), 'error')
  } finally {
    disconnecting.value = false
  }
}

const inputClass = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 placeholder:text-ink-faint2 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'
</script>

<template>
  <section aria-labelledby="h-meta-capi" class="overflow-hidden rounded-card border border-line bg-surface" data-cy="meta-capi">
    <div class="flex flex-wrap items-start gap-4 px-[18px] pb-3.5 pt-4">
      <div class="min-w-[240px] flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <h2 id="h-meta-capi" class="text-[16px] font-semibold text-ink-900">{{ t('Meta Conversions API', 'API de conversiones de Meta') }}</h2>
          <template v-if="!loading">
            <UiPill v-if="connected && !status?.lastError" tone="success" dot data-cy="meta-capi-status">{{ t('Connected', 'Conectado') }}</UiPill>
            <UiPill v-else-if="connected" tone="warning" dot data-cy="meta-capi-status">{{ t('Needs attention', 'Requiere atención') }}</UiPill>
            <UiPill v-else tone="neutral" data-cy="meta-capi-status">{{ t('Not connected', 'Sin conectar') }}</UiPill>
          </template>
        </div>
        <p v-if="connected && lastSentLabel" class="mt-1 text-[12.5px] text-ink-muted2" data-cy="meta-capi-last">
          {{ t(`Last sent ${lastSentLabel}: ${status?.lastCount} events.`, `Último envío ${lastSentLabel}: ${status?.lastCount} eventos.`) }}
        </p>
        <p class="mt-1 text-[13px] leading-snug text-ink-muted">
          {{ t('Tells Meta which leads from its lead forms booked, came to their first visit and became patients, so your ads look for more people like them rather than more form-fillers. Only leads that came from a Meta form; sent every 15 minutes, with email and phone encrypted before they leave.', 'Le dice a Meta qué leads de sus formularios reservaron, vinieron a la primera visita y se hicieron pacientes, para que tus anuncios busquen más personas como ellas y no solo gente que rellena formularios. Solo leads que llegaron por un formulario de Meta; se envía cada 15 minutos, con el email y el teléfono cifrados antes de salir.') }}
        </p>
      </div>
      <UiBtn v-if="!loading && status?.datasetId" variant="ghost" data-cy="meta-capi-disconnect" @click="confirmingDisconnect = true">{{ t('Disconnect', 'Desconectar') }}</UiBtn>
    </div>

    <p v-if="loadError || status?.lastError" role="alert" class="border-t border-line-row px-[18px] py-2.5 text-[13px] font-normal text-danger-text" data-cy="meta-capi-error">
      {{ loadError || t(`Meta refused the last send: ${status?.lastError}. It is retried every 15 minutes; if it persists, generate a new token.`, `Meta rechazó el último envío: ${status?.lastError}. Se reintenta cada 15 minutos; si sigue, genera un token nuevo.`) }}
    </p>

    <template v-if="!loading">
      <div class="flex flex-wrap items-center gap-4 border-t border-line-row px-[18px] py-3">
        <div class="flex min-w-[220px] flex-1 flex-col gap-0.5">
          <label for="capi-dataset" class="text-[14.5px] font-semibold text-ink-900">{{ t('Dataset (pixel) ID', 'ID del conjunto de datos (píxel)') }}</label>
          <span class="text-[13px] text-ink-500">{{ t('Events Manager › Data sources: the number under its name.', 'Administrador de eventos › Orígenes de datos: el número bajo su nombre.') }}</span>
        </div>
        <input id="capi-dataset" v-model="datasetId" type="text" inputmode="numeric" name="capi-dataset" autocomplete="off" data-1p-ignore data-lpignore="true" placeholder="1234567890123456" data-test="meta-capi-dataset" :class="[inputClass, 'w-full tabular-nums text-[13px] sm:w-[300px]']" />
      </div>
      <div class="flex flex-wrap items-center gap-4 border-t border-line-row px-[18px] py-3">
        <div class="flex min-w-[220px] flex-1 flex-col gap-0.5">
          <label for="capi-token" class="text-[14.5px] font-semibold text-ink-900">{{ t('Access token', 'Token de acceso') }}</label>
          <span class="text-[13px] text-ink-500">{{ t('In the dataset: Settings › Conversions API › Generate access token.', 'En el conjunto de datos: Configuración › API de conversiones › Generar token de acceso.') }}</span>
        </div>
        <input id="capi-token" v-model="token" type="password" name="capi-token" autocomplete="new-password" data-1p-ignore data-lpignore="true" :placeholder="status?.hasToken ? '••••••••••••••••••••' : 'EAA…'" data-test="meta-capi-token" :class="[inputClass, 'w-full sm:w-[300px]']" />
      </div>
      <div class="flex justify-end border-t border-line-row px-[18px] py-3">
        <UiBtn variant="primary" :disabled="saving || !datasetId.trim()" data-test="meta-capi-save" @click="save">{{ saving ? t('Checking with Meta…', 'Comprobando con Meta…') : t('Save', 'Guardar') }}</UiBtn>
      </div>
    </template>

    <UiConfirmDialog
      v-if="confirmingDisconnect"
      tone="danger"
      :title="t('Stop sending conversions to Meta?', '¿Dejar de enviar conversiones a Meta?')"
      :confirm-label="disconnecting ? t('Disconnecting…', 'Desconectando…') : t('Disconnect', 'Desconectar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="disconnecting"
      @confirm="disconnect"
      @cancel="confirmingDisconnect = false"
    >
      <p class="text-[13.5px] leading-snug text-ink-700">
        {{ t('The dataset and its token are forgotten. What was already sent stays in Meta.', 'Se olvidan el conjunto de datos y su token. Lo ya enviado se queda en Meta.') }}
      </p>
    </UiConfirmDialog>
  </section>
</template>
