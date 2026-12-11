<script setup lang="ts">
import { readSteps } from '~/utils/exerciseSchedule'
import { videoEmbedUrl, videoThumbnailUrl } from '~/utils/learn'
import { LANGUAGES } from '~/utils/languages'
import { EXERCISE_EQUIPMENT_OPTIONS, EXERCISE_LEVEL_OPTIONS, EXERCISE_REGION_OPTIONS, exerciseLanguageLabel, exerciseLanguages, exerciseMediaPaths, readExerciseTranslations } from '~/utils/exerciseTranslations'
// The clinic's library of home exercises (the Exercises section's Library
// tab, pages/exercises/index.vue; it was Settings > Exercise Library until
// the section existed, and that address redirects here): what a practitioner picks from
// when assigning one on a patient's record (components/exercises/Staff.vue),
// which is also where most of them are first created.
//
// Editing one changes it for every patient who has it -- the assignment
// points at the library row, it does not copy it -- which is usually what is
// wanted (a better video, a clearer instruction) and is said on the page.
//
// patient_exercises.exercise_id is ON DELETE CASCADE, so deleting an exercise
// anyone has ever been given would take their assignment and its ticked days
// with it. Delete is therefore offered only for one never assigned and in no
// programme (exercise_program_items cascades the same way); anything else is
// archived: off the picker, still on the patients who have it.
//
// QuiroFlow's starter catalogue sits below (ExercisesCatalog): adding from it
// makes an ordinary row here, marked with starter_key, whose demonstration
// video plays wherever the exercise does unless the clinic uploads its own.
//
// Each exercise has a principal language and, optionally, others
// (utils/exerciseTranslations.ts): the form has a tab per language, added
// from a dropdown, and patients see the one in their language. Zone,
// equipment and level are the same in every language, and are what the
// filters above the list read (canvas N2KV4a5iDDypWeriN97jZo).
//
// The counts are read under the viewer's own RLS, so a role limited to its
// own patients counts only those; this page is for clinic_config roles,
// which in practice see all of them.

interface LibraryExercise {
  id: string
  name: string
  instructions: string | null
  media_url: string | null
  media_path: string | null
  starter_key: string | null
  region: string | null
  equipment: string | null
  level: string | null
  language: string | null
  translations: unknown
  archived_at: string | null
  current: { count: number }[]
  ever: { count: number }[]
  in_programs: { count: number }[]
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()
const { preference } = useLang()
const authedFetch = useAuthedFetch()
const media = useExerciseMedia()
const catalog = useExerciseCatalog()
const catalogSection = ref<{ reload: () => Promise<void> } | null>(null)

const exercises = ref<LibraryExercise[]>([])
const loading = ref(true)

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
  exercises.value = (data as unknown as LibraryExercise[] | null) ?? []
  loading.value = false
  // A renamed or archived exercise shows in the programmes and schedules too.
  programsSection.value?.reload()
  schedulesSection.value?.reload()
  loadScheduled()
  catalogSection.value?.reload()
  signThumbs()
}
onMounted(load)

// --- what each row plays ---
//
// Every row shows its exercise's picture -- the catalogue poster, the
// YouTube still, a frame of the clinic's own video -- and pressing it plays
// the video under the row (ExercisesMediaPlayer), one at a time. It used to
// open a new tab instead, which for an uploaded iPhone video was a blank tab
// and a file in Downloads. The uploads are private, so their thumbnails are
// signed together, in one request, after the list loads.
const playingId = ref<string | null>(null)
const thumbs = ref<Record<string, string>>({})
async function signThumbs() {
  const paths = active.value.map((e) => e.media_path).filter((p): p is string => !!p && !thumbs.value[p])
  if (!paths.length) return
  thumbs.value = { ...thumbs.value, ...(await media.signedUrls(paths)) }
}
function thumbOf(e: LibraryExercise): string | null {
  const s = exerciseMediaSource(e)
  if (!s) return null
  if (s.kind === 'catalog') return catalog.media(s.slug).poster
  if (s.kind === 'embed') return videoThumbnailUrl(e.media_url)
  if (s.kind === 'image') return thumbs.value[s.path] ?? null
  return null
}
function playLabel(e: LibraryExercise) {
  const s = exerciseMediaSource(e)
  if (playingId.value === e.id) return t(`Hide ${e.name}`, `Ocultar ${e.name}`)
  return s?.kind === 'image' ? t(`See the photo of ${e.name}`, `Ver la foto de ${e.name}`) : t(`Play ${e.name}`, `Reproducir ${e.name}`)
}

const nowCount = (e: LibraryExercise) => e.current?.[0]?.count ?? 0
const everCount = (e: LibraryExercise) => e.ever?.[0]?.count ?? 0
// Schedules hold exercises by id inside their steps, which no foreign key
// sees: one a template or a patient's schedule still names is archived
// rather than deleted, so the step does not silently lose it.
const inSchedules = ref(new Set<string>())
async function loadScheduled() {
  const [{ data: templates }, { data: patients }] = await Promise.all([
    supabase.from('exercise_schedules').select('steps'),
    supabase.from('patient_exercise_schedules').select('steps').is('ended_at', null),
  ])
  inSchedules.value = new Set(
    [...((templates as { steps: unknown }[] | null) ?? []), ...((patients as { steps: unknown }[] | null) ?? [])].flatMap((r) => readSteps(r.steps).flatMap((st) => st.items.map((i) => i.exercise_id))),
  )
}
const deletable = (e: LibraryExercise) => everCount(e) === 0 && (e.in_programs?.[0]?.count ?? 0) === 0 && !inSchedules.value.has(e.id)
const programsSection = ref<{ reload: () => Promise<void>; count: number } | null>(null)
const schedulesSection = ref<{ reload: () => Promise<void>; count: number } | null>(null)
const active = computed(() => exercises.value.filter((e) => !e.archived_at))
const archived = computed(() => exercises.value.filter((e) => e.archived_at))

function countLabel(e: LibraryExercise) {
  const n = nowCount(e)
  if (n === 0) return everCount(e) === 0 ? t('Never assigned', 'Nunca asignado') : t('Nobody now', 'Nadie ahora')
  return n === 1 ? t('1 patient', '1 paciente') : t(`${n} patients`, `${n} pacientes`)
}

