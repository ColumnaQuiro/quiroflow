<script setup lang="ts">
import { EXERCISE_CATALOG, EXERCISE_CATALOG_PROGRAMS, EXERCISE_CATALOG_REGIONS, exerciseCatalogItem } from '../../utils/exerciseCatalog'
import { EXERCISE_REGION_OPTIONS } from '../../utils/exerciseTranslations'
import { exerciseMediaSource } from '../../composables/useExerciseMedia'
import { normalizeSearchTerm } from '../../utils/searchText'
import { blankScheduleItem, type DraftScheduleItem } from '../../utils/exerciseSchedule'
import type { ExerciseRow, NewAssignment } from '../../composables/useStaffExercises'

// Assigning exercises to one patient, in a panel over their record or their
// visit: any number of them from the clinic's library and QuiroFlow's
// catalogue, a whole programme at once, each chosen one with its own dose at
// the foot before they all go in one insert. A new exercise is written here
// too, and saved to the library for next time. Picking a catalogue exercise
// copies it into the library as it is assigned (useExerciseCatalog).
const props = defineProps<{
  accountId: string
  teamMemberId: string | null
  patientName?: string | null
  library: ExerciseRow[]
  /** Library ids the patient already has on. */
  had: string[]
  saving: boolean
  error: string
  assign: (a: NewAssignment) => Promise<boolean>
  assignProgram: (items: { exercise_id: string; sets: number | null; reps: string | null; frequency: string | null; notes: string | null; progressive?: boolean }[]) => Promise<{ added: number; skipped: number } | null>
}>()
/** With what to say about it, when there is something. */
const emit = defineEmits<{ close: [notice: string] }>()

const t = useT()
const { programs, load: loadPrograms } = useExercisePrograms({ accountId: () => props.accountId })
onMounted(loadPrograms)
const catalog = useExerciseCatalog()

// Something that can be ticked: a library exercise ("lib:<id>") or a
// catalogue one the clinic has not copied yet ("catalog:<slug>"). A copied
// catalogue exercise is always its library row, so nothing is offered twice.
interface Entry {
  key: string
  name: string
  region: string
  /** What its picture and its video come from. */
  media: { media_path?: string | null; starter_key?: string | null; media_url?: string | null }
  instructions: string | null
  dose: DraftScheduleItem
  /** The patient already has it on. */
  had: boolean
}
type Dose = { sets: number | null; reps: string | null; frequency: string | null; notes?: string | null; progressive?: boolean }

const hadIds = computed(() => new Set(props.had))
const byId = computed(() => new Map(props.library.map((e) => [e.id, e])))
const bySlug = computed(() => new Map(props.library.filter((e) => e.starter_key).map((e) => [e.starter_key!, e])))
const regionOf = (key: string | null | undefined) => {
  const r = EXERCISE_REGION_OPTIONS.find((o) => o.key === key)
  return r ? t(r.label[0], r.label[1]) : ''
}
const draftOf = (key: string, d: Dose | null): DraftScheduleItem => ({ ...blankScheduleItem(), exercise_id: key, sets: d?.sets ? String(d.sets) : '', reps: d?.reps ?? '', frequency: d?.frequency ?? '', notes: d?.notes ?? '', progressive: !!d?.progressive })

function libraryEntry(ex: ExerciseRow, d?: Dose): Entry {
  const item = exerciseCatalogItem(ex.starter_key)
  const key = `lib:${ex.id}`
  return { key, name: ex.name, region: regionOf(ex.region ?? item?.region), media: ex, instructions: ex.instructions ?? null, dose: draftOf(key, d ?? (item ? catalog.dose(item) : null)), had: hadIds.value.has(ex.id) }
}
function catalogEntry(slug: string): Entry | null {
  const copy = bySlug.value.get(slug)
  if (copy) return libraryEntry(copy)
  const item = exerciseCatalogItem(slug)
  if (!item) return null
  const key = `catalog:${slug}`
  return { key, name: t(item.name.en, item.name.es), region: regionOf(item.region), media: { starter_key: slug }, instructions: t(item.instructions.en, item.instructions.es), dose: draftOf(key, catalog.dose(item)), had: false }
}
const isEntry = (e: Entry | null): e is Entry => !!e

