<script setup lang="ts">
// One of the patient column's texts (Motivo, Nota de la cita, Nota del
// paciente): a small label with a chevron that folds it, the text clamped to
// three lines with "Ver más" when it is longer. Whether it is folded is
// remembered on this device per section. `reopenOnChange`: a folded section
// opens again by itself when its text is not the one that was folded (a new
// appointment note is news, and must not stay hidden behind a chevron).
const props = defineProps<{ label: string; text: string; storageKey: string; reopenOnChange?: boolean; cy?: string }>()
const t = useT()

interface Stored { folded: boolean; seen?: string }
function read(): Stored | null {
  try {
    const raw = localStorage.getItem(props.storageKey)
    return raw ? (JSON.parse(raw) as Stored) : null
  } catch {
    return null
  }
}
const folded = ref(false)
onMounted(() => {
  const s = read()
  folded.value = !!s?.folded && (!props.reopenOnChange || s.seen === props.text)
})
function toggle() {
  folded.value = !folded.value
  try {
    localStorage.setItem(props.storageKey, JSON.stringify({ folded: folded.value, seen: props.text }))
  } catch {
    // Blocked storage: it opens unfolded next time, which loses nothing.
  }
}

// "Ver más" only when three lines do not hold it.
const body = ref<HTMLElement | null>(null)
const long = ref(false)
const more = ref(false)
function measure() {
  nextTick(() => {
    const el = body.value
    if (el && !more.value) long.value = el.scrollHeight > el.clientHeight + 1
  })
}
watch(() => [props.text, folded.value], measure)
onMounted(measure)
const bodyId = useId()
</script>

<template>
  <section class="flex flex-col gap-2 border-t border-line pt-[18px]" :data-cy="cy">
    <div class="flex items-center">
      <button type="button" class="flex flex-1 items-center gap-1.5 text-left" :aria-expanded="!folded" :aria-controls="bodyId" @click="toggle">
        <span class="text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted2">{{ label }}</span>
        <svg class="h-3 w-3 text-ink-muted2 transition-transform" :class="folded ? '-rotate-90' : ''" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3 4.5l3 3 3-3" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <slot name="action" />
    </div>
    <template v-if="!folded">
      <p
        :id="bodyId"
        ref="body"
        class="whitespace-pre-line break-words text-[13.5px] leading-[1.45] text-ink-900"
        :class="more ? '' : 'line-clamp-3'"
        :data-cy="cy ? `${cy}-text` : undefined"
      >{{ text }}</p>
      <button
        v-if="long || more"
        type="button"
        class="self-start text-[12px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900"
        @click="more = !more"
      >{{ more ? t('See less', 'Ver menos') : t('See more', 'Ver más') }}</button>
    </template>
  </section>
</template>
