import type { DevPortalLang } from '~/utils/devPortal'
import { DEV_PORTAL_ORIGIN, DEV_PORTAL_SECTIONS, devPortalHasSpanish, devPortalPath, isDevPortalHost, parseDevPortalPath } from '~/utils/devPortal'

// Everything a portal page needs to render links and metadata correctly on
// whichever of the two hosts it's being served from, in whichever of its two
// languages.
//
// The portal is English and Spanish, and the language is the URL's (/es/…),
// never the browser's or the signed-in user's: a crawler and a person given
// a link must see the same page. It is not the app's useT(), whose Portuguese
// and German catalogs do not cover the portal; see utils/devPortal.ts for how
// a page carries its Spanish.
export function useDevPortal() {
  const route = useRoute()
  const onDevHost = computed(() => isDevPortalHost(useRequestURL().hostname))
  const current = computed(() => parseDevPortalPath(route.path))
  const lang = computed<DevPortalLang>(() => current.value?.lang ?? 'en')
  const slug = computed(() => current.value?.slug ?? 'introduction')
  const hasSpanish = computed(() => devPortalHasSpanish(slug.value))

  /** A link to a portal page, in the language being read unless told otherwise. */
  function link(target: string, inLang: DevPortalLang = lang.value) {
    return devPortalPath(target, onDevHost.value, inLang)
  }

  /** This page in the other language. */
  function pathIn(inLang: DevPortalLang) {
    return link(slug.value, inLang)
  }

  /** English or Spanish, by the page's language. Not t(): see utils/devPortal.ts. */
  function tr(en: string, es: string) {
    return lang.value === 'es' ? es : en
  }

  // Every page canonicalises to developers.quiroflow.com. The /developers/*
  // copies on the app host are real, working URLs -- they just shouldn't
  // compete with the canonical ones in search results. A translated page
  // names both languages as alternates; an untranslated /es/ page is the
  // English page under a note, so it canonicalises to the English one.
  function useDocHead(title: string, description: string, pageSlug: string) {
    const spanish = devPortalHasSpanish(pageSlug)
    const shown: DevPortalLang = spanish ? lang.value : 'en'
    const alternate = (hreflang: string, href: string) => ({ rel: 'alternate' as const, hreflang, href })
    const alternates = spanish
      ? [
          alternate('en', `${DEV_PORTAL_ORIGIN}/${pageSlug}`),
          alternate('es', `${DEV_PORTAL_ORIGIN}/es/${pageSlug}`),
          alternate('x-default', `${DEV_PORTAL_ORIGIN}/${pageSlug}`),
        ]
      : []
    useHead({
      title: `${title} · QuiroFlow API`,
      // Wins over app.vue's, which follows the app's interface language.
      htmlAttrs: { lang: shown },
      meta: [
        { name: 'description', content: description },
        // Overrides the app-wide noindex from nuxt.config: the portal is the
        // one part of this deployment that is meant to be found.
        { name: 'robots', content: 'index, follow' },
        { property: 'og:title', content: `${title} · QuiroFlow API` },
        { property: 'og:description', content: description },
        { property: 'og:locale', content: shown === 'es' ? 'es_ES' : 'en_GB' },
      ],
      link: [{ rel: 'canonical', href: `${DEV_PORTAL_ORIGIN}${devPortalPath(pageSlug, true, shown)}` }, ...alternates],
    })
  }

  return { onDevHost, lang, slug, hasSpanish, link, pathIn, tr, useDocHead, sections: DEV_PORTAL_SECTIONS }
}