// --- tabs ---
//
// One section at a time. Stacked, every exercise added pushed programmes,
// schedules, the catalogue and the archive further down the page, and a
// clinic with a real library had to scroll past all of it to reach them.
// The sections stay mounted (v-show), so each tab's count is known and their
// reloads after a rename or an archive keep working; the tab is in the URL
// so a refresh or a shared link lands on it.
const TABS = ['exercises', 'programs', 'schedules', 'catalog', 'archived'] as const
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
  { key: 'archived' as const, label: t('Archived', 'Archivados'), count: loading.value ? null : archived.value.length },
])
// Arrow keys move between tabs, as a tablist does.
function onTabKey(e: KeyboardEvent) {
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const next = TABS[(TABS.indexOf(tab.value) + step + TABS.length) % TABS.length]
  tab.value = next
  nextTick(() => document.getElementById(`exercises-tab-${next}`)?.focus())
}

// --- finding one in a long library ---
//
// One row of dropdowns (UiPlainSelect, grey once narrowed), and under the
// list's count what is chosen, each with its own ×. Counts in the options
// are over the whole library, so they do not jump as other filters change.

const query = ref('')
const use = ref<'all' | 'now' | 'never'>('all')
const regionFilter = ref('')
const equipmentFilter = ref('')
const levelFilter = ref('')
/** '' or 'has:<code>' / 'missing:<code>'. */
const languageFilter = ref('')
const videoFilter = ref<'' | 'with' | 'without'>('')

const pairLabel = (pair: [string, string]) => t(pair[0], pair[1])
const optionLabel = (options: { key: string; label: [string, string] }[], key: string | null) => {
  const o = key ? options.find((x) => x.key === key) : undefined
  return o ? pairLabel(o.label) : ''
}
const languagesOf = (e: LibraryExercise) => exerciseLanguages(e, preference.value)
// Every language anything in the library is written in: what an exercise
// without one of them is "missing".
const libraryLanguages = computed(() => {
  const seen = new Set(active.value.flatMap(languagesOf))
  return [...LANGUAGES.map((l) => l.code).filter((c) => seen.has(c)), ...[...seen].filter((c) => !LANGUAGES.some((l) => l.code === c))]
})
const missingOf = (e: LibraryExercise) => libraryLanguages.value.filter((c) => !languagesOf(e).includes(c))
const short = (code: string) => code.toUpperCase()
function languagesLabel(e: LibraryExercise) {
  return languagesOf(e).map(short).join(' · ')
}
function missingLabel(e: LibraryExercise) {
  const missing = missingOf(e)
  return missing.length ? t(`missing ${missing.map(short).join(', ')}`, `falta ${missing.map(short).join(', ')}`) : ''
}
function metaLabel(e: LibraryExercise) {
  return [optionLabel(EXERCISE_REGION_OPTIONS, e.region), optionLabel(EXERCISE_EQUIPMENT_OPTIONS, e.equipment), optionLabel(EXERCISE_LEVEL_OPTIONS, e.level)].filter(Boolean).join(' · ')
}

const countWhere = (test: (e: LibraryExercise) => boolean) => active.value.filter(test).length
const facetOptions = (options: { key: string; label: [string, string] }[], field: 'region' | 'equipment' | 'level', all: string) => [
  { value: '', label: all },
  ...options.map((o) => ({ value: o.key, label: `${pairLabel(o.label)} (${countWhere((e) => e[field] === o.key)})` })),
]
const regionOptions = computed(() => facetOptions(EXERCISE_REGION_OPTIONS, 'region', t('All zones', 'Todas las zonas')))
const equipmentOptions = computed(() => facetOptions(EXERCISE_EQUIPMENT_OPTIONS, 'equipment', t('Any equipment', 'Cualquier material')))
const levelOptions = computed(() => facetOptions(EXERCISE_LEVEL_OPTIONS, 'level', t('Any level', 'Cualquier nivel')))
const languageOptions = computed(() => [
  { value: '', label: t('All languages', 'Todos los idiomas') },
  ...libraryLanguages.value.flatMap((c) => {
    const name = exerciseLanguageLabel(c)
    return [
      { value: `has:${c}`, label: `${t(`In ${name}`, `En ${name}`)} (${countWhere((e) => languagesOf(e).includes(c))})` },
      { value: `missing:${c}`, label: `${t(`Missing ${name}`, `Falta ${name}`)} (${countWhere((e) => !languagesOf(e).includes(c))})` },
    ]
  }),
])
const videoOptions = computed(() => [
  { value: '', label: t('With or without video', 'Con o sin vídeo') },
  { value: 'with', label: `${t('With video', 'Con vídeo')} (${countWhere((e) => !!exerciseMediaSource(e))})` },
  { value: 'without', label: `${t('Without video', 'Sin vídeo')} (${countWhere((e) => !exerciseMediaSource(e))})` },
])
const useOptions = computed(() => [
  { value: 'all', label: t('Any use', 'Cualquier uso') },
  { value: 'now', label: `${t('In use', 'En uso')} (${countWhere((e) => nowCount(e) > 0)})` },
  { value: 'never', label: `${t('Never assigned', 'Sin asignar')} (${countWhere((e) => everCount(e) === 0)})` },
])

// What is narrowing the list, in words, each undone on its own.
const chosen = computed(() => {
  const out: { key: string; label: string; clear: () => void }[] = []
  const pick = (opts: { value: string; label: string }[], v: string) => (opts.find((o) => o.value === v)?.label ?? v).replace(/ \(\d+\)$/, '')
  if (regionFilter.value) out.push({ key: 'region', label: `${t('Zone', 'Zona')}: ${pick(regionOptions.value, regionFilter.value)}`, clear: () => (regionFilter.value = '') })
  if (equipmentFilter.value) out.push({ key: 'equipment', label: `${t('Equipment', 'Material')}: ${pick(equipmentOptions.value, equipmentFilter.value)}`, clear: () => (equipmentFilter.value = '') })
  if (levelFilter.value) out.push({ key: 'level', label: `${t('Level', 'Nivel')}: ${pick(levelOptions.value, levelFilter.value)}`, clear: () => (levelFilter.value = '') })
  if (languageFilter.value) out.push({ key: 'language', label: `${t('Language', 'Idioma')}: ${pick(languageOptions.value, languageFilter.value)}`, clear: () => (languageFilter.value = '') })
  if (videoFilter.value) out.push({ key: 'video', label: pick(videoOptions.value, videoFilter.value), clear: () => (videoFilter.value = '') })
  if (use.value !== 'all') out.push({ key: 'use', label: pick(useOptions.value, use.value), clear: () => (use.value = 'all') })
  return out
})

