<script setup lang="ts">
// Every outside service a clinic can connect, on one page, as hairline rows
// grouped by what each is for: messaging, payments, and bringing patients in
// («lujo y simplicidad», canvas 3, 11 Dec 2026). Each row is the service's
// mark, its name, one line about the account it is connected to, and either
// a green «Conectado» with a ⋯, a «Conectar» button, or -- when it has
// stopped working -- an amber dot and the button that puts it right.
//
// Connections are MANAGED here, not on each service's own page: WhatsApp
// (Meta's dialog, «Configurar a mano», disconnect) and Instagram and
// Messenger came off Settings › WhatsApp and Settings › Instagram, and Stripe
// and GoCardless off Settings › Pagos (canvas 2). The three Meta connections
// that bring leads in -- the lead forms, the ads' spend and the Conversions
// API -- came off Settings › Leads (canvas «Ajustes 9 · Captación», 17 Dec
// 2026) and open here in a side panel each; Leads only says whether they are
// connected, and links to /settings/integrations?open=<key>. Google Business
// Profile is still connected in Growth › Reputation, where its listing is.
//
// Integrations are optional, so an unconnected one is never a warning: it
// offers «Conectar» and says nothing about being missing. What this page DOES
// raise is a connected one that has stopped working -- a token Meta no longer
// accepts, a GoCardless account that cannot collect -- because those fail
// silently everywhere else: a WhatsApp number that cannot send looks exactly
// like a quiet day.
//
// No raw ids on screen: a clinic recognises its number, its @handle and its
// Page, not a Business Account id.
//
// Each status comes from the endpoint the integration's own page reads, under
// that page's permission, so nobody sees here what they could not see there.

import type { IntegrationBrand } from '~/components/settings/IntegrationLogo.vue'
import type { UiMenuItemDef } from '~/components/ui/Menu.vue'

type Tone = 'success' | 'warning' | 'neutral'

interface Fix {
  label: string
  to?: string
  /** A plain link (a redirect endpoint or another site), not a page in the app. */
  external?: boolean
  /** Run instead of following `to`. */
  action?: () => void | Promise<void>
}

interface Status {
  connected: boolean
  /** Which account it is connected to, as the clinic would recognise it. */
  account?: string | null
  /** Replaces "Conectado" when the connection is there but not finished. */
  pill?: { tone: Tone; label: string }
  /** Something that has stopped working, and how to put it right. */
  attention?: string | null
  fix?: Fix | null
  /** Overrides Integration.offered when only the status can tell (GoCardless says whether this deployment has it). */
  offered?: boolean
  /** Connected, and its live check has not answered yet. */
  checking?: boolean
  /** Stripe on the clinic's own API keys rather than Connect: nothing to test or disconnect. */
  viaKeys?: boolean
  /** WhatsApp: on the WhatsApp Business app too, which reconnecting keeps. */
  businessAppSince?: string | null
  /** What disconnecting names: the WhatsApp number, the Instagram @handle. */
  who?: string | null
}

type Group = 'messaging' | 'payments' | 'growth'

/** The connections whose settings open in a side panel of this page. */
type PanelKey = 'leadAds' | 'metaAds' | 'metaConversions' | 'googleAds'
const PANELS: PanelKey[] = ['leadAds', 'metaAds', 'metaConversions', 'googleAds']

interface Integration {
  key: string
  group: Group
  name: string
  /** What it does, in a line: shown while it is not connected. */
  description: string
  brand: IntegrationBrand
  perm: 'billing_config' | 'communication_config'
  connect: Fix
  /** Whether this deployment can connect it at all. One that is already connected is shown regardless. */
  offered: boolean
  /** Its ⋯ once connected. Stripe and GoCardless bring their own (PaymentConnectionMenu). */
  menu?: (status: Status) => UiMenuItemDef[]
  /** Whether it is connected, from what is stored: what the page waits for. */
  load: (reads: SharedReads) => Promise<Status>
  /**
   * A live check with the integration's own service, for one whose details
   * (the number, the account's name, whether the token still works) only that
   * service knows. Started with `load` but not waited for.
   */
  live?: () => Promise<Status>
}

