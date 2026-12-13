import { API_BASE_URL, API_SCOPES, DEFAULT_PAGE_SIZE, HISTORY_FILE_MAX_BYTES, MAX_PAGE_SIZE, METADATA_MAX_KEYS, RATE_LIMIT_REQUESTS, RATE_LIMIT_WINDOW_SECONDS } from '~/utils/apiContract'
import type { DevPortalLang } from '~/utils/devPortal'
import { DEV_PORTAL_ORIGIN, DEV_PORTAL_PAGES, DEV_PORTAL_SECTIONS, devPortalHasSpanish, devPortalPath, headingAnchor } from '~/utils/devPortal'

// The developer portal, readable by AI tools: /llms.txt, /llms-full.txt,
// every page as /<slug>.md, a skill file, and a docs-only MCP server. Served
// by server/requestMiddleware/devportal-ai.ts.
//
// Each page's Markdown is made from the page itself, rendered by the app and
// converted, not from a second copy of its text. The pages read their numbers
// (scopes, rate limits, page sizes) from utils/apiContract.ts, so a Markdown
// copy kept by hand would drift from them; this way the Markdown cannot say
// anything the page does not. The reference is the exception: it is built from
// the OpenAPI document directly, because the page shows each endpoint's
// details only once it is opened, and an agent needs all of them.
//
// Spanish (utils/devPortal.ts) comes the same way: /es/<slug>.md is the Spanish
// page rendered and converted. A page with no Spanish yet answers its Spanish
// URL with its English Markdown, as the page itself does. /es/llms.txt indexes
// the Spanish pages; the skill file and the MCP server's own wording stay
// English, since they are read by agents, which read either language.
//
// The HTML libraries are imported inside the functions that use them: a
// top-level import here would load on every cold start of the server, whatever
// the request (CLAUDE.md, "A top-level import in server/utils").

const CACHE_MS = 10 * 60 * 1000
const markdownCache = new Map<string, { at: number; markdown: string }>()

export function devPortalPageBySlug(slug: string) {
  return DEV_PORTAL_PAGES.find((page) => page.slug === slug)
}

/** The page as Markdown, or null for a slug the portal does not have. */
export async function devPortalPageMarkdown(slug: string, asked: DevPortalLang = 'en'): Promise<string | null> {
  if (!devPortalPageBySlug(slug)) return null
  const lang: DevPortalLang = asked === 'es' && devPortalHasSpanish(slug) ? 'es' : 'en'

  const key = `${lang}:${slug}`
  const cached = markdownCache.get(key)
  if (cached && !import.meta.dev && Date.now() - cached.at < CACHE_MS) return cached.markdown

  const body = slug === 'reference' ? referenceMarkdown(await fetchOpenApi(), lang) : await renderedPageMarkdown(slug, lang)
  const markdown = `${body.trim()}\n\n${lang === 'es' ? 'Fuente' : 'Source'}: ${DEV_PORTAL_ORIGIN}${devPortalPath(slug, true, lang)}\n`
  markdownCache.set(key, { at: Date.now(), markdown })
  return markdown
}

async function renderedPageMarkdown(slug: string, lang: DevPortalLang) {
  // The app-host shape of the URL renders on any host, including the one this
  // in-process fetch goes to.
  const html = await $fetch<string>(devPortalPath(slug, false, lang), { responseType: 'text', headers: { accept: 'text/html' } })

  // node-html-parser 9 bundles css-select and css-what into its own dist, and
  // package.json overrides node-html-markdown onto that same copy. Keep it so:
  // with node-html-parser 6, css-select 5 require()d css-what, which is ESM-only
  // from 8.1.0, and the production function cannot require() ESM — every
  // /<slug>.md answered 500 (Sentry JAVASCRIPT-NUXT-3N).
  const [{ parse }, { NodeHtmlMarkdown }] = await Promise.all([import('node-html-parser'), import('node-html-markdown')])
  const article = parse(html, { comment: false }).querySelector('article')
  if (!article) throw createError({ statusCode: 500, statusMessage: `The ${slug} page rendered no <article>` })
  // Buttons and copy menus are for people; data-md-skip marks the rest of
  // what is there for people only, so none of it turns up as stray words.
  for (const node of article.querySelectorAll('[data-md-skip], button, script, style')) node.remove()

  const converter = new NodeHtmlMarkdown({ codeBlockStyle: 'fenced', maxConsecutiveNewlines: 2 })
  // Table cells only translate links and emphasis by default, so a parameter
  // name lost its backticks and ran into its type ("error.statusinteger").
  // Code keeps its backticks, and a block inside a cell becomes a clause.
  converter.tableCellTranslators.set('code', { noEscape: true, prefix: '`', postfix: '`' })
  converter.tableCellTranslators.set('p,div', { prefix: ' — ' })
  return tidy(absolutiseLinks(converter.translate(article.innerHTML)))
}

