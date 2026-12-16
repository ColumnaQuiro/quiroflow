<script setup lang="ts">
const props = defineProps<{ title: string; meta?: string }>()
const slots = useSlots()

// «Lujo y simplicidad» (7 Dec 2026, canvas MxDXfys64T6RGM8rmFAVMe): from lg
// up a screen says its name once, in the top bar, so this header no longer
// repeats it in large type; its grey figure moves up beside it. The title is
// published to the top bar ("Ajustes / Salas") and kept for screen readers;
// below lg, where the top bar shows the clinic instead, it stays visible as
// before. What is left on a wide screen is a slim row with the page's own
// actions, or nothing at all.
const heading = usePageHeading()
const headingMeta = usePageHeadingMeta()
watchEffect(() => { heading.value = props.title; headingMeta.value = props.meta ?? null })
onBeforeUnmount(() => {
  if (heading.value === props.title) { heading.value = null; headingMeta.value = null }
})
</script>

<template>
  <header
    class="flex shrink-0 flex-col gap-2.5 border-b border-line bg-surface px-4 py-3 sm:h-14 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-0 lg:h-12"
    :class="slots.default ? '' : 'lg:hidden'"
  >
    <!-- Wraps on a phone, so a long meta drops under the title rather than
         squeezing "Daily Transactions" onto two lines beside it. -->
    <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 lg:sr-only">
      <h1 class="text-[18px] font-semibold tracking-tightTitle text-ink-900">{{ title }}</h1>
      <p v-if="meta" class="text-[12.5px] text-ink-muted2">{{ meta }}</p>
    </div>
    <div class="flex flex-wrap items-center gap-2 lg:ml-auto">
      <slot />
    </div>
  </header>
</template>
