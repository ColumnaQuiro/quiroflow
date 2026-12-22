<script setup lang="ts">
import { exerciseWeek } from '../../utils/exerciseWeek'
import { EXERCISE_CATALOG, EXERCISE_CATALOG_PROGRAMS, EXERCISE_CATALOG_REGIONS, exerciseCatalogItem } from '../../utils/exerciseCatalog'
import { normalizeSearchTerm } from '../../utils/searchText'
import { exerciseDoseLabel } from '../../utils/exerciseDose'
import type { AssignedExercise } from '../../composables/useStaffExercises'
import { exerciseInstructionsDraft, exerciseInstructionsFromDraft, type ExerciseInstructionsDraft } from '../../utils/exerciseInstructions'

// "Ejercicios en casa" on a patient's record, in the web app and the staff
// app: what they have been given, how this week has gone (their ticks), and
// assigning more. The picker is a checklist: any number of exercises from
// the clinic's library and QuiroFlow's starter catalogue, a whole programme
// or body region with one tick, each chosen one with its own dose to adjust
// before they all go in one insert. A new exercise is written here too, and
// saved to the library for next time. Picking a catalogue exercise copies it
// into the library as it is assigned (useExerciseCatalog). What a patient
// has can also be saved as a programme, for the next patient like them.
//
// Each exercise shows its demonstration as a picture, on the record and in
// the picker, and any dose can be "progressive": no fixed numbers, the
// patient builds up as they can. The #app slot is for whatever tells the
// clinician whether the patient will see it (the web record puts the app
// status there; patients without the app never see their exercises).
//
// Below the list, ExercisesPatientSchedule plans them by visit: steps that
// reach the patient by themselves as they attend each visit of their care.
const props = defineProps<{ accountId: string; patientId: string; teamMemberId: string | null }>()

const t = useT()
const { assigned, library, loading, loadError, saving, error, load, assign, assignProgram, end, update } = useStaffExercises({
  accountId: () => props.accountId,
  patientId: () => props.patientId,
  teamMemberId: () => props.teamMemberId,
})

// "Editar" on an exercise the patient already has: its note and dose change
// in place, the ticks stay, and the patient is told.
const editingId = ref<string | null>(null)
const editDraft = ref<ExerciseInstructionsDraft>({ notes: '', sets: '', reps: '', frequency: '', progressive: false })
function startEdit(pe: AssignedExercise) {
  error.value = ''
  editDraft.value = exerciseInstructionsDraft(pe)
  editingId.value = pe.id
}
async function saveEdit() {
  if (!editingId.value) return
  if (await update(editingId.value, exerciseInstructionsFromDraft(editDraft.value))) editingId.value = null
}

const exercisePrograms = useExercisePrograms({ accountId: () => props.accountId })
const programs = exercisePrograms.programs
onMounted(exercisePrograms.load)

const open = ref(false)
const creating = ref(false)
const notice = ref('')
const name = ref('')
const instructions = ref('')
const mediaUrl = ref('')
const mediaPath = ref<string | null>(null)
const exerciseMedia = useExerciseMedia()
const sets = ref('')
const reps = ref('')
const frequency = ref('')
const notes = ref('')
const progressive = ref(false)
const formError = ref('')
const query = ref('')
const catalog = useExerciseCatalog()
const copying = ref(false)

// Something that can be ticked: a library exercise ("lib:<id>") or a
// catalogue one the clinic has not copied yet ("catalog:<slug>"). A copied
// catalogue exercise is always its library row, so nothing is offered twice.
interface Entry {
  key: string
  name: string
  /** Its demonstration video, from the catalogue. */
  slug: string | null
  instructions: string | null
  sets: number | null
  reps: string | null
  frequency: string | null
  notes: string | null
  progressive: boolean
  /** The patient already has it on. */
  had: boolean
}
// A ticked one, its dose as typed.
interface Chosen {
  key: string
  name: string
  sets: string
  reps: string
  frequency: string
  notes: string
  progressive: boolean
  /** Its demonstration's poster, to recognise it by. */
  slug: string | null
}