// Template whitespace leaves a space at either end of most paragraphs. Trimmed
// everywhere except inside code blocks, where indentation is the content.
function tidy(markdown: string) {
  let inFence = false
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence
        return line.trim()
      }
      return inFence ? line : line.trim()
    })
    .join('\n')
}

// The pages link with site-relative paths. Markdown is read away from the
// site, so every link has to say where it goes.
function absolutiseLinks(markdown: string) {
  const portalSlugs = new Set(DEV_PORTAL_PAGES.map((page) => page.slug))
  return markdown.replace(/\]\((\/[^)\s]*)\)/g, (_match, path: string) => {
    const portalPath = path.replace(/^\/developers(?=\/)/, '')
    const slug = portalPath.replace(/^\/es(?=\/)/, '').slice(1).split(/[#?]/)[0]!
    if (portalSlugs.has(slug)) return `](${DEV_PORTAL_ORIGIN}${portalPath})`
    return `](https://app.quiroflow.com${path})`
  })
}

// --- The reference, from the OpenAPI document --------------------------------

export interface SchemaNode {
  type?: string
  format?: string
  description?: string
  nullable?: boolean
  enum?: string[]
  required?: string[]
  properties?: Record<string, SchemaNode>
  items?: SchemaNode
  allOf?: SchemaNode[]
  $ref?: string
}
export interface OpenApiOperation {
  tags?: string[]
  summary?: string
  description?: string
  security?: Record<string, string[]>[]
  parameters?: { name: string; in: string; required?: boolean; description?: string; schema?: SchemaNode }[]
  requestBody?: { content?: Record<string, { schema?: SchemaNode }> }
  responses?: Record<string, { description?: string }>
}
export interface OpenApiDocument {
  info: { title: string; version: string; description?: string }
  servers: { url: string }[]
  tags: { name: string; description: string }[]
  paths: Record<string, Record<string, OpenApiOperation>>
  components: { schemas: Record<string, SchemaNode> }
}

const METHODS = ['get', 'post', 'patch', 'put', 'delete'] as const
const STEERING_PARAMS = ['page', 'page_size', 'order']

export async function fetchOpenApi() {
  return await $fetch<OpenApiDocument>('/api/public/v1/openapi.json')
}

// The reference's own words. What each endpoint does, its parameters and its
// responses come from the OpenAPI document, which is in English.
const REFERENCE_WORDS = {
  en: {
    title: 'Endpoints',
    intro: (base: string) =>
      `Base URL \`${base}\`. Every endpoint needs a bearer token; the scope each one requires is listed with it. The machine-readable contract is the OpenAPI 3.1 document at ${API_BASE_URL}/openapi.json.`,
    scope: 'Scope',
    parameters: 'Parameters:',
    header: '| Name | In | Type | Required | Description |',
    yes: 'yes',
    no: 'no',
    filterable: 'Filterable fields (see Filtering & sorting):',
    body: 'Request body (JSON):',
    bodyMultipart: 'Request body (multipart/form-data):',
    bodyHeader: '| Field | Type | Required | Description |',
    responses: 'Responses:',
  },
  es: {
    title: 'Endpoints',
    intro: (base: string) =>
      `URL base \`${base}\`. Todos los endpoints necesitan un token bearer; junto a cada uno está el permiso que exige. El contrato completo, para máquinas, es el documento OpenAPI 3.1 en ${API_BASE_URL}/openapi.json. La descripción de cada endpoint, de sus parámetros y de sus respuestas sale de ese documento y está en inglés.`,
    scope: 'Permiso',
    parameters: 'Parámetros:',
    header: '| Nombre | En | Tipo | Obligatorio | Descripción |',
    yes: 'sí',
    no: 'no',
    filterable: 'Campos filtrables (ver Filtrado y ordenación):',
    body: 'Cuerpo de la petición (JSON):',
    bodyMultipart: 'Cuerpo de la petición (multipart/form-data):',
    bodyHeader: '| Campo | Tipo | Obligatorio | Descripción |',
    responses: 'Respuestas:',
  },
}

