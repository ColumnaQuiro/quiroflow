import { DEV_PORTAL_PAGES, DEV_PORTAL_SLUGS, DEV_PORTAL_TABS, devPortalTabOf } from '../../../utils/devPortal'

describe('Developer portal', () => {
  it('smoke-tests the developer portal, at both of the URL shapes it is served at', () => {
    cy.clearCookies()

    // /developers is the section root and has no content of its own.
    cy.visit('/developers')
    cy.location('pathname').should('eq', '/developers/introduction')

    // The layout rendered, with the page's own tab the active one -- the
    // sidebar under it shows that tab's pages only.
    const tabsShow = (slug: string) => {
      const tab = DEV_PORTAL_TABS.find((t) => t.key === devPortalTabOf(slug))!
      cy.contains('nav[aria-label="Documentation"] a[aria-current="page"]', tab.en).should('be.visible')
    }

    for (const slug of DEV_PORTAL_SLUGS) {
      cy.visit(`/developers/${slug}`)
      cy.location('pathname').should('eq', `/developers/${slug}`)
      tabsShow(slug)

      // The prefix-free alias, which is what developers.quiroflow.com serves.
      // Registered by the pages:extend hook in nuxt.config.ts -- if that
      // stops working the docs subdomain 404s, and nothing else would catch
      // it because the app host keeps working either way.
      cy.visit(`/${slug}`)
      cy.location('pathname').should('eq', `/${slug}`)
      tabsShow(slug)
    }
  })

  // robots.txt is host-dependent (server/routes/robots.txt.get.ts) and a
  // regression here is invisible: the portal keeps rendering perfectly while
  // quietly being uncrawlable, which is how it shipped the first time.
  it('serves robots.txt and the sitemap per host', () => {
    cy.request('/robots.txt').then((res) => {
      // The app host invites the crawl on purpose. It said `Disallow: /`
      // until the login page turned up in Google anyway: a disallowed URL
      // still gets indexed when something links to it, and the crawler never
      // fetches the page, so the noindex inside it is never read. The refusal
      // is the X-Robots-Tag header below, which only works if the crawl is
      // allowed to happen.
      expect(res.body, 'app host must be crawlable for its noindex to be seen').to.contain('Allow: /')
      expect(res.body).not.to.contain('Disallow: /')
    })
    cy.request({ url: '/sitemap.xml', failOnStatusCode: false }).its('status').should('eq', 404)

    // The docs subdomain, faked with a Host header -- the app is host-aware,
    // not port-aware, so this is the same code path developers.quiroflow.com hits.
    cy.request({ url: '/robots.txt', headers: { Host: 'developers.localtest.me' } }).then((res) => {
      expect(res.body, 'docs host must be crawlable').to.contain('Allow: /')
      expect(res.body).not.to.contain('Disallow: /')
      expect(res.body).to.contain('Sitemap: https://developers.quiroflow.com/sitemap.xml')
    })

    cy.request({ url: '/sitemap.xml', headers: { Host: 'developers.localtest.me' } }).then((res) => {
      expect(res.status).to.eq(200)
      for (const slug of DEV_PORTAL_SLUGS) {
        expect(res.body, `sitemap lists /${slug}`).to.contain(`https://developers.quiroflow.com/${slug}<`)
      }
    })
  })

  // The half that actually keeps the app out of the index, and the half a
  // rendering test can never notice is missing.
  it('sends noindex from the app host and never from the docs host', () => {
    cy.request('/login').then((res) => {
      expect(res.headers['x-robots-tag'], 'app host refuses indexing').to.contain('noindex')
    })
    // Not just HTML: an invoice PDF is served from this host too, and a meta
    // tag cannot say anything about a PDF.
    cy.request({ url: '/api/invoices/00000000-0000-0000-0000-000000000000/pdf', failOnStatusCode: false }).then((res) => {
      expect(res.headers['x-robots-tag']).to.contain('noindex')
    })
    cy.request({ url: '/authentication', headers: { Host: 'developers.localtest.me' } }).then((res) => {
      expect(res.headers['x-robots-tag'], 'the docs are meant to rank').to.be.undefined
    })
  })

  // The portal for AI tools (server/requestMiddleware/devportal-ai.ts). Every
  // one of these is read by a program, so a regression shows nowhere on screen.
  it('serves llms.txt, each page as Markdown, the skill file and the docs MCP server', () => {
    cy.request({ url: '/llms.txt', headers: { Host: 'developers.localtest.me' } }).then((res) => {
      expect(res.headers['content-type']).to.contain('text/plain')
      expect(res.body).to.match(/^# QuiroFlow API\n/)
      for (const slug of DEV_PORTAL_SLUGS) {
        expect(res.body, `llms.txt lists ${slug}`).to.contain(`https://developers.quiroflow.com/${slug}.md`)
      }
    })

    // Rendered from the page itself, so a numbered fact on the page (the
    // rate limit) has to come through, and nothing for people only (the
    // Copy page menu) may.
    cy.request('/developers/rate-limits.md').then((res) => {
      expect(res.headers['content-type']).to.contain('text/markdown')
      expect(res.body).to.match(/^# Rate limits\n/)
      expect(res.body).to.contain('120 requests per 60 seconds')
      expect(res.body).not.to.contain('Copy page')
    })
    cy.request({ url: '/authentication', headers: { Host: 'developers.localtest.me', Accept: 'text/markdown' } })
      .its('body')
      .should('match', /^# Authentication\n/)
    cy.request('/reference.md').its('body').should('contain', '### GET /appointments')
    cy.request('/skill.md').its('body').should('match', /^---\nname: quiroflow-api\n/)

    const rpc = (body: object) => cy.request({ method: 'POST', url: '/mcp', body, headers: { Accept: 'application/json, text/event-stream' } })
    rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'cypress', version: '1' } } })
      .its('body.result.serverInfo.name')
      .should('eq', 'quiroflow-docs')
    rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }).its('status').should('eq', 202)
    rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search_quiroflow_docs', arguments: { query: 'webhook signature' } } })
      .its('body.result.content.0.text')
      .should('contain', 'https://developers.quiroflow.com/webhooks#verifying-the-signature')
  })

  // Spanish beside English (utils/devPortal.ts): the same page component at
  // /es/<slug>, registered by pages:extend. A broken /es route 404s only in
  // Spanish, which nobody reading the English would notice.
  it('serves every page in Spanish too, and its Markdown, llms.txt and search', () => {
    for (const slug of DEV_PORTAL_SLUGS) {
      cy.visit(`/es/${slug}`)
      cy.location('pathname').should('eq', `/es/${slug}`)
      // The page's own tab, active and labelled in Spanish.
      const tab = DEV_PORTAL_TABS.find((t) => t.key === devPortalTabOf(slug))!
      cy.contains('nav[aria-label="Documentation"] a[aria-current="page"]', tab.es).should('be.visible')
    }
    cy.visit('/developers/es/authentication')
    cy.get('html').should('have.attr', 'lang', 'es')
    cy.get('h1').should('have.text', 'Autenticación')
    cy.get('link[rel="alternate"][hreflang="en"]').should('have.attr', 'href', 'https://developers.quiroflow.com/authentication')
    // The switch goes to the same page in the other language.
    cy.contains('a', /^\s*EN\s*$/).click()
    cy.location('pathname').should('eq', '/developers/authentication')
    cy.get('h1').should('have.text', 'Authentication')

    const docsHost = { Host: 'developers.localtest.me' }
    cy.request({ url: '/es/llms.txt', headers: docsHost }).then((res) => {
      expect(res.body).to.match(/^# API de QuiroFlow\n/)
      for (const page of DEV_PORTAL_PAGES.filter((p) => p.esSummary)) {
        expect(res.body, `es/llms.txt lists ${page.slug}`).to.contain(`https://developers.quiroflow.com/es/${page.slug}.md`)
      }
    })
    cy.request('/es/rate-limits.md').then((res) => {
      expect(res.body).to.match(/^# Límites de uso\n/)
      expect(res.body).not.to.contain('Copiar página')
    })
    cy.request({ url: '/sitemap.xml', headers: docsHost }).its('body').should('contain', 'https://developers.quiroflow.com/es/webhooks<')

    // The ⌘K box searches the language being read, accents or not.
    cy.request('/developers/search?q=firma%20webhook&lang=es')
      .its('body.hits.0')
      .should('include', { slug: 'webhooks', anchor: 'verificar-la-firma' })
    cy.request({
      method: 'POST',
      url: '/mcp',
      headers: { Accept: 'application/json, text/event-stream' },
      body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'search_quiroflow_docs', arguments: { query: 'autenticacion', language: 'es' } } },
    })
      .its('body.result.content.0.text')
      .should('contain', 'https://developers.quiroflow.com/es/authentication')
  })
})