// Accent-blind, over the name and the instructions in every language:
// "rotacion" finds "Rotación torácica", "rodilla" finds one whose
// instructions mention it, "ponte" finds its Portuguese name.
const shown = computed(() => {
  const q = normalizeSearchTerm(query.value.trim())
  const [langMode, langCode] = languageFilter.value.split(':')
  return active.value.filter((e) => {
    if (use.value === 'now' && nowCount(e) === 0) return false
    if (use.value === 'never' && everCount(e) > 0) return false
    if (regionFilter.value && e.region !== regionFilter.value) return false
    if (equipmentFilter.value && e.equipment !== equipmentFilter.value) return false
    if (levelFilter.value && e.level !== levelFilter.value) return false
    if (langMode && languagesOf(e).includes(langCode!) !== (langMode === 'has')) return false
    if (videoFilter.value && !!exerciseMediaSource(e) !== (videoFilter.value === 'with')) return false
    if (!q) return true
    const words = [e.name, e.instructions ?? '', ...Object.values(readExerciseTranslations(e.translations)).flatMap((tr) => [tr.name, tr.instructions ?? ''])]
    return normalizeSearchTerm(words.join(' ')).includes(q)
  })
})
function clearSearch() {
  query.value = ''
  use.value = 'all'
  regionFilter.value = ''
  equipmentFilter.value = ''
  levelFilter.value = ''
  languageFilter.value = ''
  videoFilter.value = ''
}

// --- many at once, from a spreadsheet (ExercisesImportDialog) ---

const importing = ref(false)

// --- adding and editing (one form, for a new one or the one being edited) ---

const editingId = ref<string | null>(null)
const adding = ref(false)
// One draft per language: the principal's is the row's own columns, the
// others go to `translations`. ownMedia is only read on the others: off,
// they play the principal's video.
interface LangDraft {
  name: string
  instructions: string
  media_url: string
  media_path: string | null
  ownMedia: boolean
}
const blankDraft = (): LangDraft => ({ name: '', instructions: '', media_url: '', media_path: null, ownMedia: false })
const form = reactive({ language: 'es', region: '', equipment: '', level: '', texts: { es: blankDraft() } as Record<string, LangDraft> })
// The tab being edited.
const formLang = ref('es')
const draft = computed(() => form.texts[formLang.value] ?? form.texts[form.language]!)
const isPrincipal = computed(() => formLang.value === form.language)
const formLanguages = computed(() => {
  const order = (c: string) => {
    const i = LANGUAGES.findIndex((l) => l.code === c)
    return i < 0 ? LANGUAGES.length : i
  }
  return [form.language, ...Object.keys(form.texts).filter((c) => c !== form.language).sort((a, b) => order(a) - order(b))]
})
const addLanguage = ref('')
const addLanguageOptions = computed(() => [{ value: '', label: t('Add language', 'Añadir idioma') }, ...LANGUAGES.filter((l) => !(l.code in form.texts)).map((l) => ({ value: l.code, label: l.label }))])
watch(addLanguage, (code) => {
  if (!code) return
  form.texts[code] = blankDraft()
  addLanguage.value = ''
  showLanguage(code)
})
function showLanguage(code: string) {
  formLang.value = code
  nextTick(() => nameInput.value?.focus())
}
function removeLanguage(code: string) {
  const d = form.texts[code]
  if (d?.media_path && !savedPaths.value.includes(d.media_path)) media.remove(d.media_path)
  delete form.texts[code]
  formLang.value = form.language
}
const languageName = (code: string) => exerciseLanguageLabel(code)

// "Traducir desde …": the principal's words into this tab, to correct
// before saving (server/api/exercises/translate.post.ts).
const translating = ref(false)
async function translateDraft() {
  const source = form.texts[form.language]!
  const to = formLang.value
  formError.value = ''
  if (!source.name.trim()) {
    formError.value = t(`Write the name in ${languageName(form.language)} first.`, `Escribe primero el nombre en ${languageName(form.language)}.`)
    return
  }
  translating.value = true
  try {
    const res = await authedFetch<{ available: boolean; limited?: boolean; translation?: { name: string; instructions: string } | null }>('/api/exercises/translate', {
      method: 'POST',
      body: { name: source.name, instructions: source.instructions, from: form.language, to },
    })
    const target = form.texts[to]
    if (res.translation && target) {
      target.name = res.translation.name
      target.instructions = res.translation.instructions
    } else {
      formError.value = !res.available
        ? t('Translating is not available right now.', 'Traducir no está disponible ahora mismo.')
        : res.limited
          ? t('Too many translations for now. Try again in a while.', 'Demasiadas traducciones por ahora. Inténtalo dentro de un rato.')
          : t("Couldn't translate it. Try again.", 'No se ha podido traducir. Inténtalo de nuevo.')
    }
  } catch {
    formError.value = t("Couldn't translate it. Try again.", 'No se ha podido traducir. Inténtalo de nuevo.')
  } finally {
    translating.value = false
  }
}
// The uploads the exercise had when the form opened: an upload that replaced
// one of them is the one to keep on save, and the one to throw away on
// cancel.
const savedPaths = ref<string[]>([])
const saving = ref(false)
const formError = ref('')
const nameInput = ref<HTMLInputElement | null>(null)
const editingRow = computed(() => exercises.value.find((e) => e.id === editingId.value) ?? null)
const editingCatalog = computed(() => !!editingRow.value?.starter_key)

