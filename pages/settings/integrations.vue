<script setup lang="ts">
// Every outside service a clinic can connect, on one page: the ones it has
// connected, each with how it is actually doing, and below them the ones it
// could connect.
//
// The connection is made here and configured where it always was: the
// WhatsApp templates stay in Settings › WhatsApp, the payment methods in
// Payments. Each card's Settings link goes to that page. Stripe and GoCardless
// are also MANAGED here, from the ⋯ on their cards (test, own keys,
// disconnect): Payments only says whether each is connected (canvas 2).
//
// Integrations are optional, so an unconnected one is never a warning: it sits
// in Available with a Connect button and says nothing about being missing.
// What this page DOES raise is a connected one that has stopped working -- a
// token Meta no longer accepts, a GoCardless account that cannot collect --
// because those fail silently everywhere else: a WhatsApp number that cannot
// send looks exactly like a quiet day.
//
// Connecting: Stripe and GoCardless are a redirect and start from here. The
// four on Meta each ask something before or after Meta's dialog (which
// WhatsApp number, which Instagram account, which ad account, which Pages),
// so Connect opens their own card, where that is asked.
//
// Each status comes from the endpoint the integration's own page reads, under
// that page's permission, so nobody sees here what they could not see there.
//
// Google Business Profile is the one connection that does not live in
// Settings: it is made in Growth › Reputation, where its reviews are read and
// answered, so that is its Settings link. Connect starts Google's consent
// screen from here; Google sends the browser back to Reputation, which asks
// which listing is the clinic's.

import type { IntegrationBrand } from '~/components/settings/IntegrationLogo.vue'

type Tone = 'success' | 'warning' | 'neutral'

interface Fix {
  label: string
  to: string
  /** A plain link (a redirect endpoint or another site), not a page in the app. */
  external?: boolean
  /** Run instead of following `to`: a connection that has to ask the server for where to go first. */
  action?: () => Promise<void>
}

interface Status {
  connected: boolean
  /** Which account it is connected to, as the clinic would recognise it. */
  account?: string | null
  /** Replaces "Connected" when the connection is there but not finished. */
  pill?: { tone: Tone; label: string }
  /** Something that has stopped working, and how to put it right. */
  attention?: string | null
  fix?: Fix | null
  /** Overrides Integration.offered when only the status can tell (GoCardless says whether this deployment has it). */
  offered?: boolean
  /** Connected, and its live check has not answered yet: the card holds a placeholder where the details go. */
  checking?: boolean
  /** Stripe on the clinic's own API keys rather than Connect: nothing to test or disconnect. */
  viaKeys?: boolean
}

interface Integration {
  key: string
  name: string
  description: string
  brand: IntegrationBrand
  perm: 'billing_config' | 'communication_config'
  /** Where it is configured: the "Settings" link on its card. */
  settingsTo: string
  connect: Fix
  /** Whether this deployment can connect it at all. One that is already connected is shown regardless. */
  offered: boolean
  /** Whether it is connected, from what is stored: what the page waits for. */
  load: (reads: SharedReads) => Promise<Status>
  /**
   * A live check with the integration's own service, for one whose details
   * (the account's name, whether the token still works) only that service
   * knows. Started with `load` but not waited for: Meta's Graph API takes up
   * to a second, and the page used to show nothing until it answered.
   */
  live?: () => Promise<Status>
}

/** Read once per load and shared by every card that needs them. */
interface SharedReads {
  account: () => Promise<AccountColumns | null>
  tokens: () => Promise<{ whatsapp: boolean; instagram: boolean; metaAds: boolean }>
}

