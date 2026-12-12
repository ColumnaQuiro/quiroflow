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
//
// --- Languages: English, and Spanish beside it --------------------------------
//
// Every page exists in English at /<slug> and in Spanish at /es/<slug> (on the
// app host /developers/<slug> and /developers/es/<slug>). Both are the SAME
// page component: nuxt.config's pages:extend registers the /es routes, and the
// page reads the language from the URL (useDevPortal().lang). So a page keeps
// one copy of its code samples, which stay in English in both languages, as do
// field names, endpoint paths and error codes.
//
// To give a page its Spanish version:
//
//   1. In the page, put the body for each language in its own block, and the
//      title and lead through tr():
//
//        <DevportalPage :title="tr('Webhooks', 'Webhooks')" :lead="tr('…', '…')">
//          <template v-if="lang === 'es'"> …Spanish… </template>
//          <template v-else> …English… </template>
//        </DevportalPage>
//
//      and useDocHead(tr(title), tr(description), slug). tr(), not t(): t()
//      calls are collected for the app's Portuguese and German catalogs, and
//      the portal is English and Spanish only (scripts/i18n-extract.mjs skips
//      the portal's files for the same reason).
//   2. Here, give the page an `esSummary`. That is the switch: with it, the
//      page gets hreflang alternates, a Spanish canonical, a sitemap entry and
//      a line in /es/llms.txt. Without it, /es/<slug> still works -- it shows
//      the English body under a note that it is not translated yet, so the
//      language switch never leads to a 404 -- but it points search engines
//      and agents at the English page.
//
// A new page can ship in English only; nothing else has to change when its
// Spanish arrives. Write the Spanish for Spanish developers and agencies, not
// word for word: tú, and the words clinics use (bono, recibo, factura, ficha,
// primera visita).


export type DevPortalLang = 'en' | 'es'
export const DEV_PORTAL_LANGS: DevPortalLang[] = ['en', 'es']