// The form is a panel over the page's right edge rather than a card above
// the list, so the list stays where it was -- the row that opened it may be
// a long way down -- and focus goes back to that row's button on close.
const panelOpen = computed(() => adding.value || !!editingId.value)
let opener: HTMLElement | null = null
// What the form held when it opened: a click on the backdrop closes it only
// while nothing has been typed, so a stray click loses no work. Escape and
// Cancel are deliberate and close it either way.
const pristine = ref('')
const dirty = computed(() => JSON.stringify(form) !== pristine.value)
function focusForm() {
  pristine.value = JSON.stringify(form)
  nextTick(() => nameInput.value?.focus())
}
function rememberOpener() {
  if (!panelOpen.value) opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
}
function onBackdrop() {
  if (!dirty.value) closeForm()
}
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  // Something opened from the panel that answers Escape itself (the media
  // field's viewer) calls preventDefault; look once the event is done.
  setTimeout(() => {
    if (!e.defaultPrevented && panelOpen.value) closeForm()
  })
}
watch(panelOpen, (open) => (open ? document.addEventListener('keydown', onKeydown) : document.removeEventListener('keydown', onKeydown)))
onUnmounted(() => document.removeEventListener('keydown', onKeydown))

function reachLabel(e: LibraryExercise) {
  const n = nowCount(e)
  if (n === 0) return ''
  return n === 1
    ? t('1 patient is doing it now; the change reaches them too.', 'Lo tiene 1 paciente ahora; el cambio también le llega.')
    : t(`${n} patients are doing it now; the change reaches all of them.`, `Lo tienen ${n} pacientes ahora; el cambio les llega a todos.`)
}

function openNew() {
  rememberOpener()
  editingId.value = null
  adding.value = true
  const lang = preference.value
  Object.assign(form, { language: lang, region: '', equipment: '', level: '', texts: { [lang]: { ...blankDraft(), ownMedia: true } } })
  formLang.value = lang
  savedPaths.value = []
  formError.value = ''
  focusForm()
}
function openEdit(e: LibraryExercise) {
  rememberOpener()
  adding.value = false
  editingId.value = e.id
  const lang = e.language || preference.value
  const texts: Record<string, LangDraft> = { [lang]: { name: e.name, instructions: e.instructions ?? '', media_url: e.media_url ?? '', media_path: e.media_path, ownMedia: true } }
  for (const [code, tr] of Object.entries(readExerciseTranslations(e.translations))) {
    if (code === lang) continue
    texts[code] = { name: tr.name, instructions: tr.instructions ?? '', media_url: tr.media_url ?? '', media_path: tr.media_path, ownMedia: !!(tr.media_url || tr.media_path) }
  }
  Object.assign(form, { language: lang, region: e.region ?? '', equipment: e.equipment ?? '', level: e.level ?? '', texts })
  formLang.value = lang
  savedPaths.value = exerciseMediaPaths(e)
  formError.value = ''
  focusForm()
}
function closeForm() {
  // Cancelled: an upload made in this form is not kept by anything.
  for (const d of Object.values(form.texts)) {
    if (d.media_path && !savedPaths.value.includes(d.media_path)) media.remove(d.media_path)
  }
  adding.value = false
  editingId.value = null
  const back = opener
  opener = null
  nextTick(() => {
    if (back?.isConnected) back.focus({ preventScroll: true })
  })
}