function referenceMarkdown(spec: OpenApiDocument, lang: DevPortalLang = 'en') {
  const words = REFERENCE_WORDS[lang]
  const refName = (ref?: string) => ref?.split('/').pop() ?? ''
  const resolve = (schema: SchemaNode | undefined, depth = 0): SchemaNode | undefined => {
    if (!schema || depth > 4) return schema
    if (schema.$ref) return resolve(spec.components.schemas[refName(schema.$ref)], depth + 1)
    if (schema.allOf) {
      const merged: SchemaNode = { type: 'object', properties: {}, required: [] }
      for (const part of schema.allOf) {
        const resolved = resolve(part, depth + 1)
        Object.assign(merged.properties!, resolved?.properties ?? {})
        merged.required!.push(...(resolved?.required ?? []))
      }
      return merged
    }
    return schema
  }
  const typeLabel = (node: SchemaNode): string => {
    if (node.enum) return node.enum.map((v) => `"${v}"`).join(' \\| ')
    if (node.$ref) return refName(node.$ref)
    if (node.type === 'array') return `${node.items ? typeLabel(node.items) : 'any'}[]`
    const base = node.format === 'uuid' ? 'uuid' : node.format === 'date-time' ? 'timestamp' : (node.type ?? 'any')
    return node.nullable ? `${base} \\| null` : base
  }
  const cell = (value: string) => value.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')

  const out: string[] = [`# ${words.title}`, '', words.intro(spec.servers[0]?.url ?? API_BASE_URL)]

  for (const tag of spec.tags) {
    const operations = Object.entries(spec.paths)
      .flatMap(([path, item]) => METHODS.filter((method) => item[method]).map((method) => ({ path, method, op: item[method]! })))
      .filter((entry) => entry.op.tags?.includes(tag.name))
    if (!operations.length) continue

    out.push('', `## ${tag.name}`, '', tag.description)
    for (const { path, method, op } of operations) {
      const scope = op.security?.[0]?.bearerAuth?.[0]
      out.push('', `### ${method.toUpperCase()} ${path}`, '')
      if (op.summary) out.push(op.summary.endsWith('.') ? op.summary : `${op.summary}.`, '')
      if (scope) out.push(`${words.scope}: \`${scope}\``, '')
      if (op.description) out.push(op.description, '')

      const params = op.parameters ?? []
      const steering = params.filter((p) => p.in !== 'query' || STEERING_PARAMS.includes(p.name) || p.required)
      const filterable = params.filter((p) => p.in === 'query' && !STEERING_PARAMS.includes(p.name) && !p.required).map((p) => `\`${p.name}\``)
      if (steering.length) {
        out.push(words.parameters, '', words.header, '| --- | --- | --- | --- | --- |')
        for (const p of steering) {
          out.push(`| \`${p.name}\` | ${p.in} | ${p.schema ? typeLabel(p.schema) : 'string'} | ${p.required ? words.yes : words.no} | ${cell(p.description ?? '')} |`)
        }
        out.push('')
      }
      if (filterable.length) out.push(`${words.filterable} ${filterable.join(', ')}`, '')

      const multipart = !!op.requestBody?.content?.['multipart/form-data']
      const body = resolve((op.requestBody?.content?.['application/json'] ?? op.requestBody?.content?.['multipart/form-data'])?.schema)
      if (body?.properties) {
        out.push(multipart ? words.bodyMultipart : words.body, '')
        if (body.description) out.push(body.description, '')
        out.push(words.bodyHeader, '| --- | --- | --- | --- |')
        for (const [name, node] of Object.entries(body.properties)) {
          out.push(`| \`${name}\` | ${typeLabel(node)} | ${body.required?.includes(name) ? words.yes : words.no} | ${cell(node.description ?? '')} |`)
        }
        out.push('')
      }

      const responses = Object.entries(op.responses ?? {})
      if (responses.length) {
        out.push(words.responses, '')
        for (const [status, response] of responses) out.push(`- \`${status}\`: ${cell(response.description ?? '')}`)
      }
    }
  }
  return out.join('\n')
}

// --- llms.txt and the whole site as one file ---------------------------------

export function devPortalLlmsTxt(lang: DevPortalLang = 'en') {
  if (lang === 'es') return spanishLlmsTxt()
  const lines = [
    '# QuiroFlow API',
    '',
    `> A REST API over the data in a QuiroFlow chiropractic clinic: patients, appointments and free slots, practitioners, invoices and payments, leads, WhatsApp sending and webhooks. Base URL ${API_BASE_URL}; bearer tokens with per-resource scopes; ${RATE_LIMIT_REQUESTS} requests per ${RATE_LIMIT_WINDOW_SECONDS} seconds per token; UTC timestamps; money in integer cents.`,
    '',
    `Every page below is Markdown. The whole site is one file at ${DEV_PORTAL_ORIGIN}/llms-full.txt, and ${DEV_PORTAL_ORIGIN}/skill.md tells a coding agent how to use the API. The docs are also an MCP server at ${DEV_PORTAL_ORIGIN}/mcp (documentation only, no clinic data). The same documentation in Spanish is indexed at ${DEV_PORTAL_ORIGIN}/es/llms.txt.`,
  ]
  for (const section of DEV_PORTAL_SECTIONS) {
    lines.push('', `## ${section.en}`, '')
    for (const page of section.pages) lines.push(`- [${page.en}](${DEV_PORTAL_ORIGIN}/${page.slug}.md): ${page.summary}`)
  }
  lines.push('', '## Optional', '', `- [OpenAPI 3.1 document](${API_BASE_URL}/openapi.json): the machine-readable contract the reference is built from`, `- [Postman collection](${API_BASE_URL}/postman.json): every endpoint, generated from the OpenAPI document, with a bearer-token variable`)
  return `${lines.join('\n')}\n`
}