// Programmes are found by their name; lists filter by exercise.
const query = ref('')
const show = ref<'all' | 'programs' | 'exercises'>('all')
const matches = (text: string) => normalizeSearchTerm(text).includes(normalizeSearchTerm(query.value.trim()))
const clinicPrograms = computed(() =>
  programs.value
    .filter((p) => matches(p.name))
    .map((p) => ({ key: p.id, name: p.name, entries: p.exercise_program_items.map((i) => libraryEntry(byId.value.get(i.exercise_id) ?? ({ id: i.exercise_id, name: i.exercises?.name ?? '', instructions: null, media_url: null } as ExerciseRow), i)) })),
)
const catalogPrograms = computed(() => EXERCISE_CATALOG_PROGRAMS.map((p) => ({ key: p.slug as string, name: t(p.name.en, p.name.es), entries: p.items.map(catalogEntry).filter(isEntry) })).filter((p) => matches(p.name)))
const libraryList = computed(() => props.library.filter((e) => matches(e.name)).map((e) => libraryEntry(e)))
// Copied ones are in the library list already.
const catalogLists = computed(() =>
  EXERCISE_CATALOG_REGIONS.map((r) => ({
    key: r.key as string,
    label: `QuiroFlow · ${t(r.label.en, r.label.es)}`,
    entries: EXERCISE_CATALOG.filter((e) => e.region === r.key && !bySlug.value.has(e.slug)).map((e) => catalogEntry(e.slug)).filter(isEntry).filter((e) => matches(e.name)),
  })).filter((l) => l.entries.length),
)
const counts = computed(() => ({ programs: clinicPrograms.value.length + catalogPrograms.value.length, exercises: libraryList.value.length + catalogLists.value.reduce((n, l) => n + l.entries.length, 0) }))
const groups = computed(() => [
  { value: 'all', label: t('All', 'Todo') },
  { value: 'programs', label: t('Programmes', 'Programas'), count: counts.value.programs },
  { value: 'exercises', label: t('Exercises', 'Ejercicios'), count: counts.value.exercises },
])
type Section = { key: string; label: string; programs?: typeof clinicPrograms.value; entries?: Entry[]; all?: boolean }
const sections = computed<Section[]>(() =>
  [
    ...(show.value !== 'exercises' ? [{ key: 'clinic', label: t('Your programmes', 'Tus programas'), programs: clinicPrograms.value }] : []),
    ...(show.value !== 'programs' ? [{ key: 'library', label: t('Exercises', 'Ejercicios'), entries: libraryList.value }] : []),
    ...(show.value !== 'exercises' ? [{ key: 'catalog', label: t('QuiroFlow programmes', 'Programas de QuiroFlow'), programs: catalogPrograms.value }] : []),
    ...(show.value !== 'programs' ? catalogLists.value.map((l) => ({ ...l, all: true })) : []),
  ].filter((s: Section) => s.programs?.length || s.entries?.length),
)

const chosen = ref<Entry[]>([])
const isChosen = (key: string) => chosen.value.some((c) => c.key === key)
const add = (e: Entry) => void (!e.had && !isChosen(e.key) && chosen.value.push({ ...e, dose: { ...e.dose } }))
const drop = (key: string) => void (chosen.value = chosen.value.filter((c) => c.key !== key))
const toggle = (e: Entry) => (isChosen(e.key) ? drop(e.key) : add(e))
/** Every one of a group the patient does not have yet is ticked. */
const freeOf = (entries: Entry[]) => entries.filter((e) => !e.had)
const allChosen = (entries: Entry[]) => freeOf(entries).length > 0 && freeOf(entries).every((e) => isChosen(e.key))
function toggleGroup(entries: Entry[]) {
  if (allChosen(entries)) entries.forEach((e) => drop(e.key))
  else entries.forEach(add)
}
function groupLabel(entries: Entry[]) {
  const n = freeOf(entries).length
  if (!n) return t('Already has them', 'Ya los tiene')
  if (allChosen(entries)) return t('Untick', 'Quitar')
  return n === 1 ? t('Choose 1', 'Elegir 1') : t(`Choose the ${n}`, `Elegir los ${n}`)
}
const allProgressive = computed(() => chosen.value.length > 0 && chosen.value.every((c) => c.dose.progressive))
function toggleProgressive() {
  const on = !allProgressive.value
  chosen.value.forEach((c) => (c.dose.progressive = on))
}

