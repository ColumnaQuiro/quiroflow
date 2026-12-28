<script setup lang="ts">
import { formatGoogleAdsCustomerId, type GoogleAdsProblem } from '~/utils/googleAds'

// The clinic's Google Ads account, read in so Growth can put what it cost and
// what Google counted beside the leads those ads brought. Google's twin of
// MetaAdsPanel: connect, choose the ad account, read now, disconnect.
//
// Google sends the browser away and back, so this panel is reopened by the
// address it returns to (?open=googleAds&google=…).

interface Status {
  configured: boolean
  authorised: boolean
  customerId: string | null
  name: string | null
  currency: string | null
  clinicCurrency: string
  problem: GoogleAdsProblem | null
}
interface Choice {
  customerId: string
  name: string | null
  currency: string | null
}

const props = defineProps<{ outcome?: string }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const t = useT()
const { showToast } = useToast()

const status = ref<Status | null>(null)
const loading = ref(true)
const choices = ref<Choice[] | null>(null)
const problem = ref('')
const busy = ref<'connect' | 'choose' | 'sync' | 'disconnect' | null>(null)
const confirmingDisconnect = ref(false)

const connected = computed(() => Boolean(status.value?.authorised && status.value.customerId))
const wrongCurrency = computed(() => Boolean(connected.value && status.value?.currency && status.value.currency !== status.value.clinicCurrency))
const needsAttention = computed(() => Boolean(status.value?.problem || wrongCurrency.value))

function words(kind: GoogleAdsProblem | undefined): string {
  if (kind === 'reconnect') return t('Google no longer accepts this connection. Connect it again.', 'Google ya no acepta esta conexión. Vuelve a conectarla.')
  if (kind === 'not_approved') return t('Google has not yet approved QuiroFlow to read ad accounts. There is nothing for you to do; try again later.', 'Google aún no ha autorizado a QuiroFlow a leer cuentas de anuncios. No tienes que hacer nada; inténtalo más adelante.')
  if (kind === 'no_access') return t('This Google user cannot read that ad account. Connect with the one you use to open Google Ads.', 'Este usuario de Google no puede leer esa cuenta de anuncios. Conecta con el que usas para entrar en Google Ads.')
  if (kind === 'quota') return t('Google is refusing more reads for today. Try again tomorrow.', 'Google no admite más lecturas por hoy. Inténtalo mañana.')
  return t('Google Ads could not be read. Try again in a few minutes.', 'No se ha podido leer Google Ads. Inténtalo dentro de unos minutos.')
}
const failure = (err: any) => words(err?.data?.data?.problem)

async function load() {
  try {
    status.value = await useStaffFetch<Status>('/api/google-ads', { query: { live: '1' } })
    if (status.value.authorised && !status.value.customerId) await loadChoices()
  } catch {
    problem.value = t('Could not load the connection.', 'No se pudo cargar la conexión.')
  } finally {
    loading.value = false
  }
}

async function loadChoices() {
  try {
    choices.value = (await useStaffFetch<{ accounts: Choice[] }>('/api/google-ads/accounts')).accounts
  } catch (err) {
    problem.value = failure(err)
  }
}

onMounted(() => {
  if (props.outcome === 'declined') problem.value = t('Google was not connected: the permission was not given.', 'No se ha conectado Google: no se dio el permiso.')
  else if (props.outcome === 'expired') problem.value = t('That took too long, or was started in another browser. Connect again.', 'Ha tardado demasiado o se empezó en otro navegador. Vuelve a conectar.')
  else if (props.outcome === 'failed') problem.value = t('Google did not finish the connection. Connect again and leave the Google Ads permission ticked.', 'Google no ha completado la conexión. Vuelve a conectar y deja marcado el permiso de Google Ads.')
  load()
})

async function connect() {
  busy.value = 'connect'
  problem.value = ''
  try {
    const { url } = await useStaffFetch<{ url: string }>('/api/google-ads/connect')
    window.location.href = url
  } catch {
    problem.value = t('Could not start connecting Google. Try again.', 'No se ha podido empezar a conectar Google. Inténtalo de nuevo.')
    busy.value = null
  }
}

async function choose(customerId: string) {
  busy.value = 'choose'
  problem.value = ''
  try {
    await useStaffFetch('/api/google-ads/account', { method: 'POST', body: { customerId } })
    choices.value = null
    await load()
    emit('changed')
    showToast(t('Google Ads connected.', 'Google Ads conectado.'), 'success')
  } catch (err) {
    problem.value = failure(err)
  } finally {
    busy.value = null
  }
}

async function syncNow() {
  busy.value = 'sync'
  problem.value = ''
  try {
    const r = await useStaffFetch<{ imported: boolean; amountCents?: number; conversions?: number }>('/api/growth/sync-google-ads', { method: 'POST' })
    const spent = formatMoney(r.amountCents ?? 0)
    showToast(
      r.imported
        ? t(`This month so far: ${spent}, ${r.conversions ?? 0} conversions. It is on the Growth dashboard.`, `Este mes hasta ahora: ${spent}, ${r.conversions ?? 0} conversiones. Ya está en el panel de Crecimiento.`)
        : t('No spend on that ad account this month yet.', 'Esa cuenta publicitaria aún no tiene gasto este mes.'),
      'success',
    )
  } catch (err) {
    problem.value = failure(err)
  } finally {
    busy.value = null
  }
}