// Lists only the pages that have their Spanish; the rest are named once at
// the end, in English, so an agent reading Spanish still finds them.
function spanishLlmsTxt() {
  const lines = [
    '# API de QuiroFlow',
    '',
    `> Una API REST sobre los datos de una clínica quiropráctica en QuiroFlow: pacientes, citas y huecos libres, profesionales, recibos y pagos, leads, envío por WhatsApp y webhooks. URL base ${API_BASE_URL}; tokens bearer con permisos por recurso; ${RATE_LIMIT_REQUESTS} peticiones cada ${RATE_LIMIT_WINDOW_SECONDS} segundos por token; fechas en UTC; importes en céntimos enteros.`,
    '',
    `Cada página de abajo está en Markdown. Toda la documentación en español está en un solo archivo en ${DEV_PORTAL_ORIGIN}/es/llms-full.txt. ${DEV_PORTAL_ORIGIN}/skill.md (en inglés) le explica a un agente de código cómo usar la API, y la documentación es también un servidor MCP en ${DEV_PORTAL_ORIGIN}/mcp (solo documentación, ningún dato de clínicas). El índice en inglés está en ${DEV_PORTAL_ORIGIN}/llms.txt.`,
  ]
  const untranslated: string[] = []
  for (const section of DEV_PORTAL_SECTIONS) {
    const pages = section.pages.filter((page) => page.esSummary)
    untranslated.push(...section.pages.filter((page) => !page.esSummary).map((page) => `- [${page.en}](${DEV_PORTAL_ORIGIN}/${page.slug}.md): ${page.summary}`))
    if (!pages.length) continue
    lines.push('', `## ${section.es}`, '')
    for (const page of pages) lines.push(`- [${page.es}](${DEV_PORTAL_ORIGIN}/es/${page.slug}.md): ${page.esSummary}`)
  }
  if (untranslated.length) lines.push('', '## Todavía solo en inglés', '', ...untranslated)
  lines.push('', '## Opcional', '', `- [Documento OpenAPI 3.1](${API_BASE_URL}/openapi.json): el contrato completo, para máquinas, del que sale la referencia (en inglés)`, `- [Colección de Postman](${API_BASE_URL}/postman.json): todos los endpoints, generada a partir del documento OpenAPI, con una variable para el token`)
  return `${lines.join('\n')}\n`
}

export async function devPortalLlmsFull(lang: DevPortalLang = 'en') {
  const pages = await Promise.all(DEV_PORTAL_PAGES.map((page) => devPortalPageMarkdown(page.slug, lang)))
  return `${pages.filter(Boolean).join('\n\n---\n\n')}\n`
}

// --- Skill file ----------------------------------------------------------------

