<script setup lang="ts">
import { DEV_PORTAL_ORIGIN, DEV_PORTAL_TABS, devPortalTabOf } from '~/utils/devPortal'

// Chrome for the public developer portal. Deliberately not the app's default
// layout: there's no sidebar of clinic navigation, no account menu and no
// session, because most people reading this have never signed in.
const route = useRoute()
const { link, sections, onDevHost, lang, slug: currentSlug, pathIn, tr } = useDevPortal()

const mobileNavOpen = ref(false)
watch(() => route.path, () => (mobileNavOpen.value = false))

// Every URL shape of a page (with or without /developers, in either
// language) resolves the same slug (see utils/devPortal.ts), so the highlight
// holds whichever shape the page was reached at.
function isActive(slug: string) {
  return currentSlug.value === slug
}

// The tab the current page is in. The sidebar shows only its sections.
const activeTab = computed(() => devPortalTabOf(currentSlug.value ?? 'introduction'))
const tabSections = computed(() => sections.filter((section) => section.tab === activeTab.value))

// Where "Get a token" sends people. The portal is public, so this is the one
// link that reaches back into the app, and on the docs subdomain it has to be
// absolute to get there at all.
const tokenSettingsUrl = 'https://app.quiroflow.com/settings/developers'

const searchOpen = ref(false)
const isMac = ref(true)
function onShortcut(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    searchOpen.value = !searchOpen.value
  } else if (e.key === '/' && !searchOpen.value && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
    e.preventDefault()
    searchOpen.value = true
  }
}
onMounted(() => {
  isMac.value = /Mac|iPhone|iPad/.test(navigator.platform)
  window.addEventListener('keydown', onShortcut)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onShortcut))
</script>