async function disconnect() {
  busy.value = 'disconnect'
  try {
    await useStaffFetch('/api/google-ads', { method: 'DELETE' })
    confirmingDisconnect.value = false
    choices.value = null
    problem.value = ''
    await load()
    emit('changed')
    showToast(t('Google Ads disconnected.', 'Google Ads desconectado.'), 'success')
  } catch {
    showToast(t('Could not disconnect.', 'No se pudo desconectar.'), 'error')
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <SettingsSidePanel title="Google Ads" cy="google-ads" @close="emit('close')">
    <p class="text-[13.5px] leading-snug text-ink-500">
      {{ t('Growth reads what your Google ads cost each month and the conversions Google counts, so cost per lead and per new patient fill themselves in. QuiroFlow only reads: it never changes your campaigns.', 'Crecimiento lee lo que cuestan tus anuncios de Google cada mes y las conversiones que cuenta Google, para que el coste por lead y por paciente nuevo se rellenen solos. QuiroFlow solo lee: nunca cambia tus campañas.') }}
    </p>

    <UiSkeleton v-if="loading" class="h-32 w-full rounded-card" />
    <div v-else class="flex flex-col">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-row py-3.5">
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span v-if="connected" class="text-[14.5px] text-ink-900" data-cy="google-ads-account">
            {{ status?.name ?? formatGoogleAdsCustomerId(status!.customerId!) }}<span v-if="status?.currency" class="ml-1 text-ink-500">· {{ status.currency }}</span>
          </span>
          <span class="flex items-center gap-[7px] text-[13.5px]" :class="connected ? 'text-ink-500' : 'text-ink-900'" data-cy="google-ads-status">
            <span class="h-[7px] w-[7px] shrink-0 rounded-full" :class="!connected ? 'bg-toggle-off' : needsAttention ? 'bg-warning-accent' : 'bg-ink-900'" aria-hidden="true" />
            {{ !connected ? t('Not connected', 'Sin conectar') : needsAttention ? t('Needs attention', 'Requiere atención') : t('Connected', 'Conectado') }}
          </span>
        </div>
        <UiBtn v-if="connected && !needsAttention" :disabled="busy !== null" data-cy="google-ads-sync" @click="syncNow">{{ busy === 'sync' ? t('Reading…', 'Leyendo…') : t('Read now', 'Leer ahora') }}</UiBtn>
      </div>

      <div v-if="choices" role="group" aria-labelledby="h-gads-choose" class="flex flex-col gap-2 border-t border-line-row py-3.5" data-cy="google-ads-choices">
        <template v-if="choices.length">
          <strong id="h-gads-choose" class="text-[14.5px] font-medium text-ink-900">{{ t('One more step: which ad account is this clinic’s?', 'Un paso más: ¿cuál es la cuenta publicitaria de esta clínica?') }}</strong>
          <p class="text-[13px] leading-snug text-ink-500">{{ t('Nothing is read until you choose.', 'No se lee nada hasta que elijas.') }}</p>
          <div class="flex flex-wrap gap-2">
            <UiBtn v-for="c in choices" :key="c.customerId" :disabled="busy !== null" :data-customer-id="c.customerId" @click="choose(c.customerId)">
              {{ c.name ?? t('Unnamed account', 'Cuenta sin nombre') }}<span class="ml-1 text-ink-500">· {{ formatGoogleAdsCustomerId(c.customerId) }}</span>
            </UiBtn>
          </div>
        </template>
        <p v-else id="h-gads-choose" class="text-[13px] leading-snug text-warning-text">{{ t('This Google user has no ad account. Connect with the one you use to open Google Ads.', 'Este usuario de Google no tiene ninguna cuenta de anuncios. Conecta con el que usas para entrar en Google Ads.') }}</p>
      </div>

      <p v-if="wrongCurrency" class="border-t border-line-row py-3 text-[13px] leading-snug text-warning-text" data-cy="google-ads-currency">
        {{ t(`This ad account bills in ${status?.currency} and your clinic works in ${status?.clinicCurrency}, so its spend has to be entered by hand on the Growth dashboard.`, `Esta cuenta publicitaria factura en ${status?.currency} y tu clínica trabaja en ${status?.clinicCurrency}, así que su gasto hay que introducirlo a mano en el panel de Crecimiento.`) }}
      </p>
      <p v-if="problem || status?.problem" role="alert" class="border-t border-line-row py-3 text-[13px] leading-snug text-danger-text" data-cy="google-ads-error">
        {{ problem || words(status?.problem ?? undefined) }}
      </p>

      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-line-row pt-5">
        <UiBtn v-if="status?.authorised" variant="ghost" data-cy="google-ads-disconnect" @click="confirmingDisconnect = true">{{ t('Disconnect', 'Desconectar') }}</UiBtn>
        <span v-else />
        <UiBtn v-if="status?.configured" :variant="status.authorised ? 'secondary' : 'primary'" :disabled="busy !== null" data-cy="google-ads-connect" @click="connect">
          {{ busy === 'connect' ? t('Connecting…', 'Conectando…') : status.authorised ? t('Reconnect', 'Volver a conectar') : t('Connect', 'Conectar') }}
        </UiBtn>
      </div>
    </div>

    <UiConfirmDialog
      v-if="confirmingDisconnect"
      tone="danger"
      :title="t('Disconnect Google Ads?', '¿Desconectar Google Ads?')"
      :confirm-label="busy === 'disconnect' ? t('Disconnecting…', 'Desconectando…') : t('Disconnect', 'Desconectar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="busy === 'disconnect'"
      @confirm="disconnect"
      @cancel="confirmingDisconnect = false"
    >
      <p class="text-[13.5px] leading-snug text-ink-700">
        {{ t('Spend will stop being read in. What was already read stays on the Growth dashboard, and you can still type a month’s spend by hand.', 'El gasto dejará de leerse. Lo ya leído se queda en el panel de Crecimiento, y puedes seguir escribiendo el gasto de un mes a mano.') }}
      </p>
    </UiConfirmDialog>
  </SettingsSidePanel>
</template>
