<script setup lang="ts">
// The patient's history (Mi día redesign, canvas A4), in the visit's
// Historial tab (8 Dec 2026; it was a sheet from a clock icon before):
// earlier notes, forms, files, exercises given and posture assessments as one timeline, newest first -- read by the web's own
// useMyDayHistory, under the same RLS, so a role that may not see one of them
// has none of it here. A search, the web's filter chips, and each entry opens:
// a note or a form unfolds in place, in full; a file, the exercises or a
// posture assessment opens on the patient's record, where they live.
import { normalizeSearchTerm } from '../../utils/searchText'
import type { MyDayHistoryFilter, MyDayHistoryItem } from '../../composables/useMyDayHistory'

const props = defineProps<{ patientId: string; appointmentId: string; initialFilter?: MyDayHistoryFilter }>()
const t = useT()

const { can } = usePermission()
const { items, loading, counts, day, load } = useMyDayHistory({ patientId: () => props.patientId, appointmentId: () => props.appointmentId })

const filter = ref<MyDayHistoryFilter>(props.initialFilter ?? 'all')
watch(() => props.initialFilter, (f) => {
  if (f) filter.value = f
})
const FILTERS = computed<{ key: MyDayHistoryFilter; label: string }[]>(() => [
  { key: 'all', label: t('All', 'Todo') },
  { key: 'note', label: t('Notes', 'Notas') },
  { key: 'form', label: t('Forms', 'Formularios') },
  { key: 'file', label: t('Files', 'Archivos') },
  { key: 'exercise', label: t('Exercises', 'Ejercicios') },
  { key: 'posture', label: t('Posture', 'Postura') },
])
const countOf = (f: MyDayHistoryFilter) => (f === 'all' ? 0 : counts.value[f])
const query = ref('')
const shown = computed(() => {
  const q = normalizeSearchTerm(query.value.trim())
  return items.value.filter((i) => {
    if (filter.value !== 'all' && i.kind !== filter.value) return false
    if (!q) return true
    const text = [i.title, i.meta, ...i.lines.map((l) => `${l.k} ${l.v}`)].join(' ')
    return normalizeSearchTerm(text).includes(q)
  })
})

const KIND_LABEL = computed<Record<MyDayHistoryItem['kind'], string>>(() => ({
  note: t('note', 'nota'),
  form: t('form', 'formulario'),
  file: t('file', 'archivo'),
  exercise: t('exercises', 'ejercicios'),
  posture: t('posture', 'postura'),
}))
// What sits beside the title: who wrote a note, else what the entry is.
const metaOf = (i: MyDayHistoryItem) => (i.kind === 'note' || i.kind === 'exercise' ? i.meta || KIND_LABEL.value[i.kind] : i.kind === 'form' ? i.meta : KIND_LABEL.value[i.kind])
// The first line under a note or a form, as the column shows it.
const previewOf = (i: MyDayHistoryItem) => i.lines.map((l) => l.v).join(' · ')

const open = ref<string | null>(null)
// An earlier note is corrected from here, as the web's history does
// (StaffNoteSheet); reloaded once it is.
const editNote = ref<string | null>(null)
// Where the entries that do not unfold here are kept on the record.
function recordTab(i: MyDayHistoryItem) {
  if (i.kind === 'file') return 'files'
  if (i.kind === 'exercise') return 'clinical'
  if (i.kind === 'posture') return 'progress'
  return null
}
function tap(i: MyDayHistoryItem) {
  const tab = recordTab(i)
  if (tab) {
    navigateTo(`/patients/${props.patientId}?tab=${tab}`)
    return
  }
  open.value = open.value === i.key ? null : i.key
}
</script>

