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
// A page added here appears in the sidebar and gets its alias automatically.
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

export const DEV_PORTAL_SECTIONS: { en: string; es: string; pages: DevPortalPage[] }[] = [
  {
    en: 'Getting started',
    es: 'Primeros pasos',
    pages: [
      { slug: 'introduction', en: 'Introduction', es: 'Introducción', summary: 'What the API covers, how to get a token, and what it does not do yet.' },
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
  {
    en: 'Core concepts',
    es: 'Conceptos básicos',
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
      {
        slug: 'migrating-history',
        en: 'Migrating history',
        es: 'Migrar el historial',
        summary: 'Write a clinic’s past receipts, payments, clinical notes and files in from its old software. Migrated receipts never become facturas.',
      },
    ],
  },
  {
    en: 'Reference',
    es: 'Referencia',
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
]

export const DEV_PORTAL_PAGES = DEV_PORTAL_SECTIONS.flatMap((section) => section.pages)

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
