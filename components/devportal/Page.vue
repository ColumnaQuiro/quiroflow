<script setup lang="ts">
import { DEV_PORTAL_ORIGIN, DEV_PORTAL_SLUGS, headingAnchor } from '~/utils/devPortal'

defineProps<{ title: string; lead?: string }>()

const route = useRoute()
const { link } = useDevPortal()

// Both URL shapes end in the slug.
const slug = computed(() => DEV_PORTAL_SLUGS.find((s) => route.path === `/${s}` || route.path === `/developers/${s}`) ?? 'introduction')
const markdownUrl = computed(() => `${link(slug.value)}.md`)

// Headings get ids from their text, so a section can be linked to and the
// docs MCP server's search hits land on it (headingAnchor, utils/devPortal.ts).
// Read from the rendered slot rather than declared by each page: the pages
// stay plain HTML with <h2>s in them.
const body = ref<HTMLElement | null>(null)
const headings = ref<{ id: string; text: string }[]>([])
const activeId = ref('')
let observer: IntersectionObserver | null = null

onMounted(() => {
  const found: { id: string; text: string }[] = []
  for (const el of body.value?.querySelectorAll<HTMLElement>('h2') ?? []) {
    const text = el.textContent?.trim() ?? ''
    if (!el.id) el.id = headingAnchor(text)
    found.push({ id: el.id, text })
  }
  headings.value = found

  // The browser looked for the #fragment before these ids existed.
  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView()

  observer = new IntersectionObserver(
    (entries) => {
      const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
      if (visible[0]) activeId.value = visible[0].target.id
    },
    { rootMargin: '-72px 0px -70% 0px' },
  )
  for (const h of found) {
    const el = document.getElementById(h.id)
    if (el) observer.observe(el)
  }

  document.addEventListener('click', closeMenuOutside)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  document.removeEventListener('click', closeMenuOutside)
})

// --- Copy page ------------------------------------------------------------------

const menuOpen = ref(false)
const copied = ref(false)
const menu = ref<HTMLElement | null>(null)
function closeMenuOutside(e: MouseEvent) {
  if (menuOpen.value && menu.value && !menu.value.contains(e.target as Node)) menuOpen.value = false
}

async function copyPage() {
  const text = fetch(markdownUrl.value).then(async (res) => {
    if (!res.ok) throw new Error(String(res.status))
    return new Blob([await res.text()], { type: 'text/plain' })
  })
  // Safari only lets the clipboard be written during the click itself, so the
  // fetch goes in as a promise rather than being awaited first.
  if (typeof ClipboardItem !== 'undefined') await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])
  else await navigator.clipboard.writeText(await (await text).text())
  copied.value = true
  menuOpen.value = false
  setTimeout(() => (copied.value = false), 1800)
}

const askAbout = computed(() => `Read ${DEV_PORTAL_ORIGIN}/${slug.value}.md so I can ask questions about it.`)
const claudeUrl = computed(() => `https://claude.ai/new?q=${encodeURIComponent(askAbout.value)}`)
const chatGptUrl = computed(() => `https://chatgpt.com/?hints=search&q=${encodeURIComponent(askAbout.value)}`)
</script>

