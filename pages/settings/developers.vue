<script setup lang="ts">
import type { Tables } from '~/types/database.types'
import { API_BASE_URL } from '~/utils/apiContract'
import { DEV_PORTAL_ORIGIN } from '~/utils/devPortal'

type ApiToken = Tables<'api_tokens'>
type RequestLog = Tables<'api_request_logs'>

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const exportsBlocked = useExportsBlocked()
const today = useClinicToday()
const { showToast } = useToast()

// Revoked tokens too, so the log can still name what made an old call; the
// table lists only the live ones.
const allTokens = ref<ApiToken[]>([])
const tokens = computed(() => allTokens.value.filter((tk) => !tk.revoked_at))
const loading = ref(true)
const logs = ref<RequestLog[]>([])
const logsLoading = ref(true)
const logsHasMore = ref(false)
const logToken = ref('')
const logErrorsOnly = ref(false)
const LOG_PAGE = 50

const panelOpen = ref(false)
const justCreatedToken = ref<string | null>(null)

async function load() {
  const { data } = await supabase.from('api_tokens').select('*').order('created_at', { ascending: false })
  allTokens.value = data ?? []
  loading.value = false
}

// `more` appends the next page to what is shown; anything else starts again
// from the newest call with the current filters.
async function loadLogs(more = false) {
  if (!more) logsLoading.value = true
  const from = more ? logs.value.length : 0
  let query = supabase.from('api_request_logs').select('*').order('created_at', { ascending: false }).range(from, from + LOG_PAGE - 1)
  if (logToken.value) query = query.eq('token_id', logToken.value)
  if (logErrorsOnly.value) query = query.gte('status_code', 400)
  const { data } = await query
  logs.value = more ? [...logs.value, ...(data ?? [])] : (data ?? [])
  logsHasMore.value = (data?.length ?? 0) === LOG_PAGE
  logsLoading.value = false
}
watch([logToken, logErrorsOnly], () => loadLogs())

