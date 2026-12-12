import { DEV_PORTAL_ORIGIN, DEV_PORTAL_PAGES, isDevPortalHost } from '~/utils/devPortal'

// Sitemap for the developer portal only. Built from the same slug list that
// builds its sidebar and its alias routes, so a page added there is listed
// here without anyone remembering to. A page with its Spanish
// (utils/devPortal.ts) is listed in both languages, each naming the other as
// its alternate; one without it is listed in English only.
//
// The app host has no sitemap: it's a staff tool behind a login, and its
// robots.txt disallows everything.
export default defineEventHandler((event) => {
  if (!isDevPortalHost(getRequestURL(event).hostname)) {
    // Plain-text 404 rather than createError(): throwing here makes Nitro
    // fall through to the HTML error page, which runs the app's page
    // middleware, which 302s to /login. A crawler asking the app host for a
    // sitemap would get a login page with a 200 -- worse than a 404, and the
    // reason the Cypress assertion below exists.
    setResponseStatus(event, 404)
    setHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
    return 'Not found\n'
  }

  setHeader(event, 'Content-Type', 'application/xml; charset=utf-8')
  setHeader(event, 'Cache-Control', 'public, max-age=3600')

  const url = (loc: string, alternates: string) => `  <url>\n    <loc>${loc}</loc>\n${alternates}    <changefreq>weekly</changefreq>\n  </url>`
  const urls = DEV_PORTAL_PAGES.flatMap((page) => {
    const en = `${DEV_PORTAL_ORIGIN}/${page.slug}`
    if (!page.esSummary) return [url(en, '')]
    const es = `${DEV_PORTAL_ORIGIN}/es/${page.slug}`
    const alternates =
      `    <xhtml:link rel="alternate" hreflang="en" href="${en}"/>\n` +
      `    <xhtml:link rel="alternate" hreflang="es" href="${es}"/>\n` +
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${en}"/>\n`
    return [url(en, alternates), url(es, alternates)]
  }).join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`
})