const has = computed(() => new Set(assigned.value.map((a) => a.exercises?.id).filter(Boolean)))
const bySlug = computed(() => new Map(library.value.filter((e) => e.starter_key).map((e) => [e.starter_key!, e])))

function libraryEntry(ex: { id: string; name: string; instructions?: string | null; starter_key?: string | null }, d?: { sets: number | null; reps: string | null; frequency: string | null; notes?: string | null; progressive?: boolean }): Entry {
  const item = exerciseCatalogItem(ex.starter_key)
  const usual = d ?? (item ? catalog.dose(item) : null)
  return {
    key: `lib:${ex.id}`,
    name: ex.name,
    slug: item?.slug ?? null,
    instructions: ex.instructions ?? null,
    sets: usual?.sets ?? null,
    reps: usual?.reps || null,
    frequency: usual?.frequency || null,
    notes: d?.notes ?? null,
    progressive: !!d?.progressive,
    had: has.value.has(ex.id),
  }
}

function catalogEntry(slug: string): Entry | null {
  const copy = bySlug.value.get(slug)
  if (copy) return libraryEntry(copy)
  const item = exerciseCatalogItem(slug)
  if (!item) return null
  const d = catalog.dose(item)
  return { key: `catalog:${slug}`, name: t(item.name.en, item.name.es), slug, instructions: t(item.instructions.en, item.instructions.es), sets: d.sets, reps: d.reps || null, frequency: d.frequency || null, notes: null, progressive: false, had: false }
}

const matches = (text: string) => !query.value.trim() || normalizeSearchTerm(text).includes(normalizeSearchTerm(query.value.trim()))
const isEntry = (e: Entry | null): e is Entry => !!e

// Programmes are one tick each, found by their name; lists filter by exercise.
const clinicPrograms = computed(() =>
  programs.value
    .filter((p) => matches(p.name))
    .map((p) => ({
      key: `program:${p.id}`,
      name: p.name,
      entries: p.exercise_program_items.map((i) => libraryEntry({ id: i.exercise_id, name: i.exercises?.name ?? '', starter_key: library.value.find((e) => e.id === i.exercise_id)?.starter_key }, i)),
    })),
)
const catalogPrograms = computed(() =>
  EXERCISE_CATALOG_PROGRAMS.map((p) => ({ key: `catalog-program:${p.slug}`, name: t(p.name.en, p.name.es), entries: p.items.map(catalogEntry).filter(isEntry) })).filter((p) => matches(p.name)),
)
const lists = computed(() =>
  [
    { key: 'library', label: t('Your library', 'Tu biblioteca'), all: false, entries: library.value.map((e) => libraryEntry(e)) },
    ...EXERCISE_CATALOG_REGIONS.map((r) => ({
      key: `region:${r.key}`,
      label: `QuiroFlow · ${t(r.label.en, r.label.es)}`,
      all: true,
      // Copied ones are in the library list already.
      entries: EXERCISE_CATALOG.filter((e) => e.region === r.key && !bySlug.value.has(e.slug)).map((e) => catalogEntry(e.slug)).filter(isEntry),
    })),
  ]
    .map((l) => ({ ...l, entries: l.entries.filter((e) => matches(e.name)) }))
    .filter((l) => l.entries.length),
)

const chosen = ref<Chosen[]>([])
const isChosen = (key: string) => chosen.value.some((c) => c.key === key)
// The demonstration shown under the list: the last one ticked or previewed.
const preview = ref<Entry | null>(null)

