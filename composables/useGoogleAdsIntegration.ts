import type { Integration, IntegrationStatus } from '~/utils/integrationRow'

interface GoogleAdsStatus {
  configured: boolean
  authorised: boolean
  customerId: string | null
  name: string | null
  currency: string | null
  clinicCurrency: string
  problem: string | null
}

/** The Google Ads row of Settings › Integrations; `open` opens its panel (components/settings/GoogleAdsPanel.vue). */
export function useGoogleAdsIntegration(open: () => void) {
  const t = useT()
  const store = useAccountStore()

  /** The Google Ads row of a clinic that has given Google's permission. */
  function googleAdsStatus(s: GoogleAdsStatus): IntegrationStatus {
    const fix = (label: string) => ({ label, action: () => open() })
    if (!s.customerId) {
      return {
        connected: true,
        pill: { tone: 'warning', label: t('No account chosen', 'Falta elegir la cuenta') },
        attention: t('Google is connected but no ad account has been chosen, so nothing is being read.', 'Google está conectado, pero no se ha elegido ninguna cuenta publicitaria, así que no se lee nada.'),
        fix: fix(t('Choose account', 'Elegir cuenta')),
      }
    }
    const account = s.name ?? t('Ad account connected', 'Cuenta publicitaria conectada')
    if (s.currency && s.currency !== s.clinicCurrency) {
      return { connected: true, account, attention: t(`This ad account bills in ${s.currency}, so its spend cannot be read in.`, `Esta cuenta publicitaria factura en ${s.currency}, así que su gasto no se puede leer.`), fix: fix(t('Open', 'Abrir')) }
    }
    if (s.problem) return { connected: true, account, attention: t('Google Ads could not be read.', 'No se ha podido leer Google Ads.'), fix: fix(t('See why', 'Ver por qué')) }
    return { connected: true, account }
  }

  return computed<Integration>(() => ({
    key: 'googleAds',
    group: 'growth',
    name: 'Google Ads',
    description: t('What your campaigns cost and the conversions Google counts, in Growth.', 'Lo que cuestan tus campañas y las conversiones que cuenta Google, en Crecimiento.'),
    brand: 'googleAds',
    perm: 'communication_config',
    connect: { label: t('Connect', 'Conectar'), action: () => open() },
    // Read into the Growth dashboard: without Growth there is nowhere for it to go.
    offered: store.hasGrowthAddon,
    menu: () => [{ label: t('Ad account', 'Cuenta publicitaria'), action: () => open(), cy: 'googleAds-settings' }],
    async load() {
      const s = await useStaffFetch<GoogleAdsStatus>('/api/google-ads')
      if (!s.authorised) return { connected: false, offered: s.configured && store.hasGrowthAddon }
      return { ...googleAdsStatus(s), checking: Boolean(s.customerId) }
    },
    live: async () => {
      const s = await useStaffFetch<GoogleAdsStatus>('/api/google-ads', { query: { live: '1' } })
      return s.authorised ? googleAdsStatus(s) : { connected: false, offered: s.configured && store.hasGrowthAddon }
    },
  }))
}
