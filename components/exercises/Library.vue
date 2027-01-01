<script setup lang="ts">
import { readScheduledExerciseIds } from '~/composables/useExerciseSchedules'
import { LANGUAGES } from '~/utils/languages'
import { EXERCISE_EQUIPMENT_OPTIONS, EXERCISE_LEVEL_OPTIONS, EXERCISE_REGION_OPTIONS, exerciseLanguageLabel, exerciseLanguages, exerciseMediaPaths } from '~/utils/exerciseTranslations'
import { copyName, emptyLibraryFilters, exerciseEverCount, exerciseNowCount, filterLibrary, type LibraryExercise } from '~/utils/exerciseLibrary'
import type { UiMenuItemDef } from '~/components/ui/Menu.vue'
// The clinic's library of home exercises (the Exercises section's Library
// tab, pages/exercises/index.vue): what a practitioner picks from when
// assigning one on a patient's record (components/exercises/Staff.vue), which
// is also where many of them are first created. Canvas «Ejercicios», 1 Jan
// 2027: one plain list, each exercise in a panel (ExercisesEditor), the
// archive inside the funnel.
//
// Editing one changes it for every patient who has it -- the assignment
// points at the library row, it does not copy it -- which is usually what is
// wanted (a better video, a clearer instruction) and is said in the panel.
//
// patient_exercises.exercise_id is ON DELETE CASCADE, so deleting an exercise
// anyone has ever been given would take their assignment and its ticked days
// with it. Delete is therefore offered only for one never assigned and in no
// programme (exercise_program_items cascades the same way); anything else is
// archived: off the picker, still on the patients who have it.
//
// The counts are read under the viewer's own RLS, so a role limited to its
// own patients counts only those; this page is for exercises_manage roles,
// which in practice see all of them.
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()
const { preference } = useLang()
const media = useExerciseMedia()

const exercises = ref<LibraryExercise[]>([])
const loading = ref(true)
interface Section { reload: () => Promise<void>; openNew: () => void; count: number }
const programsSection = ref<Section | null>(null)
const schedulesSection = ref<Section | null>(null)
const catalogSection = ref<{ reload: () => Promise<void> } | null>(null)

async function load() {
  // Two embedded counts of the same relation: patients doing it now (not
  // ended) and ever, which is what decides whether delete is safe.
  // The relationship is named because patient_exercises has more than one
  // foreign key now (patient_schedule_id too).
  const { data, error } = await supabase
    .from('exercises')
    .select('id, name, instructions, media_url, media_path, starter_key, region, equipment, level, language, translations, archived_at, current:patient_exercises!patient_exercises_exercise_id_fkey(count), ever:patient_exercises!patient_exercises_exercise_id_fkey(count), in_programs:exercise_program_items(count)')
    .is('current.ended_at', null)
    .order('name')
  if (error) showToast(error.message, 'error')
  else exercises.value = (data as unknown as LibraryExercise[] | null) ?? []
  loading.value = false
  // A renamed or archived exercise shows in the programmes and schedules too.
  programsSection.value?.reload()
  schedulesSection.value?.reload()
  catalogSection.value?.reload()
  inSchedules.value = await readScheduledExerciseIds(supabase)
}
onMounted(load)

// Schedules hold exercises by id inside their steps, which no foreign key
// sees: one a template or a patient's schedule still names is archived
// rather than deleted, so the step does not silently lose it.
const inSchedules = ref(new Set<string>())
const deletable = (e: LibraryExercise) => exerciseEverCount(e) === 0 && (e.in_programs?.[0]?.count ?? 0) === 0 && !inSchedules.value.has(e.id)
const active = computed(() => exercises.value.filter((e) => !e.archived_at))