function add(e: Entry) {
  if (e.had || isChosen(e.key)) return
  chosen.value.push({ key: e.key, name: e.name, sets: e.sets ? String(e.sets) : '', reps: e.reps ?? '', frequency: e.frequency ?? '', notes: e.notes ?? '', progressive: e.progressive, slug: e.slug })
  if (e.slug) preview.value = e
}
function drop(key: string) {
  chosen.value = chosen.value.filter((c) => c.key !== key)
  if (preview.value?.key === key) preview.value = null
}
function toggle(e: Entry) {
  if (isChosen(e.key)) drop(e.key)
  else add(e)
}
/** Every one of a group the patient does not have yet is ticked. */
function allChosen(entries: Entry[]) {
  const free = entries.filter((e) => !e.had)
  return free.length > 0 && free.every((e) => isChosen(e.key))
}
function toggleGroup(entries: Entry[]) {
  if (allChosen(entries)) entries.forEach((e) => drop(e.key))
  else entries.forEach(add)
}

// Every chosen one progressive, or none: one switch for the lot.
const allProgressive = computed({
  get: () => chosen.value.length > 0 && chosen.value.every((c) => c.progressive),
  set: (on: boolean) => chosen.value.forEach((c) => (c.progressive = on)),
})

const poster = (slug: string | null | undefined) => (slug ? catalog.media(slug).poster : null)

function reset(opts: { kept?: boolean } = {}) {
  // Cancelled (or the new exercise was not saved): nothing keeps the upload.
  if (!opts.kept && mediaPath.value) exerciseMedia.remove(mediaPath.value)
  mediaPath.value = null
  open.value = false
  creating.value = false
  chosen.value = []
  preview.value = null
  query.value = ''
  name.value = instructions.value = mediaUrl.value = sets.value = reps.value = frequency.value = notes.value = ''
  progressive.value = false
  formError.value = ''
}

async function assignItems(items: { exercise_id: string; sets: number | null; reps: string | null; frequency: string | null; notes: string | null }[]) {
  const result = await assignProgram(items)
  if (!result) return
  if (result.skipped) {
    notice.value = result.added
      ? t(`Added ${result.added}; ${result.skipped} they already had.`, `Añadidos ${result.added}; ${result.skipped} ya los tenía.`)
      : t('They already have every exercise in it.', 'Ya tiene todos sus ejercicios.')
  }
  reset()
}

/** The library ids of catalogue exercises, copying any the clinic lacks; null if one failed. */
async function copyFromCatalog(slugs: string[]): Promise<string[] | null> {
  copying.value = true
  try {
    const ids: string[] = []
    for (const slug of slugs) {
      const id = await catalog.addToLibrary(props.accountId, slug, props.teamMemberId)
      if (!id) {
        formError.value = t("Couldn't add it to your library. Try again.", 'No se ha podido añadir a tu biblioteca. Inténtalo de nuevo.')
        return null
      }
      ids.push(id)
    }
    return ids
  } finally {
    copying.value = false
  }
}

async function save() {
  formError.value = ''
  notice.value = ''
  if (!creating.value) {
    await assignChosen()
    return
  }
  if (!name.value.trim()) {
    formError.value = t('Give the exercise a name.', 'Pon un nombre al ejercicio.')
    return
  }
  const link = mediaUrl.value.trim()
  if (link && !/^https?:\/\//i.test(link)) {
    formError.value = t('The link must start with https://', 'El enlace debe empezar por https://')
    return
  }
  const n = !progressive.value && sets.value.trim() ? Number(sets.value) : null
  if (n !== null && (!Number.isInteger(n) || n < 1)) {
    formError.value = t('Sets must be a whole number.', 'Las series deben ser un número entero.')
    return
  }
  const ok = await assign({
    exerciseId: null,
    newExercise: { name: name.value, instructions: instructions.value.trim() || null, media_url: link || null, media_path: mediaPath.value },
    sets: n,
    reps: progressive.value ? null : reps.value.trim() || null,
    frequency: frequency.value.trim() || null,
    notes: notes.value.trim() || null,
    progressive: progressive.value,
  })
  if (ok) reset({ kept: true })
}

