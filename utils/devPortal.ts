// The developer portal is served from this same Nuxt app but is reachable at
// two URL shapes, and this is the one list both of them are built from.
//
//   developers.quiroflow.com/authentication   (the canonical, public one)
//   app.quiroflow.com/developers/authentication
//
// Rather than a CDN rewrite -- which would leave the server rendering
// /developers/authentication while the browser's URL said /authentication,
// and hand the client router a path it can't match -- nuxt.config registers a
// prefix-free alias route for each page below. Both hosts then resolve the
// same component on the server and in the browser, with no rewrite in play
// and nothing to keep in sync at the edge.
//
// A page added here appears in its tab's sidebar and gets its alias automatically.
// It is also listed in /llms.txt with its `summary`, served as Markdown at
// /<slug>.md and readable through the docs MCP server
// (server/utils/devPortalAi.ts), with nothing else to update.

export interface DevPortalPage {
  slug: string
  en: string
  es: string
  // One line for /llms.txt and the docs MCP's page list: what an agent will
  // find on the page, not its title again.
  summary: string
}

// The tabs across the top of the portal. Each section below belongs to one,
// and the sidebar shows only the sections of the tab the reader is in.
// `home` is the page the tab itself links to.
export type DevPortalTab = 'guides' | 'reference' | 'ai'

export const DEV_PORTAL_TABS: { key: DevPortalTab; en: string; es: string; home: string }[] = [
  { key: 'guides', en: 'Guides', es: 'Guías', home: 'introduction' },
  { key: 'reference', en: 'API reference', es: 'Referencia de la API', home: 'reference' },
  { key: 'ai', en: 'AI tools', es: 'Herramientas de IA', home: 'ai-tools' },
]

export interface DevPortalSection {
  en: string
  es: string
  tab: DevPortalTab
  pages: DevPortalPage[]
}