// What an agent needs to call the API correctly, in one page. Written for a
// coding agent, not a person: the rules that are easy to get wrong come first.
// Every number comes from utils/apiContract.ts, like the pages'.
export function devPortalSkill() {
  const scopes = API_SCOPES.map((scope) => `\`${scope.key}\``).join(', ')
  return `---
name: quiroflow-api
description: Build integrations against the QuiroFlow API (patients, appointments, free slots, practitioners, invoices, payments, leads, WhatsApp, webhooks) for a chiropractic clinic that uses QuiroFlow. Use when writing code that calls ${API_BASE_URL} or receives QuiroFlow webhooks.
---

# QuiroFlow API

QuiroFlow is practice-management software for chiropractic clinics. Its API is REST over HTTPS with JSON bodies. Full documentation: ${DEV_PORTAL_ORIGIN} (every page also as Markdown, e.g. ${DEV_PORTAL_ORIGIN}/authentication.md; the whole site at ${DEV_PORTAL_ORIGIN}/llms-full.txt). Look things up there rather than guessing.

## Rules that are easy to get wrong

- **One base URL for every clinic:** \`${API_BASE_URL}\`. The token decides which clinic; there is no clinic id or region in the URL.
- **Auth:** \`Authorization: Bearer qf_live_…\`. The clinic creates tokens in QuiroFlow under Settings → Developers → API & Tokens; each is shown once. Keep tokens server-side: never in a browser bundle or a mobile app.
- **Scopes are per resource** and fixed when the token is created: ${scopes}. A missing scope is a \`403\` that names it; the fix is a new token, not a retry.
- **Money is integer cents** in fields ending \`_cents\` (\`4500\` is €45.00). Never send or expect floats.
- **Timestamps are UTC ISO 8601** both ways. Responses use \`+00:00\`; requests may use \`Z\` or an offset. Only a clinic's opening hours are wall-clock strings, in the clinic's \`timezone\`.
- **Ids are UUIDs.** An id from another clinic behaves exactly like one that does not exist (\`404\`).
- **Unknown filters and fields are refused** with \`400 invalid_request\`, never silently ignored. Check the reference for the field list instead of guessing.
- **Your own ids:** patients and appointments take an \`external_reference\`, unique per clinic. A second record with the same one is a \`409 conflict\`, so it is safe to retry a create that carries it.
- **metadata** on patients and appointments holds your own key/value pairs (strings only, ${METADATA_MAX_KEYS} keys at most). A \`PATCH\` merges the keys sent; a key set to \`null\` is removed. Lists filter on it with \`metadata[key]=value\` (exact string match, several keys ANDed); to look one record up by your own id, prefer \`external_reference\`.

## Reading lists

- Envelope: \`{ "total_entries", "data": [...], "links": { "self", "next", "previous" } }\`.
- \`page_size\` defaults to ${DEFAULT_PAGE_SIZE}, maximum ${MAX_PAGE_SIZE} (larger values are clamped). Loop on \`links.next\` until it is \`null\`; it carries your filters forward.
- Filters are \`field=operator:value\` with \`eq\` (default), \`ne\`, \`gt\`, \`gte\`, \`lt\`, \`lte\`, \`like\`, \`in\`, \`not-in\`, \`between\`, \`null\`, \`not-null\`. Each field may appear once; for a range on one field use \`between:from,to\`.
- Sort with \`order=field.asc\` or \`order=field.desc\`, on fields the reference lists as sortable.
- To count, send the filters with \`page_size=1\` and read \`total_entries\`.

## Booking

1. \`GET /practitioners\`, \`GET /appointment-types\` and \`GET /clinics\` for the ids.
2. \`GET /availability\` for slots that are really free: it applies the clinic's own hours, durations and booking rules.
3. \`POST /appointments\` with a slot it returned. The checks run again on create, so a slot taken in the meantime is a \`409\`.

## Keeping a copy in sync

- Deletions: \`GET /deleted?since=<ISO>\` lists patients and appointments deleted at or after \`since\` (\`id\`, \`type\`, \`deleted_at\`, oldest first; \`type=patient|appointment\` narrows it). Store the last \`deleted_at\` you processed and pass it next time; an id may come back twice, so make the delete idempotent.
- A patient merged into another is listed as deleted; their appointments move to the surviving patient and keep their ids.
- A cancelled appointment is **not** deleted: it stays in \`GET /appointments\` with \`status: "cancelled"\`.
- Each type needs the read scope of the records themselves (\`patients:read\`, \`appointments:read\`).

## Errors and retries

- Every error is \`{ "error": { "status", "code", "message", "field"?, "request_id" } }\`. Branch on \`code\`; \`message\` is for people and may be reworded.
- Retry only \`429\` (wait \`Retry-After\` seconds) and \`5xx\` (exponential backoff). Never retry \`400\`, \`401\`, \`403\`, \`404\` or \`409\`: they fail the same way again.
- Send an \`Idempotency-Key\` header (a UUID made before the first attempt, reused on every retry) with every \`POST\`. A retry then returns the first answer (\`Idempotent-Replayed: true\`) instead of creating a second patient or booking. A \`409\` with \`field: "Idempotency-Key"\` means the first request is still running (retry shortly) or the key was used for another body (make a new key).
- To check a token, call \`GET /me\`: its account, scopes and expiry. Any valid token may call it.
- Rate limit: ${RATE_LIMIT_REQUESTS} requests per ${RATE_LIMIT_WINDOW_SECONDS} seconds **per token**. Every response carries \`X-RateLimit-Limit\`, \`X-RateLimit-Remaining\` and \`X-RateLimit-Reset\`.
- Log \`X-QuiroFlow-Request-Id\`, never response bodies: they hold patient data.

## Migrating a clinic's history

- \`POST /history/invoices\`, \`/history/payments\` (scope \`billing_history:write\`), \`/history/notes\` and \`/history/files\` (scope \`clinical_history:write\`) write the past in, marked as imported exactly like QuiroFlow's own importers. They are for history only: a date in the future is a \`400\`.
- **A migrated invoice is a receipt, never a factura.** It is not numbered in the clinic's series, not signed, not sent to the AEAT and never enters the VeriFactu chain. Do not try to make facturas through these endpoints, and do not promise a clinic that migrated receipts are fiscal records.
- \`external_reference\` is **required** on every history write and unique per clinic: a second write with it is a \`409\`, so a migration can be re-run from the top safely.
- Order: patients (\`POST /patients\`), then past appointments (\`POST /appointments\` with status \`completed\`), then invoices, then payments with their \`invoice_id\`, then notes (with \`appointment_id\` when the note belongs to a visit) and files.
- An invoice keeps the \`status\` you send (\`paid\`, \`unpaid\`, \`void\`); a payment never changes it. \`unpaid\` means the patient still owes it.
- A payment's \`method\` is a key of the clinic's payment methods (\`cash\`, \`card\`, \`other\`…); \`credit\` is refused. Negative amounts are refunds.
- Files go as \`multipart/form-data\` (part \`file\` plus text parts), at most ${HISTORY_FILE_MAX_BYTES / 1024 / 1024} MB each.
- Clinical writes also need the token's maker to be an owner or able to see and edit visit notes; otherwise \`403\`.

## Webhooks

- The clinic subscribes an HTTPS endpoint in QuiroFlow and picks the events (\`patient.*\`, \`appointment.*\`, \`invoice.paid\`).
- Verify \`X-QuiroFlow-Signature\` (HMAC-SHA256 of the **raw** body with the endpoint's secret, compared in constant time) before parsing the JSON.
- Handle each delivery idempotently and answer quickly with a \`2xx\`; do slow work afterwards.

## What the API does not do yet

The Introduction page lists it (${DEV_PORTAL_ORIGIN}/introduction.md). Do not try to reach those things through other endpoints.
`
}

