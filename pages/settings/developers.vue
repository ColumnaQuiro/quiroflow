<script setup lang="ts">
import type { Tables } from '~/types/database.types'
import { DEV_PORTAL_ORIGIN } from '~/utils/devPortal'

// Settings › Desarrolladores › API y tokens, in «lujo y simplicidad» rows
// (canvas «Ajustes 10 · Datos, seguridad y desarrolladores», 18 Dec 2026):
//
//   Tokens                 one row each: name and prefix, what it can do in
//                          words («Citas: ver y cambiar · Pacientes: ver»),
//                          last use, expiry, and Rotar / Revocar in its ⋯.
//   Solicitudes recientes  one line per call: when, method and path, the
//                          status with a dot (red from 400), the token. A
//                          line opens to its error and request id.
//
// «Inicio rápido» moved to the documentation, linked from the header.

type ApiToken = Tables<'api_tokens'>
type RequestLog = Tables<'api_request_logs'>

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const exportsBlocked = useExportsBlocked()
const today = useClinicToday()
const { showToast } = useToast()

// Revoked tokens too, so the log can still name what made an old call; the
// list shows only the live ones.
const allTokens = ref<ApiToken[]>([])
const tokens = computed(() => allTokens.value.filter((tk) => !tk.revoked_at))
const loading = ref(true)
const logs = ref<RequestLog[]>([])
const logsLoading = ref(true)
const logsHasMore = ref(false)
const logToken = ref('')
const logErrorsOnly = ref(false)
const openLog = ref<string | null>(null)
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

// What a token can do, said the way a clinic says it: one subject per
// scope family, with its verbs joined («Citas: ver y cambiar»), in the
// order API_SCOPES lists them.
const SCOPE_WORDS = computed<Record<string, { subject: string; verb: string }>>(() => ({
  'patients:read': { subject: t('Patients', 'Pacientes'), verb: t('view', 'ver') },
  'patients:write': { subject: t('Patients', 'Pacientes'), verb: t('change', 'cambiar') },
  'appointments:read': { subject: t('Appointments', 'Citas'), verb: t('view', 'ver') },
  'appointments:write': { subject: t('Appointments', 'Citas'), verb: t('change', 'cambiar') },
  'catalog:read': { subject: t('Catalogue', 'Catálogo'), verb: t('view', 'ver') },
  'billing:read': { subject: t('Payments', 'Cobros'), verb: t('view', 'ver') },
  'billing_history:write': { subject: t('Past payments', 'Cobros anteriores'), verb: t('import', 'importar') },
  'clinical_history:write': { subject: t('Past clinical notes', 'Historia clínica anterior'), verb: t('import', 'importar') },
  'leads:write': { subject: t('Leads', 'Leads'), verb: t('create', 'crear') },
  'whatsapp:send': { subject: 'WhatsApp', verb: t('send', 'enviar') },
  'whatsapp:webhook': { subject: 'WhatsApp', verb: t('forward webhooks', 'reenviar webhooks') },
}))
function scopeWords(scopes: string[]) {
  const subjects = new Map<string, string[]>()
  for (const scope of scopes) {
    const words = SCOPE_WORDS.value[scope] ?? { subject: scope, verb: '' }
    const verbs = subjects.get(words.subject) ?? []
    if (words.verb && !verbs.includes(words.verb)) verbs.push(words.verb)
    subjects.set(words.subject, verbs)
  }
  return [...subjects.entries()].map(([subject, verbs]) => (verbs.length ? `${subject}: ${joinWords(verbs)}` : subject)).join(' · ')
}
function joinWords(words: string[]) {
  if (words.length < 2) return words.join('')
  return `${words.slice(0, -1).join(', ')} ${t('and', 'y')} ${words[words.length - 1]}`
}

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))

