import type { H3Event } from 'h3'
import type { JsonRpcRequest } from '~/server/utils/devPortalAi'
import { devPortalLlmsFull, devPortalLlmsTxt, devPortalMcpHandle, devPortalPageMarkdown, devPortalSkill, searchDocs } from '~/server/utils/devPortalAi'
import { DEV_PORTAL_SLUGS } from '~/utils/devPortal'

// The developer portal for AI tools (server/utils/devPortalAi.ts):
//
//   /llms.txt          index of every page, with a line on each
//   /llms-full.txt     every page in one file
//   /skill.md          a skill file for coding agents
//   /<slug>.md         one page as Markdown (also /developers/<slug>.md)
//   /es/...            llms.txt, llms-full.txt and <slug>.md in Spanish
//   /mcp               the docs MCP server (also /developers/mcp)
//   /developers/search the portal's own search box, as JSON
//
// A page asked for with `Accept: text/markdown` gets its Markdown too, which
// is how some agents ask for it.
//
// Middleware rather than files under server/routes because "<slug>.md" is a
// suffix match no route pattern expresses, and because it has to answer
// before the page renderer: on the docs host, middleware/account.global.ts
// sends every path it does not know to /introduction. It answers on both
// hosts, like the pages themselves, and lets everything else through after a
// couple of string checks.

const PAGE_MD = /^\/(?:developers\/)?(es\/)?([a-z0-9-]+)\.md$/
const PAGE_HTML = /^\/(?:developers\/)?(es\/)?([a-z0-9-]+)\/?$/
const SPANISH = /^\/(?:developers\/)?es\//

export default defineEventHandler(async (event) => {
  const path = event.path.split('?')[0]!

  if (path === '/mcp' || path === '/developers/mcp') return await mcp(event)

  if (event.method !== 'GET' && event.method !== 'HEAD') return

  // /llms.txt, /es/llms.txt, and each under /developers.
  const lang = SPANISH.test(path) ? 'es' : 'en'
  const file = path.replace(/^\/(?:developers\/)?(?:es\/)?(?=llms)/, '/')
  if (file === '/llms.txt') return send(event, 'text/plain', devPortalLlmsTxt(lang))
  if (file === '/llms-full.txt') return send(event, 'text/plain', await devPortalLlmsFull(lang))
  // The portal's own ⌘K search, the same ranking the MCP server's search tool
  // uses. Under /developers on both hosts: no page has that slug.
  if (path === '/developers/search') {
    const query = String(getQuery(event).q ?? '').slice(0, 200)
    const hits = query.trim() ? await searchDocs(query, 10, getQuery(event).lang === 'es' ? 'es' : 'en') : []
    setHeader(event, 'Cache-Control', 'public, max-age=300')
    return { hits: hits.map(({ slug, page, heading, url, snippet }) => ({ slug, page, heading, anchor: url.split('#')[1] ?? '', snippet: plainSnippet(snippet) })) }
  }

  if (path === '/skill.md' || path === '/developers/skill.md') {
    return send(event, 'text/markdown', devPortalSkill())
  }

  const markdownSlug = path.match(PAGE_MD)?.[2]
  const htmlSlug = path.match(PAGE_HTML)?.[2]
  const wantsMarkdown = !!htmlSlug && /^text\/markdown/i.test(getRequestHeader(event, 'accept') ?? '')
  const slug = markdownSlug ?? (wantsMarkdown ? htmlSlug : undefined)
  if (!slug || !DEV_PORTAL_SLUGS.includes(slug)) return

  const markdown = await devPortalPageMarkdown(slug, lang)
  if (markdown === null) return
  if (wantsMarkdown) setHeader(event, 'Vary', 'Accept')
  return send(event, 'text/markdown', markdown)
})

function send(event: H3Event, type: string, body: string) {
  setHeader(event, 'Content-Type', `${type}; charset=utf-8`)
  setHeader(event, 'Cache-Control', 'public, max-age=600')
  // Read by tools in browsers (an MCP inspector, a docs widget) as well as by
  // servers; everything here is public.
  setHeader(event, 'Access-Control-Allow-Origin', '*')
  return body
}

// Streamable HTTP transport, the stateless subset: every POST is answered with
// one JSON body, there are no sessions, and there is no server-to-client
// stream, so a GET is refused with 405 as the transport allows.
async function mcp(event: H3Event) {
  setHeader(event, 'Access-Control-Allow-Origin', '*')
  setHeader(event, 'Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
  setHeader(event, 'Access-Control-Allow-Headers', 'Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID')

  if (event.method === 'OPTIONS') {
    setResponseStatus(event, 204)
    return ''
  }

  setHeader(event, 'Content-Type', 'application/json; charset=utf-8')
  if (event.method !== 'POST') {
    setHeader(event, 'Allow', 'POST, OPTIONS')
    setResponseStatus(event, 405)
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32000, message: 'This is the QuiroFlow API docs MCP server. Connect an MCP client to this URL (Streamable HTTP, POST).' },
    }
  }

  let body: unknown
  try {
    body = await readBody(event)
  } catch {
    setResponseStatus(event, 400)
    return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }
  }

  // A batch (older protocol versions) is answered as a batch. Notifications
  // and the client's own responses get 202 and no body.
  const messages = (Array.isArray(body) ? body : [body]) as JsonRpcRequest[]
  const replies = (await Promise.all(messages.map((message) => devPortalMcpHandle(message ?? {})))).filter((reply) => reply !== null)
  if (!replies.length) {
    setResponseStatus(event, 202)
    return ''
  }
  return Array.isArray(body) ? replies : replies[0]
}

// The search box shows text, not Markdown: links keep their words, and table
// rules, fences and emphasis marks go. Underscores stay: they are in field
// names far more often than they are emphasis.
function plainSnippet(markdown: string) {
  return markdown
    .replace(/```[^\n]*\n[\s\S]*?(```|$)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\|?[\s|:-]+\|?$/gm, ' ')
    .replace(/[`*#>|\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220)
}