interface AccountColumns {
  whatsapp_phone_number_id: string | null
  whatsapp_business_account_id: string | null
  whatsapp_business_app_since: string | null
  stripe_connect_account_id: string | null
  instagram_user_id: string | null
  meta_ads_account_id: string | null
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const config = useRuntimeConfig()
const t = useT()
const { can } = usePermission()

const whatsappSignup = useEmbeddedSignup()
const instagramConnect = useFacebookPageConnect('instagram')
const leadAdsConnect = useFacebookPageConnect('leadAds')
const metaAdsConnect = useFacebookPageConnect('metaAds')

const { showToast } = useToast()

/** Which Connect is on its way to another site, so it cannot be pressed twice. */
const connecting = ref<string | null>(null)

// The consent URL is signed for this clinic and this person, so it has to be
// asked for with the staff session -- a plain link could not carry it.
async function connectGoogle() {
  connecting.value = 'googleBusiness'
  try {
    const { url } = await useStaffFetch<{ url: string }>('/api/google-business/connect')
    window.location.href = url
  } catch {
    showToast(t('Could not start connecting Google. Try again.', 'No se ha podido empezar a conectar Google. Inténtalo de nuevo.'), 'error')
    connecting.value = null
  }
}

/** Meta's own reason for refusing a token is technical; the card says what it means. */
const metaRefused = () => t('Meta no longer accepts the saved access. Reconnect to keep it working.', 'Meta ya no acepta el acceso guardado. Vuelve a conectar para que siga funcionando.')

interface InstagramConnection {
  instagramUserId: string | null
  hasToken: boolean
  username: string | null
  pageName: string | null
  error: string | null
}

/** The Instagram card from what /api/meta/instagram says, or what is stored when there is no token to ask Meta with. */
function instagramStatus(s: InstagramConnection): Status {
  if (!s.instagramUserId) return { connected: false }
  const account = s.username ? `@${s.username}` : s.pageName ?? s.instagramUserId
  const fix = { label: t('Reconnect', 'Volver a conectar'), to: '/settings/instagram' }
  if (s.error) return { connected: true, account, attention: metaRefused(), fix }
  if (!s.hasToken) {
    return {
      connected: true,
      account,
      pill: { tone: 'warning', label: t('Receiving only', 'Solo recibe') },
      attention: t('Instagram messages arrive but cannot be answered from QuiroFlow.', 'Los mensajes de Instagram llegan, pero no se pueden responder desde QuiroFlow.'),
      fix,
    }
  }
  return { connected: true, account }
}

const integrations = computed<Integration[]>(() => [
  {
    key: 'whatsapp',
    name: 'WhatsApp',
    description: t('Confirmations, reminders and recalls, and WhatsApp conversations in the Inbox.', 'Confirmaciones, recordatorios y recuperaciones, y las conversaciones de WhatsApp en la Bandeja.'),
    brand: 'whatsapp',
    perm: 'communication_config',
    settingsTo: '/settings/whatsapp',
    connect: { label: t('Connect', 'Conectar'), to: '/settings/whatsapp' },
    // The page has a manual route besides Meta's dialog, so it can always be connected.
    offered: true,
    async load(reads) {
      const [data, tokens] = await Promise.all([reads.account(), reads.tokens()])
      const ids = Boolean(data?.whatsapp_phone_number_id && data?.whatsapp_business_account_id)
      if (!ids && !tokens.whatsapp) return { connected: false }
      if (ids && tokens.whatsapp) {
        return {
          connected: true,
          account: data?.whatsapp_business_app_since
            ? t(`Business account ${data.whatsapp_business_account_id} · also in the WhatsApp Business app`, `Cuenta de empresa ${data.whatsapp_business_account_id} · también en la app WhatsApp Business`)
            : t(`Business account ${data?.whatsapp_business_account_id}`, `Cuenta de empresa ${data?.whatsapp_business_account_id}`),
        }
      }
      // Half a connection: what the manual route leaves when one of its four
      // values was never saved. Nothing is sent from it.
      return {
        connected: true,
        pill: { tone: 'warning', label: t('Incomplete', 'A medias') },
        attention: t('The WhatsApp connection is incomplete, so no messages are being sent.', 'La conexión de WhatsApp está a medias, así que no se envía ningún mensaje.'),
        fix: { label: t('Finish connecting', 'Terminar de conectar'), to: '/settings/whatsapp' },
      }
    },
  },
  {
    key: 'instagram',
    name: t('Instagram & Messenger', 'Instagram y Messenger'),
    description: t('Instagram DMs and Facebook Messenger in the Inbox, answered from there.', 'Los mensajes de Instagram y Facebook Messenger en la Bandeja, respondidos desde allí.'),
    brand: 'instagram',
    perm: 'communication_config',
    settingsTo: '/settings/instagram',
    connect: { label: t('Connect', 'Conectar'), to: '/settings/instagram' },
    offered: instagramConnect.available.value,
    // Connected is decided as /api/meta/instagram decides it: an Instagram
    // account is stored. Only the @handle and whether Meta still takes the
    // token need Meta, and those come in with `live`.
    async load(reads) {
      const [account, tokens] = await Promise.all([reads.account(), reads.tokens()])
      if (!account?.instagram_user_id) return { connected: false }
      if (!tokens.instagram) return instagramStatus({ instagramUserId: account.instagram_user_id, hasToken: false, username: null, pageName: null, error: null })
      return { connected: true, checking: true }
    },
    live: async () => instagramStatus(await useStaffFetch<InstagramConnection>('/api/meta/instagram')),
  },
  {
    key: 'stripe',
    name: 'Stripe',
    description: t('Card payments at the desk, when booking online and in the patient app.', 'Cobros con tarjeta en recepción, al reservar online y en la app del paciente.'),
    brand: 'stripe',
    perm: 'billing_config',
    settingsTo: '/settings/payments#collections',
    // A redirect to Stripe, which comes back to Settings › Payments.
    connect: { label: t('Connect', 'Conectar'), to: '/api/stripe/connect/start', external: true },
    offered: Boolean(config.public.stripeConnectClientId),
    async load(reads) {
      const [data, secrets] = await Promise.all([reads.account(), useStaffFetch<{ stripeSecretKey: boolean }>('/api/stripe/secrets')])
      if (data?.stripe_connect_account_id) return { connected: true, account: t(`Account ${data.stripe_connect_account_id}`, `Cuenta ${data.stripe_connect_account_id}`) }
      if (secrets.stripeSecretKey) return { connected: true, viaKeys: true, account: t('With API keys', 'Con claves de API') }
      return { connected: false }
    },
  },
  {
    key: 'gocardless',
    name: 'GoCardless',
    description: t('Memberships collected from the patient’s bank account by SEPA direct debit.', 'Membresías cobradas de la cuenta bancaria del paciente por domiciliación SEPA.'),
    brand: 'gocardless',
    perm: 'billing_config',
    settingsTo: '/settings/payments#collections',
    connect: { label: t('Connect', 'Conectar'), to: '/api/gocardless/connect/start', external: true },
    // Replaced by the status, which says whether this deployment has GoCardless.
    offered: true,
    async load() {
      // refresh=1, as the Payments card does: verification changes on
      // GoCardless's side, and a stored status would say "connected" about an
      // account that cannot collect.
      const s = await useStaffFetch<{ configured: boolean; connected: boolean; organisationId?: string | null; organisationName?: string | null; environment?: string | null; verificationStatus?: string | null; verifyUrl?: string | null }>('/api/gocardless/status', {
        query: { refresh: '1' },
      })
      if (!s.connected) return { connected: false, offered: s.configured }
      const account = [s.organisationName ?? s.organisationId, s.environment === 'sandbox' ? t('test mode', 'modo de prueba') : null].filter(Boolean).join(' · ')
      if (s.verificationStatus === 'action_required') {
        return {
          connected: true,
          account,
          pill: { tone: 'warning', label: t('Verification needed', 'Falta verificar') },
          attention: t('More information is needed before this account can collect.', 'Hace falta más información antes de que esta cuenta pueda cobrar.'),
          fix: s.verifyUrl ? { label: t('Verify in GoCardless', 'Verificar en GoCardless'), to: s.verifyUrl, external: true } : { label: t('Open', 'Abrir'), to: '/settings/payments#collections' },
        }
      }
      // In review at GoCardless: nothing the clinic can do, so not a warning.
      if (s.verificationStatus && s.verificationStatus !== 'successful') return { connected: true, account, pill: { tone: 'neutral', label: t('Pending verification', 'Pendiente de verificar') } }
      return { connected: true, account }
    },
  },
  {
    key: 'leadAds',
    name: 'Facebook Lead Ads',
    description: t('Every form filled in on your Facebook and Instagram ads arrives as a lead.', 'Cada formulario de tus anuncios de Facebook e Instagram llega como lead.'),
    brand: 'facebook',
    perm: 'communication_config',
    settingsTo: '/settings/leads#h-fb-leads',
    connect: { label: t('Connect', 'Conectar'), to: '/settings/leads#h-fb-leads' },
    offered: leadAdsConnect.available.value,
    async load() {
      const { data, error } = await supabase.from('lead_ad_pages').select('page_id, page_name, last_lead_at, last_synced_at, last_error, last_error_at').order('connected_at')
      if (error) throw error
      const pages = data ?? []
      if (!pages.length) return { connected: false }
      const account = pages.map((p) => p.page_name ?? p.page_id).join(', ')
      // As the Leads card judges it: an error counts until a lead or a sync
      // after it shows the Page has recovered.
      const failing = pages.filter((p) => p.last_error && p.last_error_at && ![p.last_lead_at, p.last_synced_at].some((at) => at && at > p.last_error_at!))
      if (failing.length) {
        return {
          connected: true,
          account,
          attention:
            failing.length === 1
              ? t(`${failing[0]!.page_name ?? failing[0]!.page_id} has stopped receiving leads.`, `${failing[0]!.page_name ?? failing[0]!.page_id} ha dejado de recibir leads.`)
              : t(`${failing.length} Pages have stopped receiving leads.`, `${failing.length} páginas han dejado de recibir leads.`),
          fix: { label: t('See why', 'Ver por qué'), to: '/settings/leads#h-fb-leads' },
        }
      }
      return { connected: true, account }
    },
  },
  {
    key: 'metaAds',
    name: 'Meta Ads',
    description: t('What your Facebook and Instagram campaigns spend, read in each day for the Growth dashboard.', 'Lo que gastan tus campañas de Facebook e Instagram, leído cada día para el panel de Crecimiento.'),
    brand: 'meta',
    perm: 'communication_config',
    settingsTo: '/settings/leads#h-meta-ads',
    connect: { label: t('Connect', 'Conectar'), to: '/settings/leads#h-meta-ads' },
    offered: metaAdsConnect.available.value,
    // Connected as /api/meta/ads decides it: an ad account and a token are
    // stored. Its name, its currency and when Meta stops taking the token come
    // from Meta, with `live`.
    async load(reads) {
      const [account, tokens] = await Promise.all([reads.account(), reads.tokens()])
      if (!account?.meta_ads_account_id?.trim() || !tokens.metaAds) return { connected: false }
      return { connected: true, checking: true }
    },
    async live() {
      const s = await useStaffFetch<{ adAccountId: string | null; hasToken: boolean; name: string | null; currency: string | null; expiresAt: string | null; error: string | null }>('/api/meta/ads')
      if (!s.adAccountId || !s.hasToken) return { connected: false }
      const account = s.name ?? `act_${s.adAccountId.replace(/^act_/, '')}`
      const fix = { label: t('Reconnect', 'Volver a conectar'), to: '/settings/leads#h-meta-ads' }
      if (s.error) return { connected: true, account, attention: metaRefused(), fix }
      if (s.currency && s.currency !== 'EUR') {
        return { connected: true, account, attention: t(`This ad account bills in ${s.currency}, so its spend cannot be read in.`, `Esta cuenta publicitaria factura en ${s.currency}, así que su gasto no se puede leer.`), fix: { label: t('Open', 'Abrir'), to: '/settings/leads#h-meta-ads' } }
      }
      // Meta gives this access 60 days and no way to renew it without signing
      // in again; the Leads card turns to a warning in the last two weeks too.
      if (s.expiresAt && new Date(s.expiresAt).getTime() - Date.now() < 14 * 86_400_000) {
        const day = new Date(s.expiresAt).toLocaleDateString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'long' })
        return {
          connected: true,
          account,
          pill: { tone: 'warning', label: t('Expires soon', 'Caduca pronto') },
          attention: t(`Meta Ads access expires on ${day}. Reconnect before then to keep reading spend.`, `El acceso a Meta Ads caduca el ${day}. Vuelve a conectar antes para seguir leyendo el gasto.`),
          fix,
        }
      }
      return { connected: true, account }
    },
  },
  {
    key: 'googleBusiness',
    name: 'Google Business Profile',
    description: t('Your Google reviews in Growth › Reputation, each with a reply drafted for you, published on Google once you approve it.', 'Tus reseñas de Google en Crecimiento › Reputación, cada una con una respuesta redactada que se publica en Google cuando la apruebas.'),
    brand: 'google',
    perm: 'communication_config',
    settingsTo: '/growth/reputation',
    connect: { label: t('Connect', 'Conectar'), to: '/growth/reputation', action: connectGoogle },
    // Reputation is part of Growth: without it there is nowhere for the reviews to go.
    offered: store.hasGrowthAddon,
    async load() {
      const s = await useStaffFetch<{ configured: boolean; authorised: boolean; location: string | null; locationTitle: string | null }>('/api/google-business/status')
      if (s.location) return { connected: true, account: s.locationTitle ?? s.location }
      if (s.authorised) {
        // Back from Google without choosing a listing: Reputation asks again
        // when it is opened with ?google=choose.
        return {
          connected: true,
          pill: { tone: 'warning', label: t('No listing chosen', 'Falta elegir la ficha') },
          attention: t('Google is connected but no listing has been chosen, so no reviews are being read.', 'Google está conectado, pero no se ha elegido ninguna ficha, así que no se lee ninguna reseña.'),
          fix: { label: t('Choose listing', 'Elegir ficha'), to: '/growth/reputation?google=choose' },
        }
      }
      return { connected: false, offered: s.configured && store.hasGrowthAddon }
    },
  },
])

