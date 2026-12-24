<script setup lang="ts">
// ⌘K search over the portal. Results come from /developers/search
// (server/requestMiddleware/devportal-ai.ts), the same section ranking the
// docs MCP server's search tool gives an agent, so a person and an agent
// asking the same question land on the same section.

interface Hit {
  slug: string
  page: string
  heading: string
  anchor: string
  snippet: string
}

const open = defineModel<boolean>('open', { default: false })
const { link, lang, tr } = useDevPortal()
const router = useRouter()

const query = ref('')
const hits = ref<Hit[]>([])
const loading = ref(false)
const selected = ref(0)
const input = ref<HTMLInputElement | null>(null)

let timer: ReturnType<typeof setTimeout> | undefined
let latest = 0
watch(query, (value) => {
  clearTimeout(timer)
  if (!value.trim()) {
    hits.value = []
    loading.value = false
    return
  }
  loading.value = true
  timer = setTimeout(async () => {
    const ticket = ++latest
    try {
      // The language being read: a Spanish reader searches the Spanish pages.
      const res = await $fetch<{ hits: Hit[] }>('/developers/search', { query: { q: value, lang: lang.value } })
      if (ticket !== latest) return
      hits.value = res.hits
      selected.value = 0
    } finally {
      if (ticket === latest) loading.value = false
    }
  }, 160)
})

watch(open, async (isOpen) => {
  if (!isOpen) return
  await nextTick()
  input.value?.focus()
  input.value?.select()
})

function go(hit: Hit | undefined) {
  if (!hit) return
  open.value = false
  router.push(`${link(hit.slug)}${hit.anchor ? `#${hit.anchor}` : ''}`)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    selected.value = Math.min(selected.value + 1, hits.value.length - 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    selected.value = Math.max(selected.value - 1, 0)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    go(hits.value[selected.value])
  } else if (e.key === 'Escape') {
    open.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-50 flex items-start justify-center bg-black/20 px-4 pt-[12vh]" @mousedown.self="open = false"> <!-- ui-primitives-ok: a command palette, a search box with its list -->
      <div class="w-full max-w-[600px] overflow-hidden rounded-card border border-line bg-surface shadow-popover" role="dialog" :aria-label="tr('Search the documentation', 'Buscar en la documentación')">
        <div class="flex items-center gap-2.5 border-b border-line-divider px-4">
          <svg viewBox="0 0 20 20" class="h-4 w-4 shrink-0 text-ink-faint" fill="none" stroke="currentColor" stroke-width="1.7">
            <circle cx="9" cy="9" r="5.5" />
            <path d="m13.2 13.2 3.3 3.3" stroke-linecap="round" />
          </svg>
          <input
            ref="input"
            v-model="query"
            type="search"
            :placeholder="tr('Search the docs', 'Buscar en la documentación')"
            class="h-12 w-full bg-transparent text-[14.5px] text-ink-900 outline-none placeholder:text-ink-faint"
            @keydown="onKey"
          />
          <kbd class="shrink-0 rounded-ctlSm border border-line px-1.5 text-[11px] text-ink-faint">esc</kbd>
        </div>

        <div class="max-h-[56vh] overflow-y-auto p-1.5">
          <p v-if="!query.trim()" class="px-3 py-6 text-center text-[13px] text-ink-faint">
            {{ tr('Search every page, e.g. “webhook signature” or “filter by date”.', 'Busca en todas las páginas, por ejemplo «firma del webhook» o «filtrar por fecha».') }}
          </p>
          <p v-else-if="!loading && !hits.length" class="px-3 py-6 text-center text-[13px] text-ink-faint">{{ tr(`Nothing matches “${query}”.`, `Nada coincide con «${query}».`) }}</p>
          <button
            v-for="(hit, i) in hits"
            :key="`${hit.slug}#${hit.anchor}`"
            type="button"
            class="block w-full rounded-ctl px-3 py-2.5 text-left"
            :class="i === selected ? 'bg-surface-subtle' : ''"
            @mouseenter="selected = i"
            @click="go(hit)"
          >
            <span class="block text-[13.5px] text-ink-900">
              {{ hit.heading }}<span v-if="hit.heading !== hit.page" class="text-ink-faint"> · {{ hit.page }}</span>
            </span>
            <span class="mt-0.5 line-clamp-2 block text-[12.5px] leading-snug text-ink-muted2">{{ hit.snippet }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
