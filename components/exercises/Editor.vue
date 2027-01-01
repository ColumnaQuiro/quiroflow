<script setup lang="ts">
// One library exercise, in a panel beside the list (canvas «Ejercicios»,
// 1 Jan 2027): its video, what it is called and how it is done in each
// language, and what every language shares. An existing one saves itself as
// it is edited (useAutoSave); a new one is created with its button, so a
// panel opened by mistake leaves nothing behind.
//
// Each exercise has a principal language, in the row's own columns, and
// optionally others, in `translations` (utils/exerciseTranslations.ts).
import { LANGUAGES } from '~/utils/languages'
import { videoEmbedUrl } from '~/utils/learn'
import { EXERCISE_EQUIPMENT_OPTIONS, EXERCISE_LEVEL_OPTIONS, EXERCISE_REGION_OPTIONS, exerciseLanguageLabel, exerciseMediaPaths, readExerciseTranslations } from '~/utils/exerciseTranslations'
import { exerciseNowCount, type LibraryExercise } from '~/utils/exerciseLibrary'
import type { UiMenuItemDef } from '~/components/ui/Menu.vue'
import type { AutoSaveOutcome } from '~/composables/useAutoSave'

const props = defineProps<{
  /** The one being edited, or null for a new one. */
  exercise: LibraryExercise | null
  /** The other names in use, in lower case. */
  takenNames: string[]
  menu: UiMenuItemDef[]
}>()
const emit = defineEmits<{ close: []; changed: [] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { preference } = useLang()
const authedFetch = useAuthedFetch()
const media = useExerciseMedia()

// One draft per language. ownMedia is only read on the others: off, they
// play the principal's video.
interface LangDraft {
  name: string
  instructions: string
  media_url: string
  media_path: string | null
  ownMedia: boolean
}
const blankDraft = (): LangDraft => ({ name: '', instructions: '', media_url: '', media_path: null, ownMedia: false })
function formOf(e: LibraryExercise | null) {
  const lang = e?.language || preference.value
  const texts: Record<string, LangDraft> = { [lang]: { name: e?.name ?? '', instructions: e?.instructions ?? '', media_url: e?.media_url ?? '', media_path: e?.media_path ?? null, ownMedia: true } }
  for (const [code, tr] of Object.entries(readExerciseTranslations(e?.translations))) {
    if (code === lang) continue
    texts[code] = { name: tr.name, instructions: tr.instructions ?? '', media_url: tr.media_url ?? '', media_path: tr.media_path, ownMedia: !!(tr.media_url || tr.media_path) }
  }
  return { language: lang, region: e?.region ?? '', equipment: e?.equipment ?? '', level: e?.level ?? '', texts }
}
const form = reactive(formOf(props.exercise))
const formLang = ref(form.language)
const draft = computed(() => form.texts[formLang.value] ?? form.texts[form.language]!)
const isPrincipal = computed(() => formLang.value === form.language)
const formLanguages = computed(() => {
  const order = (c: string) => {
    const i = LANGUAGES.findIndex((l) => l.code === c)
    return i < 0 ? LANGUAGES.length : i
  }
  return [form.language, ...Object.keys(form.texts).filter((c) => c !== form.language).sort((a, b) => order(a) - order(b))]
})
const pairLabel = (pair: [string, string]) => t(pair[0], pair[1])
const languageName = (code: string) => exerciseLanguageLabel(code)

const addLanguage = ref('')
const addLanguageOptions = computed(() => [{ value: '', label: t('Add language', 'Añadir idioma') }, ...LANGUAGES.filter((l) => !(l.code in form.texts)).map((l) => ({ value: l.code, label: l.label }))])
watch(addLanguage, (code) => {
  if (!code) return
  form.texts[code] = blankDraft()
  addLanguage.value = ''
  showLanguage(code)
})
const nameInput = ref<{ focus: () => void } | null>(null)
const changingMedia = ref(false)
function showLanguage(code: string) {
  formLang.value = code
  changingMedia.value = false
  nextTick(() => nameInput.value?.focus())
}
function removeLanguage(code: string) {
  formLang.value = form.language
  form.texts = Object.fromEntries(Object.entries(form.texts).filter(([c]) => c !== code))
}

// --- saving ---

const exerciseId = ref(props.exercise?.id ?? null)
const values = computed(() => {
  const principal = form.texts[form.language]!
  return {
    name: principal.name.trim(),
    instructions: principal.instructions.trim() || null,
    media_url: principal.media_url.trim() || null,
    media_path: principal.media_path,
    language: form.language,
    region: form.region || null,
    equipment: form.equipment || null,
    level: form.level || null,
    translations: Object.fromEntries(
      formLanguages.value
        .filter((code) => code !== form.language)
        .map((code) => {
          const d = form.texts[code]!
          return [code, { name: d.name.trim(), instructions: d.instructions.trim() || null, media_url: d.ownMedia ? d.media_url.trim() || null : null, media_path: d.ownMedia ? d.media_path : null }]
        }),
    ),
  }
})
// What is stored, and the uploads it plays: an upload that stops being one
// of them goes when the panel closes.
const stored = ref(JSON.stringify(values.value))
const storedPaths = ref(exerciseMediaPaths(values.value))
const uploads = new Set<string>()
watch(
  () => Object.values(form.texts).map((d) => d.media_path),
  (paths) => paths.forEach((p) => p && uploads.add(p)),
  { immediate: true },
)
const dirty = () => JSON.stringify(values.value) !== stored.value

/** Why it cannot be saved as it is, and in which language. */
function problem(): { code: string; message: string } | null {
  if (!values.value.name) return { code: form.language, message: t('Give it a name.', 'Ponle un nombre.') }
  for (const code of formLanguages.value) {
    const d = form.texts[code]!
    if (code !== form.language && !d.name.trim()) return { code, message: t(`Give it a name in ${languageName(code)}, or remove that language.`, `Ponle un nombre en ${languageName(code)} o quita ese idioma.`) }
    const link = d.media_url.trim()
    if ((code === form.language || d.ownMedia) && link && !/^https?:\/\//i.test(link)) return { code, message: t('The link has to start with https://', 'El enlace tiene que empezar por https://') }
  }
  if (props.takenNames.includes(values.value.name.toLowerCase())) return { code: form.language, message: t('There is already an exercise with that name.', 'Ya hay un ejercicio con ese nombre.') }
  return null
}
const uploading = ref(false)

async function write(): Promise<AutoSaveOutcome> {
  const next = values.value
  const json = JSON.stringify(next)
  const { data, error } = exerciseId.value
    ? await supabase.from('exercises').update(next as never).eq('id', exerciseId.value).select('id')
    : await supabase
        .from('exercises')
        .insert({ ...next, account_id: store.accountId!, created_by: store.teamMember?.id ?? null } as never)
        .select('id')
  if (error) return { ok: false, state: 'error', message: error.message, retry: !error.code }
  const row = (data as { id: string }[] | null)?.[0]
  // Row-level security hides a row it will not let be changed: no error, no row.
  if (!row) return { ok: false, state: 'error', message: t("You can't change this exercise.", 'No puedes cambiar este ejercicio.') }
  exerciseId.value = row.id
  stored.value = json
  storedPaths.value = exerciseMediaPaths(next)
  emit('changed')
  return { ok: true }
}
const auto = useAutoSave({
  source: () => JSON.stringify(values.value),
  ready: () => !!exerciseId.value && !uploading.value,
  dirty,
  hold: () => problem()?.message ?? null,
  save: write,
  delay: () => 700,
})
watch(uploading, (on) => {
  if (!on && exerciseId.value && dirty()) auto.flush()
})

const creating = ref(false)
const formError = ref('')
async function create() {
  if (creating.value || uploading.value) return
  formError.value = ''
  const p = problem()
  if (p) {
    formLang.value = p.code
    formError.value = p.message
    return
  }
  creating.value = true
  const outcome = await write()
  creating.value = false
  if (!outcome.ok) {
    formError.value = outcome.message ?? ''
    return
  }
  finish()
}

// --- leaving ---
//
// Whatever was being typed is saved first. Something that cannot be saved
// as it is (a language without a name) asks before it is dropped.
const asking = ref(false)
async function close() {
  if (uploading.value) return
  if (exerciseId.value) await auto.flush()
  if (dirty()) asking.value = true
  else finish()
}
function finish() {
  // An upload nothing plays any more belongs to nothing.
  const kept = exerciseId.value ? storedPaths.value : []
  for (const path of uploads) if (!kept.includes(path)) media.remove(path)
  emit('close')
}
/** From the «···»: whatever was typed is in before the row is acted on. */
const menuItems = computed<UiMenuItemDef[]>(() => props.menu.map((m) => ({ ...m, action: m.action ? () => void auto.flush().then(() => m.action!()) : undefined })))

// --- the video ---

const principalDraft = computed(() => form.texts[form.language]!)
const ownsMedia = computed(() => isPrincipal.value || draft.value.ownMedia)
const source = computed(() => {
  const d = ownsMedia.value ? draft.value : principalDraft.value
  const link = d.media_url.trim()
  // The catalogue's demonstration belongs to the exercise, not to a language with a video of its own.
  return exerciseMediaSource({ media_path: d.media_path, media_url: /^https?:\/\//i.test(link) ? link : null, starter_key: d === principalDraft.value ? props.exercise?.starter_key : null })
})
const hasOwnMedia = computed(() => !!(draft.value.media_path || draft.value.media_url.trim()))
const sourceLabel = computed(() => {
  const s = source.value
  if (s?.kind === 'catalog') return t("QuiroFlow's catalogue video", 'Vídeo del catálogo de QuiroFlow')
  if (s?.kind === 'video') return t('Your video', 'Tu vídeo')
  if (s?.kind === 'image') return t('Your photo', 'Tu foto')
  return draft.value.media_url.trim().replace(/^https?:\/\/(www\.)?/, '')
})
const showMediaFields = computed(() => ownsMedia.value && (changingMedia.value || !source.value))
function dropMedia() {
  draft.value.media_path = null
  draft.value.media_url = ''
}

// "Translate from …": the principal's words into this tab, to correct after
// (server/api/exercises/translate.post.ts).
const translating = ref(false)
async function translateDraft() {
  const from = principalDraft.value
  const to = formLang.value
  formError.value = ''
  if (!from.name.trim()) {
    formError.value = t(`Write the name in ${languageName(form.language)} first.`, `Escribe primero el nombre en ${languageName(form.language)}.`)
    return
  }
  translating.value = true
  try {
    const res = await authedFetch<{ available: boolean; limited?: boolean; translation?: { name: string; instructions: string } | null }>('/api/exercises/translate', {
      method: 'POST',
      body: { name: from.name, instructions: from.instructions, from: form.language, to },
    })
    const target = form.texts[to]
    if (res.translation && target) {
      target.name = res.translation.name
      target.instructions = res.translation.instructions
    } else if (!res.translation) {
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

const reach = computed(() => {
  const n = props.exercise ? exerciseNowCount(props.exercise) : 0
  if (!n) return ''
  return n === 1 ? t('1 patient has it: the change reaches them too.', 'Lo tiene 1 paciente: el cambio también le llega.') : t(`${n} patients have it: the change reaches them all.`, `Lo tienen ${n} pacientes: el cambio les llega a todos.`)
})
const facets = computed(() => [
  { key: 'region' as const, label: t('Zone', 'Zona'), options: EXERCISE_REGION_OPTIONS },
  { key: 'equipment' as const, label: t('Equipment', 'Material'), options: EXERCISE_EQUIPMENT_OPTIONS },
  { key: 'level' as const, label: t('Level', 'Nivel'), options: EXERCISE_LEVEL_OPTIONS },
])
const label = 'mb-1.5 block text-[13px] text-ink-muted'
</script>

<template>
  <UiSheet width="md" :title="exercise ? principalDraft.name || exercise.name : t('New exercise', 'Nuevo ejercicio')" :busy="creating" :keep-on-backdrop="!exercise" cy="library-form" @close="close">
    <template v-if="exercise" #actions>
      <UiAutoSaveStatus :state="auto.state.value" :message="auto.message.value" @retry="auto.flush()" />
      <UiMenu :name="exercise.name" :items="menuItems" cy="library-form-menu" />
    </template>

    <form class="flex flex-col" @submit.prevent="exercise ? auto.flush() : create()">
      <div class="flex items-end gap-5 border-b border-line">
        <div role="tablist" :aria-label="t('Languages', 'Idiomas')" class="flex min-w-0 flex-1 gap-5 overflow-x-auto [scrollbar-width:none]">
          <button
            v-for="code in formLanguages"
            :key="code"
            type="button"
            role="tab"
            :aria-selected="formLang === code"
            class="h-[38px] shrink-0 border-b-2 text-[13px] outline-none focus-visible:shadow-focus touch:h-11"
            :class="formLang === code ? 'border-ink-900 font-medium text-ink-900' : 'border-transparent text-ink-muted hover:text-ink-900'"
            :data-cy="`library-lang-tab-${code}`"
            @click="showLanguage(code)"
          >
            {{ languageName(code) }}
          </button>
        </div>
        <UiPlainSelect v-if="addLanguageOptions.length > 1" v-model="addLanguage" :label="t('Add language', 'Añadir idioma')" :options="addLanguageOptions" class="-mr-2.5 mb-0.5" data-cy="library-add-language" />
      </div>

      <div v-if="!isPrincipal" class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
        <UiBtn variant="link" tone="ink" inline :disabled="translating" data-cy="library-translate" @click="translateDraft">
          {{ translating ? t('Translating…', 'Traduciendo…') : t(`Translate from ${languageName(form.language)}`, `Traducir desde ${languageName(form.language)}`) }}
        </UiBtn>
        <UiBtn variant="link" tone="muted" inline data-cy="library-remove-language" @click="removeLanguage(formLang)">{{ t(`Remove ${languageName(formLang)}`, `Quitar ${languageName(formLang)}`) }}</UiBtn>
      </div>

      <ExercisesMediaPlayer v-if="source" :key="`${formLang}-${JSON.stringify(source)}`" class="mt-4" :source="source" :label="draft.name" data-cy="library-form-player" />
      <div v-if="source && ownsMedia" class="mt-2 flex items-center gap-4 text-[13px]">
        <span class="min-w-0 flex-1 truncate text-ink-muted">{{ sourceLabel }}</span>
        <UiBtn variant="link" tone="ink" inline :aria-expanded="changingMedia" data-cy="library-media-change" @click="changingMedia = !changingMedia">{{ changingMedia ? t('Done', 'Listo') : t('Change', 'Cambiar') }}</UiBtn>
        <UiBtn v-if="hasOwnMedia" variant="link" tone="ink" inline data-cy="library-media-drop" @click="dropMedia">{{ t('Remove', 'Quitar') }}</UiBtn>
      </div>
      <label v-if="!isPrincipal" class="mt-3 flex items-center gap-2.5 text-[13px] text-ink-900">
        <UiSwitch :model-value="!draft.ownMedia" tone="ink" size="sm" data-cy="library-video-same" @update:model-value="draft.ownMedia = !$event" />
        {{ t(`The same video as in ${languageName(form.language)}`, `El mismo vídeo que en ${languageName(form.language)}`) }}
      </label>
      <div v-if="showMediaFields" class="mt-4 flex flex-col gap-3" data-cy="library-media-fields">
        <label class="block">
          <span :class="label">{{ t('YouTube or Vimeo link', 'Enlace de YouTube o Vimeo') }}</span>
          <UiInput v-model="draft.media_url" type="text" inputmode="url" autocapitalize="off" placeholder="https://youtu.be/…" class="w-full" data-cy="library-link" />
          <span v-if="draft.media_url.trim()" class="mt-1 block text-[12.5px] text-ink-muted" data-cy="library-link-note">{{
            videoEmbedUrl(draft.media_url) ? t('Patients watch it inside the app and the portal.', 'Los pacientes lo verán dentro de la app y el portal.') : t('Only YouTube and Vimeo play inside the app; other links open separately.', 'Solo YouTube y Vimeo se ven dentro de la app; otros enlaces se abren aparte.')
          }}</span>
        </label>
        <ExercisesMediaField v-if="store.accountId" :key="`media-${formLang}`" v-model="draft.media_path" :account-id="store.accountId" @uploading="uploading = $event" />
      </div>

      <label class="mt-4 block">
        <span :class="label">{{ t('Name', 'Nombre') }}</span>
        <UiInput :key="`name-${formLang}`" ref="nameInput" v-model="draft.name" type="text" class="w-full" data-cy="library-name" />
      </label>
      <label class="mt-4 block">
        <span :class="label">{{ t('How to do it', 'Cómo hacerlo') }}</span>
        <UiTextarea v-model="draft.instructions" rows="5" class="w-full" data-cy="library-instructions" />
      </label>

      <p class="mt-5 flex items-center gap-1 text-[13px] text-ink-muted">
        {{ t('The same in every language', 'Igual en todos los idiomas') }}
        <UiInfoTip :text="t('What the library filters by. Patients do not see it.', 'Es por lo que filtra la biblioteca. Los pacientes no lo ven.')" />
      </p>
      <div data-cy="library-facets">
        <div v-for="f in facets" :key="f.key" class="flex min-h-[42px] items-center justify-between border-b border-line-row text-[13px] text-ink-900">
          <span>{{ f.label }}</span>
          <UiTextSelect v-model="form[f.key]" :default-value="form[f.key]" :aria-label="f.label" :options="[{ value: '', label: '—' }, ...f.options.map((o) => ({ value: o.key, label: pairLabel(o.label) }))]" :data-cy="`library-${f.key}`" />
        </div>
      </div>
      <p v-if="reach" class="mt-3 text-[13px] text-ink-muted" data-cy="library-form-reach">{{ reach }}</p>
      <p v-if="formError" role="alert" class="mt-3 text-[13px] text-danger-text" data-cy="library-form-error">{{ formError }}</p>
    </form>

    <template v-if="!exercise" #footer>
      <UiBtn variant="ghost" :disabled="creating" @click="close">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :loading="creating" :disabled="uploading" data-cy="library-save" @click="create">{{ t('Create exercise', 'Crear ejercicio') }}</UiBtn>
    </template>
  </UiSheet>
  <UiConfirmDialog
    v-if="asking"
    :title="t('Leave without saving?', '¿Salir sin guardar?')"
    :confirm-label="t('Leave', 'Salir')"
    :cancel-label="t('Keep editing', 'Seguir editando')"
    tone="danger"
    @confirm="finish"
    @cancel="asking = false"
  >
    {{ problem()?.message ?? t('The last changes are not saved.', 'Los últimos cambios no están guardados.') }}
  </UiConfirmDialog>
</template>