// Only the integrations this person could open the page of.
const visible = computed(() => integrations.value.filter((i) => can(i.perm)))

type Result = { status: Status } | { failed: true }
const results = ref<Record<string, Result>>({})
/** What each live check said, once it has; it wins over `results`. */
const liveResults = ref<Record<string, Result>>({})
const loading = ref(true)
/** Every live check has answered too (for the e2e specs, which wait on data-ready). */
const settled = ref(false)

/** A promise made at most once, on first use. */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null
  return () => (p ??= make())
}

let generation = 0

function outcome(s: PromiseSettledResult<Status>): Result {
  return s.status === 'fulfilled' ? { status: s.value } : { failed: true }
}

async function load() {
  const run = ++generation
  loading.value = true
  settled.value = false
  liveResults.value = {}
  const list = visible.value
  // One read of the account row and one of the stored tokens, however many
  // cards look at them.
  const reads: SharedReads = {
    account: once(async () => {
      const { data, error } = await supabase
        .from('accounts')
        .select('whatsapp_phone_number_id, whatsapp_business_account_id, whatsapp_business_app_since, stripe_connect_account_id, instagram_user_id, meta_ads_account_id')
        .eq('id', store.accountId!)
        .maybeSingle()
      if (error) throw error
      return data
    }),
    tokens: once(() => useStaffFetch<{ whatsapp: boolean; instagram: boolean; metaAds: boolean }>('/api/whatsapp/tokens')),
  }
  // The live checks start now, beside the stored reads, and land on their
  // cards whenever they answer.
  const lives = list.map((i) =>
    i.live
      ? Promise.allSettled([i.live()]).then(([s]) => {
          if (run === generation) liveResults.value = { ...liveResults.value, [i.key]: outcome(s!) }
        })
      : null,
  )
  const stored = await Promise.allSettled(list.map((i) => i.load(reads)))
  if (run !== generation) return
  results.value = Object.fromEntries(list.map((i, n) => [i.key, outcome(stored[n]!)]))
  loading.value = false
  await Promise.all(lives)
  if (run === generation) settled.value = true
}
onMounted(load)