export interface DevPortalPage {
  slug: string
  en: string
  es: string
  // One line for /llms.txt and the docs MCP's page list: what an agent will
  // find on the page, not its title again.
  summary: string
  // The same line in Spanish, for /es/llms.txt. Set it once the page has its
  // Spanish body: it is what marks the page as translated (see above).
  esSummary?: string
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
      {
        slug: 'introduction',
        en: 'Introduction',
        es: 'Introducción',
        summary: 'What the API covers, how to get a token, and what it does not do yet.',
        esSummary: 'Qué cubre la API, cómo conseguir un token y qué no hace todavía.',
      },
      {
        slug: 'quickstart',
        en: 'Quickstart',
        es: 'Inicio rápido',
        summary: 'From nothing to a booked appointment: check the token, find or create the patient, find a free slot, book it.',
        esSummary: 'De cero a una cita reservada: comprueba el token, busca o crea al paciente, encuentra un hueco libre y resérvalo.',
      },
      {
        slug: 'authentication',
        en: 'Authentication',
        es: 'Autenticación',
        summary: 'Scoped bearer tokens: creating one, every scope, account scoping, 401 and 403 responses, and revoking a leaked token.',
        esSummary: 'Tokens bearer con permisos: cómo crear uno, todos los permisos, el alcance por cuenta, las respuestas 401 y 403 y cómo revocar un token filtrado.',
      },
      {
        slug: 'base-url',
        en: 'Base URL & versioning',
        es: 'URL base y versiones',
        summary: 'The single base URL, what may change within a version, response headers, and conventions (UTC timestamps, money in cents, UUIDs).',
        esSummary: 'La URL base única, qué puede cambiar dentro de una versión, las cabeceras de respuesta y las convenciones (fechas en UTC, importes en céntimos, UUID).',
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
        esSummary: 'Cómo se relacionan pacientes, citas, bonos, recibos, pagos y facturas de VeriFactu, y cuáles lee y escribe la API.',
      },
      {
        slug: 'booking',
        en: 'Booking appointments',
        es: 'Reservar citas',
        summary: 'Free slots, the calendar rules a booking is held to, and what happens when someone else takes the slot first.',
        esSummary: 'Huecos libres, las reglas de la agenda que se aplican a una reserva y qué pasa cuando otra persona coge el hueco antes.',
      },
      {
        slug: 'testing',
        en: 'Testing your integration',
        es: 'Probar tu integración',
        summary: 'Getting a test clinic, tagging test records with metadata, and starting with ten records before the whole clinic.',
        esSummary: 'Cómo conseguir una clínica de prueba, marcar los registros de prueba con metadatos y empezar con diez registros antes que con la clínica entera.',
      },
      {
        slug: 'security',
        en: 'Security',
        es: 'Seguridad',
        summary: 'What QuiroFlow guarantees, what your integration must do, and a checklist before going live.',
        esSummary: 'Qué garantiza QuiroFlow, qué tiene que hacer tu integración y una lista de comprobación antes de salir a producción.',
      },
      {
        slug: 'migrating',
        en: 'Migrating to QuiroFlow',
        es: 'Migrar a QuiroFlow',
        summary: 'What Settings › Import brings in without code (PracticeHub, Quirocitas, QuiroHiro, Stripe, CSV) and what to move over the API.',
        esSummary: 'Lo que Ajustes › Importar trae sin código (PracticeHub, Quirocitas, QuiroHiro, Stripe, CSV) y lo que conviene pasar por la API.',
      },
      {
        slug: 'migrating-history',
        en: 'Migrating history',
        es: 'Migrar el historial',
        summary: 'Write a clinic’s past receipts, payments, clinical notes and files in from its old software. Migrated receipts never become facturas.',
        esSummary: 'Trae los recibos, pagos, notas clínicas y archivos pasados de una clínica desde su programa anterior. Los recibos migrados nunca se convierten en facturas.',
      },
      {
        slug: 'glossary',
        en: 'Spanish–English glossary',
        es: 'Glosario español–inglés',
        summary: 'Bono, recibo, factura, ficha, alta, primera visita and the other Spanish clinic words the API and the app use.',
        esSummary: 'Bono, recibo, factura, ficha, alta, primera visita y las demás palabras de clínica en español que usan la API y la app.',
      },
    ],
  },
  {
    en: 'Core concepts',
    es: 'Conceptos básicos',
    tab: 'reference',
    pages: [
      {
        slug: 'pagination',
        en: 'Pagination',
        es: 'Paginación',
        summary: 'The list envelope (total_entries, data, links), page and page_size, and following links.next.',
        esSummary: 'El sobre de las listas (total_entries, data, links), page y page_size, y cómo seguir links.next.',
      },
      {
        slug: 'filtering',
        en: 'Filtering & sorting',
        es: 'Filtrado y ordenación',
        summary: 'field=operator:value filters, every operator, combining filters, sorting with order, and why unknown filters are refused.',
        esSummary: 'Filtros field=operator:value, todos los operadores, cómo combinarlos, cómo ordenar con order y por qué se rechazan los filtros desconocidos.',
      },
      {
        slug: 'errors',
        en: 'Errors',
        es: 'Errores',
        summary: 'The error response shape and every status and error code the API returns.',
        esSummary: 'La forma de una respuesta de error y todos los estados y códigos de error que devuelve la API.',
      },
      {
        slug: 'rate-limits',
        en: 'Rate limits',
        es: 'Límites de uso',
        summary: 'Requests per window per token, the X-RateLimit headers, and what to do on a 429.',
        esSummary: 'Peticiones por ventana y por token, las cabeceras X-RateLimit y qué hacer ante un 429.',
      },
      {
        slug: 'idempotency',
        en: 'Safe retries',
        es: 'Reintentos seguros',
        summary: 'The Idempotency-Key header: retry a POST without creating something twice.',
        esSummary: 'La cabecera Idempotency-Key: reintenta un POST sin crear nada dos veces.',
      },
      {
        slug: 'metadata',
        en: 'Metadata',
        es: 'Metadatos',
        summary: 'Keep your own key/value pairs on patients and appointments, and filter lists on them.',
        esSummary: 'Guarda tus propios pares clave/valor en pacientes y citas, y filtra las listas por ellos.',
      },
      {
        slug: 'sync',
        en: 'Keeping in sync',
        es: 'Sincronización',
        summary: 'Keep a copy current: new and changed records, GET /deleted for what was deleted or merged, and finding records by your own keys.',
        esSummary: 'Mantén una copia al día: registros nuevos y cambiados, GET /deleted para lo que se borró o se fusionó, y cómo encontrar registros por tus propias claves.',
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
        esSummary: 'Todos los endpoints: método, ruta, permiso necesario, parámetros, campos filtrables, cuerpo de la petición y respuestas.',
      },
      {
        slug: 'webhooks',
        en: 'Webhooks',
        es: 'Webhooks',
        summary: 'Signed HTTP callbacks when patients, appointments and invoices change: events, payloads, verifying the signature, retries.',
        esSummary: 'Llamadas HTTP firmadas cuando cambian pacientes, citas y recibos: eventos, payloads, cómo verificar la firma y reintentos.',
      },
      {
        slug: 'changelog',
        en: 'Changelog',
        es: 'Registro de cambios',
        summary: 'Dated changes to the API, newest first.',
        esSummary: 'Cambios en la API con su fecha, del más reciente al más antiguo.',
      },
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
        esSummary: 'Conecta esta documentación a Claude, Claude Code, ChatGPT, Cursor o VS Code por MCP, instala el archivo de skill y lee cualquier página en Markdown.',
      },
      {
        slug: 'ai-assistants',
        en: 'Connect an AI assistant',
        es: 'Conectar un asistente de IA',
        summary: "The clinic MCP server: connect Claude, ChatGPT or any MCP client to a clinic's QuiroFlow with OAuth sign-in; it reads patients, appointments and free times as that person, read-only.",
        esSummary: 'El servidor MCP de la clínica: conecta Claude, ChatGPT o cualquier cliente MCP al QuiroFlow de una clínica iniciando sesión con OAuth; lee pacientes, citas y huecos libres como esa persona, solo lectura.',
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
// subdomain, /developers-prefixed on the app. Spanish adds /es after either.
export function devPortalPath(slug: string, onDevHost: boolean, lang: DevPortalLang = 'en') {
  const page = lang === 'es' ? `es/${slug}` : slug
  return onDevHost ? `/${page}` : `/developers/${page}`
}

// The slug and language of a portal URL, in any of its four shapes (/x,
// /es/x, /developers/x, /developers/es/x); null for anything else.
export function parseDevPortalPath(path: string): { slug: string; lang: DevPortalLang } | null {
  const match = path.match(/^\/(?:developers\/)?(?:(es)\/)?([a-z0-9-]+)\/?$/)
  if (!match || !DEV_PORTAL_SLUGS.includes(match[2]!)) return null
  return { slug: match[2]!, lang: match[1] === 'es' ? 'es' : 'en' }
}

export function devPortalHasSpanish(slug: string) {
  return !!DEV_PORTAL_PAGES.find((page) => page.slug === slug)?.esSummary
}

// The id a heading gets on a portal page, so a link (or a search hit from the
// docs MCP server) can point at a section. components/devportal/Page.vue gives
// the ids; server/utils/devPortalAi.ts links to them. Accents are dropped
// rather than turned into dashes, so "Autenticación" is #autenticacion.
export function headingAnchor(heading: string) {
  return heading
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/&amp;/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}
