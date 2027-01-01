<script setup lang="ts">
import { EXERCISE_CATALOG, EXERCISE_CATALOG_PROGRAMS, EXERCISE_CATALOG_REGIONS, exerciseCatalogItem, type CatalogExercise } from '../../utils/exerciseCatalog'
import { normalizeSearchTerm } from '../../utils/searchText'

// The library's "QuiroFlow catalogue": our starter exercises, to watch and
// add to the clinic's library one at a time, or as a starter programme
// (useExerciseCatalog). An exercise already in the library says so; one the
// clinic archived can be added again, which restores it.
const props = defineProps<{ accountId: string; teamMemberId: string | null; inLibrary: string[] }>()
const emit = defineEmits<{ changed: [] }>()

const t = useT()
const { showToast } = useToast()
const catalog = useExerciseCatalog()
// Which starter programmes the clinic has already, by name.
const programs = useExercisePrograms({ accountId: () => props.accountId })
onMounted(programs.load)
defineExpose({ reload: programs.load })

const show = ref<'exercises' | 'programs'>('exercises')
const query = ref('')
const region = ref('')
const added = ref('')
const watching = ref<CatalogExercise | null>(null)
const busy = ref<string | null>(null)
const have = computed(() => new Set(props.inLibrary))
const haveProgram = computed(() => new Set(programs.programs.value.map((p) => p.name.trim().toLowerCase())))

const matches = (...words: string[]) => normalizeSearchTerm(words.join(' ')).includes(normalizeSearchTerm(query.value.trim()))
const byAdded = (has: boolean) => !added.value || (added.value === 'yes') === has
const exercises = computed(() => EXERCISE_CATALOG.filter((e) => (!region.value || e.region === region.value) && byAdded(have.value.has(e.slug)) && matches(e.name.en, e.name.es, e.instructions.en, e.instructions.es)))
const starterPrograms = computed(() =>
  EXERCISE_CATALOG_PROGRAMS.map((p) => ({ ...p, title: t(p.name.en, p.name.es), exercises: p.items.map(exerciseCatalogItem).filter((i): i is CatalogExercise => !!i) })).filter(
    (p) => (!region.value || p.exercises.some((i) => i.region === region.value)) && byAdded(haveProgram.value.has(p.title.toLowerCase())) && matches(p.name.en, p.name.es, p.description.en, p.description.es),
  ),
)
const shownCount = computed(() => (show.value === 'programs' ? starterPrograms.value.length : exercises.value.length))
const regionOf = (e: CatalogExercise) => {
  const r = EXERCISE_CATALOG_REGIONS.find((x) => x.key === e.region)
  return r ? t(r.label.en, r.label.es) : ''
}
function doseLabel(item: CatalogExercise) {
  const d = catalog.dose(item)
  return [d.sets && d.reps ? `${d.sets} × ${d.reps}` : d.reps, d.frequency].filter(Boolean).join(' · ')
}
function clear() {
  region.value = added.value = ''
}

async function add(slug: string) {
  busy.value = slug
  const id = await catalog.addToLibrary(props.accountId, slug, props.teamMemberId)
  busy.value = null
  if (!id) {
    showToast(t("Couldn't add it. Try again.", 'No se ha podido añadir. Inténtalo de nuevo.'), 'error')
    return
  }
  emit('changed')
}

async function addProgram(slug: string) {
  busy.value = `program:${slug}`
  const result = await catalog.addProgram(props.accountId, slug, props.teamMemberId)
  busy.value = null
  if ('error' in result) {
    showToast(result.error === 'exists' ? t('You already have a programme with that name.', 'Ya tienes un programa con ese nombre.') : t("Couldn't add it. Try again.", 'No se ha podido añadir. Inténtalo de nuevo.'), 'error')
    return
  }
  await programs.load()
  emit('changed')
}
</script>

