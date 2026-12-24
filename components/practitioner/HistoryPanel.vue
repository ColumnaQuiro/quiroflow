<script setup lang="ts">
import { normalizeSearchTerm } from '~/utils/searchText'
import type { MyDayHistoryFilter, MyDayHistoryItem, MyDayHistoryKind } from '~/composables/useMyDayHistory'

// "Historial ampliado" (canvas V5-E1, F1-F5): the patient's history in full,
// in a 700px panel over the note, opened from the Historial column. "Todo"
// is the timeline with every line; each other filter is the screen that owns
// that part of the record, as it is on the patient's page -- the notes with
// their edit and delete (PatientsVisitNotesTab), the forms with sending and
// resending (PatientsDocsTab) and their answers to bring into Subjective
// (AppointmentsFormAnswers), the files with upload (PatientsFilesTab), the
// exercises with their schedule and adherence (ExercisesStaff) and the
// posture assessments compared (PostureSection). Typing in the search turns
// it back into the timeline, narrowed to what matches. Esc closes it.
const props = defineProps<{
  patientId: string
  patientName: string
  items: MyDayHistoryItem[]
  counts: Record<MyDayHistoryKind, number>
  firstAt: string | null
  day: (iso: string) => string
  ago: (iso: string) => string
  initial: MyDayHistoryFilter
  canEditNotes: boolean
}>()
const emit = defineEmits<{ close: []; bring: [section: 'Subjective', text: string] }>()
const t = useT()
const store = useAccountStore()
const { can } = usePermission()
// Exercises and posture the clinic switched off (Settings › Clinic type) are
// neither a filter nor an entry in the list.
const clinicType = useClinicType()
const moduleOfKind = (kind: string) => (kind === 'exercise' ? clinicType.on('exercises') : kind === 'posture' ? clinicType.on('posture') : true)

const filter = ref<MyDayHistoryFilter>(props.initial)
watch(() => props.initial, (k) => (filter.value = k))
const query = ref('')

const FILTERS = computed(() => ([
  { key: 'all', label: t('All', 'Todo') },
  { key: 'note', label: t('Notes', 'Notas') },
  { key: 'form', label: t('Forms', 'Formularios') },
  { key: 'file', label: t('Files', 'Archivos') },
  { key: 'exercise', label: t('Exercises', 'Ejercicios') },
  { key: 'posture', label: t('Posture', 'Postura') },
] satisfies { key: MyDayHistoryFilter; label: string }[]).filter((f) => moduleOfKind(f.key)))
const ACTION: Record<MyDayHistoryKind, () => string> = {
  note: () => t('See the note', 'Ver la nota'),
  form: () => t('See it all', 'Ver entero'),
  file: () => t('Open', 'Abrir'),
  exercise: () => t('See', 'Ver'),
  posture: () => t('See', 'Ver'),
}

const searching = computed(() => !!query.value.trim())
const shown = computed(() => {
  const q = normalizeSearchTerm(query.value.trim())
  return props.items.filter((i) => {
    if (!moduleOfKind(i.kind)) return false
    if (filter.value !== 'all' && i.kind !== filter.value) return false
    if (!q) return true
    return normalizeSearchTerm([i.title, i.meta, ...i.lines.flatMap((l) => [l.k, l.v])].join(' ')).includes(q)
  })
})
const since = computed(() => (props.firstAt ? new Date(props.firstAt).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { month: 'short', year: 'numeric' }) : ''))

// Esc closes the panel -- unless a window opened from inside it (a
// confirmation, a file preview) is the one being closed.
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  if (document.querySelector('[data-cy=confirm-dialog], [aria-modal=true]')) return
  emit('close')
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
const searchId = useId()
</script>