// «Hace 3 h», «Hace 2 días», «Nunca».
function lastUsed(iso: string | null) {
  if (!iso) return t('Never', 'Nunca')
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
  if (minutes < 1) return t('Just now', 'Ahora mismo')
  if (minutes < 60) return t(`${minutes} min ago`, `Hace ${minutes} min`)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t(`${hours} h ago`, `Hace ${hours} h`)
  const days = Math.floor(hours / 24)
  return days === 1 ? t('1 day ago', 'Hace 1 día') : t(`${days} days ago`, `Hace ${days} días`)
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

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString(locale.value, { day: 'numeric', month: 'short', year: 'numeric' })
}

// «Hoy, 12:41», «Ayer, 20:15», «14 dic, 09:02».
function when(iso: string) {
  const d = new Date(iso)
  const time = d.toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' })
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const day = Math.floor((startOfToday.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000)
  if (day <= 0) return t(`Today, ${time}`, `Hoy, ${time}`)
  if (day === 1) return t(`Yesterday, ${time}`, `Ayer, ${time}`)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return `${d.toLocaleDateString(locale.value, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`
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

const tokenOptions = computed(() => [{ value: '', label: t('All tokens', 'Todos los tokens') }, ...allTokens.value.map((tk) => ({ value: tk.id, label: `${tokenName(tk.id)} · ${tk.token_prefix}…` }))])

function tokenMenu(tk: ApiToken) {
  return [
    { label: t('Rotate', 'Rotar'), action: () => startRotate(tk), cy: 'token-rotate' },
    { label: t('Revoke', 'Revocar'), action: () => { revoking.value = tk }, danger: true, cy: 'token-revoke' },
  ]
}

function refresh() {
  load()
  loadLogs()
}

const hint = 'text-[14px] text-ink-500'
const group = 'flex items-center gap-1 text-[13px] text-ink-500'
const iconBtn = 'inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-ctl text-ink-500 hover:bg-surface-subtle hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-50 touch:h-11 touch:w-11'
const tokenGrid = 'md:grid md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)_110px_110px_34px] md:items-center md:gap-x-3'
const logGrid = 'grid grid-cols-[110px_minmax(0,1fr)_64px] items-center gap-x-3 md:grid-cols-[120px_minmax(0,1fr)_72px_minmax(0,180px)]'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('API & Tokens', 'API y tokens')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[900px] flex-1 flex-col gap-9" data-cy="developers-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-wrap items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('API & Tokens', 'API y tokens') }}</h2>
              <UiInfoTip :text="t('A token lets another program (n8n, your website, your scripts) read and write the clinic’s data without signing in. Treat it like a password. The API is off during the free trial.', 'Un token deja que otro programa (n8n, tu web, tus scripts) lea y escriba los datos de la clínica sin iniciar sesión. Trátalo como una contraseña. Durante la prueba gratuita la API está apagada.')" />
            </div>
            <a :href="DEV_PORTAL_ORIGIN" target="_blank" rel="noopener" class="inline-flex h-9 items-center gap-1.5 rounded-ctl border border-line-control bg-surface px-3.5 text-[13px] text-ink-900 hover:border-line-controlHover touch:h-11" data-cy="api-docs-link">
              {{ t('Documentation', 'Documentación') }}
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9" /></svg>
            </a>
            <UiInfoTip v-if="exportsBlocked" :text="t('The API is not available during the free trial. It turns on when you subscribe.', 'Durante la prueba gratuita no se puede usar la API. Se activa al suscribirte.')" data-cy="api-trial-tip" />
            <UiBtn variant="primary" :disabled="exportsBlocked" data-cy="token-new" @click="panelOpen = true">{{ t('New token', 'Nuevo token') }}</UiBtn>
          </header>

          <!-- Just made or rotated: shown once -->
          <section v-if="justCreatedToken" role="status" class="flex flex-col gap-2.5 border-y border-line-row py-4" data-cy="token-created">
            <p class="text-[14.5px] text-ink-900">{{ t('Copy the token now; it is not shown again.', 'Copia el token ahora; no se vuelve a mostrar.') }}</p>
            <div class="flex items-center gap-1.5">
              <code class="flex h-9 min-w-0 flex-1 items-center truncate rounded-ctl bg-surface-subtle px-3 font-mono text-[13px] text-ink-900" data-cy="token-raw">{{ justCreatedToken }}</code>
              <button type="button" :class="iconBtn" :aria-label="copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar')" :title="copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar')" data-cy="token-copy" @click="copyToken">
                <svg v-if="copied" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
                <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a1 1 0 0 1 1-1h10" /></svg>
              </button>
              <UiBtn variant="ghost" data-cy="token-created-done" @click="justCreatedToken = null">{{ t('Done', 'Hecho') }}</UiBtn>
            </div>
          </section>

          <!-- Tokens -->
          <section :aria-label="t('Tokens', 'Tokens')" data-cy="tokens">
            <div :class="[tokenGrid, 'hidden pb-2 text-[13px] text-ink-500 md:grid']">
              <span>{{ t('Name', 'Nombre') }}</span>
              <span>{{ t('Can', 'Puede') }}</span>
              <span>{{ t('Last used', 'Último uso') }}</span>
              <span>{{ t('Expires', 'Caduca') }}</span>
              <span />
            </div>
            <div class="border-b border-line-row">
              <div v-if="loading" class="flex flex-col gap-2 border-t border-line-row py-4">
                <UiSkeleton v-for="i in 2" :key="i" class="h-4 w-full max-w-md rounded-ctlSm" />
              </div>
              <p v-else-if="tokens.length === 0" class="border-t border-line-row py-5" :class="hint" data-cy="tokens-empty">{{ t('No tokens yet. Create one for each integration, so each can be revoked on its own.', 'Aún no hay tokens. Crea uno por integración, para poder revocar cada uno por separado.') }}</p>
              <template v-else>
                <div
                  v-for="tk in tokens"
                  :key="tk.id"
                  :class="[tokenGrid, 'relative flex min-h-[56px] flex-col gap-1 border-t border-line-row py-2.5 pr-10 text-[14.5px] md:pr-0']"
                  data-cy="token-row"
                >
                  <span class="flex min-w-0 flex-col">
                    <span class="truncate text-ink-900">{{ tk.name }}</span>
                    <span class="truncate text-[13px] tabular-nums text-ink-500">{{ tk.token_prefix }}…<template v-if="tk.app_name"> · {{ tk.app_name }}<template v-if="tk.app_contact"> · {{ tk.app_contact }}</template></template></span>
                  </span>
                  <span class="min-w-0 text-[14px] text-ink-700" data-cy="token-can">{{ scopeWords(tk.scopes) }}</span>
                  <span class="text-[14px]" :class="tk.last_used_at ? 'text-ink-700' : 'text-ink-500'">{{ lastUsed(tk.last_used_at) }}</span>
                  <span class="text-[14px] text-ink-700">
                    <span v-if="isExpired(tk)" class="text-danger-text">{{ t('Expired', 'Caducado') }}</span>
                    <span v-else-if="expiresSoonHours(tk)" class="text-warning-text" data-cy="token-expires-soon">{{ t(`in ${expiresSoonHours(tk)} h`, `en ${expiresSoonHours(tk)} h`) }}</span>
                    <template v-else>{{ tk.expires_at ? shortDate(tk.expires_at) : t('Never', 'Nunca') }}</template>
                  </span>
                  <span class="absolute right-0 top-2.5 md:static">
                    <UiMenu :label="t('Rotate or revoke', 'Rotar o revocar')" :items="tokenMenu(tk)" cy="token-menu" />
                  </span>
                </div>
              </template>
            </div>
          </section>

          <!-- Recent requests -->
          <section aria-labelledby="h-requests" data-cy="api-requests">
            <div class="flex items-center gap-2 pb-1">
              <h3 id="h-requests" :class="[group, 'flex-1']">
                {{ t('Recent requests', 'Solicitudes recientes') }}
                <UiInfoTip :text="t('Calls made with the clinic’s tokens, newest first. If you ask about one, give its id.', 'Las llamadas hechas con los tokens de la clínica, de la más reciente a la más antigua. Si preguntas por una, da su id.')" />
              </h3>
              <button type="button" :class="iconBtn" :disabled="exporting || logs.length === 0 || exportsBlocked" :aria-label="exporting ? t('Exporting…', 'Exportando…') : t('Export CSV', 'Exportar CSV')" :title="exporting ? t('Exporting…', 'Exportando…') : t('Export CSV', 'Exportar CSV')" data-cy="log-export" @click="exportLogs">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
              </button>
              <button type="button" :class="iconBtn" :aria-label="t('Refresh', 'Actualizar')" :title="t('Refresh', 'Actualizar')" data-cy="log-refresh" @click="refresh">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></svg>
              </button>
            </div>
            <div class="flex flex-wrap items-center gap-4 pb-2" data-cy="log-filters">
              <UiPlainSelect v-model="logToken" class="-ml-2.5" :label="t('Token', 'Token')" :options="tokenOptions" data-cy="log-token" />
              <label class="inline-flex cursor-pointer items-center gap-2 text-[13.5px] text-ink-700">
                <input v-model="logErrorsOnly" type="checkbox" class="h-4 w-4 rounded accent-ink-900" data-cy="log-errors-only">
                {{ t('Errors only', 'Solo errores') }}
              </label>
            </div>
            <div class="border-b border-line-row">
              <div v-if="logsLoading" class="flex flex-col gap-2 border-t border-line-row py-4">
                <UiSkeleton v-for="i in 4" :key="i" class="h-3.5 w-full rounded-ctlSm" />
              </div>
              <p v-else-if="logs.length === 0" class="border-t border-line-row py-5" :class="hint" data-cy="log-empty">{{ logToken || logErrorsOnly ? t('No requests match these filters.', 'Ninguna solicitud coincide con estos filtros.') : t('No API requests yet.', 'Todavía no hay solicitudes de API.') }}</p>
              <template v-else>
                <div v-for="log in logs" :key="log.id" class="border-t border-line-row" data-cy="log-row" :data-status="log.status_code">
                  <button type="button" :class="[logGrid, 'min-h-[44px] w-full py-1.5 text-left text-[14px] hover:bg-surface-subtle']" :aria-expanded="openLog === log.id" @click="openLog = openLog === log.id ? null : log.id">
                    <span class="whitespace-nowrap text-ink-500">{{ when(log.created_at) }}</span>
                    <span class="min-w-0 truncate font-mono text-[13px] text-ink-900">{{ log.method }} {{ log.path }}</span>
                    <span class="inline-flex items-center gap-[7px] tabular-nums text-ink-900">
                      <span class="h-[7px] w-[7px] rounded-full" :class="log.status_code >= 400 ? 'bg-danger-text' : 'bg-ink-900'" aria-hidden="true" />
                      {{ log.status_code }}
                    </span>
                    <span class="hidden min-w-0 truncate text-ink-500 md:block">{{ tokenName(log.token_id) }}</span>
                  </button>
                  <div v-if="openLog === log.id" class="flex flex-col gap-1 pb-3 text-[13px] text-ink-500" data-cy="log-detail">
                    <p v-if="log.error_message" class="text-danger-text">{{ log.error_message }}</p>
                    <p>
                      {{ tokenName(log.token_id) }}<template v-if="tokenPrefix(log.token_id)"> · <span class="tabular-nums">{{ tokenPrefix(log.token_id) }}…</span></template><template v-if="log.duration_ms"> · {{ log.duration_ms }} ms</template>
                    </p>
                    <p class="font-mono text-[12px]">{{ t('Request id', 'Id de la solicitud') }} <span data-cy="log-request-id">{{ log.request_id }}</span></p>
                  </div>
                </div>
              </template>
            </div>
            <div v-if="logsHasMore && !logsLoading" class="pt-3">
              <UiBtn variant="ghost" class="-ml-2.5" data-cy="log-more" @click="loadLogs(true)">{{ t('Show older requests', 'Ver solicitudes anteriores') }}</UiBtn>
            </div>
          </section>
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