/** Everything ticked, in one insert, copying catalogue ones into the library first. */
async function assignChosen() {
  if (!chosen.value.length) {
    formError.value = t('Choose at least one exercise.', 'Elige al menos un ejercicio.')
    return
  }
  const bad = chosen.value.find((c) => !c.progressive && c.sets.trim() && !(Number.isInteger(Number(c.sets)) && Number(c.sets) >= 1))
  if (bad) {
    formError.value = t(`Sets must be a whole number (${bad.name}).`, `Las series deben ser un número entero (${bad.name}).`)
    return
  }
  const slugs = chosen.value.filter((c) => c.key.startsWith('catalog:')).map((c) => c.key.slice('catalog:'.length))
  const ids = await copyFromCatalog(slugs)
  if (!ids) return
  const copiedIds = new Map(slugs.map((s, i) => [s, ids[i]]))
  await assignItems(
    chosen.value.map((c) => ({
      exercise_id: c.key.startsWith('lib:') ? c.key.slice('lib:'.length) : copiedIds.get(c.key.slice('catalog:'.length))!,
      // Progressive has no numbers; any prefilled from the catalogue are dropped.
      sets: !c.progressive && c.sets.trim() ? Number(c.sets) : null,
      reps: c.progressive ? null : c.reps.trim() || null,
      frequency: c.frequency.trim() || null,
      notes: c.notes.trim() || null,
      progressive: c.progressive,
    })),
  )
}

// "Save as programme": what this patient has now, with their doses.
const savingAs = ref(false)
const programName = ref('')
const programError = ref('')
async function saveAsProgram() {
  programError.value = ''
  if (!programName.value.trim()) {
    programError.value = t('Give the programme a name.', 'Pon un nombre al programa.')
    return
  }
  const items = assigned.value
    .filter((a) => a.exercises?.id)
    .map((a) => ({ exercise_id: a.exercises!.id, sets: a.sets, reps: a.reps, frequency: a.frequency, notes: a.notes, progressive: a.progressive }))
  const result = await exercisePrograms.save({ id: null, name: programName.value, description: null, items })
  if ('error' in result) {
    programError.value = t("Couldn't save it. Try again.", 'No se ha podido guardar. Inténtalo de nuevo.')
    return
  }
  notice.value = t(`Saved as “${programName.value.trim()}”.`, `Guardado como «${programName.value.trim()}».`)
  savingAs.value = false
  programName.value = ''
}

const dose = (pe: Parameters<typeof exerciseDoseLabel>[0]) => exerciseDoseLabel(pe, t)
function origin(pe: AssignedExercise): string {
  if (pe.source_type_id && pe.patient_types?.name) return t(`From the type ${pe.patient_types.name}`, `Del tipo ${pe.patient_types.name}`)
  if (pe.patient_schedule_id) return ''
  if (pe.team_members?.full_name) return t(`Added by ${pe.team_members.full_name}`, `Añadido por ${pe.team_members.full_name}`)
  return ''
}
// Programmes are the clinic's library: saving one needs exercises_manage.
const { can } = usePermission()
const daysDone = (pe: AssignedExercise) => exerciseWeek(pe.patient_exercise_logs.map((l) => l.done_on))

const input = 'h-10 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'
</script>