// --- tabs ---
//
// The sections stay mounted (v-show), so each tab's count is known and their
// reloads after a rename or an archive keep working; the tab is in the URL
// so a refresh or a shared link lands on it.
const TABS = ['exercises', 'programs', 'schedules', 'catalog'] as const
type Tab = (typeof TABS)[number]
const route = useRoute()
const router = useRouter()
const tab = computed<Tab>({
  get: () => (TABS.includes(route.query.tab as Tab) ? (route.query.tab as Tab) : 'exercises'),
  set: (v) => router.replace({ query: { ...route.query, tab: v === 'exercises' ? undefined : v } }),
})
const tabs = computed(() => [
  { key: 'exercises' as const, label: t('Exercises', 'Ejercicios'), count: loading.value ? null : active.value.length },
  { key: 'programs' as const, label: t('Programmes', 'Programas'), count: programsSection.value?.count ?? null },
  { key: 'schedules' as const, label: t('Schedules', 'Pautas'), count: schedulesSection.value?.count ?? null },
  { key: 'catalog' as const, label: t('QuiroFlow catalogue', 'Catálogo QuiroFlow'), count: null },
])
// Arrow keys move between tabs, as a tablist does.
function onTabKey(e: KeyboardEvent) {
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const next = TABS[(TABS.indexOf(tab.value) + step + TABS.length) % TABS.length]!
  tab.value = next
  nextTick(() => document.getElementById(`exercises-tab-${next}`)?.focus())
}

// --- finding one in a long library ---

const query = ref('')
const filters = reactive(emptyLibraryFilters())
// The archive was a tab of its own; its old address still lands on it.
if (route.query.tab === 'archived') filters.state = 'archived'
const shown = computed(() => filterLibrary(exercises.value, filters, query.value, preference.value))
const inState = computed(() => exercises.value.filter((e) => !!e.archived_at === (filters.state === 'archived')).length)
const archivedCount = computed(() => exercises.value.length - active.value.length)
// Every language anything in the library is written in: what an exercise
// without one of them is "missing".
const libraryLanguages = computed(() => {
  const seen = new Set(active.value.flatMap((e) => exerciseLanguages(e, preference.value)))
  return [...LANGUAGES.map((l) => l.code).filter((c) => seen.has(c)), ...[...seen].filter((c) => !LANGUAGES.some((l) => l.code === c))]
})
const optionLabel = (options: { key: string; label: [string, string] }[], key: string | null) => {
  const o = key ? options.find((x) => x.key === key) : undefined
  return o ? t(o.label[0], o.label[1]) : ''
}
const metaLabel = (e: LibraryExercise) => [optionLabel(EXERCISE_REGION_OPTIONS, e.region), optionLabel(EXERCISE_EQUIPMENT_OPTIONS, e.equipment), optionLabel(EXERCISE_LEVEL_OPTIONS, e.level)].filter(Boolean).join(' · ')
const languagesLabel = (e: LibraryExercise) => exerciseLanguages(e, preference.value).map((c) => c.toUpperCase()).join(' · ')
const countLabel = (n: number) => (n === 1 ? t('1 patient', '1 paciente') : t(`${n} patients`, `${n} pacientes`))

// What is narrowing the list, in words, each undone on its own.
const chips = computed(() => {
  const out: { key: string; label: string; clear: () => void }[] = []
  if (filters.region) out.push({ key: 'region', label: optionLabel(EXERCISE_REGION_OPTIONS, filters.region), clear: () => (filters.region = '') })
  if (filters.equipment) out.push({ key: 'equipment', label: optionLabel(EXERCISE_EQUIPMENT_OPTIONS, filters.equipment), clear: () => (filters.equipment = '') })
  if (filters.level) out.push({ key: 'level', label: optionLabel(EXERCISE_LEVEL_OPTIONS, filters.level), clear: () => (filters.level = '') })
  if (filters.missing) out.push({ key: 'missing', label: t(`Missing ${exerciseLanguageLabel(filters.missing)}`, `Falta ${exerciseLanguageLabel(filters.missing)}`), clear: () => (filters.missing = '') })
  if (filters.video) out.push({ key: 'video', label: filters.video === 'with' ? t('With video', 'Con vídeo') : t('Without video', 'Sin vídeo'), clear: () => (filters.video = '') })
  if (filters.use) out.push({ key: 'use', label: { now: t('Somebody now', 'Alguien ahora'), nobody: t('Nobody now', 'Nadie ahora'), never: t('Never assigned', 'Nunca asignado') }[filters.use], clear: () => (filters.use = '') })
  if (filters.state === 'archived') out.push({ key: 'state', label: t('Archived', 'Archivados'), clear: () => (filters.state = 'active') })
  return out
})
function clearFilters() {
  Object.assign(filters, emptyLibraryFilters())
}
function clearSearch() {
  query.value = ''
  clearFilters()
}