<template>
  <div class="min-h-screen bg-surface text-ink-700">
    <header class="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
      <div class="mx-auto flex h-14 max-w-[1320px] items-center justify-between gap-4 px-5">
        <NuxtLink :to="link('introduction')" class="flex shrink-0 items-center gap-2.5">
          <img src="/logo/quiroflow-mark.svg" alt="" class="h-5 w-5" />
          <span class="text-[15px] font-normal tracking-tightTitle text-ink-900">QuiroFlow</span>
          <span class="hidden text-[15px] font-normal tracking-tightTitle text-ink-faint sm:inline">Developers</span>
        </NuxtLink>

        <!-- ui-primitives-ok: drawn as the search field it opens -->
        <button
          type="button"
          class="hidden h-8 w-full max-w-[300px] items-center gap-2 rounded-ctl border border-line-control px-2.5 text-[13px] text-ink-faint hover:border-line-controlHover md:flex"
          @click="searchOpen = true"
        >
          <svg viewBox="0 0 20 20" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.7">
            <circle cx="9" cy="9" r="5.5" />
            <path d="m13.2 13.2 3.3 3.3" stroke-linecap="round" />
          </svg>
          {{ tr('Search the docs', 'Buscar en la documentación') }}
          <kbd class="ml-auto text-[11.5px] text-ink-faint">{{ isMac ? '⌘' : 'Ctrl ' }}K</kbd>
        </button>

        <div class="flex shrink-0 items-center gap-4">
          <!-- The same page in the other language. Plain links, so each
               language is a crawlable URL of its own; nothing is remembered,
               and the browser's language is never used to pick one. On a
               phone it moves into the menu: the header has no room for it. -->
          <nav class="hidden items-center gap-1.5 text-[12.5px] sm:flex" :aria-label="tr('Language', 'Idioma')">
            <NuxtLink
              :to="pathIn('en')"
              hreflang="en"
              lang="en"
              :aria-current="lang === 'en' ? 'true' : undefined"
              :class="lang === 'en' ? 'text-ink-900' : 'text-ink-faint hover:text-ink-900'"
            >
              EN
            </NuxtLink>
            <span class="text-line-control" aria-hidden="true">·</span>
            <NuxtLink
              :to="pathIn('es')"
              hreflang="es"
              lang="es"
              :aria-current="lang === 'es' ? 'true' : undefined"
              :class="lang === 'es' ? 'text-ink-900' : 'text-ink-faint hover:text-ink-900'"
            >
              ES
            </NuxtLink>
          </nav>
          <a :href="tokenSettingsUrl" class="hidden text-[13px] font-normal text-ink-muted2 hover:text-ink-900 sm:inline">{{ tr('Sign in', 'Iniciar sesión') }}</a>
          <a
            :href="tokenSettingsUrl"
            class="inline-flex h-8 items-center rounded-ctl border border-brand bg-brand px-3.5 text-[13px] font-normal text-brand-on hover:bg-brand-hover"
          >
            {{ tr('Get a token', 'Crear token') }}
          </a>
          <button
            type="button"
            class="inline-flex h-8 w-8 items-center justify-center rounded-ctl border border-line-control text-ink-muted2 md:hidden touch:h-10 touch:w-10"
            :aria-label="tr('Search the docs', 'Buscar en la documentación')"
            @click="searchOpen = true"
          >
            <svg viewBox="0 0 20 20" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.7">
              <circle cx="9" cy="9" r="5.5" />
              <path d="m13.2 13.2 3.3 3.3" stroke-linecap="round" />
            </svg>
          </button>
          <button
            type="button"
            class="inline-flex h-8 w-8 items-center justify-center rounded-ctl border border-line-control text-ink-muted2 lg:hidden touch:h-10 touch:w-10"
            :aria-expanded="mobileNavOpen"
            :aria-label="tr('Toggle documentation navigation', 'Mostrar u ocultar la navegación')"
            @click="mobileNavOpen = !mobileNavOpen"
          >
            <svg viewBox="0 0 20 20" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.6">
              <path d="M3 6h14M3 10h14M3 14h14" stroke-linecap="round" />
            </svg>
          </button>
        </div>
      </div>

      <!-- The tabs. Underlined when active, on the header's own hairline, and
           scrollable sideways rather than wrapped on a narrow screen. -->
      <nav class="mx-auto max-w-[1320px] overflow-x-auto px-5" aria-label="Documentation">
        <div class="flex h-10 items-stretch gap-6">
          <NuxtLink
            v-for="tab in DEV_PORTAL_TABS"
            :key="tab.key"
            :to="link(tab.home)"
            class="-mb-px flex shrink-0 items-center border-b text-[13.5px]"
            :class="activeTab === tab.key ? 'border-ink-900 text-ink-900' : 'border-transparent text-ink-muted2 hover:text-ink-900'"
            :aria-current="activeTab === tab.key ? 'page' : undefined"
          >
            {{ tr(tab.en, tab.es) }}
          </NuxtLink>
        </div>
      </nav>
    </header>

    <div class="mx-auto flex max-w-[1320px] gap-12 px-5">
      <nav
        class="shrink-0 lg:w-[208px] lg:py-10"
        :class="mobileNavOpen ? 'fixed inset-x-0 top-[97px] z-20 max-h-[70vh] overflow-y-auto border-b border-line bg-surface p-5 shadow-popover lg:static lg:max-h-none lg:border-0 lg:p-0 lg:shadow-none' : 'hidden lg:block'"
      >
        <div class="space-y-7 lg:sticky lg:top-[137px]">
          <div v-for="section in tabSections" :key="section.en">
            <p class="text-[12px] text-ink-faint">{{ tr(section.en, section.es) }}</p>
            <div class="mt-2 border-l border-line-divider">
              <NuxtLink
                v-for="page in section.pages"
                :key="page.slug"
                :to="link(page.slug)"
                class="-ml-px block border-l py-1 pl-3 text-[13.5px] leading-snug"
                :class="isActive(page.slug) ? 'border-ink-900 text-ink-900' : 'border-transparent text-ink-muted2 hover:text-ink-900'"
              >
                {{ tr(page.en, page.es) }}
              </NuxtLink>
            </div>
          </div>

          <div class="space-y-1 border-t border-line-divider pt-5 text-[12.5px]">
            <a href="/api/public/v1/openapi.json" class="block text-ink-muted2 hover:text-ink-900">{{ tr('OpenAPI document', 'Documento OpenAPI') }}</a>
            <a :href="lang === 'es' ? '/es/llms.txt' : '/llms.txt'" class="block text-ink-muted2 hover:text-ink-900">llms.txt</a>
            <NuxtLink :to="link('ai-tools')" class="block text-ink-muted2 hover:text-ink-900">{{ tr('MCP server', 'Servidor MCP') }}</NuxtLink>
          </div>

          <div class="flex gap-4 border-t border-line-divider pt-5 text-[12.5px] sm:hidden">
            <NuxtLink :to="pathIn('en')" hreflang="en" lang="en" :class="lang === 'en' ? 'text-ink-900' : 'text-ink-muted2'">English</NuxtLink>
            <NuxtLink :to="pathIn('es')" hreflang="es" lang="es" :class="lang === 'es' ? 'text-ink-900' : 'text-ink-muted2'">Español</NuxtLink>
          </div>
        </div>
      </nav>

      <main class="min-w-0 flex-1 py-10 pb-24">
        <slot />
      </main>
    </div>

    <footer class="border-t border-line">
      <div class="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-3 px-5 py-6 text-[12.5px] text-ink-faint">
        <p>© {{ new Date().getFullYear() }} QuiroFlow</p>
        <div class="flex flex-wrap items-center gap-4">
          <a href="mailto:hola@quiroflow.com" class="hover:text-ink-600">hola@quiroflow.com</a>
          <a href="https://app.quiroflow.com/legal/terms" class="hover:text-ink-600">{{ tr('Terms', 'Términos') }}</a>
          <a href="https://app.quiroflow.com/legal/privacy" class="hover:text-ink-600">{{ tr('Privacy', 'Privacidad') }}</a>
          <a href="https://app.quiroflow.com/legal/security" class="hover:text-ink-600">{{ tr('Security', 'Seguridad') }}</a>
          <!-- Only shown on the app-host copies: on the docs subdomain the
               reader is already on the canonical site. -->
          <a v-if="!onDevHost" :href="DEV_PORTAL_ORIGIN" class="hover:text-ink-600">developers.quiroflow.com</a>
        </div>
      </div>
    </footer>

    <DevportalSearch v-model:open="searchOpen" />
  </div>
</template>