<template>
  <!-- ui-primitives-ok: from lg it sits beside the note, over the column that opened it -->
  <div
    role="dialog"
    :aria-label="t('Full history', 'Historial completo')"
    class="fixed inset-0 z-40 flex flex-col bg-surface lg:absolute lg:inset-y-0 lg:left-auto lg:right-0 lg:w-[700px] lg:max-w-full lg:border-l lg:border-line lg:shadow-popover"
    data-cy="myday-history-panel"
  >
    <div class="flex items-center gap-3 px-6 pb-3 pt-5">
      <h3 class="text-[17px] font-semibold text-ink-900">{{ t('History', 'Historial') }}</h3>
      <span class="min-w-0 truncate text-[13px] text-ink-muted2"><span class="pii">{{ patientName }}</span><template v-if="since"> · {{ t(`since ${since}`, `desde ${since}`) }}</template></span>
      <button
        type="button"
        class="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl text-ink-600 hover:bg-surface-subtle touch:h-11 touch:w-11"
        :title="t('Back to the column', 'Volver a la columna')"
        :aria-label="t('Back to the column', 'Volver a la columna')"
        data-cy="myday-history-panel-close"
        @click="emit('close')"
      >
        <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M10 2.5v11M6 6.5L8 8 6 9.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
    </div>
    <div class="flex flex-col gap-3 border-b border-line px-6 pb-3">
      <label :for="searchId" class="flex h-10 items-center gap-2 rounded-ctl bg-surface-subtle px-3 text-ink-muted2 focus-within:ring-1 focus-within:ring-brand">
        <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" stroke-linecap="round" /></svg>
        <span class="sr-only">{{ t('Search the history', 'Buscar en el historial') }}</span>
        <input
          :id="searchId"
          v-model="query"
          type="search"
          :placeholder="t('Search the history (e.g. “hernia”, “X-ray”)', 'Buscar en el historial (p. ej. «hernia», «RX»)')"
          class="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[13.5px] text-ink-900 placeholder:text-ink-muted2 focus:outline-none focus:ring-0"
          data-cy="myday-history-search"
        />
      </label>
      <div class="flex flex-wrap gap-0.5" role="group" :aria-label="t('Show', 'Mostrar')">
        <button
          v-for="f in FILTERS"
          :key="f.key"
          type="button"
          class="inline-flex h-7 items-center rounded-pill px-3 text-[12.5px] touch:h-9"
          :class="filter === f.key ? 'bg-surface-subtle2 font-medium text-ink-900 ring-1 ring-inset ring-line' : 'text-ink-700 hover:bg-surface-subtle'"
          :aria-pressed="filter === f.key"
          :data-cy="`myday-history-panel-filter-${f.key}`"
          @click="filter = f.key"
        >
          {{ f.label }}<span v-if="f.key !== 'all' && counts[f.key]" class="ml-1.5 tabular-nums text-ink-muted2">{{ counts[f.key] }}</span>
        </button>
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto px-6 py-4">
      <!-- The timeline: "Todo", or anything being searched for. -->
      <template v-if="filter === 'all' || searching">
        <ul>
          <li v-for="it in shown" :key="it.key" class="flex gap-5 border-b border-line py-4" data-cy="myday-history-panel-item">
            <div class="w-[84px] shrink-0">
              <p class="text-[13.5px] font-medium tabular-nums text-ink-900">{{ day(it.at) }}</p>
              <p class="text-[12px] text-ink-muted2">{{ ago(it.at) }}</p>
            </div>
            <div class="flex min-w-0 flex-1 flex-col gap-2">
              <div class="flex items-baseline gap-2">
                <span class="min-w-0 truncate text-[13.5px] text-ink-900">{{ it.title }}</span>
                <span class="min-w-0 truncate text-[12px] text-ink-muted2">{{ it.meta }}</span>
                <button
                  type="button"
                  class="ml-auto flex h-7 w-7 shrink-0 items-center justify-center self-center rounded-ctlSm text-ink-muted2 hover:bg-surface-subtle hover:text-ink-900"
                  :title="ACTION[it.kind]()"
                  :aria-label="ACTION[it.kind]()"
                  @click="query = ''; filter = it.kind"
                >
                  <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
                </button>
              </div>
              <p v-for="(l, i) in it.lines" :key="i" class="flex gap-2.5 text-[13px] leading-[1.5]">
                <span class="w-[84px] shrink-0 text-[12.5px] text-ink-muted2">{{ l.k }}</span>
                <span class="min-w-0 flex-1 whitespace-pre-line break-words text-ink-900">{{ l.v }}</span>
              </p>
            </div>
          </li>
        </ul>
        <p v-if="!shown.length" class="py-8 text-center text-[13.5px] text-ink-muted2" data-cy="myday-history-panel-empty">
          {{ searching ? t('Nothing in the history matches.', 'Nada del historial coincide.') : t('Nothing in the history yet.', 'Aún no hay nada en el historial.') }}
        </p>
      </template>

      <!-- Each part of the record, as its own screen shows it. -->
      <PatientsVisitNotesTab v-else-if="filter === 'note'" :patient-id="patientId" />
      <div v-else-if="filter === 'form'" class="flex flex-col gap-4">
        <AppointmentsFormAnswers :patient-id="patientId" :editable="canEditNotes" @bring="(s, text) => emit('bring', s, text)" />
        <PatientsDocsTab :patient-id="patientId" />
      </div>
      <PatientsFilesTab v-else-if="filter === 'file'" :patient-id="patientId" />
      <ExercisesStaff v-else-if="filter === 'exercise' && store.accountId && clinicType.on('exercises')" :account-id="store.accountId" :patient-id="patientId" :team-member-id="store.teamMember?.id ?? null" />
      <PostureSection v-else-if="filter === 'posture' && clinicType.on('posture')" :patient-id="patientId" :can="can" />
    </div>
  </div>
</template>