// Every request the current filters match, not just the page on screen: the
// log keeps 90 days (prune_api_request_logs), read 1,000 rows at a time.
// Bodies are never stored, so none are exported.
const exporting = ref(false)
const EXPORT_PAGE = 1000
const EXPORT_MAX = 100_000
async function exportLogs() {
  exporting.value = true
  try {
    const rows: RequestLog[] = []
    while (rows.length < EXPORT_MAX) {
      let query = supabase
        .from('api_request_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(rows.length, rows.length + EXPORT_PAGE - 1)
      if (logToken.value) query = query.eq('token_id', logToken.value)
      if (logErrorsOnly.value) query = query.gte('status_code', 400)
      const { data, error } = await query
      if (error) throw error
      rows.push(...(data ?? []))
      if ((data?.length ?? 0) < EXPORT_PAGE) break
    }
    // Column names are the API's own field names, in English whatever the
    // interface language: this file goes to a developer.
    const header = ['created_at', 'method', 'path', 'status_code', 'duration_ms', 'token_name', 'token_prefix', 'request_id', 'error_message']
    const body = rows.map((r) => [
      new Date(r.created_at).toISOString(),
      r.method,
      r.path,
      r.status_code,
      r.duration_ms,
      tokenName(r.token_id),
      tokenPrefix(r.token_id),
      r.request_id,
      r.error_message,
    ])
    const { sheetCsv, saveSheetFile } = await import('~/utils/spreadsheetFile')
    saveSheetFile(sheetCsv([header, ...body]), `api-requests-${today.value}.csv`)
  } catch {
    showToast(t('Could not export the requests. Try again.', 'No se han podido exportar las solicitudes. Inténtalo de nuevo.'), 'error')
  } finally {
    exporting.value = false
  }
}

onMounted(() => {
  load()
  loadLogs()
})

async function onCreated(raw: string) {
  panelOpen.value = false
  justCreatedToken.value = raw
  copied.value = false
  await load()
}

// Asked in an in-app dialog rather than confirm().
const revoking = ref<ApiToken | null>(null)
async function confirmRevoke() {
  const token = revoking.value
  if (!token) return
  const { error } = await supabase.from('api_tokens').update({ revoked_at: new Date().toISOString() }).eq('id', token.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  revoking.value = null
  await load()
}

// Rotating: a new token with the same name, scopes and app, shown once like
// any new token, while the old one keeps working for a grace period so the
// integration can be switched over without a gap. Two writes from here, as
// creating and revoking already are; the new token is made first, so a
// failure leaves the old one exactly as it was.
const rotating = ref<ApiToken | null>(null)
const graceHours = ref(24)
const GRACE_OPTIONS = computed(() => [
  { hours: 0, label: t('Stop the old one now', 'Desactivar el antiguo ya') },
  { hours: 1, label: t('Keep the old one for 1 hour', 'Mantener el antiguo 1 hora') },
  { hours: 24, label: t('Keep the old one for 24 hours', 'Mantener el antiguo 24 horas') },
  { hours: 24 * 7, label: t('Keep the old one for 7 days', 'Mantener el antiguo 7 días') },
])
const rotatingBusy = ref(false)

function startRotate(token: ApiToken) {
  graceHours.value = 24
  rotating.value = token
}

async function confirmRotate() {
  const old = rotating.value
  if (!old || rotatingBusy.value) return
  rotatingBusy.value = true
  const { raw, hash, prefix } = await newApiTokenSecret()
  // The same lifetime the old token was given, counted from now.
  const lifetimeMs = old.expires_at ? new Date(old.expires_at).getTime() - new Date(old.created_at).getTime() : null
  const now = Date.now()
  const { error: insertError } = await supabase.from('api_tokens').insert({
    account_id: old.account_id,
    name: old.name,
    token_hash: hash,
    token_prefix: prefix,
    scopes: old.scopes,
    app_name: old.app_name,
    app_contact: old.app_contact,
    expires_at: lifetimeMs ? new Date(now + lifetimeMs).toISOString() : null,
    created_by: store.teamMember?.id ?? null,
  })
  if (insertError) {
    rotatingBusy.value = false
    showToast(insertError.message, 'error')
    return
  }

  const graceEnd = now + graceHours.value * 3600000
  const oldEnd = old.expires_at ? new Date(old.expires_at).getTime() : Infinity
  const update = graceHours.value === 0
    ? { revoked_at: new Date(now).toISOString() }
    : { expires_at: new Date(Math.min(graceEnd, oldEnd)).toISOString() }
  const { error: updateError } = await supabase.from('api_tokens').update(update).eq('id', old.id)
  rotatingBusy.value = false
  rotating.value = null
  if (updateError) {
    showToast(t('The new token was made, but the old one could not be changed and still works. Revoke it by hand.', 'Se ha creado el token nuevo, pero no se ha podido cambiar el antiguo y sigue funcionando. Revócalo a mano.'), 'error')
  }
  justCreatedToken.value = raw
  copied.value = false
  await load()
}

const copied = ref(false)
async function copyToken() {
  if (!justCreatedToken.value) return
  await navigator.clipboard.writeText(justCreatedToken.value)
  copied.value = true
}

function relativeTime(iso: string | null) {
  if (!iso) return t('Never', 'Nunca')
  const diffDays = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)
  if (diffDays === 0) return t('Today', 'Hoy')
  if (diffDays === 1) return t('Yesterday', 'Ayer')
  return t(`${diffDays} days ago`, `hace ${diffDays} días`)
}

function isExpired(token: ApiToken) {
  return !!token.expires_at && new Date(token.expires_at) <= new Date()
}

// Within two days the hours matter more than the date: a rotated token's
// grace period ends "in 5 h", not "12/12/2026".
function expiresSoonHours(token: ApiToken) {
  if (!token.expires_at) return null
  const hours = (new Date(token.expires_at).getTime() - Date.now()) / 3600000
  return hours > 0 && hours <= 48 ? Math.max(1, Math.round(hours)) : null
}

// A rotated token keeps its name, so the prefix is what tells the old and
// the new apart in the log.
function tokenPrefix(id: string | null) {
  return allTokens.value.find((tk) => tk.id === id)?.token_prefix ?? null
}

function tokenName(id: string | null) {
  const token = allTokens.value.find((tk) => tk.id === id)
  if (!token) return t('deleted token', 'token eliminado')
  return token.revoked_at ? t(`${token.name} (revoked)`, `${token.name} (revocado)`) : token.name
}

function statusTone(status: number) {
  if (status < 300) return 'success'
  if (status < 500) return 'warning'
  return 'danger'
}

const curlExample = `curl "${API_BASE_URL}/appointments?starts_at=gte:2026-03-01T00:00:00Z" \\
  -H "Authorization: Bearer qf_live_..."`
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('API & Tokens', 'API y tokens')">
      <a :href="DEV_PORTAL_ORIGIN" target="_blank" rel="noopener" class="inline-flex h-9 items-center rounded-ctl border border-line-control bg-surface px-3.5 text-[13px] font-normal text-ink-500 hover:border-line-controlHover touch:h-11">
        {{ t('API docs', 'Documentación') }} ↗
      </a>
      <UiInfoTip v-if="exportsBlocked" :text="t('The API is not available during the free trial. It turns on when you subscribe.', 'Durante la prueba gratuita no se puede usar la API. Se activa al suscribirte.')" data-cy="api-trial-tip" />
      <UiBtn variant="primary" :disabled="exportsBlocked" data-cy="token-new" @click="panelOpen = true">{{ t('New token', 'Nuevo token') }}</UiBtn>
    </UiPageHeader>
    <div class="flex-1 overflow-y-auto">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[980px] flex-1 flex-col gap-4" data-cy="developers-settings" :data-ready="loading ? undefined : 'true'">
          <p class="text-[13.5px] text-ink-muted">
            {{ t("Tokens let other software (n8n, a booking widget, an AI receptionist, your own scripts) read and write this clinic's data without a QuiroFlow login. Treat one like a password.", 'Los tokens permiten que otro software (n8n, un widget de reservas, un recepcionista con IA, tus propios scripts) lea y escriba los datos de esta clínica sin iniciar sesión en QuiroFlow. Trátalo como una contraseña.') }}
          </p>

          <!-- Just created: shown once -->
          <section v-if="justCreatedToken" role="status" class="flex flex-col gap-2.5 rounded-card border border-success-border bg-success-bg px-[18px] py-4" data-cy="token-created">
            <strong class="text-[14.5px] text-ink-900">{{ t('Copy the token now; it is not shown again.', 'Copia el token ahora; no se vuelve a mostrar.') }}</strong>
            <div class="flex flex-col gap-2 sm:flex-row">
              <code class="flex h-9 min-w-0 flex-1 items-center truncate rounded-ctl border border-success-border bg-surface px-3 font-mono text-[13px] text-ink-900" data-cy="token-raw">{{ justCreatedToken }}</code>
              <UiBtn variant="primary" data-cy="token-copy" @click="copyToken">{{ copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar') }}</UiBtn>
              <UiBtn @click="justCreatedToken = null">{{ t('Done', 'Hecho') }}</UiBtn>
            </div>
          </section>

          <section aria-labelledby="h-tokens" class="overflow-hidden rounded-card border border-line bg-surface">
            <h2 id="h-tokens" class="px-[18px] pb-2.5 pt-4 text-[16px] font-semibold text-ink-900">{{ t('Tokens', 'Tokens') }}<span v-if="!loading"> · {{ tokens.length }}</span></h2>
            <div v-if="loading" class="flex flex-col gap-2 border-t border-line-row p-[18px]">
              <UiSkeleton v-for="i in 2" :key="i" class="h-4 w-full max-w-md rounded-ctlSm" />
            </div>
            <p v-else-if="tokens.length === 0" class="border-t border-line-row px-[18px] py-8 text-center text-[13.5px] text-ink-muted">{{ t('No tokens yet. Create one for each integration, so each can be revoked on its own.', 'Aún no hay tokens. Crea uno por integración, para poder revocar cada uno por separado.') }}</p>
            <div v-else class="overflow-x-auto">
              <table class="w-full min-w-[640px] border-collapse">
                <thead>
                  <tr class="border-y border-line text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">
                    <th class="py-2 pl-[18px] pr-3.5 font-normal">{{ t('Name', 'Nombre') }}</th>
                    <th class="px-3.5 py-2 font-normal">{{ t('Can', 'Puede') }}</th>
                    <th class="px-3.5 py-2 font-normal">{{ t('Last used', 'Último uso') }}</th>
                    <th class="px-3.5 py-2 font-normal">{{ t('Expires', 'Caduca') }}</th>
                    <th class="py-2 pr-[18px]"><span class="sr-only">{{ t('Actions', 'Acciones') }}</span></th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="tk in tokens" :key="tk.id" class="border-b border-line-row align-middle last:border-b-0" data-cy="token-row">
                    <td class="py-2.5 pl-[18px] pr-3.5">
                      <div class="flex flex-col gap-0.5">
                        <strong class="text-[14px] font-semibold text-ink-900">{{ tk.name }}</strong>
                        <span class="tabular-nums text-[12px] text-ink-muted">{{ tk.token_prefix }}…</span>
                        <span v-if="tk.app_name" class="text-[12px] text-ink-muted">{{ tk.app_name }}<template v-if="tk.app_contact"> · {{ tk.app_contact }}</template></span>
                      </div>
                    </td>
                    <td class="px-3.5 py-2.5">
                      <div class="flex max-w-[300px] flex-wrap gap-1">
                        <UiPill v-for="s in tk.scopes" :key="s" tone="brand">{{ s }}</UiPill>
                      </div>
                    </td>
                    <td class="whitespace-nowrap px-3.5 py-2.5 text-[13px]" :class="tk.last_used_at ? 'text-ink-700' : 'text-warning-text'">{{ relativeTime(tk.last_used_at) }}</td>
                    <td class="whitespace-nowrap px-3.5 py-2.5 text-[13px] text-ink-muted">
                      <UiPill v-if="isExpired(tk)" tone="danger">{{ t('Expired', 'Caducado') }}</UiPill>
                      <span v-else-if="expiresSoonHours(tk)" class="text-warning-text" data-cy="token-expires-soon">{{ t(`in ${expiresSoonHours(tk)} h`, `en ${expiresSoonHours(tk)} h`) }}</span>
                      <template v-else>{{ tk.expires_at ? new Date(tk.expires_at).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES'))) : t('Never', 'Nunca') }}</template>
                    </td>
                    <td class="whitespace-nowrap py-2.5 pr-[18px] text-right">
                      <div class="inline-flex gap-1.5">
                        <UiBtn size="sm" data-cy="token-rotate" @click="startRotate(tk)">{{ t('Rotate', 'Rotar') }}</UiBtn>
                        <UiBtn size="sm" class="!border-danger-border !text-danger-text" data-cy="token-revoke" @click="revoking = tk">{{ t('Revoke', 'Revocar') }}</UiBtn>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="h-activity" class="overflow-hidden rounded-card border border-line bg-surface">
            <div class="flex items-start gap-4 px-[18px] pb-2.5 pt-4">
              <div class="flex-1">
                <h2 id="h-activity" class="text-[16px] font-semibold text-ink-900">{{ t('Recent requests', 'Solicitudes recientes') }}</h2>
                <p class="mt-1 text-[13px] text-ink-muted">{{ t("Calls made with this clinic's tokens, newest first. Quote the request id when asking about one.", 'Llamadas hechas con los tokens de esta clínica, de la más reciente a la más antigua. Indica el id de la solicitud al preguntar por una.') }}</p>
              </div>
              <div class="flex gap-2">
                <UiBtn size="sm" :disabled="exporting || logs.length === 0 || exportsBlocked" data-cy="log-export" @click="exportLogs">{{ exporting ? t('Exporting…', 'Exportando…') : t('Export CSV', 'Exportar CSV') }}</UiBtn>
                <UiBtn size="sm" @click="load(); loadLogs()">{{ t('Refresh', 'Actualizar') }}</UiBtn>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-3 px-[18px] pb-3" data-cy="log-filters">
              <select v-model="logToken" :aria-label="t('Token', 'Token')" class="h-8 rounded-ctl border border-line-control bg-surface px-2 text-[13px] text-ink-700" data-cy="log-token">
                <option value="">{{ t('All tokens', 'Todos los tokens') }}</option>
                <option v-for="tk in allTokens" :key="tk.id" :value="tk.id">{{ tokenName(tk.id) }} · {{ tk.token_prefix }}…</option>
              </select>
              <label class="inline-flex items-center gap-2 text-[13px] text-ink-700">
                <input v-model="logErrorsOnly" type="checkbox" class="h-4 w-4 accent-ink-900" data-cy="log-errors-only">
                {{ t('Errors only', 'Solo errores') }}
              </label>
            </div>
            <div v-if="logsLoading" class="flex flex-col gap-2 border-t border-line-row p-[18px]">
              <UiSkeleton v-for="i in 4" :key="i" class="h-3.5 w-full rounded-ctlSm" />
            </div>
            <p v-else-if="logs.length === 0" class="border-t border-line-row px-[18px] py-8 text-center text-[13.5px] text-ink-muted">{{ logToken || logErrorsOnly ? t('No requests match these filters.', 'Ninguna solicitud coincide con estos filtros.') : t('No API requests yet.', 'Todavía no hay solicitudes de API.') }}</p>
            <div v-else class="overflow-x-auto">
              <table class="w-full min-w-[640px] border-collapse">
                <thead>
                  <tr class="border-y border-line text-left text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">
                    <th class="py-2 pl-[18px] pr-3.5 font-normal">{{ t('When', 'Cuándo') }}</th>
                    <th class="px-3.5 py-2 font-normal">{{ t('Request', 'Solicitud') }}</th>
                    <th class="px-3.5 py-2 font-normal">{{ t('Result', 'Resultado') }}</th>
                    <th class="py-2 pl-3.5 pr-[18px] font-normal">{{ t('Token', 'Token') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="log in logs" :key="log.id" class="border-b border-line-row align-top last:border-b-0">
                    <td class="whitespace-nowrap py-2.5 pl-[18px] pr-3.5 text-[13px] text-ink-muted">{{ new Date(log.created_at).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { dateStyle: 'short', timeStyle: 'short' }) }}</td>
                    <td class="px-3.5 py-2.5">
                      <p class="break-all font-mono text-[12.5px] text-ink-900"><strong class="font-semibold">{{ log.method }}</strong> {{ log.path }}</p>
                      <p v-if="log.error_message" class="mt-0.5 text-[12px] leading-snug text-danger-text">{{ log.error_message }}</p>
                      <p class="mt-0.5 font-mono text-[11.5px] text-ink-faint" data-cy="log-request-id">{{ log.request_id }}</p>
                    </td>
                    <td class="whitespace-nowrap px-3.5 py-2.5">
                      <UiPill :tone="statusTone(log.status_code)">{{ log.status_code }}</UiPill>
                      <span v-if="log.duration_ms" class="ml-1.5 text-[12px] text-ink-faint">{{ log.duration_ms }} ms</span>
                    </td>
                    <td class="py-2.5 pl-3.5 pr-[18px] text-[13px] text-ink-700">{{ tokenName(log.token_id) }}<span v-if="tokenPrefix(log.token_id)" class="block text-[11.5px] tabular-nums text-ink-muted">{{ tokenPrefix(log.token_id) }}…</span></td>
                  </tr>
                </tbody>
              </table>
              <div v-if="logsHasMore" class="border-t border-line-row px-[18px] py-3 text-center">
                <UiBtn size="sm" data-cy="log-more" @click="loadLogs(true)">{{ t('Show older requests', 'Ver solicitudes anteriores') }}</UiBtn>
              </div>
            </div>
          </section>

          <details class="overflow-hidden rounded-card border border-line bg-surface" :open="!loading && tokens.length === 0">
            <summary class="cursor-pointer px-[18px] py-3.5 text-[14px] font-semibold text-ink-700 hover:bg-surface-subtle">{{ t('Quick start', 'Inicio rápido') }}</summary>
            <div class="flex flex-col gap-2.5 px-[18px] pb-4 text-[13px] leading-snug text-ink-700">
              <p>{{ t('Send the token as a bearer header. The base URL is the same for every clinic; the token decides which one you act for.', 'Envía el token en la cabecera Authorization. La URL base es la misma para todas las clínicas; el token decide en nombre de cuál actúas.') }}</p>
              <pre class="overflow-x-auto rounded-ctl bg-[rgb(21,23,30)] p-3 text-[12px] text-[rgb(236,238,243)]"><code>{{ curlExample }}</code></pre>
            </div>
          </details>
        </div>
      </div>
    </div>

    <SettingsNewTokenPanel v-if="panelOpen && !exportsBlocked" @created="onCreated" @close="panelOpen = false" />

    <UiConfirmDialog
      v-if="rotating"
      :title="t(`Rotate “${rotating.name}”?`, `¿Rotar «${rotating.name}»?`)"
      :confirm-label="t('Make the new token', 'Crear el token nuevo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmRotate"
      @cancel="rotating = null"
    >
      <div class="flex flex-col gap-3 text-[14px] leading-snug text-ink-700" data-cy="token-rotate-dialog">
        <p>{{ t('A new token is made with the same name and permissions, and shown once. Put it in the integration, then let the old one go.', 'Se crea un token nuevo con el mismo nombre y permisos, y se muestra una sola vez. Ponlo en la integración y después deja que el antiguo caduque.') }}</p>
        <fieldset class="flex flex-col gap-1.5">
          <legend class="mb-1 text-[13px] text-ink-muted">{{ t('The old token', 'El token antiguo') }}</legend>
          <label v-for="option in GRACE_OPTIONS" :key="option.hours" class="inline-flex items-center gap-2 text-[13.5px]">
            <input v-model="graceHours" type="radio" :value="option.hours" class="accent-ink-900" :data-cy="`token-grace-${option.hours}`">
            {{ option.label }}
          </label>
        </fieldset>
      </div>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="revoking"
      tone="danger"
      :title="t(`Revoke “${revoking.name}”?`, `¿Revocar «${revoking.name}»?`)"
      :confirm-label="t('Revoke token', 'Revocar token')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmRevoke"
      @cancel="revoking = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('Anything using it stops working at once, and it cannot be turned back on. A new token would have to be set up in its place.', 'Todo lo que lo use deja de funcionar al momento, y no se puede reactivar. Habría que configurar un token nuevo en su lugar.') }}</p>
    </UiConfirmDialog>
  </div>
</template>