/** Read once per load and shared by every row that needs them. */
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
const route = useRoute()
const router = useRouter()
const t = useT()
const { can } = usePermission()

const instagramConnect = useFacebookPageConnect('instagram')
const leadAdsConnect = useFacebookPageConnect('leadAds')

const { showToast } = useToast()

// The Meta panels. ?open=<key> opens one from a link elsewhere (Settings ›
// Leads, the empty Leads board), and closing it takes the key off the address.
const panel = ref<PanelKey | null>(null)
function openPanel(key: PanelKey) {
  panel.value = key
}
function closePanel() {
  panel.value = null
  if (route.query.open) router.replace({ query: { ...route.query, open: undefined, google: undefined } })
}
onMounted(() => {
  const asked = String(route.query.open ?? '') as PanelKey
  if (PANELS.includes(asked)) panel.value = asked
})

const whatsapp = ref<{ open: (what: 'connect' | 'manual' | 'disconnect') => void } | null>(null)
const instagram = ref<{ connect: () => Promise<void>; askDisconnect: () => void; connecting: boolean } | null>(null)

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

/** Meta's own reason for refusing a token is technical; the row says what it means. */
const metaRefused = () => t('Meta no longer accepts the saved access. Reconnect to keep it working.', 'Meta ya no acepta el acceso guardado. Vuelve a conectar para que siga funcionando.')

interface InstagramConnection {
  instagramUserId: string | null
  messengerPageId?: string | null
  hasToken: boolean
  username: string | null
  pageName: string | null
  error: string | null
}

/** The Instagram row from what /api/meta/instagram says, or what is stored when there is no token to ask Meta with. */
function instagramStatus(s: InstagramConnection): Status {
  if (!s.instagramUserId) return { connected: false }
  const account = [s.username ? `@${s.username}` : t('Instagram account', 'Cuenta de Instagram'), s.pageName ? t(`Page ${s.pageName}`, `Página ${s.pageName}`) : null, t('in the Inbox', 'en la Bandeja')].filter(Boolean).join(' · ')
  const fix = { label: t('Reconnect', 'Volver a conectar'), action: () => instagram.value?.connect() }
  const who = s.username ? `@${s.username}` : null
  if (s.error) return { connected: true, account, attention: metaRefused(), fix, who }
  if (!s.hasToken) {
    return {
      connected: true,
      account,
      who,
      pill: { tone: 'warning', label: t('Receiving only', 'Solo recibe') },
      attention: t('Instagram messages arrive but cannot be answered from QuiroFlow.', 'Los mensajes de Instagram llegan, pero no se pueden responder desde QuiroFlow.'),
      fix,
    }
  }
  return { connected: true, account, who }
}

interface GoogleAdsStatus {
  configured: boolean
  authorised: boolean
  customerId: string | null
  name: string | null
  currency: string | null
  clinicCurrency: string
  problem: string | null
}

/** The Google Ads row of a clinic that has given Google's permission. */
function googleAdsStatus(s: GoogleAdsStatus): Status {
  const open = (label: string) => ({ label, action: () => openPanel('googleAds') })
  if (!s.customerId) {
    return {
      connected: true,
      pill: { tone: 'warning', label: t('No account chosen', 'Falta elegir la cuenta') },
      attention: t('Google is connected but no ad account has been chosen, so nothing is being read.', 'Google está conectado, pero no se ha elegido ninguna cuenta publicitaria, así que no se lee nada.'),
      fix: open(t('Choose account', 'Elegir cuenta')),
    }
  }
  const account = s.name ?? t('Ad account connected', 'Cuenta publicitaria conectada')
  if (s.currency && s.currency !== s.clinicCurrency) {
    return { connected: true, account, attention: t(`This ad account bills in ${s.currency}, so its spend cannot be read in.`, `Esta cuenta publicitaria factura en ${s.currency}, así que su gasto no se puede leer.`), fix: open(t('Open', 'Abrir')) }
  }
  if (s.problem) return { connected: true, account, attention: t('Google Ads could not be read.', 'No se ha podido leer Google Ads.'), fix: open(t('See why', 'Ver por qué')) }
  return { connected: true, account }
}

interface WhatsAppConnectionStatus {
  hasPhoneNumberId: boolean
  hasBusinessAccountId: boolean
  businessAppSince: string | null
  hasToken: boolean
  displayPhoneNumber: string | null
}

