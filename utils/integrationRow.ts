import type { IntegrationBrand } from '~/components/settings/IntegrationLogo.vue'
import type { UiMenuItemDef } from '~/components/ui/Menu.vue'

// One row of Settings › Integrations (pages/settings/integrations.vue): what
// it is, and how its connection is doing.

export type IntegrationTone = 'success' | 'warning' | 'neutral'

export interface IntegrationFix {
  label: string
  to?: string
  /** A plain link (a redirect endpoint or another site), not a page in the app. */
  external?: boolean
  /** Run instead of following `to`. */
  action?: () => void | Promise<void>
}

export interface IntegrationStatus {
  connected: boolean
  /** Which account it is connected to, as the clinic would recognise it. */
  account?: string | null
  /** Replaces "Conectado" when the connection is there but not finished. */
  pill?: { tone: IntegrationTone; label: string }
  /** Something that has stopped working, and how to put it right. */
  attention?: string | null
  fix?: IntegrationFix | null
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

export type IntegrationGroup = 'messaging' | 'payments' | 'growth'

export interface Integration {
  key: string
  group: IntegrationGroup
  name: string
  /** What it does, in a line: shown while it is not connected. */
  description: string
  brand: IntegrationBrand
  perm: 'billing_config' | 'communication_config'
  connect: IntegrationFix
  /** Whether this deployment can connect it at all. One that is already connected is shown regardless. */
  offered: boolean
  /** Its ⋯ once connected. Stripe and GoCardless bring their own (PaymentConnectionMenu). */
  menu?: (status: IntegrationStatus) => UiMenuItemDef[]
  /** Whether it is connected, from what is stored: what the page waits for. */
  load: (reads: IntegrationReads) => Promise<IntegrationStatus>
  /**
   * A live check with the integration's own service, for one whose details
   * (the number, the account's name, whether the token still works) only that
   * service knows. Started with `load` but not waited for.
   */
  live?: () => Promise<IntegrationStatus>
}

/** Read once per load and shared by every row that needs them. */
export interface IntegrationReads {
  account: () => Promise<IntegrationAccountColumns | null>
  tokens: () => Promise<{ whatsapp: boolean; instagram: boolean; metaAds: boolean }>
}

export interface IntegrationAccountColumns {
  whatsapp_phone_number_id: string | null
  whatsapp_business_account_id: string | null
  whatsapp_business_app_since: string | null
  stripe_connect_account_id: string | null
  instagram_user_id: string | null
  meta_ads_account_id: string | null
}