export const DEV_PORTAL_SECTIONS: DevPortalSection[] = [
  {
    en: 'Getting started',
    es: 'Primeros pasos',
    tab: 'guides',
    pages: [
      { slug: 'introduction', en: 'Introduction', es: 'Introducción', summary: 'What the API covers, how to get a token, and what it does not do yet.' },
      {
        slug: 'quickstart',
        en: 'Quickstart',
        es: 'Inicio rápido',
        summary: 'From nothing to a booked appointment: check the token, find or create the patient, find a free slot, book it.',
      },
      {
        slug: 'authentication',
        en: 'Authentication',
        es: 'Autenticación',
        summary: 'Scoped bearer tokens: creating one, every scope, account scoping, 401 and 403 responses, and revoking a leaked token.',
      },
      {
        slug: 'base-url',
        en: 'Base URL & versioning',
        es: 'URL base y versiones',
        summary: 'The single base URL, what may change within a version, response headers, and conventions (UTC timestamps, money in cents, UUIDs).',
      },
    ],
  },
  {
    en: 'Guides',
    es: 'Guías',
    tab: 'guides',
    pages: [
      {
        slug: 'data-model',
        en: 'Data model',
        es: 'Modelo de datos',
        summary: 'How patients, appointments, bonos, receipts, payments and VeriFactu facturas relate, and which of them the API reads and writes.',
      },
      {
        slug: 'booking',
        en: 'Booking appointments',
        es: 'Reservar citas',
        summary: 'Free slots, the calendar rules a booking is held to, and what happens when someone else takes the slot first.',
      },
      {
        slug: 'testing',
        en: 'Testing your integration',
        es: 'Probar tu integración',
        summary: 'Getting a test clinic, tagging test records with metadata, and starting with ten records before the whole clinic.',
      },
      {
        slug: 'security',
        en: 'Security',
        es: 'Seguridad',
        summary: 'What QuiroFlow guarantees, what your integration must do, and a checklist before going live.',
      },
      {
        slug: 'migrating',
        en: 'Migrating to QuiroFlow',
        es: 'Migrar a QuiroFlow',
        summary: 'What Settings › Import brings in without code (PracticeHub, Quirocitas, QuiroHiro, Stripe, CSV) and what to move over the API.',
      },
      {
        slug: 'migrating-history',
        en: 'Migrating history',
        es: 'Migrar el historial',
        summary: 'Write a clinic’s past receipts, payments, clinical notes and files in from its old software. Migrated receipts never become facturas.',
      },
      {
        slug: 'glossary',
        en: 'Spanish–English glossary',
        es: 'Glosario español–inglés',
        summary: 'Bono, recibo, factura, ficha, alta, primera visita and the other Spanish clinic words the API and the app use.',
      },
    ],
  },
  {
    en: 'Core concepts',
    es: 'Conceptos básicos',
    tab: 'reference',
    pages: [
      { slug: 'pagination', en: 'Pagination', es: 'Paginación', summary: 'The list envelope (total_entries, data, links), page and page_size, and following links.next.' },
      {
        slug: 'filtering',
        en: 'Filtering & sorting',
        es: 'Filtrado y ordenación',
        summary: 'field=operator:value filters, every operator, combining filters, sorting with order, and why unknown filters are refused.',
      },
      { slug: 'errors', en: 'Errors', es: 'Errores', summary: 'The error response shape and every status and error code the API returns.' },
      { slug: 'rate-limits', en: 'Rate limits', es: 'Límites de uso', summary: 'Requests per window per token, the X-RateLimit headers, and what to do on a 429.' },
      { slug: 'idempotency', en: 'Safe retries', es: 'Reintentos seguros', summary: 'The Idempotency-Key header: retry a POST without creating something twice.' },
      { slug: 'metadata', en: 'Metadata', es: 'Metadatos', summary: 'Keep your own key/value pairs on patients and appointments, and filter lists on them.' },
      {
        slug: 'sync',
        en: 'Keeping in sync',
        es: 'Sincronización',
        summary: 'Keep a copy current: new and changed records, GET /deleted for what was deleted or merged, and finding records by your own keys.',
      },
    ],
  },
  {
    en: 'Reference',
    es: 'Referencia',
    tab: 'reference',
    pages: [
      {
        slug: 'reference',
        en: 'Endpoints',
        es: 'Endpoints',
        summary: 'Every endpoint: method, path, required scope, parameters, filterable fields, request body and responses.',
      },
      {
        slug: 'webhooks',
        en: 'Webhooks',
        es: 'Webhooks',
        summary: 'Signed HTTP callbacks when patients, appointments and invoices change: events, payloads, verifying the signature, retries.',
      },
      { slug: 'changelog', en: 'Changelog', es: 'Registro de cambios', summary: 'Dated changes to the API, newest first.' },
    ],
  },
  {
    en: 'AI tools',
    es: 'Herramientas de IA',
    tab: 'ai',
    pages: [
      {
        slug: 'ai-tools',
        en: 'Use with AI',
        es: 'Usar con IA',
        summary: 'Connect these docs to Claude, Claude Code, ChatGPT, Cursor or VS Code over MCP, install the skill file, and read any page as Markdown.',
      },
      {
        slug: 'ai-assistants',
        en: 'Connect an AI assistant',
        es: 'Conectar un asistente de IA',
        summary: "The clinic MCP server: connect Claude, ChatGPT or any MCP client to a clinic's QuiroFlow with OAuth sign-in; it reads patients, appointments and free times as that person, read-only.",
      },
    ],
  },
]

export const DEV_PORTAL_PAGES = DEV_PORTAL_SECTIONS.flatMap((section) => section.pages)

/** The tab a page is in; the first tab for a slug the portal does not have. */
export function devPortalTabOf(slug: string): DevPortalTab {
  return DEV_PORTAL_SECTIONS.find((section) => section.pages.some((page) => page.slug === slug))?.tab ?? 'guides'
}

export const DEV_PORTAL_SLUGS = DEV_PORTAL_PAGES.map((page) => page.slug)

// Canonical home of the docs. Also what the canonical <link> on every portal
// page points at, so the /developers/* copies on the app host don't compete
// with it in search results.
export const DEV_PORTAL_ORIGIN = 'https://developers.quiroflow.com'

export function isDevPortalHost(hostname: string) {
  return hostname.toLowerCase().startsWith('developers.')
}

// Links inside the portal have to work on both hosts: bare on the docs
// subdomain, /developers-prefixed on the app.
export function devPortalPath(slug: string, onDevHost: boolean) {
  return onDevHost ? `/${slug}` : `/developers/${slug}`
}

// The id a heading gets on a portal page, so a link (or a search hit from the
// docs MCP server) can point at a section. components/devportal/Page.vue gives
// the ids; server/utils/devPortalAi.ts links to them.
export function headingAnchor(heading: string) {
  return heading
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/&amp;/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}