<template>
  <div class="flex gap-12">
    <article class="min-w-0 max-w-[760px] flex-1">
      <div class="flex items-start justify-between gap-6">
        <h1 class="text-[28px] font-semibold leading-tight tracking-tightTitle text-ink-900">{{ title }}</h1>

        <!-- For people only: data-md-skip keeps it out of the page's Markdown. -->
        <div ref="menu" data-md-skip class="relative mt-1 hidden shrink-0 sm:block">
          <div class="flex h-8 items-stretch rounded-ctl border border-line-control text-[12.5px] text-ink-700">
            <button type="button" class="flex items-center gap-1.5 rounded-l-ctl px-2.5 hover:bg-surface-subtle" @click="copyPage">
              <svg viewBox="0 0 20 20" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.6">
                <rect x="6.5" y="6.5" width="10" height="10" rx="2" />
                <path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5" />
              </svg>
              {{ copied ? 'Copied' : 'Copy page' }}
            </button>
            <button
              type="button"
              class="flex items-center rounded-r-ctl border-l border-line-control px-2 hover:bg-surface-subtle"
              aria-label="More ways to read this page"
              :aria-expanded="menuOpen"
              @click="menuOpen = !menuOpen"
            >
              <svg viewBox="0 0 20 20" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.8">
                <path d="m6 8 4 4 4-4" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </button>
          </div>

          <div v-if="menuOpen" class="absolute right-0 top-10 z-20 w-[260px] rounded-card border border-line bg-surface p-1 shadow-popover">
            <button type="button" class="dp-menu-item" @click="copyPage">
              <span class="text-ink-900">Copy page</span>
              <span>As Markdown, for an AI tool</span>
            </button>
            <a :href="markdownUrl" target="_blank" rel="noopener" class="dp-menu-item">
              <span class="text-ink-900">View as Markdown</span>
              <span>This page as plain text</span>
            </a>
            <a :href="claudeUrl" target="_blank" rel="noopener" class="dp-menu-item">
              <span class="text-ink-900">Open in Claude</span>
              <span>Ask questions about this page</span>
            </a>
            <a :href="chatGptUrl" target="_blank" rel="noopener" class="dp-menu-item">
              <span class="text-ink-900">Open in ChatGPT</span>
              <span>Ask questions about this page</span>
            </a>
            <NuxtLink :to="link('ai-tools')" class="dp-menu-item" @click="menuOpen = false">
              <span class="text-ink-900">Connect your editor</span>
              <span>These docs as an MCP server</span>
            </NuxtLink>
          </div>
        </div>
      </div>

      <p v-if="lead" class="mt-2.5 text-[15px] leading-relaxed text-ink-muted2">{{ lead }}</p>
      <div ref="body" class="dp-prose mt-8">
        <slot />
      </div>
    </article>

    <!-- "On this page", filled in once mounted from the headings themselves. -->
    <aside data-md-skip class="hidden w-[188px] shrink-0 xl:block">
      <div v-if="headings.length > 1" class="sticky top-[129px] max-h-[calc(100vh-150px)] overflow-y-auto">
        <p class="text-[12px] text-ink-faint">On this page</p>
        <nav class="mt-2 border-l border-line-divider">
          <a
            v-for="h in headings"
            :key="h.id"
            :href="`#${h.id}`"
            class="-ml-px block border-l py-1 pl-3 text-[12.5px] leading-snug"
            :class="activeId === h.id ? 'border-ink-900 text-ink-900' : 'border-transparent text-ink-muted2 hover:text-ink-700'"
          >
            {{ h.text }}
          </a>
        </nav>
      </div>
    </aside>
  </div>
</template>

<style>
/* Prose styling for the portal's authored copy. Deliberately plain CSS
   against the app's theme variables rather than Tailwind classes repeated on
   every heading and paragraph across the documentation pages -- and not
   scoped, because these rules have to reach the markup each page passes in
   through the default slot. Colours come from assets/css/theme.css so the
   portal follows the same light/dark palette as the app. */
.dp-prose > h2,
.dp-prose > section > h2 {
  margin-top: 2.75rem;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.012em;
  color: rgb(var(--color-ink-900));
  scroll-margin-top: 7.5rem;
}
.dp-prose > h2:first-child {
  margin-top: 0;
}
.dp-prose > h3 {
  margin-top: 1.75rem;
  font-size: 14.5px;
  font-weight: 600;
  color: rgb(var(--color-ink-800));
  scroll-margin-top: 7.5rem;
}
.dp-prose > p,
.dp-prose > ul,
.dp-prose > ol {
  margin-top: 0.9rem;
  font-size: 14px;
  line-height: 1.7;
  color: rgb(var(--color-ink-muted2));
}
.dp-prose > ul,
.dp-prose > ol {
  padding-left: 1.15rem;
}
.dp-prose > ul {
  list-style: disc;
}
.dp-prose > ol {
  list-style: decimal;
}
.dp-prose li + li {
  margin-top: 0.35rem;
}
/* Scoped to text containers rather than every descendant <a>: a card that is
   itself a link sets no-underline, and a bare `.dp-prose a` rule outranks
   that class and underlines the whole card. */
.dp-prose :where(p, li, td) a {
  color: rgb(var(--color-ink-900));
  text-decoration: underline;
  text-decoration-color: rgb(var(--color-line-control));
  text-underline-offset: 3px;
}
.dp-prose :where(p, li, td) a:hover {
  text-decoration-color: rgb(var(--color-ink-900));
}
.dp-prose code {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
  font-size: 12.5px;
  background: rgb(var(--color-surface-subtle));
  border-radius: 5px;
  padding: 1px 5px;
  color: rgb(var(--color-ink-900));
}
/* Code blocks bring their own styling from DevportalCode; the inline rule
   above must not repaint their contents. */
.dp-prose pre code {
  background: none;
  padding: 0;
  color: inherit;
  font-size: inherit;
}
.dp-prose strong {
  font-weight: 600;
  color: rgb(var(--color-ink-800));
}
.dp-prose hr {
  margin: 2rem 0;
  border-color: rgb(var(--color-line-divider));
}
.dp-menu-item {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 1px;
  border-radius: 6px;
  padding: 7px 10px;
  text-align: left;
  font-size: 12.5px;
  line-height: 1.35;
  color: rgb(var(--color-ink-faint));
}
.dp-menu-item:hover {
  background: rgb(var(--color-surface-subtle));
}
</style>