function whatsappAccount(number: string | null, businessAppSince: string | null) {
  const first = number ?? t('Connected to WhatsApp Business', 'Conectado a WhatsApp Business')
  return businessAppSince ? t(`${first} · also in the WhatsApp Business app`, `${first} · también en la app WhatsApp Business`) : first
}

const integrations = computed<Integration[]>(() => [
  {
    key: 'whatsapp',
    group: 'messaging',
    name: 'WhatsApp',
    description: t('Confirmations, reminders and conversations in the Inbox.', 'Confirmaciones, recordatorios y conversaciones en la Bandeja.'),
    brand: 'whatsapp',
    perm: 'communication_config',
    connect: { label: t('Connect', 'Conectar'), action: () => whatsapp.value?.open('connect') },
    // There is a manual route besides Meta's dialog, so it can always be connected.
    offered: true,
    menu: () => [
      { label: t('Reconnect', 'Volver a conectar'), action: () => whatsapp.value?.open('connect'), cy: 'whatsapp-reconnect' },
      { label: t('Set up by hand', 'Configurar a mano'), action: () => whatsapp.value?.open('manual'), cy: 'whatsapp-manual-open' },
      { label: t('Messages and templates', 'Mensajes y plantillas'), to: '/settings/messages', cy: 'whatsapp-messages-link' },
      { label: t('Disconnect', 'Desconectar'), action: () => whatsapp.value?.open('disconnect'), danger: true, cy: 'whatsapp-disconnect' },
    ],
    async load(reads) {
      const [data, tokens] = await Promise.all([reads.account(), reads.tokens()])
      const ids = Boolean(data?.whatsapp_phone_number_id && data?.whatsapp_business_account_id)
      if (!ids && !tokens.whatsapp) return { connected: false }
      if (ids && tokens.whatsapp) {
        const since = data?.whatsapp_business_app_since ?? null
        return { connected: true, checking: true, businessAppSince: since, account: whatsappAccount(null, since) }
      }
      // Half a connection: what the manual route leaves when one of its
      // values was never saved. Nothing is sent from it.
      return {
        connected: true,
        account: t('Not every value is saved', 'Falta algún dato'),
        pill: { tone: 'warning', label: t('Incomplete', 'A medias') },
        attention: t('The WhatsApp connection is incomplete, so no messages are being sent.', 'La conexión de WhatsApp está a medias, así que no se envía ningún mensaje.'),
        fix: { label: t('Finish', 'Terminar'), action: () => whatsapp.value?.open('manual') },
      }
    },
    // Only for the number: the connection itself was decided by what is stored.
    async live() {
      const s = await useStaffFetch<WhatsAppConnectionStatus>('/api/whatsapp/connection')
      if (!(s.hasPhoneNumberId && s.hasBusinessAccountId && s.hasToken)) return { connected: false }
      return { connected: true, account: whatsappAccount(s.displayPhoneNumber, s.businessAppSince), businessAppSince: s.businessAppSince, who: s.displayPhoneNumber }
    },
  },
  {
    key: 'instagram',
    group: 'messaging',
    name: t('Instagram & Messenger', 'Instagram y Messenger'),
    description: t('Instagram and Facebook Page messages, answered from the Inbox.', 'Los mensajes de Instagram y de tu página de Facebook, respondidos desde la Bandeja.'),
    brand: 'instagram',
    perm: 'communication_config',
    connect: { label: t('Connect', 'Conectar'), action: () => instagram.value?.connect() },
    offered: instagramConnect.available.value,
    menu: () => [
      { label: t('Reconnect', 'Volver a conectar'), action: () => instagram.value?.connect(), cy: 'instagram-reconnect' },
      { label: t('Disconnect', 'Desconectar'), action: () => instagram.value?.askDisconnect(), danger: true, cy: 'instagram-disconnect' },
    ],
    // Connected is decided as /api/meta/instagram decides it: an Instagram
    // account is stored. Only the @handle and whether Meta still takes the
    // token need Meta, and those come in with `live`.
    async load(reads) {
      const [account, tokens] = await Promise.all([reads.account(), reads.tokens()])
      if (!account?.instagram_user_id) return { connected: false }
      if (!tokens.instagram) return instagramStatus({ instagramUserId: account.instagram_user_id, hasToken: false, username: null, pageName: null, error: null })
      return { connected: true, checking: true, account: t('In the Inbox', 'En la Bandeja') }
    },
    live: async () => instagramStatus(await useStaffFetch<InstagramConnection>('/api/meta/instagram')),
  },
  {
    key: 'stripe',
    group: 'payments',
    name: 'Stripe',
    description: t('Card payments at the desk, when booking online and in the app.', 'Tarjeta en recepción, al reservar online y en la app.'),
    brand: 'stripe',
    perm: 'billing_config',
    // A redirect to Stripe, which comes back to Settings › Pagos.
    connect: { label: t('Connect', 'Conectar'), to: '/api/stripe/connect/start', external: true },
    offered: Boolean(config.public.stripeConnectClientId),
    async load(reads) {
      const [data, secrets] = await Promise.all([reads.account(), useStaffFetch<{ stripeSecretKey: boolean }>('/api/stripe/secrets')])
      if (data?.stripe_connect_account_id) return { connected: true, account: t('Card at the desk, when booking online and in the app', 'Tarjeta en recepción, al reservar online y en la app') }
      if (secrets.stripeSecretKey) return { connected: true, viaKeys: true, account: t('With your own API keys', 'Con tus propias claves de API') }
      return { connected: false }
    },
  },
  {
    key: 'gocardless',
    group: 'payments',
    name: 'GoCardless',
    description: t('Memberships by SEPA direct debit.', 'Membresías por domiciliación SEPA.'),
    brand: 'gocardless',
    perm: 'billing_config',
    connect: { label: t('Connect', 'Conectar'), to: '/api/gocardless/connect/start', external: true },
    // Replaced by the status, which says whether this deployment has GoCardless.
    offered: true,
    async load() {
      // refresh=1, as Pagos does: verification changes on GoCardless's side,
      // and a stored status would say "connected" about an account that
      // cannot collect.
      const s = await useStaffFetch<{ configured: boolean; connected: boolean; organisationName?: string | null; environment?: string | null; verificationStatus?: string | null; verifyUrl?: string | null }>('/api/gocardless/status', {
        query: { refresh: '1' },
      })
      if (!s.connected) return { connected: false, offered: s.configured }
      const account = [s.organisationName ?? t('Memberships by SEPA direct debit', 'Membresías por domiciliación SEPA'), s.environment === 'sandbox' ? t('test mode', 'modo de prueba') : null].filter(Boolean).join(' · ')
      if (s.verificationStatus === 'action_required') {
        return {
          connected: true,
          account,
          pill: { tone: 'warning', label: t('Verification needed', 'Falta verificar') },
          attention: t('More information is needed before this account can collect.', 'Hace falta más información antes de que esta cuenta pueda cobrar.'),
          fix: s.verifyUrl ? { label: t('Verify', 'Verificar'), to: s.verifyUrl, external: true } : null,
        }
      }
      // In review at GoCardless: nothing the clinic can do, so not a warning.
      if (s.verificationStatus && s.verificationStatus !== 'successful') return { connected: true, account, pill: { tone: 'neutral', label: t('Pending verification', 'Pendiente de verificar') } }
      return { connected: true, account }
    },
  },
  {
    key: 'leadAds',
    group: 'growth',
    name: t('Meta lead forms', 'Formularios de Meta'),
    description: t('Every form filled in on your ads arrives as a lead.', 'Cada formulario de tus anuncios llega como lead.'),
    brand: 'facebook',
    perm: 'communication_config',
    connect: { label: t('Connect', 'Conectar'), action: () => openPanel('leadAds') },
    offered: leadAdsConnect.available.value,
    menu: () => [{ label: t('Pages and forms', 'Páginas y formularios'), action: () => openPanel('leadAds'), cy: 'leadAds-settings' }],
    async load() {
      const { data, error } = await supabase.from('lead_ad_pages').select('page_id, page_name, last_lead_at, last_synced_at, last_error, last_error_at').order('connected_at')
      if (error) throw error
      const pages = data ?? []
      if (!pages.length) return { connected: false }
      const names = pages.map((p) => p.page_name).filter(Boolean)
      const account = names.length ? names.join(', ') : pages.length === 1 ? t('1 Page', '1 página') : t(`${pages.length} Pages`, `${pages.length} páginas`)
      // As the Leads card judges it: an error counts until a lead or a sync
      // after it shows the Page has recovered.
      const failing = pages.filter((p) => p.last_error && p.last_error_at && ![p.last_lead_at, p.last_synced_at].some((at) => at && at > p.last_error_at!))
      if (failing.length) {
        return {
          connected: true,
          account,
          attention:
            failing.length === 1 && failing[0]!.page_name
              ? t(`${failing[0]!.page_name} has stopped receiving leads.`, `${failing[0]!.page_name} ha dejado de recibir leads.`)
              : t(`${failing.length} Pages have stopped receiving leads.`, `${failing.length} páginas han dejado de recibir leads.`),
          fix: { label: t('See why', 'Ver por qué'), action: () => openPanel('leadAds') },
        }
      }
      return { connected: true, account }
    },
  },
  {
    key: 'metaAds',
    group: 'growth',
    name: 'Meta Ads',
    description: t('What your campaigns spend, each day in Growth.', 'El gasto de tus campañas, cada día en Crecimiento.'),
    brand: 'meta',
    perm: 'communication_config',
    connect: { label: t('Connect', 'Conectar'), action: () => openPanel('metaAds') },
    // The panel also takes a token of the clinic's own, so it can always be connected.
    offered: true,
    menu: () => [{ label: t('Ad account', 'Cuenta publicitaria'), action: () => openPanel('metaAds'), cy: 'metaAds-settings' }],
    // Connected as /api/meta/ads decides it: an ad account and a token are
    // stored. Its name, its currency and when Meta stops taking the token come
    // from Meta, with `live`.
    async load(reads) {
      const [account, tokens] = await Promise.all([reads.account(), reads.tokens()])
      if (!account?.meta_ads_account_id?.trim() || !tokens.metaAds) return { connected: false }
      return { connected: true, checking: true, account: t('Ad account connected', 'Cuenta publicitaria conectada') }
    },
    async live() {
      const s = await useStaffFetch<{ adAccountId: string | null; hasToken: boolean; name: string | null; currency: string | null; expiresAt: string | null; error: string | null }>('/api/meta/ads')
      if (!s.adAccountId || !s.hasToken) return { connected: false }
      const account = s.name ?? t('Ad account connected', 'Cuenta publicitaria conectada')
      const fix = { label: t('Reconnect', 'Volver a conectar'), action: () => openPanel('metaAds') }
      if (s.error) return { connected: true, account, attention: metaRefused(), fix }
      if (s.currency && s.currency !== 'EUR') {
        return { connected: true, account, attention: t(`This ad account bills in ${s.currency}, so its spend cannot be read in.`, `Esta cuenta publicitaria factura en ${s.currency}, así que su gasto no se puede leer.`), fix: { label: t('Open', 'Abrir'), action: () => openPanel('metaAds') } }
      }
      // Meta gives this access 60 days and no way to renew it without signing
      // in again; the Leads card turns to a warning in the last two weeks too.
      if (s.expiresAt && new Date(s.expiresAt).getTime() - Date.now() < 14 * 86_400_000) {
        const day = new Date(s.expiresAt).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'long' })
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
    key: 'metaConversions',
    group: 'growth',
    name: t('Meta Conversions API', 'API de conversiones de Meta'),
    description: t('Tells Meta which leads became patients.', 'Avisa a Meta de qué leads se hicieron pacientes.'),
    brand: 'meta',
    perm: 'communication_config',
    connect: { label: t('Connect', 'Conectar'), action: () => openPanel('metaConversions') },
    // A pixel and a token pasted in: nothing this deployment has to be set up for.
    offered: true,
    menu: () => [
      { label: t('Pixel and token', 'Píxel y token'), action: () => openPanel('metaConversions'), cy: 'metaConversions-settings' },
    ],
    async load() {
      const s = await useStaffFetch<{ datasetId: string | null; hasToken: boolean; lastSentAt: string | null; lastCount: number; lastError: string | null }>('/api/meta/conversions')
      if (!s.datasetId) return { connected: false }
      // What it last did, rather than the pixel's number: no raw ids on screen.
      const when = s.lastSentAt ? new Date(s.lastSentAt).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', ...clockHourOptions(), minute: '2-digit' }) : null
      const account = when ? t(`Last sent ${when}`, `Último envío ${when}`) : t('Nothing sent yet', 'Aún no se ha enviado nada')
      const fix = { label: t('Open', 'Abrir'), action: () => openPanel('metaConversions') }
      if (!s.hasToken) {
        return {
          connected: true,
          account,
          pill: { tone: 'warning', label: t('Incomplete', 'A medias') },
          attention: t('The pixel is saved without its token, so nothing is sent to Meta.', 'El píxel está guardado sin su token, así que no se envía nada a Meta.'),
          fix,
        }
      }
      if (s.lastError) return { connected: true, account, attention: t('Meta refused the last send.', 'Meta rechazó el último envío.'), fix }
      return { connected: true, account }
    },
  },
  {
    key: 'googleAds',
    group: 'growth',
    name: 'Google Ads',
    description: t('What your campaigns cost and the conversions Google counts, in Growth.', 'Lo que cuestan tus campañas y las conversiones que cuenta Google, en Crecimiento.'),
    brand: 'googleAds',
    perm: 'communication_config',
    connect: { label: t('Connect', 'Conectar'), action: () => openPanel('googleAds') },
    // Read into the Growth dashboard: without Growth there is nowhere for it to go.
    offered: store.hasGrowthAddon,
    menu: () => [{ label: t('Ad account', 'Cuenta publicitaria'), action: () => openPanel('googleAds'), cy: 'googleAds-settings' }],
    async load() {
      const s = await useStaffFetch<GoogleAdsStatus>('/api/google-ads')
      if (!s.authorised) return { connected: false, offered: s.configured && store.hasGrowthAddon }
      return { ...googleAdsStatus(s), checking: Boolean(s.customerId) }
    },
    live: async () => {
      const s = await useStaffFetch<GoogleAdsStatus>('/api/google-ads', { query: { live: '1' } })
      return s.authorised ? googleAdsStatus(s) : { connected: false, offered: s.configured && store.hasGrowthAddon }
    },
  },
  {
    key: 'googleBusiness',
    group: 'growth',
    name: 'Google Business Profile',
    description: t('Your reviews in Growth › Reputation.', 'Tus reseñas en Crecimiento › Reputación.'),
    brand: 'google',
    perm: 'communication_config',
    connect: { label: t('Connect', 'Conectar'), action: connectGoogle },
    // Reputation is part of Growth: without it there is nowhere for the reviews to go.
    offered: store.hasGrowthAddon,
    menu: () => [{ label: t('Reviews, in Reputation', 'Reseñas, en Reputación'), to: '/growth/reputation', cy: 'googleBusiness-settings' }],
    async load() {
      const s = await useStaffFetch<{ configured: boolean; authorised: boolean; location: string | null; locationTitle: string | null }>('/api/google-business/status')
      if (s.location) return { connected: true, account: s.locationTitle ?? t('Listing chosen', 'Ficha elegida') }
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

const GROUPS = computed<{ key: Group; label: string }[]>(() => [
  { key: 'messaging', label: t('Messaging', 'Mensajería') },
  { key: 'payments', label: t('Payments', 'Cobros') },
  { key: 'growth', label: t('Leads and reviews', 'Captación y reseñas') },
])

// Only the integrations this person could open the page of.
const visible = computed(() => integrations.value.filter((i) => can(i.perm)))

type Result = { status: Status } | { failed: true }
/**
 * What each row's stored read said, filled in row by row as each answers. The
 * list itself is painted at once from what the page already knows (name, mark,
 * what it does): no row waits for another's read, so one slow endpoint -- a
 * function starting cold takes seconds -- holds up only its own row.
 */
const results = ref<Record<string, Result>>({})
/** What each live check said, once it has; it wins over `results`. */
const liveResults = ref<Record<string, Result>>({})
/** Every read and live check has answered (for the e2e specs, which wait on data-ready). */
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
  settled.value = false
  liveResults.value = {}
  const list = visible.value
  // One read of the account row and one of the stored tokens, however many
  // rows look at them.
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
  // rows whenever they answer.
  const lives = list.map((i) =>
    i.live
      ? Promise.allSettled([i.live()]).then(([s]) => {
          if (run === generation) liveResults.value = { ...liveResults.value, [i.key]: outcome(s!) }
        })
      : null,
  )
  // Each row's stored read lands on it as soon as it answers. A reload after a
  // change keeps the previous answer on screen until the new one replaces it.
  const stored = list.map((i) =>
    Promise.allSettled([i.load(reads)]).then(([s]) => {
      if (run === generation) results.value = { ...results.value, [i.key]: outcome(s!) }
    }),
  )
  await Promise.all([...stored, ...lives])
  if (run === generation) settled.value = true
}
onMounted(load)

const rows = computed(() =>
  visible.value.map((i) => {
    const stored = results.value[i.key]
    const live = liveResults.value[i.key]
    const storedStatus = stored && 'status' in stored ? stored.status : null
    let status: Status | null = storedStatus
    let failed = Boolean(stored && 'failed' in stored)
    if (live && 'status' in live) {
      // A live answer replaces what was stored, except that the stored read
      // decides whether there is a connection at all: a live check that
      // finds less than the stored read did is Meta being unreachable.
      status = storedStatus?.connected && !live.status.connected ? { ...storedStatus, checking: false } : live.status
    } else if (live && storedStatus?.connected) {
      // The live check failed on a row the stored read found connected: say
      // it is connected, without the details only that check knows, and
      // that it could not be checked.
      status = { ...storedStatus, checking: false }
      failed = true
    }
    // Still waiting on the live check: say so on the row rather than in the details.
    const checking = Boolean(status?.checking && !live)
    // Nothing has answered for this row yet: it is listed as the deployment
    // offers it, and its status fills in when its read lands.
    const pending = !status && !failed
    const shown = pending ? i.offered : Boolean(status && (status.connected || (status.offered ?? i.offered)))
    return { ...i, status, checking, failed, pending, shown }
  }),
)
const failed = computed(() => rows.value.filter((r) => r.failed))
const groups = computed(() => GROUPS.value.map((g) => ({ ...g, rows: rows.value.filter((r) => r.group === g.key && r.shown) })).filter((g) => g.rows.length))

const whatsappRow = computed(() => rows.value.find((r) => r.key === 'whatsapp'))
const instagramRow = computed(() => rows.value.find((r) => r.key === 'instagram'))

const hint = 'text-[13px] leading-snug text-ink-500'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Integrations', 'Integraciones')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-10" data-cy="integrations" :data-ready="settled ? 'true' : undefined">
          <header class="flex flex-col gap-1.5">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Integrations', 'Integraciones') }}</h2>
            <p :class="hint">{{ t('The services QuiroFlow connects to. Each connection is made and managed here.', 'Los servicios con los que se conecta QuiroFlow. Cada conexión se hace y se gestiona aquí.') }}</p>
          </header>

          <p v-if="failed.length" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-500" data-cy="integrations-failed">
            <span>{{ t(`Could not check: ${failed.map((r) => r.name).join(', ')}.`, `No se pudo comprobar: ${failed.map((r) => r.name).join(', ')}.`) }}</span>
            <UiBtn size="sm" data-cy="integrations-retry" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
          </p>

          <section v-for="g in groups" :key="g.key" :aria-labelledby="`h-${g.key}`" :data-cy="`integrations-${g.key}`">
            <h3 :id="`h-${g.key}`" class="pb-3 text-[16px] font-medium text-ink-900">{{ g.label }}</h3>
            <div
              v-for="row in g.rows"
              :key="row.key"
              class="flex min-h-[72px] items-center gap-3.5 border-t border-line-row py-2 last:border-b"
              :data-cy="`integration-${row.key}`"
              :data-connected="row.status?.connected ? 'true' : 'false'"
            >
              <SettingsIntegrationLogo :brand="row.brand" />
              <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="text-[14.5px] text-ink-900">{{ row.name }}</span>
                <UiSkeleton v-if="row.checking" class="h-[14px] w-[180px] rounded-ctlSm" data-cy="integration-checking" />
                <span v-else-if="row.status?.attention" class="text-[13px] leading-snug text-warning-text" :data-cy="`integration-attention-${row.key}`">{{ row.status.attention }}</span>
                <span v-else-if="row.status?.connected" class="break-words text-[13px] leading-snug text-ink-500" data-cy="integration-account">{{ row.status.account }}</span>
                <span v-else :class="hint">{{ row.description }}</span>
              </div>

              <!-- How it is doing: a dot and a word, only once it is connected. -->
              <span v-if="row.status?.connected" class="hidden w-[150px] shrink-0 items-center gap-[7px] text-[13.5px] sm:flex" :class="row.status.attention || row.status.pill?.tone === 'warning' ? 'text-ink-900' : 'text-ink-500'" data-cy="integration-status">
                <span
                  class="h-[7px] w-[7px] shrink-0 rounded-full"
                  :class="row.status.attention || row.status.pill?.tone === 'warning' ? 'bg-warning-accent' : row.status.pill?.tone === 'neutral' ? 'bg-toggle-off' : 'bg-success-accent'"
                  aria-hidden="true"
                />
                {{ row.status.pill?.label ?? (row.status.attention ? t('Check', 'Revisar') : t('Connected', 'Conectado')) }}
              </span>

              <!-- Its read has not answered yet: where the status or Connect will go. -->
              <UiSkeleton v-if="row.pending" class="h-[14px] w-[90px] shrink-0 rounded-ctlSm" data-cy="integration-pending" />

              <!-- Its fix, as a button, when it has stopped working. -->
              <template v-if="row.status?.connected && row.status.fix">
                <UiBtn v-if="row.status.fix.action" class="shrink-0" :data-cy="`integration-fix-${row.key}`" @click="row.status.fix.action?.()">{{ row.status.fix.label }}</UiBtn>
                <UiBtn v-else class="shrink-0" :to="row.status.fix.to" :external="row.status.fix.external" :data-cy="`integration-fix-${row.key}`">{{ row.status.fix.label }}</UiBtn>
              </template>

              <!-- Not connected: Connect. -->
              <template v-if="row.status && !row.status.connected">
                <UiBtn v-if="row.connect.action" class="shrink-0" :loading="connecting === row.key" :data-cy="`integration-connect-${row.key}`" @click="row.connect.action?.()">{{ row.connect.label }}</UiBtn>
                <UiBtn v-else class="shrink-0" :to="row.connect.to" :external="row.connect.external" :data-cy="`integration-connect-${row.key}`">{{ row.connect.label }}</UiBtn>
              </template>

              <!-- Everything else about it, in its ⋯. -->
              <SettingsPaymentConnectionMenu
                v-if="row.key === 'stripe' || row.key === 'gocardless'"
                v-show="!row.pending && (row.status?.connected || row.key === 'stripe')"
                :provider="row.key === 'stripe' ? 'stripe' : 'gocardless'"
                :connected="Boolean(row.status?.connected && !row.status?.viaKeys)"
                @changed="load"
              />
              <UiMenu v-else-if="row.status?.connected && row.menu" :items="row.menu(row.status)" :name="row.name" :cy="`integration-menu-${row.key}`" />
            </div>
          </section>
        </div>
      </div>
    </div>

    <SettingsWhatsAppConnection
      ref="whatsapp"
      :connected="Boolean(whatsappRow?.status?.connected)"
      :business-app-since="whatsappRow?.status?.businessAppSince ?? null"
      :number="whatsappRow?.status?.who ?? null"
      @changed="load"
    />
    <SettingsInstagramConnection ref="instagram" :handle="instagramRow?.status?.who ?? null" @changed="load" />
    <SettingsLeadAdsPanel v-if="panel === 'leadAds'" @close="closePanel" @changed="load" />
    <SettingsMetaAdsPanel v-if="panel === 'metaAds'" @close="closePanel" @changed="load" />
    <SettingsGoogleAdsPanel v-if="panel === 'googleAds'" :outcome="String(route.query.google ?? '')" @close="closePanel" @changed="load" />
    <SettingsMetaConversionsPanel v-if="panel === 'metaConversions'" @close="closePanel" @changed="load" />
  </div>
</template>