const watching = ref<Entry | null>(null)
const watchingSource = computed(() => (watching.value ? exerciseMediaSource(watching.value.media) : null))

// "+ Uno nuevo": written here, saved to the library, given straight away.
const creating = ref(false)
const fresh = reactive({ name: '', instructions: '', link: '', dose: blankScheduleItem() })
const mediaPath = ref<string | null>(null)
const exerciseMedia = useExerciseMedia()

const formError = ref('')
const copying = ref(false)
const busy = computed(() => props.saving || copying.value)
const badSets = (d: DraftScheduleItem) => !d.progressive && !!d.sets.trim() && !/^[1-9]\d?$/.test(d.sets.trim())
// Progressive has no numbers; any prefilled from the catalogue are dropped.
const doseOf = (d: DraftScheduleItem) => ({ sets: !d.progressive && d.sets.trim() ? Number(d.sets) : null, reps: d.progressive ? null : d.reps.trim() || null, frequency: d.frequency.trim() || null, notes: d.notes.trim() || null, progressive: d.progressive })

async function create() {
  formError.value = ''
  const link = fresh.link.trim()
  if (!fresh.name.trim()) formError.value = t('Give the exercise a name.', 'Pon un nombre al ejercicio.')
  else if (link && !/^https?:\/\//i.test(link)) formError.value = t('The link must start with https://', 'El enlace debe empezar por https://')
  else if (badSets(fresh.dose)) formError.value = t('Sets must be a whole number.', 'Las series deben ser un número entero.')
  if (formError.value) return
  const ok = await props.assign({ exerciseId: null, newExercise: { name: fresh.name, instructions: fresh.instructions.trim() || null, media_url: link || null, media_path: mediaPath.value }, ...doseOf(fresh.dose) })
  if (ok) emit('close', '')
}

/** Everything ticked, in one insert, copying catalogue ones into the library first. */
async function assignChosen() {
  formError.value = ''
  const bad = chosen.value.find((c) => badSets(c.dose))
  if (bad) {
    formError.value = t(`Sets must be a whole number (${bad.name}).`, `Las series deben ser un número entero (${bad.name}).`)
    return
  }
  const items: Parameters<typeof props.assignProgram>[0] = []
  copying.value = true
  try {
    for (const c of chosen.value) {
      const id = c.key.startsWith('lib:') ? c.key.slice(4) : await catalog.addToLibrary(props.accountId, c.key.slice('catalog:'.length), props.teamMemberId)
      if (!id) {
        formError.value = t("Couldn't add it to your library. Try again.", 'No se ha podido añadir a tu biblioteca. Inténtalo de nuevo.')
        return
      }
      items.push({ exercise_id: id, ...doseOf(c.dose) })
    }
  } finally {
    copying.value = false
  }
  const result = await props.assignProgram(items)
  if (!result) return
  emit('close', result.skipped ? t(`Added ${result.added}; ${result.skipped} they already had.`, `Añadidos ${result.added}; ${result.skipped} ya los tenía.`) : '')
}

function close() {
  // Nothing keeps a file uploaded for an exercise that was not created.
  if (mediaPath.value) exerciseMedia.remove(mediaPath.value)
  emit('close', '')
}
const menu = computed(() => [
  { label: allProgressive.value ? t('With sets and reps', 'Con series y repeticiones') : t('All progressive', 'Todos progresivos'), action: toggleProgressive, disabled: !chosen.value.length, note: chosen.value.length ? undefined : t('Choose some first', 'Elige alguno antes'), cy: 'exercise-all-progressive' },
])
const fieldId = useId()
</script>

<template>
  <UiSheet width="lg" :title="t('Assign exercises', 'Asignar ejercicios')" :busy="busy" :keep-on-backdrop="creating || chosen.length > 0" cy="exercises-assign-form" @close="close">
    <template #title>
      {{ creating ? t('New exercise', 'Ejercicio nuevo') : t('Assign exercises', 'Asignar ejercicios') }}
      <span v-if="patientName" class="pii block truncate text-[13px] font-normal tracking-normal text-ink-muted">{{ patientName }}</span>
    </template>
    <template v-if="!creating" #actions><UiMenu :label="t('More options', 'Más opciones')" :items="menu" cy="exercises-assign-menu" /></template>

    <template v-if="!creating">
      <ExercisesListSearch v-model="query" wide :placeholder="t('Search exercises or programmes', 'Buscar ejercicios o programas')" data-cy="exercise-search" />
      <UiFilterOptions v-model="show" class="mt-2.5" :label="t('Show', 'Mostrar')" :options="groups" cy="exercise-show" />

      <div data-cy="exercise-pick">
        <section v-for="s in sections" :key="s.key" class="pt-4">
          <h3 class="flex items-baseline justify-between text-[13px] font-normal text-ink-muted">
            {{ s.label }}
            <UiBtn v-if="s.all && s.entries" variant="link" tone="ink" class="!no-underline" data-cy="exercise-group-all" @click="toggleGroup(s.entries)">{{ groupLabel(s.entries) }}</UiBtn>
          </h3>
          <ul v-if="s.programs">
            <li v-for="p in s.programs" :key="p.key" class="flex min-h-11 items-center gap-3 border-b border-line-row py-1.5 text-[13px]" data-cy="exercise-group">
              <span class="min-w-0 flex-1">
                <span class="block truncate text-ink-900">{{ p.name }}<span class="text-ink-muted"> · {{ p.entries.length }}</span></span>
                <span class="block truncate text-[12.5px] text-ink-muted">{{ p.entries.map((e) => e.name).join(' · ') }}</span>
              </span>
              <UiBtn variant="link" tone="ink" class="!no-underline" :disabled="!freeOf(p.entries).length" :aria-label="`${p.name}: ${groupLabel(p.entries)}`" data-cy="exercise-group-pick" @click="toggleGroup(p.entries)">{{ groupLabel(p.entries) }}</UiBtn>
            </li>
          </ul>
          <ul v-else>
            <li v-for="e in s.entries" :key="e.key" class="flex min-h-[50px] items-center gap-3 border-b border-line-row" data-cy="exercise-option">
              <button v-if="exerciseMediaSource(e.media)" type="button" class="relative shrink-0 rounded-[6px] outline-none focus-visible:shadow-focus" :aria-label="t(`Watch ${e.name}`, `Ver ${e.name}`)" data-cy="exercise-watch" @click="watching = e"><ExercisesThumb :exercise="e.media" class="h-[27px] w-12" /></button>
              <ExercisesThumb v-else :exercise="e.media" class="h-[27px] w-12" />
              <label class="flex min-h-[50px] min-w-0 flex-1 items-center gap-3 text-[13px]" :class="e.had ? '' : 'cursor-pointer'">
                <span class="min-w-0 flex-1">
                  <span class="block truncate" :class="e.had ? 'text-ink-muted' : 'text-ink-900'">{{ e.name }}</span>
                  <span v-if="e.region" class="block truncate text-[12.5px] text-ink-muted">{{ e.region }}</span>
                </span>
                <span v-if="e.had" class="shrink-0 text-[12.5px] text-ink-muted">{{ t('Already has it', 'Ya lo tiene') }}</span>
                <input type="checkbox" class="h-4 w-4 shrink-0 accent-ink-900" :class="e.had && 'sr-only'" :checked="e.had || isChosen(e.key)" :disabled="e.had" @change="toggle(e)" />
              </label>
            </li>
          </ul>
        </section>
        <p v-if="!sections.length" class="py-8 text-center text-[13px] text-ink-muted">{{ t('Nothing matches.', 'No hay coincidencias.') }}</p>
      </div>
      <UiBtn variant="link" tone="ink" class="mt-3 !no-underline" data-cy="exercise-new" @click="creating = true; formError = ''"><span aria-hidden="true">+</span> {{ t('A new one', 'Uno nuevo') }}</UiBtn>
    </template>

    <form v-else id="exercise-new-form" class="flex flex-col gap-4 text-[13px]" @submit.prevent="create">
      <label class="flex flex-col gap-1.5 text-ink-muted" :for="`${fieldId}-n`">{{ t('Name', 'Nombre') }}<UiInput :id="`${fieldId}-n`" v-model="fresh.name" class="w-full" :placeholder="t('e.g. Cat-camel', 'p. ej. Gato-camello')" data-cy="exercise-name" /></label>
      <label class="flex flex-col gap-1.5 text-ink-muted" :for="`${fieldId}-i`">{{ t('How to do it', 'Cómo hacerlo') }}<UiTextarea :id="`${fieldId}-i`" v-model="fresh.instructions" rows="3" class="h-auto w-full" /></label>
      <label class="flex flex-col gap-1.5 text-ink-muted" :for="`${fieldId}-l`">{{ t('YouTube or other video link', 'Enlace de YouTube u otro vídeo') }}<UiInput :id="`${fieldId}-l`" v-model="fresh.link" type="url" inputmode="url" class="w-full" data-cy="exercise-link" /></label>
      <ExercisesMediaField v-model="mediaPath" :account-id="accountId" />
      <ul class="border-t border-line-row"><ExercisesDoseRow v-model:item="fresh.dose" :exercise="{ id: 'new', name: fresh.name || t('New exercise', 'Ejercicio nuevo') }" cy="exercise-new-dose" fixed /></ul>
      <p class="text-ink-muted">{{ t('It is saved in your library too.', 'Se guarda también en tu biblioteca.') }}</p>
    </form>

    <template #footer>
      <div v-if="!creating && chosen.length" class="w-full" data-cy="exercise-chosen-list">
        <p class="text-[13px] text-ink-muted">{{ t('Chosen', 'Elegidos') }} · {{ chosen.length }}</p>
        <ul class="max-h-[34vh] overflow-y-auto">
          <ExercisesDoseRow v-for="(c, i) in chosen" :key="c.key" v-model:item="chosen[i]!.dose" :exercise="{ id: c.key, name: c.name, ...c.media }" cy="exercise-chosen" @remove="drop(c.key)" />
        </ul>
      </div>
      <p v-if="formError || error" role="alert" class="w-full text-[13px] text-danger-text">{{ formError || error }}</p>
      <UiBtn v-if="creating" variant="ghost" :disabled="busy" data-cy="exercise-back" @click="creating = false; formError = ''">{{ t('Back to the list', 'Volver a la lista') }}</UiBtn>
      <UiBtn v-else variant="ghost" :disabled="busy" @click="close">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn v-if="creating" type="submit" form="exercise-new-form" variant="primary" :loading="busy" data-cy="exercise-save">{{ t('Assign', 'Asignar') }}</UiBtn>
      <UiBtn v-else variant="primary" :loading="busy" :disabled="!chosen.length" data-cy="exercise-save" @click="assignChosen">{{ chosen.length ? t(`Assign ${chosen.length}`, `Asignar ${chosen.length}`) : t('Assign', 'Asignar') }}</UiBtn>
    </template>
  </UiSheet>
  <UiModal v-if="watching && watchingSource" size="md" :title="watching.name" cy="exercise-pick-preview" @close="watching = null">
    <ExercisesCatalogVideo v-if="watchingSource.kind === 'catalog'" :slug="watchingSource.slug" :label="watching.name" autoplay />
    <ExercisesMediaPlayer v-else :source="watchingSource" :label="watching.name" />
    <p v-if="watching.instructions" class="mt-3 whitespace-pre-line text-[13.5px] leading-relaxed text-ink-800">{{ watching.instructions }}</p>
  </UiModal>
</template>
