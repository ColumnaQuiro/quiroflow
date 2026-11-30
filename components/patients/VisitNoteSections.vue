<script setup lang="ts">
import { parseVisitNote, type NoteSection } from '~/utils/visitNote'
import { noteSections, type NoteSectionView } from '~/utils/noteTemplates'

// A visit note read section by section: S, O, A and P down a left margin, so
// a practitioner scanning past visits finds "what was the Plan" without
// reading the note. Shared by My Day's history and the patient's Clinical tab.
//
// The history used to print the stored text as it is -- "Subjective: …" in
// the same weight and colour as what was said -- which hid the structure the
// charting pane had written.
//
// `collapsible`: each section stops at three lines, every heading still
// showing, with one button to read the rest. Only offered when something was
// actually cut, which depends on the width, so it is measured, not guessed.
//
// `fields`: a note written on a clinic's template (utils/noteTemplates.ts)
// is read from its blocks instead -- each of the template's sections under
// its heading, each answer beside its question, and an answer the patient
// gave on a form marked as theirs. Folded, it shows its first few answers.
const props = defineProps<{ body: string; collapsible?: boolean; fields?: unknown }>()

const t = useT()
const parsed = computed(() => parseVisitNote(props.body))
const rows = computed<{ key: NoteSection | 'Note'; text: string }[]>(() => {
  const p = parsed.value
  if (!p.structured) return props.body.trim() ? [{ key: 'Note', text: props.body.trim() }] : []
  return [...(p.preamble ? [{ key: 'Note' as const, text: p.preamble }] : []), ...p.sections.map((s) => ({ key: s.label, text: s.text }))]
})

// Folded, a section's paragraphs run on as one: kept apart, a blank line
// inside the three lines left the ellipsis alone on a line of its own.
function flat(text: string) {
  return text.replace(/\s*\n\s*/g, ' ')
}

const FOLDED_ANSWERS = 5
const templated = computed<NoteSectionView[]>(() => noteSections(props.fields, t))
const templatedAnswers = computed(() => templated.value.reduce((n, section) => n + section.rows.length, 0))
/** The sections as shown: all of them, or only the first few answers when folded. */
const templatedShown = computed<NoteSectionView[]>(() => {
  if (!clamped.value) return templated.value
  let left = FOLDED_ANSWERS
  const out: NoteSectionView[] = []
  for (const section of templated.value) {
    if (left <= 0) break
    out.push({ title: section.title, rows: section.rows.slice(0, left) })
    left -= section.rows.length
  }
  return out
})

const expanded = ref(false)
const clamped = computed(() => props.collapsible && !expanded.value)
const root = ref<HTMLElement | null>(null)
const overflowing = ref(false)
function measure() {
  if (!clamped.value || !root.value) return
  overflowing.value = [...root.value.querySelectorAll<HTMLElement>('[data-clamp]')].some((el) => el.scrollHeight > el.clientHeight + 1)
}
let observer: ResizeObserver | null = null
onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined' && root.value) {
    observer = new ResizeObserver(() => measure())
    observer.observe(root.value)
  }
})
onBeforeUnmount(() => observer?.disconnect())
watch(() => props.body, () => nextTick(measure))
</script>

<template>
  <div v-if="templated.length" ref="root" data-cy="note-templated">
    <section v-for="(section, si) in templatedShown" :key="si" class="border-b border-line-divider py-3 last:border-b-0" data-cy="note-template-section">
      <h4 v-if="section.title" class="mb-2 text-[11px] font-[640] uppercase tracking-[.07em] text-ink-faint">{{ section.title }}</h4>
      <dl class="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(7.5rem,13rem)_minmax(0,1fr)]">
        <template v-for="row in section.rows" :key="row.id">
          <dt class="text-[12.5px] text-ink-muted">{{ row.label }}</dt>
          <dd class="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink-700 max-sm:mb-1.5" data-cy="note-template-answer">
            <img v-if="row.image" :src="row.image" :alt="row.label" class="max-h-56 max-w-full rounded-ctl border border-line bg-surface" />
            <template v-else>{{ row.text }}</template>
            <span v-if="row.origin === 'patient'" class="ml-1.5 whitespace-nowrap text-[11.5px] font-semibold text-warning-text" data-cy="note-template-from-patient">· {{ t('said by the patient', 'dicho por el paciente') }}</span>
          </dd>
        </template>
      </dl>
    </section>
    <button
      v-if="collapsible && templatedAnswers > FOLDED_ANSWERS"
      type="button"
      class="-mx-1 mt-0.5 inline-flex h-8 items-center gap-1 rounded-ctlSm px-1 text-[12.5px] font-semibold text-brand-text hover:underline touch:h-10"
      :aria-expanded="expanded"
      data-cy="note-expand"
      @click="expanded = !expanded"
    >
      {{ expanded ? t('Show less', 'Ver menos') : t('Show full note', 'Ver nota completa') }}
    </button>
  </div>
  <div v-else ref="root">
    <!-- A definition list: each section's name is the term, what was
         written is its definition -- which is also how a screen reader
         announces them. -->
    <dl class="divide-y divide-line-divider">
      <div
        v-for="row in rows"
        :key="row.key"
        class="flex flex-wrap gap-x-4 gap-y-1.5 py-3"
        data-cy="note-section"
        :data-section="row.key"
      >
        <dt class="w-[7.5rem] shrink-0 pt-px"><PatientsVisitNoteSectionLabel :section="row.key" /></dt>
        <dd
          class="min-w-[14rem] flex-1 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink-700"
          :class="clamped ? 'line-clamp-3' : ''"
          data-clamp
        >{{ clamped ? flat(row.text) : row.text }}</dd>
      </div>
    </dl>
    <button
      v-if="collapsible && (overflowing || expanded)"
      type="button"
      class="-mx-1 mt-0.5 inline-flex h-8 items-center gap-1 rounded-ctlSm px-1 text-[12.5px] font-semibold text-brand-text hover:underline touch:h-10"
      :aria-expanded="expanded"
      data-cy="note-expand"
      @click="expanded = !expanded"
    >
      {{ expanded ? t('Show less', 'Ver menos') : t('Show full note', 'Ver nota completa') }}
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class="transition-transform" :class="expanded ? 'rotate-180' : ''" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
    </button>
  </div>
</template>
