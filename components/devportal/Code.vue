<script setup lang="ts">
const props = defineProps<{ code: string; language?: string }>()
const { tr } = useDevPortal()

// The fence language the page's Markdown gets (server/utils/devPortalAi.ts
// reads it from the class). Labels that are not a language get none.
const FENCE: Record<string, string> = { curl: 'bash', json: 'json', javascript: 'javascript', python: 'python', http: 'http', bash: 'bash' }
const fence = computed(() => FENCE[props.language?.toLowerCase() ?? ''])

const copied = ref(false)
async function copy() {
  await navigator.clipboard.writeText(props.code)
  copied.value = true
  setTimeout(() => (copied.value = false), 1800)
}
</script>

<template>
  <div class="group relative my-3">
    <div v-if="language" data-md-skip class="flex items-center justify-between rounded-t-ctl border border-b-0 border-line bg-surface-subtle px-3 py-1.5">
      <span class="text-[11.5px] text-ink-faint">{{ language }}</span>
      <!-- ui-primitives-ok: the portal's own, in the bar of a code block -->
      <button type="button" class="inline-flex items-center gap-1 text-[11.5px] font-normal text-ink-muted2 hover:text-ink-700" @click="copy">
        <UiCopyIcon :copied="copied" />
        {{ copied ? tr('Copied', 'Copiado') : tr('Copy', 'Copiar') }}
      </button>
    </div>
    <button
      v-else
      type="button"
      class="absolute right-2 top-2 inline-flex items-center gap-1 rounded-ctlSm border border-line-control bg-surface px-2 py-0.5 text-[11.5px] text-ink-muted2 opacity-0 transition group-hover:opacity-100 hover:text-ink-700"
      @click="copy"
    >
      <UiCopyIcon :copied="copied" />
      {{ copied ? tr('Copied', 'Copiado') : tr('Copy', 'Copiar') }}
    </button>
    <!-- Deliberately literal colours rather than bg-ink-900/text-white: the
         ink scale inverts between themes, so that pairing renders white text
         on a near-white block in dark mode. Code blocks read best staying
         dark in both themes, which no existing token expresses. -->
    <pre
      class="overflow-x-auto border border-line bg-[rgb(21,23,30)] p-3.5 text-[12.5px] leading-relaxed text-[rgb(236,238,243)]"
      :class="language ? 'rounded-b-ctl' : 'rounded-ctl'"
    ><code :class="fence && `language-${fence}`">{{ code }}</code></pre>
  </div>
</template>