// --- Docs MCP server -------------------------------------------------------------

// A Model Context Protocol server over these docs, for coding tools (Claude
// Code, Cursor, VS Code, Claude, ChatGPT). Streamable HTTP with plain JSON
// responses and no sessions: every tool is a stateless read of public pages,
// so there is nothing to stream and nothing to remember between calls. It
// reads the documentation and nothing else -- no clinic, no token, no patient
// data.

export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const MCP_INSTRUCTIONS =
  'Documentation for the QuiroFlow API. Search it with search_quiroflow_docs, read a whole page with read_quiroflow_doc, and read the exact contract with get_quiroflow_openapi. ' +
  'Answer from these pages rather than from memory. This server sees documentation only: it cannot reach any clinic or its data. ' +
  'The documentation is in English and Spanish (the same content): pass language "es" to search or read the Spanish pages.'

// Both tools take it; the English is the default, and what a page with no
// Spanish yet is read in.
const LANGUAGE_ARG = {
  type: 'string',
  enum: ['en', 'es'],
  description: 'The language of the pages: "en" (default) or "es" for Spanish. The content is the same.',
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }

const MCP_TOOLS = [
  {
    name: 'search_quiroflow_docs',
    title: 'Search the QuiroFlow API docs',
    description:
      'Search every page of the QuiroFlow API documentation. Returns the best-matching sections, each with its page, heading, link and the start of its text. ' +
      'Searches the English pages unless language is "es"; a query that matches nothing in English is tried on the Spanish pages.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look for, e.g. "webhook signature" or "filter appointments by date".' },
        language: LANGUAGE_ARG,
      },
      required: ['query'],
    },
    annotations: READ_ONLY,
  },
  {
    name: 'read_quiroflow_doc',
    title: 'Read a QuiroFlow API docs page',
    description: `Read one documentation page in full, as Markdown. Pages: ${DEV_PORTAL_PAGES.map((page) => page.slug).join(', ')}.`,
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'string', description: 'The page slug (e.g. "authentication") or its URL; a /es/ URL reads the Spanish page.' },
        language: LANGUAGE_ARG,
      },
      required: ['page'],
    },
    annotations: READ_ONLY,
  },
  {
    name: 'get_quiroflow_openapi',
    title: 'Read the QuiroFlow OpenAPI document',
    description:
      'The OpenAPI 3.1 document for the QuiroFlow API. Give a path (e.g. "/appointments") for that path\'s operations only, or a schema name (e.g. "Patient") for one component schema; with neither, the whole document.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'An API path from the document, e.g. "/appointments/{id}".' },
        schema: { type: 'string', description: 'A component schema name, e.g. "Appointment".' },
      },
    },
    annotations: READ_ONLY,
  },
]