<template>
  <section class="rounded-card border border-line bg-surface p-4 shadow-card" data-cy="staff-exercises">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0">
        <h2 class="text-[13.5px] font-semibold text-ink-700">
          {{ t('Home exercises', 'Ejercicios en casa') }}
          <span v-if="!loading && assigned.length" class="ml-1 font-normal text-ink-faint">{{ assigned.length }}</span>
        </h2>
        <ExercisesCareConsistency :patient-id="patientId" />
        <slot name="app" />
      </div>
      <UiBtn v-if="!open" variant="primary" size="sm" data-cy="exercises-assign-open" @click="open = true">{{ t('Assign exercises', 'Asignar ejercicios') }}</UiBtn>
    </div>

    <div v-if="loading" class="mt-3 grid gap-2.5 md:grid-cols-2"><UiSkeleton v-for="i in 2" :key="i" class="h-[76px] rounded-ctl" /></div>
    <p v-else-if="loadError" class="mt-2 text-[12.5px] text-danger-text">
      {{ t("Couldn't load them.", 'No se han podido cargar.') }}
      <button type="button" class="ml-1 font-normal text-brand-text" @click="load">{{ t('Try again', 'Reintentar') }}</button>
    </p>
    <!-- grid-cols-1 (minmax(0,1fr)), not the implicit auto column: on a phone
         the week's seven days plus "0 of 7 days" are wider than the card, and
         an auto column grew to fit them and ran past the card's edge. The
         days row wraps instead. -->
    <ul v-else-if="assigned.length" class="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2 2xl:grid-cols-3">
      <li v-for="pe in assigned" :key="pe.id" class="flex gap-3 rounded-ctl border border-line-row p-2.5" data-cy="exercise-row">
        <div class="h-[54px] w-24 shrink-0 overflow-hidden rounded-ctlSm bg-surface-subtle">
          <img v-if="poster(pe.exercises?.starter_key)" :src="poster(pe.exercises?.starter_key)!" alt="" loading="lazy" class="h-full w-full object-cover" />
          <div v-else class="flex h-full w-full items-center justify-center text-ink-faint">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" class="h-6 w-6"><circle cx="12" cy="4.5" r="2" /><path d="M12 7v7M12 14l-3 6M12 14l3 6M7 10l5-2 5 2" /></svg>
          </div>
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex items-start justify-between gap-2">
            <p class="min-w-0 text-[13.5px] font-normal leading-snug text-ink-900">{{ pe.exercises?.name }}</p>
            <span v-if="editingId !== pe.id" class="flex shrink-0 gap-3">
              <button type="button" class="text-[12px] font-normal text-ink-muted hover:text-ink-700" :data-cy="`exercise-edit-${pe.id}`" @click="startEdit(pe)">{{ t('Edit', 'Editar') }}</button>
              <button type="button" class="text-[12px] font-normal text-ink-muted hover:text-ink-700" :data-cy="`exercise-end-${pe.id}`" @click="end(pe.id)">{{ t('Remove', 'Quitar') }}</button>
            </span>
          </div>
          <form v-if="editingId === pe.id" class="mt-2" data-cy="exercise-edit-form" @submit.prevent="saveEdit">
            <ExercisesInstructionsFields v-model="editDraft" />
            <p v-if="error" role="alert" class="mt-1.5 text-[12.5px] text-danger-text">{{ error }}</p>
            <div class="mt-2 flex gap-2">
              <UiBtn type="submit" variant="primary" size="sm" :disabled="saving" data-cy="exercise-edit-save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
              <UiBtn type="button" variant="secondary" size="sm" @click="editingId = null">{{ t('Cancel', 'Cancelar') }}</UiBtn>
            </div>
          </form>
          <template v-else>
            <p v-if="dose(pe) || pe.patient_schedule_id" class="text-[12.5px] text-ink-muted" data-cy="exercise-row-dose">
              {{ dose(pe) }}<span v-if="pe.patient_schedule_id" class="ml-1 rounded-full bg-brand-tint px-1.5 py-px text-[11px] font-normal text-brand-text" data-cy="exercise-row-scheduled">{{ t('By visit', 'Por visitas') }}</span>
            </p>
            <p v-if="pe.notes" class="mt-0.5 whitespace-pre-line text-[12.5px] text-ink-700" data-cy="exercise-row-note">{{ pe.notes }}</p>
            <!-- Where it came from: a patient type, or someone on the team. Removing
                 one a type gave is remembered, so updating the type does not put it back. -->
            <p v-if="origin(pe)" class="text-[11.5px] text-ink-faint" data-cy="exercise-row-origin">{{ origin(pe) }}</p>
            <div class="mt-1.5 flex flex-wrap items-center gap-1" :aria-label="t('Last seven days', 'Últimos siete días')">
              <span v-for="d in daysDone(pe)" :key="d.date" class="flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-normal" :class="d.done ? 'bg-success-accent text-success-on' : 'bg-chip-bg text-ink-faint'" :title="d.date">{{ d.initial }}</span>
              <span class="ml-1.5 text-[11.5px] text-ink-muted2" data-cy="exercise-adherence">{{ t(`${daysDone(pe).filter((d) => d.done).length} of 7 days`, `${daysDone(pe).filter((d) => d.done).length} de 7 días`) }}</span>
            </div>
          </template>
        </div>
      </li>
    </ul>
    <p v-else-if="!open" class="mt-1.5 text-[13px] text-ink-faint">{{ t('None assigned yet.', 'Aún no tiene ninguno.') }}</p>

    <!-- Kept mounted across the list's reloads, so what it just said stays on screen. -->
    <ExercisesPatientSchedule
      v-if="!loadError"
      v-show="!open"
      :account-id="accountId"
      :patient-id="patientId"
      :team-member-id="teamMemberId"
      :library="library.map((e) => ({ id: e.id, name: e.name }))"
      :programs="programs"
      @changed="load"
    />

    <p v-if="notice" class="mt-1.5 text-[12.5px] text-success-text" data-cy="exercises-notice">{{ notice }}</p>
    <div v-if="!loading && !open && assigned.length >= 2 && can('exercises_manage')" class="mt-1">
      <button v-if="!savingAs" type="button" class="text-[12px] font-normal text-ink-muted hover:text-brand-text" data-cy="exercises-save-as-program" @click="savingAs = true; notice = ''">{{ t('Save these as a programme…', 'Guardar como programa…') }}</button>
      <form v-else class="mt-1.5 flex flex-wrap gap-2" @submit.prevent="saveAsProgram">
        <input v-model="programName" :class="[input, 'min-w-0 flex-1']" :placeholder="t('Programme name, e.g. Low back basics', 'Nombre, p. ej. Lumbalgia básica')" data-cy="exercises-program-name" />
        <UiBtn type="submit" variant="primary" data-cy="exercises-program-save">{{ t('Save', 'Guardar') }}</UiBtn>
        <UiBtn type="button" variant="secondary" @click="savingAs = false; programError = ''">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        <p v-if="programError" role="alert" class="w-full text-[12.5px] text-danger-text">{{ programError }}</p>
      </form>
    </div>

    <form v-if="open" class="mt-3 space-y-2.5 border-t border-line-row pt-3" data-cy="exercises-assign-form" @submit.prevent="save">
      <template v-if="!creating">
        <input v-model="query" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" :class="input" :placeholder="t('Search exercises or programmes', 'Buscar ejercicios o programas')" data-cy="exercise-search" />
        <div class="max-h-[340px] overflow-y-auto rounded-ctl border border-line-control" data-cy="exercise-pick">
          <template v-for="section in [{ key: 'clinic', label: t('Your programmes', 'Tus programas'), items: clinicPrograms }, { key: 'catalog', label: t('QuiroFlow programmes', 'Programas de QuiroFlow'), items: catalogPrograms }]" :key="section.key">
            <template v-if="section.items.length">
              <p class="sticky top-0 z-[1] bg-surface-subtle px-3 py-1.5 text-[11px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ section.label }}</p>
              <label v-for="p in section.items" :key="p.key" class="flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-surface-subtle" data-cy="exercise-group">
                <input type="checkbox" class="mt-0.5 rounded border-line-control text-brand-text focus:ring-brand" :checked="allChosen(p.entries)" :disabled="!p.entries.some((e) => !e.had)" @change="toggleGroup(p.entries)" />
                <span class="min-w-0 flex-1">
                  <span class="block text-[13.5px] font-normal text-ink-900">{{ p.name }} ({{ p.entries.length }})</span>
                  <span class="block truncate text-[12px] text-ink-muted">{{ p.entries.map((e) => e.name).join(' · ') }}</span>
                </span>
              </label>
            </template>
          </template>
          <template v-for="l in lists" :key="l.key">
            <p class="sticky top-0 z-[1] flex items-center justify-between gap-2 bg-surface-subtle px-3 py-1.5 text-[11px] font-medium uppercase tracking-[.05em] text-ink-muted">
              {{ l.label }}
              <button v-if="l.all" type="button" class="text-[11.5px] font-normal normal-case tracking-normal text-brand-text" data-cy="exercise-group-all" @click="toggleGroup(l.entries)">
                {{ allChosen(l.entries) ? t('Untick all', 'Quitar todos') : t('Tick all', 'Marcar todos') }}
              </button>
            </p>
            <label v-for="e in l.entries" :key="e.key" class="flex items-center gap-2.5 px-3 py-2" :class="e.had ? 'opacity-60' : 'cursor-pointer hover:bg-surface-subtle'" data-cy="exercise-option">
              <input type="checkbox" class="rounded border-line-control text-brand-text focus:ring-brand" :checked="e.had || isChosen(e.key)" :disabled="e.had" @change="toggle(e)" />
              <img v-if="poster(e.slug)" :src="poster(e.slug)!" alt="" loading="lazy" class="h-[27px] w-12 shrink-0 rounded-ctlSm bg-surface-subtle object-cover" />
              <span class="min-w-0 flex-1 text-[13.5px] text-ink-900">{{ e.name }}</span>
              <span v-if="e.had" class="shrink-0 text-[11.5px] text-ink-muted">{{ t('Already has it', 'Ya lo tiene') }}</span>
              <button v-else-if="e.slug" type="button" class="shrink-0 text-[11.5px] font-normal text-brand-text" :aria-label="t(`Watch ${e.name}`, `Ver ${e.name}`)" @click.prevent="preview = preview?.key === e.key ? null : e">▶</button>
            </label>
          </template>
          <p v-if="!clinicPrograms.length && !catalogPrograms.length && !lists.length" class="px-3 py-3 text-[13px] text-ink-faint">{{ t('Nothing matches.', 'No hay coincidencias.') }}</p>
        </div>
        <button type="button" class="text-[12.5px] font-normal text-brand-text" data-cy="exercise-new" @click="creating = true; formError = ''">{{ t('+ New exercise', '+ Ejercicio nuevo') }}</button>

        <div v-if="preview?.slug" class="max-w-[360px]" data-cy="exercise-pick-preview">
          <ExercisesCatalogVideo :key="preview.slug" :slug="preview.slug" :label="preview.name" />
          <p v-if="preview.instructions" class="mt-1.5 whitespace-pre-line text-[12.5px] leading-relaxed text-ink-muted">{{ preview.instructions }}</p>
        </div>

        <div v-if="chosen.length" class="space-y-1.5" data-cy="exercise-chosen-list">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="text-[11px] font-medium uppercase tracking-[.05em] text-ink-muted">{{ t(`Chosen (${chosen.length})`, `Elegidos (${chosen.length})`) }}</p>
            <label v-if="chosen.length > 1" class="flex items-center gap-1.5 text-[12px] text-ink-700">
              <input v-model="allProgressive" type="checkbox" class="rounded border-line-control text-brand-text focus:ring-brand" data-cy="exercise-all-progressive" />
              {{ t('All progressive', 'Todos progresivos') }}
            </label>
          </div>
          <div v-for="c in chosen" :key="c.key" class="rounded-ctl bg-surface-subtle px-3 py-2" data-cy="exercise-chosen">
            <div class="flex items-center justify-between gap-2">
              <span class="flex min-w-0 items-center gap-2">
                <img v-if="poster(c.slug)" :src="poster(c.slug)!" alt="" class="h-[27px] w-12 shrink-0 rounded-ctlSm bg-surface object-cover" />
                <span class="min-w-0 text-[13.5px] font-normal text-ink-900">{{ c.name }}</span>
              </span>
              <button type="button" class="shrink-0 text-[12px] font-normal text-ink-muted" data-cy="exercise-chosen-remove" @click="drop(c.key)">{{ t('Remove', 'Quitar') }}</button>
            </div>
            <div class="mt-1.5 grid grid-cols-[4.5rem_1fr_1fr] gap-2">
              <template v-if="!c.progressive">
                <input v-model="c.sets" inputmode="numeric" :class="input" :placeholder="t('Sets', 'Series')" :aria-label="t('Sets', 'Series')" data-cy="exercise-sets" />
                <input v-model="c.reps" :class="input" :placeholder="t('Reps or time', 'Reps o tiempo')" :aria-label="t('Reps or time', 'Reps o tiempo')" data-cy="exercise-reps" />
              </template>
              <span v-else class="col-span-2 flex items-center text-[12.5px] text-ink-muted">{{ t('No fixed number', 'Sin número fijo') }}</span>
              <input v-model="c.frequency" :class="input" :placeholder="t('How often', 'Frecuencia')" :aria-label="t('How often', 'Frecuencia')" data-cy="exercise-frequency" />
            </div>
            <label class="mt-1.5 flex items-center gap-2 text-[12.5px] text-ink-700">
              <input v-model="c.progressive" type="checkbox" class="rounded border-line-control text-brand-text focus:ring-brand" data-cy="exercise-progressive" />
              {{ t('Progressive: they build up as they can', 'Progresivo: va aumentando según pueda') }}
            </label>
            <input v-if="chosen.length === 1" v-model="c.notes" :class="[input, 'mt-2']" :placeholder="t('Note for the patient (optional)', 'Nota para el paciente (opcional)')" data-cy="exercise-notes" />
          </div>
        </div>
      </template>

      <template v-else>
        <button type="button" class="text-[12.5px] font-normal text-ink-muted hover:text-brand-text" data-cy="exercise-back" @click="creating = false; formError = ''">{{ t('← Back to the list', '← Volver a la lista') }}</button>
        <input v-model="name" :class="input" :placeholder="t('Name, e.g. Cat-camel', 'Nombre, p. ej. Gato-camello')" data-cy="exercise-name" />
        <textarea v-model="instructions" rows="2" :class="[input, 'h-auto py-2']" :placeholder="t('How to do it (optional)', 'Cómo hacerlo (opcional)')" />
        <input v-model="mediaUrl" type="url" inputmode="url" :class="input" :placeholder="t('YouTube or other video link (optional)', 'Enlace de YouTube u otro vídeo (opcional)')" data-cy="exercise-link" />
        <ExercisesMediaField v-model="mediaPath" :account-id="accountId" />
        <div class="grid grid-cols-3 gap-2">
          <template v-if="!progressive">
            <input v-model="sets" inputmode="numeric" :class="input" :placeholder="t('Sets', 'Series')" data-cy="exercise-sets" />
            <input v-model="reps" :class="input" :placeholder="t('Reps or time', 'Reps o tiempo')" data-cy="exercise-reps" />
          </template>
          <span v-else class="col-span-2 flex items-center text-[12.5px] text-ink-muted">{{ t('No fixed number', 'Sin número fijo') }}</span>
          <input v-model="frequency" :class="input" :placeholder="t('How often', 'Frecuencia')" data-cy="exercise-frequency" />
        </div>
        <label class="flex items-center gap-2 text-[12.5px] text-ink-700">
          <input v-model="progressive" type="checkbox" class="rounded border-line-control text-brand-text focus:ring-brand" data-cy="exercise-progressive" />
          {{ t('Progressive: they build up as they can', 'Progresivo: va aumentando según pueda') }}
        </label>
        <input v-model="notes" :class="input" :placeholder="t('Note for the patient (optional)', 'Nota para el paciente (opcional)')" data-cy="exercise-notes" />
      </template>

      <p v-if="formError || error" role="alert" class="text-[12.5px] text-danger-text">{{ formError || error }}</p>
      <div class="flex gap-2">
        <UiBtn type="submit" variant="primary" :disabled="saving || copying || (!creating && !chosen.length)" data-cy="exercise-save">
          {{ saving || copying ? t('Saving…', 'Guardando…') : !creating && chosen.length ? t(`Assign ${chosen.length}`, `Asignar ${chosen.length}`) : t('Assign', 'Asignar') }}
        </UiBtn>
        <UiBtn type="button" variant="secondary" @click="reset()">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      </div>
    </form>
  </section>
</template>