// --- one exercise, and many at once from a spreadsheet ---

const importing = ref(false)
const editingId = ref<string | null>(null)
const adding = ref(false)
const editing = computed(() => exercises.value.find((e) => e.id === editingId.value) ?? null)
const takenNames = computed(() => exercises.value.filter((e) => e.id !== editingId.value).map((e) => e.name.trim().toLowerCase()))
function closeEditor() {
  editingId.value = null
  adding.value = false
}
function openNew() {
  if (tab.value === 'programs') programsSection.value?.openNew()
  else if (tab.value === 'schedules') schedulesSection.value?.openNew()
  else adding.value = true
}
const newButton = computed(() => {
  if (tab.value === 'programs') return { label: t('New programme', 'Nuevo programa'), cy: 'program-new' }
  if (tab.value === 'schedules') return { label: t('New schedule', 'Nueva pauta'), cy: 'schedule-new' }
  return { label: t('New exercise', 'Nuevo ejercicio'), cy: 'library-new' }
})

async function setArchived(e: LibraryExercise, archive: boolean) {
  const { error } = await supabase
    .from('exercises')
    .update({ archived_at: archive ? new Date().toISOString() : null } as never)
    .eq('id', e.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  closeEditor()
  showToast(archive ? t(`${e.name} archived`, `${e.name} archivado`) : t(`${e.name} is back in the library`, `${e.name} vuelve a estar en la biblioteca`))
  await load()
}

// A copy to adapt: its words and its video, but not an uploaded file, which
// belongs to one exercise and goes when that one does.
async function duplicate(e: LibraryExercise) {
  const withoutFiles = Object.fromEntries(Object.entries((e.translations ?? {}) as Record<string, object>).map(([code, tr]) => [code, { ...tr, media_path: null }]))
  const { data, error } = await supabase
    .from('exercises')
    .insert({
      account_id: store.accountId!,
      created_by: store.teamMember?.id ?? null,
      name: copyName(e.name, exercises.value.map((x) => x.name), t('copy', 'copia')),
      instructions: e.instructions,
      media_url: e.media_url,
      region: e.region,
      equipment: e.equipment,
      level: e.level,
      language: e.language,
      translations: withoutFiles,
    } as never)
    .select('id')
    .single()
  if (error) {
    showToast(error.message, 'error')
    return
  }
  closeEditor()
  await load()
  editingId.value = (data as { id: string }).id
}

const deleting = ref<LibraryExercise | null>(null)
const deletingBusy = ref(false)
async function remove() {
  const e = deleting.value
  if (!e) return
  deletingBusy.value = true
  const { error } = await supabase.from('exercises').delete().eq('id', e.id)
  deletingBusy.value = false
  deleting.value = null
  if (error) {
    showToast(error.message, 'error')
    return
  }
  for (const path of exerciseMediaPaths(e)) media.remove(path)
  closeEditor()
  await load()
}

function menuOf(e: LibraryExercise, inEditor = false): UiMenuItemDef[] {
  if (e.archived_at) {
    return [
      { label: t('Restore', 'Recuperar'), action: () => setArchived(e, false), cy: 'library-restore' },
      ...(deletable(e) ? [{ label: t('Delete', 'Eliminar'), action: () => void (deleting.value = e), danger: true, divider: true, cy: 'library-delete' }] : []),
    ]
  }
  return [
    ...(inEditor ? [] : [{ label: t('Edit', 'Editar'), action: () => void (editingId.value = e.id), cy: 'library-edit' }]),
    { label: t('Duplicate', 'Duplicar'), action: () => duplicate(e), cy: 'library-duplicate' },
    { label: t('Archive', 'Archivar'), action: () => setArchived(e, true), cy: 'library-archive' },
  ]
}
</script>

<template>
  <div data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
    <div class="flex flex-wrap items-center gap-2">
      <div role="tablist" :aria-label="t('Exercise library sections', 'Secciones de la biblioteca')" class="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]" @keydown="onTabKey">
        <button
          v-for="tb in tabs"
          :id="`exercises-tab-${tb.key}`"
          :key="tb.key"
          type="button"
          role="tab"
          :aria-selected="tab === tb.key"
          :aria-controls="`exercises-panel-${tb.key}`"
          :tabindex="tab === tb.key ? 0 : -1"
          :data-cy="`exercises-tab-${tb.key}`"
          class="flex h-[30px] shrink-0 items-center gap-1.5 rounded-ctl px-2.5 text-[13px] outline-none focus-visible:shadow-focus touch:h-11"
          :class="tab === tb.key ? 'bg-chip-bg2 font-medium text-ink-900' : 'text-ink-800 hover:text-ink-900'"
          @click="tab = tb.key"
        >
          {{ tb.label }}<span v-if="tb.count !== null" class="tabular-nums text-[12px] font-normal text-ink-muted">{{ tb.count }}</span>
        </button>
      </div>
      <UiIconBtn v-if="tab === 'exercises'" icon="upload" size="md" :label="t('Import from a spreadsheet', 'Importar desde una hoja de cálculo')" :data-tip="t('Import', 'Importar')" data-cy="library-import" @click="importing = true" />
      <UiBtn variant="primary" :disabled="(tab === 'programs' || tab === 'schedules') && !active.length" :data-cy="newButton.cy" @click="openNew">{{ newButton.label }}</UiBtn>
    </div>

    <section v-show="tab === 'exercises'" id="exercises-panel-exercises" role="tabpanel" aria-labelledby="exercises-tab-exercises" class="mt-3.5">
      <div class="flex flex-wrap items-center gap-2">
        <ExercisesListSearch v-model="query" :placeholder="t(`Search ${inState} exercises`, `Buscar en ${inState} ejercicios`)" data-cy="library-search" />
        <ExercisesLibraryFilters :form="filters" :match-count="shown.length" :archived-count="archivedCount" :languages="libraryLanguages" />
      </div>
      <UiFilterChips :filters="chips" cy="library-chosen" class="mt-2.5" @clear="clearFilters" />

      <div class="mt-2">
        <div class="flex h-9 items-center border-b border-line text-[12.5px] text-ink-muted" aria-hidden="true">
          <span class="min-w-0 flex-1 sm:pl-20">{{ t('Exercise', 'Ejercicio') }}</span>
          <span class="hidden w-[120px] sm:block">{{ t('Languages', 'Idiomas') }}</span>
          <span class="w-[72px] sm:w-[110px]">{{ t('Patients', 'Lo tienen') }}</span>
          <span class="w-9" />
        </div>
        <template v-if="loading">
          <div v-for="i in 6" :key="i" class="flex h-14 items-center gap-4 border-b border-line-row"><UiSkeleton class="h-9 w-16 rounded-[6px]" /><UiSkeleton class="h-4 w-48 rounded-ctlSm" /></div>
        </template>
        <ul v-else-if="shown.length" data-cy="library-list">
          <li v-for="e in shown" :key="e.id" class="group relative flex h-14 items-center border-b border-line-row hover:bg-surface-subtle" :data-cy="e.archived_at ? 'library-archived-row' : 'library-row'">
            <!-- The whole row opens it; the ⋯ sits above that. -->
            <button type="button" class="flex h-full min-w-0 flex-1 items-center gap-4 text-left outline-none after:absolute after:inset-0 focus-visible:after:shadow-focus" data-cy="library-open" @click="editingId = e.id">
              <ExercisesThumb :exercise="e" class="h-9 w-16" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13.5px] text-ink-900">{{ e.name }}</span>
                <span v-if="metaLabel(e)" class="block truncate text-[12.5px] text-ink-muted">{{ metaLabel(e) }}</span>
              </span>
            </button>
            <span class="hidden w-[120px] shrink-0 text-[13px] text-ink-800 sm:block">{{ languagesLabel(e) }}</span>
            <span class="w-[72px] shrink-0 text-[13px] tabular-nums sm:w-[110px]" :class="exerciseNowCount(e) ? 'text-ink-900' : 'text-ink-muted'" data-cy="library-row-count">
              <span aria-hidden="true">{{ exerciseNowCount(e) || '—' }}</span><span class="sr-only">{{ countLabel(exerciseNowCount(e)) }}</span>
            </span>
            <UiMenu :name="e.name" :items="menuOf(e)" cy="library-row-menu" class="z-[1] w-9 shrink-0 focus-within:z-10 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0" />
          </li>
        </ul>
        <p v-else-if="!inState" class="px-4 py-10 text-center text-[13px] text-ink-muted">
          {{ filters.state === 'archived' ? t('Nothing archived.', 'No hay nada archivado.') : t('No exercises yet. Create one, import them, or add them from the QuiroFlow catalogue.', 'Aún no hay ejercicios. Crea uno, impórtalos o añádelos del catálogo de QuiroFlow.') }}
        </p>
        <p v-else class="px-4 py-10 text-center text-[13px] text-ink-muted" data-cy="library-no-match">
          {{ t('No exercise matches.', 'Ningún ejercicio coincide.') }} <UiBtn variant="link" tone="ink" inline @click="clearSearch">{{ t('Show all', 'Ver todos') }}</UiBtn>
        </p>
      </div>
    </section>

    <template v-if="store.accountId">
      <section v-show="tab === 'programs'" id="exercises-panel-programs" role="tabpanel" aria-labelledby="exercises-tab-programs" class="mt-3.5">
        <ExercisesPrograms ref="programsSection" :account-id="store.accountId" :exercises="exercises" @changed="load" />
      </section>
      <section v-show="tab === 'schedules'" id="exercises-panel-schedules" role="tabpanel" aria-labelledby="exercises-tab-schedules" class="mt-3.5">
        <ExercisesSchedules ref="schedulesSection" :account-id="store.accountId" :team-member-id="store.teamMember?.id ?? null" :exercises="exercises" />
      </section>
      <section v-show="tab === 'catalog'" id="exercises-panel-catalog" role="tabpanel" aria-labelledby="exercises-tab-catalog" class="mt-3.5">
        <ExercisesCatalog ref="catalogSection" :account-id="store.accountId" :team-member-id="store.teamMember?.id ?? null" :in-library="active.map((e) => e.starter_key).filter((k): k is string => !!k)" @changed="load" />
      </section>
    </template>

    <ExercisesEditor v-if="adding || editing" :key="editingId ?? 'new'" :exercise="editing" :taken-names="takenNames" :menu="editing ? menuOf(editing, true) : []" @close="closeEditor" @changed="load" />
    <ExercisesImportDialog v-if="importing && store.accountId" :account-id="store.accountId" :team-member-id="store.teamMember?.id ?? null" :existing-names="exercises.map((e) => e.name)" @close="importing = false" @imported="load" />
    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete ${deleting.name}?`, `¿Eliminar ${deleting.name}?`)"
      :confirm-label="t('Delete exercise', 'Eliminar ejercicio')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="deletingBusy"
      @confirm="remove"
      @cancel="deleting = null"
    >
      {{ t('Nobody has ever had it. It cannot be undone.', 'Nadie lo ha tenido nunca. No se puede deshacer.') }}
    </UiConfirmDialog>
  </div>
</template>