const rows = computed(() =>
  visible.value.map((i) => {
    const stored = results.value[i.key]
    const live = liveResults.value[i.key]
    // A live answer replaces what was stored, except one that failed on a
    // card the stored read already found unconnected: Meta being down says
    // nothing about an integration that is not there.
    const r = live && !('failed' in live && stored && 'status' in stored && !stored.status.connected) ? live : stored
    const status = r && 'status' in r ? r.status : null
    // Still waiting on Meta: say so on the card rather than in the details.
    const checking = Boolean(status?.checking && !live)
    return { ...i, status, checking, failed: Boolean(r && 'failed' in r) }
  }),
)
const connected = computed(() => rows.value.filter((r) => r.status?.connected))
const available = computed(() => rows.value.filter((r) => r.status && !r.status.connected && (r.status.offered ?? r.offered)))
const needsAttention = computed(() => connected.value.filter((r) => r.status?.attention))
const failed = computed(() => rows.value.filter((r) => r.failed))
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Integrations', 'Integraciones')" />
    <div class="flex-1 overflow-y-auto">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-4" data-cy="integrations" :data-ready="settled ? 'true' : undefined">
          <p class="text-[13.5px] text-ink-muted">
            {{ t('Connect QuiroFlow to the services you already use. Each one is set up on its own settings page.', 'Conecta QuiroFlow con los servicios que ya usas. Cada uno se configura en su propia página de ajustes.') }}
          </p>

          <template v-if="loading">
            <UiSkeleton class="h-[104px] w-full rounded-card" />
            <UiSkeleton class="h-[104px] w-full rounded-card" />
          </template>

          <template v-else>
            <div v-for="row in needsAttention" :key="`attention-${row.key}`" role="status" class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-ctl border border-warning-border bg-warning-bg px-3 py-2.5 text-[13px] text-warning-text" :data-cy="`integration-attention-${row.key}`">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="shrink-0" aria-hidden="true"><path d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" /></svg>
              <span class="min-w-[200px] flex-1"
                ><strong class="font-semibold">{{ row.name }}:</strong> {{ row.status?.attention }}</span
              >
              <template v-if="row.status?.fix">
                <a v-if="row.status.fix.external" :href="row.status.fix.to" class="font-normal underline-offset-2 hover:underline">{{ row.status.fix.label }}</a>
                <NuxtLink v-else :to="row.status.fix.to" class="font-normal underline-offset-2 hover:underline">{{ row.status.fix.label }}</NuxtLink>
              </template>
            </div>

            <p v-if="failed.length" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-muted" data-cy="integrations-failed">
              <span>{{ t(`Could not check: ${failed.map((r) => r.name).join(', ')}.`, `No se pudo comprobar: ${failed.map((r) => r.name).join(', ')}.`) }}</span>
              <UiBtn size="sm" data-cy="integrations-retry" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
            </p>

            <section v-if="connected.length" aria-labelledby="h-connected" data-cy="integrations-connected">
              <h2 id="h-connected" class="mb-2 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-faint">{{ t('Your integrations', 'Tus integraciones') }}</h2>
              <!-- By the width there is, not the window's: the app's sidebar
                   and the Settings menu take most of a laptop screen. -->
              <div class="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
                <article
                  v-for="row in connected"
                  :key="row.key"
                  class="rounded-card border bg-surface p-4"
                  :class="row.status?.attention ? 'border-warning-border' : 'border-line'"
                  :data-cy="`integration-${row.key}`"
                >
                  <div class="flex items-start gap-3">
                    <SettingsIntegrationLogo :brand="row.brand" />
                    <div class="min-w-0 flex-1">
                      <h3 class="text-[14px] font-semibold leading-tight text-ink-900">{{ row.name }}</h3>
                      <!-- Under the name rather than beside it: two cards to a
                           row leave too little width for both on one line. -->
                      <!-- Connected, and Meta has not answered yet: a
                           placeholder where its pill and account go. -->
                      <div v-if="row.checking" class="mt-1.5 flex flex-col gap-1.5" data-cy="integration-checking">
                        <UiSkeleton class="h-[20px] w-[92px] rounded-full" />
                        <UiSkeleton class="h-[14px] w-[160px]" />
                      </div>
                      <div v-else class="mt-1.5">
                        <UiPill v-if="row.status?.pill" :tone="row.status.pill.tone" dot data-cy="integration-status">{{ row.status.pill.label }}</UiPill>
                        <UiPill v-else-if="row.status?.attention" tone="warning" dot data-cy="integration-status">{{ t('Needs attention', 'Requiere atención') }}</UiPill>
                        <UiPill v-else tone="success" dot data-cy="integration-status">{{ t('Connected', 'Conectado') }}</UiPill>
                      </div>
                      <p v-if="row.status?.account" class="mt-1.5 break-words text-[12.5px] leading-snug text-ink-muted2" data-cy="integration-account">{{ row.status.account }}</p>
                    </div>
                    <NuxtLink :to="row.settingsTo" class="inline-flex h-8 shrink-0 items-center gap-1 rounded-ctl border border-line-control bg-surface px-2.5 text-[12.5px] text-ink-500 hover:border-line-controlHover touch:h-10" :data-cy="`integration-settings-${row.key}`">
                      {{ t('Settings', 'Ajustes') }}
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3" /></svg>
                    </NuxtLink>
                    <SettingsPaymentConnectionMenu
                      v-if="row.key === 'stripe' || row.key === 'gocardless'"
                      :provider="row.key === 'stripe' ? 'stripe' : 'gocardless'"
                      :connected="!row.status?.viaKeys"
                      @changed="load"
                    />
                  </div>
                </article>
              </div>
            </section>

            <section v-if="available.length" aria-labelledby="h-available" data-cy="integrations-available">
              <h2 id="h-available" class="mb-2 text-[11px] font-semibold uppercase tracking-[.07em] text-ink-faint">{{ t('Available', 'Disponibles') }}</h2>
              <ul class="overflow-hidden rounded-card border border-line bg-surface">
                <li v-for="row in available" :key="row.key" class="flex items-center gap-3 border-t border-line-row px-4 py-3 first:border-t-0" :data-cy="`integration-${row.key}`">
                  <SettingsIntegrationLogo :brand="row.brand" />
                  <div class="min-w-0 flex-1">
                    <h3 class="text-[14px] font-semibold text-ink-900">{{ row.name }}</h3>
                    <p class="mt-0.5 text-[12.5px] leading-snug text-ink-muted2">{{ row.description }}</p>
                  </div>
                  <button
                    v-if="row.connect.action"
                    type="button"
                    :disabled="connecting === row.key"
                    class="inline-flex h-8 shrink-0 items-center rounded-ctl border border-line-control bg-surface px-2.5 text-[12.5px] font-normal text-ink-600 hover:border-line-controlHover disabled:opacity-60 touch:h-10"
                    :data-cy="`integration-connect-${row.key}`"
                    @click="row.connect.action?.()"
                  >
                    {{ row.connect.label }}
                  </button>
                  <a v-else-if="row.connect.external" :href="row.connect.to" class="inline-flex h-8 shrink-0 items-center rounded-ctl border border-line-control bg-surface px-2.5 text-[12.5px] font-normal text-ink-600 hover:border-line-controlHover touch:h-10" :data-cy="`integration-connect-${row.key}`">{{ row.connect.label }}</a>
                  <NuxtLink v-else :to="row.connect.to" class="inline-flex h-8 shrink-0 items-center rounded-ctl border border-line-control bg-surface px-2.5 text-[12.5px] font-normal text-ink-600 hover:border-line-controlHover touch:h-10" :data-cy="`integration-connect-${row.key}`">{{ row.connect.label }}</NuxtLink>
                  <!-- Stripe can also run on the clinic's own API keys, set from here. -->
                  <SettingsPaymentConnectionMenu v-if="row.key === 'stripe'" provider="stripe" :connected="false" @changed="load" />
                </li>
              </ul>
            </section>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
