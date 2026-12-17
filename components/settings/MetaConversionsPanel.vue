<script setup lang="ts">
// Tells Meta what became of each lead: arrived, booked, came, became a
// patient (server/utils/metaConversions.ts). Without it a lead ad optimises
// for whoever fills in the form; with it, for whoever turns up -- what an
// agency's CRM did, and what a clinic loses by leaving one.
//
// A dataset id and a token generated for it in Events Manager. Meta's
// Conversions API token is made there, for one dataset, and never expires,
// so pasting it once is the whole setup: «Conectar» checks it with Meta and
// stores it.
//
// A side panel of Settings › Integraciones (canvas «Ajustes 9 · Captación»,
// 17 Dec 2026). It was a card on Settings › Leads; the pixel and the token are
// stored exactly where they were (/api/meta/conversions).

interface Status {
  datasetId: string | null
  hasToken: boolean
  lastSentAt: string | null
  lastCount: number
  lastError: string | null
}

const emit = defineEmits<{ close: []; changed: [] }>()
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
  status.value?.lastSentAt ? new Date(status.value.lastSentAt).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' }) : null,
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
    emit('changed')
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
    emit('changed')
  } catch (err: any) {
    showToast(err?.data?.statusMessage ?? t('Could not disconnect.', 'No se pudo desconectar.'), 'error')
  } finally {
    disconnecting.value = false
  }
}

const inputClass = `${UI_CONTROL_CLASS} w-full`
const field = 'flex flex-col gap-1.5 border-t border-line-row py-3.5'
</script>

<template>
  <SettingsSidePanel :title="t('Meta Conversions API', 'API de conversiones de Meta')" cy="meta-capi" @close="emit('close')">
    <p class="text-[13.5px] leading-snug text-ink-500">
      {{ t('Tells Meta which leads from its lead forms booked, came to their first visit and became patients. Only leads from Meta forms; sent every 15 minutes, with email and phone encrypted before they leave.', 'Le dice a Meta qué leads de sus formularios reservaron, vinieron a la primera visita y se hicieron pacientes. Solo leads de formularios de Meta; se envía cada 15 minutos, con el email y el teléfono cifrados antes de salir.') }}
    </p>

    <UiSkeleton v-if="loading" class="h-40 w-full rounded-card" />
    <div v-else class="flex flex-col">
      <!-- How it is doing, once there is something connected -->
      <div v-if="status?.datasetId" class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line-row py-3.5">
        <span class="flex items-center gap-[7px] text-[14px] text-ink-900" data-cy="meta-capi-status">
          <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="connected && !status?.lastError ? 'bg-ink-900' : 'bg-warning-accent'" aria-hidden="true" />
          {{ connected && !status?.lastError ? t('Connected', 'Conectado') : t('Needs attention', 'Requiere atención') }}
        </span>
        <span v-if="connected && lastSentLabel" class="text-[13px] text-ink-500" data-cy="meta-capi-last">
          {{ t(`Last sent ${lastSentLabel}: ${status?.lastCount} events.`, `Último envío ${lastSentLabel}: ${status?.lastCount} eventos.`) }}
        </span>
      </div>
      <span v-else class="sr-only" data-cy="meta-capi-status">{{ t('Not connected', 'Sin conectar') }}</span>

      <p v-if="loadError || status?.lastError" role="alert" class="border-t border-line-row py-3 text-[13px] leading-snug text-danger-text" data-cy="meta-capi-error">
        {{ loadError || t(`Meta refused the last send: ${status?.lastError}. It is retried every 15 minutes; if it persists, generate a new token.`, `Meta rechazó el último envío: ${status?.lastError}. Se reintenta cada 15 minutos; si sigue, genera un token nuevo.`) }}
      </p>

      <form class="flex flex-col" @submit.prevent="save">
        <label :class="field">
          <span class="flex items-center gap-1 text-[14.5px] text-ink-900">
            {{ t('Dataset (pixel) ID', 'ID del conjunto de datos (píxel)') }}
            <UiInfoTip :text="t('Events Manager › Data sources: the number under its name.', 'Administrador de eventos › Orígenes de datos: el número bajo su nombre.')" />
          </span>
          <input id="capi-dataset" v-model="datasetId" type="text" inputmode="numeric" name="capi-dataset" autocomplete="off" data-1p-ignore data-lpignore="true" placeholder="1234567890123456" data-test="meta-capi-dataset" :class="[inputClass, 'tabular-nums']" />
        </label>
        <label :class="[field, 'border-b']">
          <span class="flex items-center gap-1 text-[14.5px] text-ink-900">
            {{ t('Access token', 'Token de acceso') }}
            <UiInfoTip :text="t('In the dataset: Settings › Conversions API › Generate access token.', 'En el conjunto de datos: Configuración › API de conversiones › Generar token de acceso.')" />
          </span>
          <input id="capi-token" v-model="token" type="password" name="capi-token" autocomplete="new-password" data-1p-ignore data-lpignore="true" :placeholder="status?.hasToken ? '••••••••••••••••••••' : 'EAA…'" data-test="meta-capi-token" :class="inputClass" />
        </label>
        <div class="flex items-center justify-between gap-3 pt-5">
          <UiBtn v-if="status?.datasetId" variant="ghost" data-cy="meta-capi-disconnect" @click="confirmingDisconnect = true">{{ t('Disconnect', 'Desconectar') }}</UiBtn>
          <span v-else />
          <UiBtn type="submit" variant="primary" :disabled="saving || !datasetId.trim()" data-test="meta-capi-save">
            {{ saving ? t('Checking with Meta…', 'Comprobando con Meta…') : connected ? t('Save', 'Guardar') : t('Connect', 'Conectar') }}
          </UiBtn>
        </div>
      </form>
    </div>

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
  </SettingsSidePanel>
</template>