async function save() {
  formError.value = ''
  const fail = (code: string, message: string) => {
    formLang.value = code
    formError.value = message
  }
  const principal = form.texts[form.language]!
  const name = principal.name.trim()
  if (!name) return fail(form.language, t('Give it a name.', 'Ponle un nombre.'))
  for (const code of formLanguages.value) {
    const d = form.texts[code]!
    if (code !== form.language && !d.name.trim()) return fail(code, t(`Give it a name in ${languageName(code)}, or remove that language.`, `Ponle un nombre en ${languageName(code)} o quita ese idioma.`))
    const link = d.media_url.trim()
    if ((code === form.language || d.ownMedia) && link && !/^https?:\/\//i.test(link)) return fail(code, t('The link has to start with https://', 'El enlace tiene que empezar por https://'))
  }
  if (exercises.value.some((e) => e.id !== editingId.value && !e.archived_at && e.name.trim().toLowerCase() === name.toLowerCase())) {
    return fail(form.language, t('There is already an exercise with that name.', 'Ya hay un ejercicio con ese nombre.'))
  }
  const translations = Object.fromEntries(
    formLanguages.value
      .filter((code) => code !== form.language)
      .map((code) => {
        const d = form.texts[code]!
        return [code, { name: d.name.trim(), instructions: d.instructions.trim() || null, media_url: d.ownMedia ? d.media_url.trim() || null : null, media_path: d.ownMedia ? d.media_path : null }]
      }),
  )
  const values = {
    name,
    instructions: principal.instructions.trim() || null,
    media_url: principal.media_url.trim() || null,
    media_path: principal.media_path,
    language: form.language,
    region: form.region || null,
    equipment: form.equipment || null,
    level: form.level || null,
    translations,
  }
  saving.value = true
  const { error } = editingId.value
    ? await supabase.from('exercises').update(values as never).eq('id', editingId.value)
    : await supabase.from('exercises').insert({ ...values, account_id: store.accountId!, created_by: store.teamMember?.id ?? null } as never)
  saving.value = false
  if (error) {
    formError.value = error.message
    return
  }
  // Saved: an upload it replaced, removed, or that a language no longer
  // plays belongs to nothing now.
  const kept = exerciseMediaPaths(values)
  const touched = new Set([...savedPaths.value, ...Object.values(form.texts).map((d) => d.media_path)])
  for (const path of touched) if (path && !kept.includes(path)) await media.remove(path)
  savedPaths.value = Object.values(form.texts)
    .map((d) => d.media_path)
    .filter((p): p is string => !!p)
  closeForm()
  await load()
}

async function setArchived(e: LibraryExercise, archive: boolean) {
  const { error } = await supabase
    .from('exercises')
    .update({ archived_at: archive ? new Date().toISOString() : null } as never)
    .eq('id', e.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  if (editingId.value === e.id) closeForm()
  await load()
}

async function remove(e: LibraryExercise) {
  const { error } = await supabase.from('exercises').delete().eq('id', e.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  for (const path of exerciseMediaPaths(e)) media.remove(path)
  await load()
}

const inputClass = 'h-9 touch:h-11 w-full rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'
const iconBtn = 'flex h-9 w-9 touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-ink-700'
</script>

<template>
  <div>
        <div class="flex min-w-0 max-w-[880px] flex-1 flex-col gap-4" data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <p class="min-w-0 max-w-[620px] flex-1 text-[13.5px] text-ink-muted">
              {{
                t(
                  "The home exercises practitioners pick from on a patient's record. A change here reaches every patient who has the exercise, in the app and the portal.",
                  'Los ejercicios para casa que se eligen en la ficha del paciente. Un cambio aquí llega a todos los pacientes que lo tienen, en la app y en el portal.',
                )
              }}
            </p>
            <div class="flex shrink-0 gap-2">
              <UiBtn data-cy="library-import" @click="importing = true">{{ t('Import CSV', 'Importar CSV') }}</UiBtn>
              <UiBtn variant="primary" data-cy="library-new" @click="openNew">{{ t('New exercise', 'Nuevo ejercicio') }}</UiBtn>
            </div>
          </div>

          <div role="tablist" :aria-label="t('Exercise library sections', 'Secciones de la biblioteca')" class="-mb-1 flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" @keydown="onTabKey">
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
              class="-mb-px flex h-11 shrink-0 items-center gap-1.5 border-b-2 px-3 text-[14px] font-normal"
              :class="tab === tb.key ? 'border-brand text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-700'"
              @click="tab = tb.key"
            >
              {{ tb.label }}
              <span v-if="tb.count !== null" class="rounded-pill bg-chip-bg px-1.5 py-px text-[11.5px] font-normal text-chip-text">{{ tb.count }}</span>
            </button>
          </div>

          <!-- Exercises -->
          <section v-show="tab === 'exercises'" id="exercises-panel-exercises" role="tabpanel" aria-labelledby="exercises-tab-exercises" class="overflow-hidden rounded-card border border-line bg-surface">
            <div v-if="!loading && active.length > 0" class="flex flex-wrap items-center gap-2 px-[18px] py-3">
              <label class="flex h-9 min-w-[200px] flex-1 items-center gap-2 rounded-ctl border border-line-control bg-surface px-3 focus-within:border-brand focus-within:ring-1 focus-within:ring-brand touch:h-11">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="shrink-0 text-ink-faint" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                <input
                  v-model="query"
                  type="search"
                  autocomplete="off"
                  name="search"
                  data-1p-ignore
                  data-lpignore="true"
                  :placeholder="t(`Search ${active.length} exercises`, `Buscar en ${active.length} ejercicios`)"
                  :aria-label="t('Search exercises', 'Buscar ejercicios')"
                  class="min-w-0 flex-1 border-0 bg-transparent p-0 text-[14px] text-ink-900 outline-none placeholder:text-ink-faint focus:ring-0"
                  data-cy="library-search"
                />
              </label>
            </div>
            <div v-if="!loading && active.length > 0" class="-mt-1 flex flex-wrap items-center gap-1 px-[14px] pb-2" role="group" :aria-label="t('Filter exercises', 'Filtrar ejercicios')" data-cy="library-filters">
              <UiPlainSelect v-model="regionFilter" :label="t('Zone', 'Zona')" :options="regionOptions" data-cy="library-filter-region" />
              <UiPlainSelect v-model="equipmentFilter" :label="t('Equipment', 'Material')" :options="equipmentOptions" data-cy="library-filter-equipment" />
              <UiPlainSelect v-model="levelFilter" :label="t('Level', 'Nivel')" :options="levelOptions" data-cy="library-filter-level" />
              <UiPlainSelect v-if="libraryLanguages.length > 1" v-model="languageFilter" :label="t('Language', 'Idioma')" :options="languageOptions" data-cy="library-filter-language" />
              <UiPlainSelect v-model="videoFilter" :label="t('Video', 'Vídeo')" :options="videoOptions" data-cy="library-filter-video" />
              <UiPlainSelect v-model="use" :label="t('Use', 'Uso')" :options="useOptions" default-value="all" data-cy="library-filter-use" />
            </div>
            <div v-if="!loading && (chosen.length > 0 || query.trim())" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-[18px] pb-3 text-[13px] text-ink-muted" data-cy="library-filters-chosen">
              <span data-cy="library-filters-count">{{ t(`${shown.length} of ${active.length}`, `${shown.length} de ${active.length}`) }}</span>
              <button v-for="c in chosen" :key="c.key" type="button" class="flex items-center gap-1 text-ink-700 hover:text-ink-900" :aria-label="t(`Remove the filter ${c.label}`, `Quitar el filtro ${c.label}`)" :data-cy="`library-chosen-${c.key}`" @click="c.clear()">
                {{ c.label }}<span aria-hidden="true" class="text-ink-faint">×</span>
              </button>
              <button type="button" class="text-ink-700 underline-offset-2 hover:underline" data-cy="library-clear-filters" @click="clearSearch">{{ t('Clear filters', 'Borrar filtros') }}</button>
            </div>
            <div v-if="!loading && shown.length > 0" class="hidden items-center gap-3 border-t border-line-row py-1.5 pl-[18px] pr-3 text-[12px] font-normal text-ink-muted sm:flex" aria-hidden="true">
              <span class="w-20 shrink-0" />
              <span class="flex-1">{{ t('Name', 'Nombre') }}</span>
              <span v-if="libraryLanguages.length > 1" class="w-[130px]">{{ t('Languages', 'Idiomas') }}</span>
              <span class="w-[110px] text-right">{{ t('Doing it now', 'Haciéndolo ahora') }}</span>
              <span class="w-[72px] touch:w-[88px]" />
              <span class="w-[72px] touch:w-[88px]" />
            </div>

            <template v-if="loading">
              <div v-for="i in 4" :key="i" class="flex items-center gap-4 border-t border-line-row px-[18px] py-4 first:border-t-0">
                <UiSkeleton class="h-4 w-40 rounded-ctlSm" />
                <UiSkeleton class="h-3 flex-1 rounded-ctlSm" />
              </div>
            </template>
            <div v-else-if="active.length === 0" class="flex flex-col items-center gap-3 px-[18px] py-8 text-center">
              <p class="max-w-[440px] text-[14px] text-ink-muted">
                {{ t("No exercises yet. Add some from the QuiroFlow catalogue, write your own, or assign one on a patient's record.", 'Aún no hay ejercicios. Añade algunos del catálogo de QuiroFlow, escribe los tuyos o asigna uno en la ficha de un paciente.') }}
              </p>
              <UiBtn data-cy="library-open-catalog" @click="tab = 'catalog'">{{ t('Open the catalogue', 'Abrir el catálogo') }}</UiBtn>
            </div>
            <div v-else-if="shown.length === 0" class="flex flex-col items-center gap-3 border-t border-line-row px-[18px] py-8 text-center" data-cy="library-no-match">
              <p class="text-[14px] text-ink-muted">{{ query.trim() ? t(`No exercise matches “${query.trim()}”.`, `Ningún ejercicio coincide con «${query.trim()}».`) : t('No exercise is in this group.', 'Ningún ejercicio está en este grupo.') }}</p>
              <UiBtn @click="clearSearch">{{ t('Show all', 'Ver todos') }}</UiBtn>
            </div>

            <div v-for="e in shown" :key="e.id" data-cy="library-row" class="border-t border-line-row">
              <div class="flex min-h-[56px] items-center gap-3 py-2 pl-[18px] pr-3">
                <button
                  v-if="exerciseMediaSource(e)"
                  type="button"
                  class="group relative h-9 w-16 shrink-0 overflow-hidden rounded-ctlSm bg-surface-subtle sm:h-[45px] sm:w-20"
                  :class="playingId === e.id ? 'ring-2 ring-brand' : ''"
                  :aria-expanded="playingId === e.id"
                  :aria-label="playLabel(e)"
                  :title="playLabel(e)"
                  :data-cy="exerciseMediaSource(e)!.kind === 'catalog' ? 'library-row-catalog-video' : exerciseMediaSource(e)!.kind === 'embed' ? 'library-row-embed' : 'library-row-media'"
                  @click="playingId = playingId === e.id ? null : e.id"
                >
                  <img v-if="thumbOf(e)" :src="thumbOf(e)!" alt="" loading="lazy" class="h-full w-full object-cover" />
                  <!-- A frame of the clinic's own video: #t skips the black first frame, and is what makes iOS draw one at all. -->
                  <video
                    v-else-if="exerciseMediaSource(e)!.kind === 'video' && thumbs[e.media_path!]"
                    :src="`${thumbs[e.media_path!]}#t=0.5`"
                    preload="metadata"
                    muted
                    playsinline
                    tabindex="-1"
                    aria-hidden="true"
                    class="pointer-events-none h-full w-full object-cover"
                  />
                  <span v-if="exerciseMediaSource(e)!.kind !== 'image'" class="absolute inset-0 flex items-center justify-center bg-black/10 group-hover:bg-black/25">
                    <span class="flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12-7.5z" /></svg>
                    </span>
                  </span>
                  <span class="sr-only">{{ exerciseMediaSource(e)!.kind === 'image' ? t('Photo', 'Foto') : t('Video', 'Vídeo') }}</span>
                </button>
                <div v-else class="flex h-9 w-16 shrink-0 items-center justify-center rounded-ctlSm bg-surface-subtle text-ink-faint sm:h-[45px] sm:w-20" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" class="h-5 w-5"><circle cx="12" cy="4.5" r="2" /><path d="M12 7v7M12 14l-3 6M12 14l3 6M7 10l5-2 5 2" /></svg>
                </div>
                <div class="flex min-w-0 flex-1 flex-col">
                  <strong class="truncate text-[14.5px] text-ink-900" data-cy="library-row-name">{{ e.name }}</strong>
                  <span v-if="metaLabel(e)" class="truncate text-[13px] text-ink-muted" data-cy="library-row-meta">{{ metaLabel(e) }}</span>
                  <span v-else-if="e.instructions" class="truncate text-[13px] text-ink-muted">{{ e.instructions }}</span>
                  <span v-if="libraryLanguages.length > 1" class="text-[12.5px] text-ink-500 sm:hidden">{{ languagesLabel(e) }}<template v-if="missingLabel(e)"> · {{ missingLabel(e) }}</template></span>
                  <span class="text-[12.5px] text-ink-500 sm:hidden">{{ countLabel(e) }}</span>
                </div>
                <span v-if="libraryLanguages.length > 1" class="hidden w-[130px] shrink-0 text-[13px] text-ink-700 sm:block" data-cy="library-row-langs">
                  {{ languagesLabel(e) }}<span v-if="missingLabel(e)" class="text-ink-faint"> · {{ missingLabel(e) }}</span>
                </span>
                <span class="hidden w-[110px] shrink-0 text-right text-[13.5px] text-ink-500 sm:block" data-cy="library-row-count">{{ countLabel(e) }}</span>
                <!-- The link, to open it on its own site: a fixed slot from sm up, so the counts line up down the list; on a phone an empty one takes no room from the instructions. -->
                <div class="flex shrink-0 justify-end sm:w-[72px] sm:touch:w-[88px]">
                  <a v-if="e.media_url" :href="e.media_url" target="_blank" rel="noopener" :class="[iconBtn, 'text-brand-text']" :title="e.media_url" data-cy="library-row-link">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>
                    <span class="sr-only">{{ t('Open the link', 'Abrir el enlace') }}</span>
                  </a>
                </div>
                <div class="flex shrink-0">
                  <button type="button" data-cy="library-edit" :class="iconBtn" :aria-label="t(`Edit ${e.name}`, `Editar ${e.name}`)" :title="t('Edit', 'Editar')" @click="openEdit(e)">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
                  </button>
                  <button type="button" data-cy="library-archive" :class="iconBtn" :aria-label="t(`Archive ${e.name}`, `Archivar ${e.name}`)" :title="t('Archive', 'Archivar')" @click="setArchived(e, true)">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h18v4H3zM5 8v12h14V8M10 12h4" /></svg>
                  </button>
                </div>
              </div>
              <div v-if="playingId === e.id && exerciseMediaSource(e)" class="pb-4 pl-[18px] pr-3 sm:pl-[110px]" data-cy="library-row-player">
                <ExercisesMediaPlayer class="max-w-[560px]" :source="exerciseMediaSource(e)!" :label="e.name" autoplay />
              </div>
            </div>
          </section>

          <div v-show="tab === 'programs'" id="exercises-panel-programs" role="tabpanel" aria-labelledby="exercises-tab-programs">
            <ExercisesPrograms v-if="store.accountId" ref="programsSection" :account-id="store.accountId" :exercises="active.map((e) => ({ id: e.id, name: e.name }))" @changed="load" />
          </div>
          <div v-show="tab === 'schedules'" id="exercises-panel-schedules" role="tabpanel" aria-labelledby="exercises-tab-schedules">
            <ExercisesSchedules
              v-if="store.accountId"
              ref="schedulesSection"
              :account-id="store.accountId"
              :team-member-id="store.teamMember?.id ?? null"
              :exercises="active.map((e) => ({ id: e.id, name: e.name }))"
              :names="Object.fromEntries(exercises.map((e) => [e.id, e.name]))"
            />
          </div>
          <div v-show="tab === 'catalog'" id="exercises-panel-catalog" role="tabpanel" aria-labelledby="exercises-tab-catalog">
            <ExercisesCatalog
              v-if="store.accountId"
              ref="catalogSection"
              :account-id="store.accountId"
              :team-member-id="store.teamMember?.id ?? null"
              :in-library="active.map((e) => e.starter_key).filter((s): s is string => !!s)"
              @changed="load"
            />
          </div>

          <div v-show="tab === 'archived'" id="exercises-panel-archived" role="tabpanel" aria-labelledby="exercises-tab-archived" class="flex flex-col gap-4">
            <section v-if="archived.length > 0" class="overflow-hidden rounded-card border border-line bg-surface" data-cy="library-archived">
              <p class="px-[18px] py-3 text-[13px] text-ink-muted">{{ t("Not offered when assigning; patients who have one keep it until it's stopped on their record.", 'No se ofrecen al asignar; los pacientes que lo tienen lo conservan hasta que se retire en su ficha.') }}</p>
              <div v-for="e in archived" :key="e.id" data-cy="library-archived-row" class="flex min-h-[56px] items-center gap-3 border-t border-line-row py-2 pl-[18px] pr-3">
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <strong class="truncate text-[14.5px] text-ink-500">{{ e.name }}</strong>
                  <span class="text-[13px] text-ink-muted">{{ countLabel(e) }}</span>
                </div>
                <UiBtn data-cy="library-restore" @click="setArchived(e, false)">{{ t('Restore', 'Recuperar') }}</UiBtn>
                <button v-if="deletable(e)" type="button" data-cy="library-delete" :class="iconBtn" :aria-label="t(`Delete ${e.name}`, `Eliminar ${e.name}`)" @click="remove(e)">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                </button>
                <span v-else class="w-9 shrink-0 touch:w-11" aria-hidden="true" />
              </div>
            </section>
            <p v-else-if="!loading" class="rounded-card border border-line bg-surface px-[18px] py-6 text-center text-[14px] text-ink-muted">{{ t('Nothing archived.', 'No hay nada archivado.') }}</p>
            <p class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] leading-snug text-ink-700">
              {{ t('An exercise any patient has ever had can only be archived, so their history keeps its ticked days. Delete appears once archived, never assigned and in no programme or schedule.', 'Un ejercicio que algún paciente ha tenido solo se puede archivar, para que su historial conserve los días marcados. Eliminar aparece al archivarlo si nunca se ha asignado y no está en ningún programa ni pauta.') }}
            </p>
          </div>
        </div>
    <ExercisesImportDialog
      v-if="importing && store.accountId"
      :account-id="store.accountId"
      :team-member-id="store.teamMember?.id ?? null"
      :existing-names="active.map((e) => e.name)"
      @imported="load"
      @close="importing = false"
    />
    <!-- The form, for a new exercise or the one being edited. -->
    <div v-if="panelOpen" class="fixed inset-0 z-50 flex justify-end">
      <div class="absolute inset-0 bg-scrim/20" data-cy="library-form-backdrop" @click="onBackdrop" />
      <form class="relative flex h-full w-full max-w-[460px] flex-col bg-surface shadow-drawer" role="dialog" aria-modal="true" aria-labelledby="h-library-form" data-cy="library-form" @submit.prevent="save">
        <header class="flex shrink-0 items-center gap-3 border-b border-line py-3 pl-5 pr-3">
          <h2 id="h-library-form" class="min-w-0 flex-1 truncate text-[16px] font-semibold text-ink-900">{{ editingId ? t('Edit exercise', 'Editar ejercicio') : t('New exercise', 'Nuevo ejercicio') }}</h2>
          <button type="button" :class="iconBtn" :aria-label="t('Close', 'Cerrar')" data-cy="library-close" @click="closeForm">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </header>
        <div class="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
          <!-- A tab per language, the principal first; more from the dropdown. -->
          <div class="-mx-5 -mt-4 mb-1 flex items-center gap-1 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" :aria-label="t('Languages', 'Idiomas')">
            <button
              v-for="code in formLanguages"
              :key="code"
              type="button"
              role="tab"
              :aria-selected="formLang === code"
              class="-mb-px flex h-11 shrink-0 items-center gap-1.5 border-b-2 px-2 text-[13.5px] font-normal"
              :class="formLang === code ? 'border-brand text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-700'"
              :data-cy="`library-lang-tab-${code}`"
              @click="showLanguage(code)"
            >
              {{ languageName(code) }}<span v-if="code === form.language" class="text-[12px] text-ink-faint">{{ t('principal', 'principal') }}</span>
            </button>
            <UiPlainSelect v-if="addLanguageOptions.length > 1" v-model="addLanguage" :label="t('Add language', 'Añadir idioma')" :options="addLanguageOptions" class="ml-1" data-cy="library-add-language" />
          </div>

          <div v-if="!isPrincipal" class="flex flex-wrap items-center justify-between gap-2">
            <p class="text-[12.5px] text-ink-muted">{{ t(`Patients whose language is ${languageName(formLang)} see it like this.`, `Así lo ven los pacientes que tienen el ${languageName(formLang)} como idioma.`) }}</p>
            <button type="button" class="text-[12.5px] text-brand-text disabled:opacity-60" :disabled="translating" data-cy="library-translate" @click="translateDraft">
              {{ translating ? t('Translating…', 'Traduciendo…') : t(`Translate from ${languageName(form.language)}`, `Traducir desde ${languageName(form.language)}`) }}
            </button>
          </div>

          <label class="block text-[12.5px] font-normal text-ink-700">
            {{ t('Name', 'Nombre') }}
            <input :key="`name-${formLang}`" ref="nameInput" v-model="draft.name" type="text" :class="[inputClass, 'mt-1']" data-cy="library-name" />
          </label>
          <label class="block text-[12.5px] font-normal text-ink-700">
            {{ t('How to do it', 'Cómo hacerlo') }}
            <textarea v-model="draft.instructions" rows="6" class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[14px] text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand" data-cy="library-instructions" />
          </label>

          <fieldset v-if="!isPrincipal" class="flex flex-col gap-1.5" data-cy="library-video-choice">
            <legend class="mb-1 text-[12.5px] text-ink-700">{{ t('Video', 'Vídeo') }}</legend>
            <label class="flex items-center gap-2 text-[13.5px] text-ink-900">
              <input v-model="draft.ownMedia" type="radio" :value="false" class="accent-brand" data-cy="library-video-same" />
              {{ t(`The same as in ${languageName(form.language)}`, `El mismo que en ${languageName(form.language)}`) }}
            </label>
            <label class="flex items-center gap-2 text-[13.5px] text-ink-900">
              <input v-model="draft.ownMedia" type="radio" :value="true" class="accent-brand" data-cy="library-video-own" />
              {{ t('One of its own in this language', 'Uno propio en este idioma') }}
            </label>
          </fieldset>

          <template v-if="isPrincipal || draft.ownMedia">
            <label class="block text-[12.5px] font-normal text-ink-700">
              {{ t('Video link, e.g. YouTube (optional)', 'Enlace a un vídeo, p. ej. de YouTube (opcional)') }}
              <input v-model="draft.media_url" type="text" inputmode="url" autocapitalize="off" placeholder="https://youtu.be/…" :class="[inputClass, 'mt-1']" data-cy="library-link" />
              <span v-if="draft.media_url.trim()" class="mt-1 block font-normal text-ink-muted" data-cy="library-link-note">{{
                videoEmbedUrl(draft.media_url) ? t('Patients watch it inside the app and the portal.', 'Los pacientes lo verán dentro de la app y el portal.') : t('Only YouTube and Vimeo play inside the app; other links open separately.', 'Solo YouTube y Vimeo se ven dentro de la app; otros enlaces se abren aparte.')
              }}</span>
            </label>
            <ExercisesMediaField v-if="store.accountId" :key="`media-${formLang}`" v-model="draft.media_path" :account-id="store.accountId" />
          </template>
          <p v-if="isPrincipal && editingCatalog && !draft.media_path" class="text-[12.5px] text-ink-muted">{{ t('From the QuiroFlow catalogue: its demonstration video plays for patients unless you upload your own.', 'Del catálogo de QuiroFlow: los pacientes ven su vídeo de demostración salvo que subas uno propio.') }}</p>
          <button v-if="!isPrincipal" type="button" class="self-start text-[12.5px] text-ink-muted hover:text-danger-text" data-cy="library-remove-language" @click="removeLanguage(formLang)">
            {{ t(`Remove ${languageName(formLang)}`, `Quitar ${languageName(formLang)}`) }}
          </button>

          <!-- What every language shares: what the library's filters read. -->
          <div class="mt-2 flex flex-col gap-2 border-t border-line pt-3" data-cy="library-facets">
            <p class="text-[12.5px] text-ink-muted">{{ t('The same in every language', 'Igual en todos los idiomas') }}</p>
            <div class="grid grid-cols-3 gap-2">
              <label class="block text-[12.5px] font-normal text-ink-700">
                {{ t('Zone', 'Zona') }}
                <select v-model="form.region" :class="[inputClass, 'mt-1 pr-7']" data-cy="library-region">
                  <option value="">—</option>
                  <option v-for="o in EXERCISE_REGION_OPTIONS" :key="o.key" :value="o.key">{{ pairLabel(o.label) }}</option>
                </select>
              </label>
              <label class="block text-[12.5px] font-normal text-ink-700">
                {{ t('Equipment', 'Material') }}
                <select v-model="form.equipment" :class="[inputClass, 'mt-1 pr-7']" data-cy="library-equipment">
                  <option value="">—</option>
                  <option v-for="o in EXERCISE_EQUIPMENT_OPTIONS" :key="o.key" :value="o.key">{{ pairLabel(o.label) }}</option>
                </select>
              </label>
              <label class="block text-[12.5px] font-normal text-ink-700">
                {{ t('Level', 'Nivel') }}
                <select v-model="form.level" :class="[inputClass, 'mt-1 pr-7']" data-cy="library-level">
                  <option value="">—</option>
                  <option v-for="o in EXERCISE_LEVEL_OPTIONS" :key="o.key" :value="o.key">{{ pairLabel(o.label) }}</option>
                </select>
              </label>
            </div>
          </div>
          <p v-if="editingRow && reachLabel(editingRow)" class="rounded-ctl bg-surface-subtle px-3 py-2 text-[12.5px] text-ink-700" data-cy="library-form-reach">{{ reachLabel(editingRow) }}</p>
          <p v-if="formError" role="alert" class="text-[12.5px] font-normal text-danger-text">{{ formError }}</p>
        </div>
        <footer class="flex shrink-0 gap-2 border-t border-line px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          <UiBtn type="submit" variant="primary" :disabled="saving" data-cy="library-save">{{ saving ? t('Saving…', 'Guardando…') : t('Save', 'Guardar') }}</UiBtn>
          <UiBtn type="button" @click="closeForm">{{ t('Cancel', 'Cancelar') }}</UiBtn>
        </footer>
      </form>
    </div>
  </div>
</template>