<template>
  <div data-cy="exercise-catalog">
    <div class="flex flex-wrap items-center gap-2 border-b border-line pb-2">
      <ExercisesListSearch v-model="query" :placeholder="t('Search the catalogue', 'Buscar en el catálogo')" data-cy="catalog-search" />
      <UiFilterPanel :label="t('Filter the catalogue', 'Filtrar el catálogo')" :count="[region, added].filter(Boolean).length" :match-line="t(`${shownCount} in the catalogue`, `${shownCount} en el catálogo`)" cy="catalog-filters" @clear="clear">
        <UiFilterRow :label="t('Zone', 'Zona')">
          <UiFilterOptions v-model="region" :label="t('Zone', 'Zona')" :options="[{ value: '', label: t('Any', 'Cualquiera') }, ...EXERCISE_CATALOG_REGIONS.map((r) => ({ value: r.key, label: t(r.label.en, r.label.es), cy: `catalog-region-${r.key}` }))]" />
        </UiFilterRow>
        <UiFilterRow :label="t('In your library', 'En tu biblioteca')">
          <UiFilterOptions v-model="added" :label="t('In your library', 'En tu biblioteca')" cy="catalog-filter-added" :options="[{ value: '', label: t('Any', 'Cualquiera') }, { value: 'yes', label: t('Yes', 'Sí') }, { value: 'no', label: t('Not yet', 'Todavía no') }]" />
        </UiFilterRow>
      </UiFilterPanel>
      <UiFilterOptions v-model="show" :label="t('What to show', 'Qué mostrar')" :options="[{ value: 'exercises', label: t('Exercises', 'Ejercicios'), cy: 'catalog-show-exercises' }, { value: 'programs', label: t('Programmes', 'Programas'), cy: 'catalog-region-programs' }]" class="sm:ml-2" />
      <p class="flex items-center gap-1.5 text-[13px] text-ink-muted sm:ml-auto">{{ t('With video, in English and Spanish. Adding one makes a copy you can edit.', 'Con vídeo, en español e inglés. Al añadirlo se copia y lo puedes editar.') }}</p>
    </div>

    <ul v-if="show === 'programs'">
      <li v-for="p in starterPrograms" :key="p.slug" class="flex min-h-16 items-center gap-4 border-b border-line-row py-2" data-cy="catalog-program">
        <ExercisesThumbStrip :exercises="p.exercises.map((e) => ({ starter_key: e.slug }))" class="hidden sm:flex" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-[13.5px] text-ink-900">{{ p.title }}<span class="text-ink-muted"> · {{ t(`${p.exercises.length} exercises`, `${p.exercises.length} ejercicios`) }}</span></p>
          <p class="text-[12.5px] text-ink-muted">{{ t(p.description.en, p.description.es) }}</p>
        </div>
        <span v-if="haveProgram.has(p.title.toLowerCase())" class="shrink-0 text-[13px] text-ink-muted" data-cy="catalog-program-added">✓ {{ t('In your library', 'En tu biblioteca') }}</span>
        <UiBtn v-else variant="ghost" size="sm" :loading="busy === `program:${p.slug}`" :disabled="busy !== null" data-cy="catalog-program-add" @click="addProgram(p.slug)">{{ t('Add', 'Añadir') }}</UiBtn>
      </li>
    </ul>
    <ul v-else>
      <li v-for="e in exercises" :key="e.slug" class="relative flex h-14 items-center gap-4 border-b border-line-row hover:bg-surface-subtle" data-cy="catalog-exercise">
        <button type="button" class="flex h-full min-w-0 flex-1 items-center gap-4 text-left outline-none after:absolute after:inset-0 focus-visible:after:shadow-focus" :aria-label="t(`Play ${e.name.en}`, `Ver ${e.name.es}`)" data-cy="catalog-play" @click="watching = e">
          <ExercisesThumb :exercise="{ starter_key: e.slug }" class="h-9 w-16" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[13.5px] text-ink-900" data-cy="catalog-exercise-name">{{ t(e.name.en, e.name.es) }}</span>
            <span class="block truncate text-[12.5px] text-ink-muted">{{ regionOf(e) }} · {{ doseLabel(e) }}</span>
          </span>
        </button>
        <span v-if="have.has(e.slug)" class="shrink-0 text-[13px] text-ink-muted" data-cy="catalog-exercise-added">✓ {{ t('In your library', 'En tu biblioteca') }}</span>
        <UiBtn v-else variant="ghost" size="sm" class="z-[1]" :loading="busy === e.slug" :disabled="busy !== null" data-cy="catalog-exercise-add" @click="add(e.slug)">{{ t('Add', 'Añadir') }}</UiBtn>
      </li>
    </ul>
    <p v-if="!shownCount" class="px-4 py-10 text-center text-[13px] text-ink-muted">{{ t('Nothing in the catalogue matches.', 'Nada del catálogo coincide.') }}</p>

    <UiModal v-if="watching" size="md" :title="t(watching.name.en, watching.name.es)" cy="catalog-preview" @close="watching = null">
      <ExercisesCatalogVideo :slug="watching.slug" :label="t(watching.name.en, watching.name.es)" autoplay />
      <p class="mt-3 text-[13px] text-ink-muted">{{ doseLabel(watching) }}</p>
      <p class="mt-2 whitespace-pre-line text-[13.5px] leading-relaxed text-ink-800">{{ t(watching.instructions.en, watching.instructions.es) }}</p>
    </UiModal>
  </div>
</template>