const MCP_RESOURCES = [
  { uri: 'quiroflow-docs://skill.md', name: 'skill', title: 'QuiroFlow API skill file', description: 'How to use the QuiroFlow API correctly, in one page.', mimeType: 'text/markdown' },
  { uri: 'quiroflow-docs://llms.txt', name: 'llms.txt', title: 'Page index', description: 'Every documentation page with a one-line summary.', mimeType: 'text/plain' },
  ...DEV_PORTAL_PAGES.map((page) => ({
    uri: `quiroflow-docs://pages/${page.slug}.md`,
    name: page.slug,
    title: page.en,
    description: page.summary,
    mimeType: 'text/markdown',
  })),
  { uri: 'quiroflow-docs://es/llms.txt', name: 'es/llms.txt', title: 'Índice de páginas', description: 'Cada página de la documentación en español, con una línea sobre ella.', mimeType: 'text/plain' },
  ...DEV_PORTAL_PAGES.filter((page) => page.esSummary).map((page) => ({
    uri: `quiroflow-docs://pages/es/${page.slug}.md`,
    name: `es/${page.slug}`,
    title: page.es,
    description: page.esSummary!,
    mimeType: 'text/markdown',
  })),
]

export interface JsonRpcRequest {
  jsonrpc?: unknown
  id?: string | number | null
  method?: unknown
  params?: Record<string, unknown>
}

export type JsonRpcResponse = { jsonrpc: '2.0'; id: string | number | null } & ({ result: unknown } | { error: { code: number; message: string } })

/** Answers one JSON-RPC message. Returns null for a notification, which gets no reply. */
export async function devPortalMcpHandle(message: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  const id = message.id ?? null
  const ok = (result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result })
  const fail = (code: number, reason: string): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message: reason } })

  if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return fail(-32600, 'Invalid JSON-RPC request')
  if (message.id === undefined) return null

  switch (message.method) {
    case 'initialize': {
      const asked = String(message.params?.protocolVersion ?? '')
      return ok({
        protocolVersion: MCP_PROTOCOL_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: { name: 'quiroflow-docs', title: 'QuiroFlow API docs', version: '1.0.0' },
        instructions: MCP_INSTRUCTIONS,
      })
    }
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: MCP_TOOLS })
    case 'resources/list':
      return ok({ resources: MCP_RESOURCES })
    case 'resources/templates/list':
      return ok({ resourceTemplates: [] })
    case 'prompts/list':
      return ok({ prompts: [] })
    case 'resources/read': {
      const uri = String(message.params?.uri ?? '')
      const contents = await readMcpResource(uri)
      if (contents === null) return fail(-32002, `Resource not found: ${uri}`)
      const resource = MCP_RESOURCES.find((r) => r.uri === uri)
      return ok({ contents: [{ uri, mimeType: resource?.mimeType ?? 'text/markdown', text: contents }] })
    }
    case 'tools/call': {
      const name = String(message.params?.name ?? '')
      const args = (message.params?.arguments ?? {}) as Record<string, unknown>
      if (!MCP_TOOLS.some((tool) => tool.name === name)) return fail(-32602, `Unknown tool: ${name}`)
      try {
        return ok(await callMcpTool(name, args))
      } catch (error) {
        return ok(toolText(`The documentation could not be read: ${(error as Error).message}`, true))
      }
    }
    default:
      return fail(-32601, `Method not found: ${message.method}`)
  }
}

async function readMcpResource(uri: string) {
  if (uri === 'quiroflow-docs://skill.md') return devPortalSkill()
  if (uri === 'quiroflow-docs://llms.txt') return devPortalLlmsTxt()
  if (uri === 'quiroflow-docs://es/llms.txt') return devPortalLlmsTxt('es')
  const match = uri.match(/^quiroflow-docs:\/\/pages\/(es\/)?([a-z0-9-]+)\.md$/)
  return match ? await devPortalPageMarkdown(match[2]!, match[1] ? 'es' : 'en') : null
}

function toolText(value: string, isError = false) {
  return { content: [{ type: 'text', text: value }], ...(isError ? { isError: true } : {}) }
}

