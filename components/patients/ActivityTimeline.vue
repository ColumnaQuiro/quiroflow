<script setup lang="ts">
import type { TimelineCategory, TimelineEvent } from '../../utils/patientTimeline'

// The record's log (Resumen › Registro): everything that happened to this
// patient, newest first, one row each -- when, what kind, what, and who
// (canvas «Pacientes — lujo y simplicidad», 11 Dec 2026). Messages sent and
// received are rows here too, which is why the record has no Communications
// tab. The filter is the Resumen's «Toda la actividad» menu, bound with
// v-model:filter. See utils/patientTimeline.ts.
const props = defineProps<{ patientId: string; timeZone?: string | null }>()

const t = useT()
const { events, loading, load } = usePatientTimeline(() => props.patientId, () => props.timeZone)

// Messages and calls are one filter, "Contact": a minor's or a do-not-contact
// patient's record offers nothing that reads as a way to message them
// (patient-record-actions.cy.ts), and a chip called "Messages" did.
// "Notes" is the history imported from the clinic's previous software
// (utils/patientTimeline.ts, importedNoteSource), so it is offered only on a
// record that has some.
type FilterKey = 'all' | 'visit' | 'contact' | 'note' | 'care' | 'document' | 'billing' | 'recall'
const hasNotes = computed(() => events.value.some((e) => e.category === 'note'))
const FILTERS = computed<{ value: FilterKey; label: string }[]>(() => [
  { value: 'all', label: t('All activity', 'Toda la actividad') },
  { value: 'visit', label: t('Visits', 'Visitas') },
  { value: 'contact', label: t('Contact', 'Contacto') },
  ...(hasNotes.value ? [{ value: 'note' as const, label: t('Notes', 'Notas') }] : []),
  { value: 'care', label: t('Plan & exercises', 'Plan y ejercicios') },
  { value: 'document', label: t('Documents', 'Documentos') },
  { value: 'billing', label: t('Billing', 'Facturación') },
])
const filter = defineModel<FilterKey>('filter', { default: 'all' })
defineExpose({ reload: (opts: { silent?: boolean } = {}) => load(opts), filters: FILTERS })
const GROUPS: Record<Exclude<FilterKey, 'all'>, TimelineCategory[]> = {
  visit: ['visit'],
  contact: ['communication', 'recall'],
  note: ['note'],
  care: ['plan', 'exercise'],
  document: ['document'],
  billing: ['billing'],
  // Not in the menu: the Resumen's Recuperaciones shows just these.
  recall: ['recall'],
}
const shown = ref(8)
watch(filter, () => (shown.value = 8))
// A message's kind is its channel (WhatsApp, Email): the word the desk uses.
const kindLabel = (e: TimelineEvent) => (e.category === 'communication' && e.channel ? e.channel : CATEGORY[e.category].label())
const filtered = computed(() =>
  events.value.filter((e) => filter.value === 'all' || GROUPS[filter.value].includes(e.category)),
)

const CATEGORY: Record<TimelineCategory, { label: () => string }> = {
  visit: { label: () => t('Visit', 'Visita') },
  communication: { label: () => t('Message', 'Mensaje') },
  recall: { label: () => t('Recall', 'Recuperación') },
  note: { label: () => t('Note', 'Nota') },
  plan: { label: () => t('Care plan', 'Plan') },
  exercise: { label: () => t('Exercises', 'Ejercicios') },
  document: { label: () => t('Document', 'Documento') },
  billing: { label: () => t('Billing', 'Facturación') },
}
// An imported record can run to dozens of lines: three of them, like any
// other event, until opened.
const opened = ref(new Set<string>())
const isLong = (e: TimelineEvent) => e.category === 'note' && (e.text.split('\n').length > 3 || e.text.length > 240)
function toggle(key: string) {
  const next = new Set(opened.value)
  if (!next.delete(key)) next.add(key)
  opened.value = next
}


function actorLabel(e: TimelineEvent) {
  if (e.actor.kind === 'staff') return e.actor.name
  if (e.actor.kind === 'patient') return t('Patient', 'Paciente')
  if (e.actor.kind === 'import') return t(`Imported from ${e.channel}`, `Importada de ${e.channel}`)
  return t('System', 'Sistema')
}
function when(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (days === 0) return new Date(iso).toLocaleTimeString(regionalLocale(t('en-GB', 'es-ES')), { ...clockHourOptions(), minute: '2-digit', timeZone: props.timeZone ?? undefined })
  if (days === 1) return t('Yesterday', 'Ayer')
  if (days < 7) return t(`${days}d ago`, `hace ${days} d`)
  return new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', year: days > 300 ? 'numeric' : undefined, timeZone: props.timeZone ?? undefined })
}
const full = (iso: string) => new Date(iso).toLocaleString(regionalLocale(t('en-GB', 'es-ES')), { dateStyle: 'full', timeStyle: 'short', timeZone: props.timeZone ?? undefined })
</script>

<template>
  <section :aria-label="t('Log', 'Registro')" data-cy="patient-timeline">
    <div v-if="loading" class="space-y-4 pt-3">
      <div v-for="i in 5" :key="i" class="flex gap-6"><UiSkeleton class="h-3.5 w-16 rounded-ctlSm" /><UiSkeleton class="h-3.5 w-16 rounded-ctlSm" /><UiSkeleton class="h-3.5 flex-1 rounded-ctlSm" /></div>
    </div>
    <p v-else-if="!filtered.length" class="py-6 text-[13.5px] text-ink-muted2">{{ t('Nothing here yet.', 'Aún no hay nada.') }}</p>
    <ol v-else>
      <li
        v-for="e in filtered.slice(0, shown)"
        :key="e.key"
        class="grid grid-cols-[88px_1fr] gap-x-4 gap-y-0.5 border-b border-line-divider py-3 sm:grid-cols-[96px_96px_1fr]"
        data-cy="timeline-event"
        :data-category="e.category"
      >
        <time class="text-[13.5px] tabular-nums text-ink-muted2" :datetime="e.at" :title="full(e.at)">{{ when(e.at) }}</time>
        <span class="hidden text-[13.5px] text-ink-muted2 sm:block">{{ kindLabel(e) }}</span>
        <div class="col-span-2 min-w-0 sm:col-span-1">
          <p class="text-[12.5px] text-ink-muted2 sm:hidden">{{ kindLabel(e) }}</p>
          <p
            class="text-[14px] leading-snug"
            :class="[e.tone === 'danger' ? 'text-danger-text' : 'text-ink-900', e.category === 'note' ? 'whitespace-pre-line break-words' : '', opened.has(e.key) ? '' : 'line-clamp-3']"
            data-cy="timeline-text"
          >{{ e.text }}</p>
          <button
            v-if="isLong(e)"
            type="button"
            class="mt-0.5 text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-700"
            :aria-expanded="opened.has(e.key)"
            data-cy="timeline-note-toggle"
            @click="toggle(e.key)"
          >
            {{ opened.has(e.key) ? t('Show less', 'Ver menos') : t('Show all', 'Ver todo') }}
          </button>
          <p class="mt-0.5 text-[12.5px] text-ink-muted2" data-cy="timeline-actor">{{ actorLabel(e) }}</p>
        </div>
      </li>
    </ol>
    <button
      v-if="!loading && filtered.length > shown"
      type="button"
      class="mt-4 text-[13px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-700"
      data-cy="timeline-more"
      @click="shown = filtered.length"
    >
      {{ t(`See all ${filtered.length}`, `Ver las ${filtered.length}`) }}
    </button>
  </section>
</template>
