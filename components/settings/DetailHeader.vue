<script setup lang="ts">
// The top of a settings detail page in «lujo y simplicidad» (canvas Ajustes 4):
// «Clínicas ›» back to the list instead of the group's tabs, the name, a grey
// line under it, the ⋯ menu beside it (the `actions` slot), and the page's own
// tabs. The tab is the URL's hash, so a link from elsewhere can open the right
// one and reloading keeps it; the first tab has no hash.
const props = defineProps<{
  back: { to: string; label: string; cy?: string }
  title: string
  tabs?: { id: string; label: string }[]
  tab?: string
  titleCy?: string
}>()
const emit = defineEmits<{ tab: [id: string] }>()
const t = useT()
</script>

<template>
  <header class="flex flex-col gap-2.5">
    <NuxtLink :to="back.to" class="self-start text-[13.5px] text-ink-500 hover:text-ink-900" :data-cy="back.cy">
      {{ back.label }} <span aria-hidden="true">›</span>
    </NuxtLink>
    <div class="flex items-center gap-3">
      <slot name="lead" />
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <h1 class="truncate text-[22px] font-semibold tracking-tightTitle text-ink-900" :data-cy="titleCy">{{ title }}</h1>
        <p v-if="$slots.meta" class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13.5px] text-ink-500"><slot name="meta" /></p>
      </div>
      <slot name="actions" />
    </div>
    <nav v-if="props.tabs && props.tabs.length > 1" :aria-label="t('Sections', 'Secciones')" class="mt-3 flex gap-6 overflow-x-auto border-b border-line-row">
      <button
        v-for="x in props.tabs"
        :key="x.id"
        type="button"
        :data-cy="`detail-tab-${x.id}`"
        :aria-current="props.tab === x.id ? 'page' : undefined"
        class="relative -mb-px whitespace-nowrap border-b-2 pb-2.5 pt-1 text-[14.5px] touch:pb-3.5"
        :class="props.tab === x.id ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-900'"
        @click="emit('tab', x.id)"
      >
        {{ x.label }}
      </button>
    </nav>
  </header>
</template>