async function callMcpTool(name: string, args: Record<string, unknown>) {
  const language: DevPortalLang | undefined = args.language === 'es' ? 'es' : args.language === 'en' ? 'en' : undefined

  if (name === 'read_quiroflow_doc') {
    const asked = String(args.page ?? '').trim()
    // A slug, or any URL shape of a page: /x, /x.md, /developers/x, /es/x, x#anchor.
    const path = asked
      .replace(/^https?:\/\/[^/]+/, '')
      .replace(/^\/(developers\/)?/, '')
      .replace(/[#?].*$/, '')
      .replace(/\.md$/, '')
    const slug = path.replace(/^es\//, '')
    const markdown = await devPortalPageMarkdown(slug, language ?? (path.startsWith('es/') ? 'es' : 'en'))
    if (!markdown) return toolText(`There is no page "${asked}". Pages: ${DEV_PORTAL_PAGES.map((page) => page.slug).join(', ')}.`, true)
    return toolText(markdown)
  }

  if (name === 'search_quiroflow_docs') {
    const query = String(args.query ?? '').trim()
    if (!query) return toolText('Give a query to search for.', true)
    // A query in Spanish finds nothing on the English pages, so with no
    // language asked for, those get a second try in Spanish.
    let hits = await searchDocs(query, 8, language ?? 'en')
    if (!hits.length && !language) hits = await searchDocs(query, 8, 'es')
    if (!hits.length) return toolText(`Nothing in the QuiroFlow API docs matches "${query}". Try other words, or read a page with read_quiroflow_doc.`)
    return toolText(hits.map((hit) => `## ${hit.page} › ${hit.heading}\n${hit.url}\n\n${hit.snippet}`).join('\n\n---\n\n'))
  }

  // get_quiroflow_openapi
  const spec = await fetchOpenApi()
  const path = typeof args.path === 'string' ? args.path.trim() : ''
  const schema = typeof args.schema === 'string' ? args.schema.trim() : ''
  if (path) {
    const item = spec.paths[path]
    if (!item) return toolText(`There is no path "${path}". Paths: ${Object.keys(spec.paths).join(', ')}.`, true)
    return toolText(JSON.stringify({ [path]: item }, null, 2))
  }
  if (schema) {
    const found = spec.components.schemas[schema]
    if (!found) return toolText(`There is no schema "${schema}". Schemas: ${Object.keys(spec.components.schemas).join(', ')}.`, true)
    return toolText(JSON.stringify({ [schema]: found }, null, 2))
  }
  return toolText(JSON.stringify(spec, null, 2))
}

export interface DocSearchHit {
  slug: string
  page: string
  heading: string
  url: string
  snippet: string
  score: number
}

// Lower case without accents, so "autenticacion" finds "Autenticación".
function fold(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** Ranks the sections (## and ### headings) of every page, in one language, against a query. */
export async function searchDocs(query: string, limit = 8, lang: DevPortalLang = 'en'): Promise<DocSearchHit[]> {
  const terms = fold(query)
    .split(/[^\p{L}\p{N}_.-]+/u)
    .filter((term) => term.length > 1)
  if (!terms.length) return []

  const pages = await Promise.all(DEV_PORTAL_PAGES.map(async (page) => ({ page, markdown: await devPortalPageMarkdown(page.slug, lang) })))
  const hits: DocSearchHit[] = []
  for (const { page, markdown } of pages) {
    if (!markdown) continue
    // A page with no Spanish answers in English (devPortalPageMarkdown), and
    // its title and links follow what it answered in.
    const shown: DevPortalLang = lang === 'es' && page.esSummary ? 'es' : 'en'
    const title = shown === 'es' ? page.es : page.en
    const pageUrl = `${DEV_PORTAL_ORIGIN}${devPortalPath(page.slug, true, lang)}`
    for (const section of markdown.split(/\n(?=#{2,3} )/)) {
      const heading = section.match(/^#{1,3} (.+)$/m)?.[1]?.trim() ?? title
      const haystack = fold(section)
      const foldedHeading = fold(heading)
      const foldedTitle = fold(title)
      // Each term scores by how often it appears (capped, so one long code
      // sample does not win alone) and more in the heading. A section that
      // covers every term beats one that repeats a single term: "webhook
      // signature" should land on Verifying the signature, not on the
      // Webhooks intro. The page's own title counts towards coverage.
      //
      // The intro's heading IS the page title, which already counts for
      // every section of the page, so it earns the heading bonus only when
      // the query names nothing but the page ("webhooks"). Otherwise an intro
      // that happens to mention every term outranks the section about them:
      // the Spanish Webhooks intro says "secreto de firma", and "firma
      // webhook" landed there instead of on Verificar la firma.
      const isTop = section.startsWith('# ')
      const headingCounts = !isTop || terms.every((term) => foldedTitle.includes(term))
      let score = 0
      let covered = 0
      for (const term of terms) {
        const count = haystack.split(term).length - 1
        const inTitle = foldedTitle.includes(term)
        if (count || inTitle) covered++
        if (count) score += Math.min(count, 5) + (headingCounts && foldedHeading.includes(term) ? 6 : 0)
      }
      if (!score) continue
      score *= (covered / terms.length) ** 2
      hits.push({
        slug: page.slug,
        page: title,
        heading: isTop ? title : heading,
        url: `${pageUrl}${isTop ? '' : `#${headingAnchor(heading)}`}`,
        snippet: section.replace(/^#{1,3} .+\n+/, '').replace(/\n\n(?:Source|Fuente): \S+\s*$/, '').slice(0, 700).trim(),
        score,
      })
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}