<template>
  <div class="flex min-h-0 flex-col" data-cy="visit-history-list">
      <div class="shrink-0 px-5 pt-2">
        <label class="flex h-11 items-center gap-2.5 rounded-[12px] bg-surface-subtle px-3.5 text-ink-muted">
          <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5l3 3" /></svg>
          <span class="sr-only">{{ t('Search the history', 'Buscar en el historial') }}</span>
          <input v-model="query" type="search" enterkeyhint="search" :placeholder="t('Search the history', 'Buscar en el historial')" class="min-w-0 flex-1 bg-transparent text-[15px] text-ink-900 placeholder:text-ink-muted focus:outline-none" data-cy="visit-history-search" />
        </label>
      </div>
      <div v-glide role="tablist" :aria-label="t('Show', 'Mostrar')" class="flex shrink-0 gap-1 overflow-x-auto px-4 py-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          v-for="f in FILTERS"
          :key="f.key"
          type="button"
          role="tab"
          :aria-selected="filter === f.key"
          class="flex h-9 shrink-0 items-center gap-1 rounded-pill px-3.5 text-[14px]"
          :class="filter === f.key ? 'bg-surface-subtle font-medium text-ink-900' : 'text-ink-700'"
          :data-cy="`visit-history-filter-${f.key}`"
          @click="filter = f.key"
        >
          {{ f.label }}<span v-if="countOf(f.key)" class="tabular-nums text-ink-muted">{{ countOf(f.key) }}</span>
        </button>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto px-5" >
        <div v-if="loading" class="space-y-4 pt-2">
          <UiSkeleton v-for="i in 4" :key="i" class="h-12 w-full rounded-ctl" />
        </div>
        <p v-else-if="!shown.length" class="py-8 text-center text-[14px] text-ink-muted" data-cy="visit-history-empty">
          {{ query.trim() ? t('Nothing in the history matches.', 'Nada del historial coincide.') : t('Nothing here yet.', 'Aún no hay nada.') }}
        </p>
        <ul v-else>
          <li v-for="i in shown" :key="i.key" class="border-b border-line-row" data-cy="visit-history-item" :data-kind="i.kind">
            <button type="button" class="flex w-full flex-col gap-1 py-3.5 text-left" :aria-expanded="recordTab(i) ? undefined : open === i.key" @click="tap(i)">
              <span class="flex w-full items-center gap-2.5">
                <span class="w-[52px] shrink-0 text-[13px] tabular-nums text-ink-muted">{{ day(i.at) }}</span>
                <span class="min-w-0 flex-1 truncate text-[15px] text-ink-900">{{ i.title }}</span>
                <span class="max-w-[40%] shrink-0 truncate text-[13px] text-ink-muted">{{ metaOf(i) }}</span>
                <svg class="h-4 w-4 shrink-0 text-ink-muted transition-transform" :class="!recordTab(i) && open === i.key ? 'rotate-90' : ''" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" /></svg>
              </span>
              <span v-if="open !== i.key && previewOf(i)" class="line-clamp-2 pl-[62px] text-[13.5px] leading-snug text-ink-700">{{ previewOf(i) }}</span>
            </button>
            <dl v-if="open === i.key && i.lines.length" class="flex flex-col gap-2 pb-4 pl-[62px]" data-cy="visit-history-detail">
              <div v-for="(l, n) in i.lines" :key="n">
                <dt class="text-[12px] font-medium text-ink-muted">{{ l.k }}</dt>
                <dd class="whitespace-pre-wrap text-[14px] leading-snug text-ink-900">{{ l.v }}</dd>
              </div>
            </dl>
            <button v-if="open === i.key && i.kind === 'note' && can('visit_notes_edit')" type="button" class="-mt-3 mb-2 ml-[62px] flex h-11 items-center text-[14px] text-ink-900 underline decoration-line-control underline-offset-4" data-cy="visit-history-edit" @click="editNote = i.key.slice('note:'.length)">{{ t('Edit note', 'Editar nota') }}</button>
            <p v-if="open === i.key && !i.lines.length" class="pb-4 pl-[62px] text-[13.5px] text-ink-muted">{{ t('Nothing written in it.', 'No tiene nada escrito.') }}</p>
          </li>
        </ul>
      </div>
      <StaffNoteSheet v-if="editNote" :note-id="editNote" edit-on-open @changed="load" @close="editNote = null" />
  </div>
</template>
