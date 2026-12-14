<script setup lang="ts">
import { learnTagLabel, learnTagsInUse } from '~/utils/learn'
import { learnLanguagesOf } from '~/utils/learnContent'
import { docLanguageName } from '~/utils/docTranslations'
import { LEARN_STARTER } from '~/utils/learnStarter'

// Ajustes › Lecturas (called «Educación» until canvas «Ajustes 8»): the clinic's library of articles and videos that
// practitioners send from a patient's record ("Lecturas",
// components/learn/StaffSend.vue). It can start from QuiroFlow's twelve
// (utils/learnStarter.ts), copied in once and the clinic's to edit from then
// on. An article already sent is archived rather than deleted: learn_sends
// cascades, and the patient would lose what they were given.
//
// Each article is written in its own page (education/[id].vue): formatted
// text and images, a cover, a video, the clinic's own tags and other
// languages. An article can be made visible to every patient ("Hábitos y
// consejos" in their app and portal, components/patient/LearnLibrary.vue)
// and announced once with a push.

interface Article {
  id: string
  title: string
  video_url: string | null
  media_path: string | null
  cover_path: string | null
  asset_paths: string[]
  translations: unknown
  visible_to_patients: boolean
  tags: string[]
  minutes: number | null
  exercise_program_id: string | null
  starter_key: string | null
  archived_at: string | null
}

const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()
const learnMedia = useLearnMedia()

const articles = ref<Article[]>([])
const sentCounts = ref<Record<string, number>>({})
const programs = ref<{ id: string; name: string }[]>([])
const covers = ref<Record<string, string>>({})
const loading = ref(true)
async function load() {
  if (!store.accountId) return
  loading.value = true
  const [a, s, p] = await Promise.all([
    supabase.from('learn_articles').select('id, title, video_url, media_path, cover_path, asset_paths, translations, visible_to_patients, tags, minutes, exercise_program_id, starter_key, archived_at').eq('account_id', store.accountId).order('title'),
    supabase.from('learn_sends').select('article_id').eq('account_id', store.accountId),
    supabase.from('exercise_programs').select('id, name').eq('account_id', store.accountId).order('name'),
  ])
  articles.value = (a.data as Article[] | null) ?? []
  const counts: Record<string, number> = {}
  for (const r of (s.data as { article_id: string }[] | null) ?? []) counts[r.article_id] = (counts[r.article_id] ?? 0) + 1
  sentCounts.value = counts
  programs.value = (p.data as { id: string; name: string }[] | null) ?? []
  loading.value = false
  covers.value = await learnMedia.signedUrls(articles.value.map((x) => x.cover_path).filter((x): x is string => !!x))
}
watch(() => store.accountId, load, { immediate: true })

// Search, a tag, and who sees it (canvas «Ajustes 8»: two dropdowns instead
// of a row of filter buttons). How often each was sent is in Reports ›
// Documents and readings; here it only decides archive or delete.
const query = ref('')
const tag = ref('')
const audience = ref<'' | 'sent' | 'all'>('')
const tags = computed(() => learnTagsInUse(articles.value.filter((a) => !a.archived_at)))
const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const active = computed(() =>
  articles.value.filter(
    (a) =>
      !a.archived_at &&
      (!tag.value || a.tags.includes(tag.value)) &&
      (!audience.value || (audience.value === 'all') === a.visible_to_patients) &&
      (!query.value.trim() || fold(a.title).includes(fold(query.value.trim()))),
  ),
)
const archived = computed(() => articles.value.filter((a) => a.archived_at))
const missingStarters = computed(() => LEARN_STARTER.filter((s) => !articles.value.some((a) => a.starter_key === s.key)))

const addingStarters = ref(false)
async function addStarters() {
  if (!store.accountId || !missingStarters.value.length) return
  addingStarters.value = true
  const { error } = await supabase.from('learn_articles').insert(
    missingStarters.value.map((s) => ({ account_id: store.accountId!, title: s.title, summary: s.summary, body: s.body, tags: s.tags, minutes: s.minutes, starter_key: s.key, created_by: store.teamMember?.id ?? null })),
  )
  addingStarters.value = false
  if (error) return showToast(error.message, 'error')
  await load()
}

async function setArchived(a: Article, archive: boolean) {
  const { error } = await supabase.from('learn_articles').update({ archived_at: archive ? new Date().toISOString() : null }).eq('id', a.id)
  if (error) return showToast(error.message, 'error')
  await load()
}
async function remove(a: Article) {
  const { error } = await supabase.from('learn_articles').delete().eq('id', a.id)
  if (error) return showToast(error.message, 'error')
  learnMedia.remove(a.asset_paths)
  await load()
}
const kindOf = (a: Article) => (a.video_url || a.media_path ? t('Video', 'Vídeo') : t('Reading', 'Lectura'))
const subtitleOf = (a: Article) => [kindOf(a), a.minutes ? `${a.minutes} min` : null, ...a.tags.map((x) => learnTagLabel(x)), a.starter_key ? 'QuiroFlow' : null].filter(Boolean).join(' · ')
const select = 'h-9 touch:h-11 rounded-ctl border border-line-control bg-surface px-2.5 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Readings', 'Lecturas')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[920px] flex-1 flex-col" data-cy="learn-library" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Readings', 'Lecturas') }}</h2>
              <SettingsHelpIcon
                :text="
                  t(
                    'Readings and videos for your patients, with formatted text, images and other languages. Practitioners send them from the patient\'s record (Clinical › Reading); they arrive in the patient\'s app, or by email or a link without it. The ones everyone sees are in every patient\'s app and portal, under Habits and advice.',
                    'Lecturas y vídeos para tus pacientes, con texto con formato, imágenes y otros idiomas. Se envían desde la ficha (Clínico › Lecturas) y llegan a su app o, si no la tiene, por email o con un enlace. Las que ven todos salen en la app y el portal de cada paciente, en «Hábitos y consejos».',
                  )
                "
              />
            </div>
            <UiBtn variant="primary" data-cy="learn-new" @click="navigateTo('/settings/education/new')">{{ t('New reading', 'Nueva lectura') }}</UiBtn>
          </header>

          <div v-if="!loading && missingStarters.length" class="mt-5 flex flex-wrap items-center gap-3 border-y border-line-row py-3" data-cy="learn-starters">
            <p class="min-w-0 flex-1 text-[13.5px] text-ink-700">
              {{ t(`Start from QuiroFlow's ${missingStarters.length} articles in Spanish: first visit, low back, neck, headache, work posture, pregnancy… Yours to edit.`, `Empieza con ${missingStarters.length} lecturas de QuiroFlow: primera visita, lumbar, cuello, cefalea, postura en el trabajo, embarazo… Luego son tuyas para editar.`) }}
            </p>
            <UiBtn :disabled="addingStarters" data-cy="learn-add-starters" @click="addStarters">{{ addingStarters ? t('Adding…', 'Añadiendo…') : t(`Add the ${missingStarters.length}`, `Añadir las ${missingStarters.length}`) }}</UiBtn>
          </div>

          <div class="mt-5 flex flex-wrap items-center gap-2">
            <input v-model="query" type="search" :placeholder="t('Search', 'Buscar')" :aria-label="t('Search readings', 'Buscar lecturas')" :class="select" class="min-w-[200px] flex-1" data-cy="learn-search" />
            <select v-model="tag" :class="select" :aria-label="t('Tag', 'Etiqueta')" data-cy="learn-filter-tag">
              <option value="">{{ t('Every tag', 'Todas las etiquetas') }}</option>
              <option v-for="key in tags" :key="key" :value="key">{{ learnTagLabel(key) }}</option>
            </select>
            <select v-model="audience" :class="select" :aria-label="t('Who sees it', 'Quién la ve')" data-cy="learn-filter-audience">
              <option value="">{{ t('Who sees it: anyone', 'Quién la ve: cualquiera') }}</option>
              <option value="sent">{{ t('Whoever you send it to', 'A quien se la envíes') }}</option>
              <option value="all">{{ t('Everyone', 'Todos') }}</option>
            </select>
          </div>

          <section class="mt-5" :aria-label="t('Library', 'Biblioteca')">
            <div v-if="active.length" class="grid grid-cols-[1fr_auto] gap-3 pb-2 text-[13px] text-ink-500 sm:grid-cols-[1fr_170px_110px]" aria-hidden="true">
              <span>{{ t('Name', 'Nombre') }}</span>
              <span class="max-sm:hidden">{{ t('Who sees it', 'Quién la ve') }}</span>
              <span />
            </div>
            <div v-if="loading" aria-hidden="true">
              <div v-for="i in 3" :key="i" class="flex min-h-[60px] items-center border-t border-line-row"><UiSkeleton class="h-4 w-48 rounded-ctlSm" /></div>
            </div>
            <p v-else-if="!active.length" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted">{{ t('No readings here yet.', 'Aún no hay lecturas aquí.') }}</p>
            <ul>
              <li v-for="a in active" :key="a.id" class="grid min-h-[60px] grid-cols-[1fr_auto] items-center gap-3 border-t border-line-row py-2 sm:grid-cols-[1fr_170px_110px]" data-cy="learn-row">
                <div class="min-w-0">
                  <NuxtLink :to="`/settings/education/${a.id}`" class="block truncate text-[14.5px] text-ink-900 hover:underline">{{ a.title }}</NuxtLink>
                  <p class="truncate text-[12.5px] text-ink-muted">
                    {{ subtitleOf(a) }}<template v-for="code in learnLanguagesOf(a.translations)" :key="code"> · <span data-cy="learn-row-language">{{ docLanguageName(code, t) }}</span></template>
                  </p>
                </div>
                <span class="text-[14px] text-ink-700 max-sm:hidden">
                  <span v-if="a.visible_to_patients" data-cy="learn-row-visible">{{ t('Everyone', 'Todos') }}</span>
                  <span v-else>{{ t('Whoever you send it to', 'A quien se la envíes') }}</span>
                </span>
                <span class="flex justify-end">
                  <NuxtLink :to="`/settings/education/${a.id}`" :class="iconBtn" :aria-label="t(`Edit ${a.title}`, `Editar ${a.title}`)" :title="t('Edit', 'Editar')" :data-cy="`learn-edit-${a.id}`">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                  </NuxtLink>
                  <button v-if="sentCounts[a.id]" type="button" :class="iconBtn" :aria-label="t(`Archive ${a.title}`, `Archivar ${a.title}`)" :title="t('Archive: it was sent, so patients keep it', 'Archivar: se envió, así que los pacientes la conservan')" data-cy="learn-archive" @click="setArchived(a, true)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v4H4zM6 9v10h12V9M10 13h4" /></svg>
                  </button>
                  <button v-else type="button" :class="iconBtn" :aria-label="t(`Delete ${a.title}`, `Eliminar ${a.title}`)" :title="t('Delete', 'Eliminar')" data-cy="learn-delete" @click="remove(a)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                  </button>
                </span>
              </li>
            </ul>
            <div class="border-t border-line-row" />
          </section>

          <details v-if="archived.length" class="mt-6">
            <summary class="cursor-pointer text-[14px] text-ink-700">{{ t(`Archived · ${archived.length}`, `Archivadas · ${archived.length}`) }}</summary>
            <ul class="mt-2">
              <li v-for="a in archived" :key="a.id" class="flex min-h-[48px] items-center gap-3 border-t border-line-row">
                <span class="flex-1 text-[14px] text-ink-700">{{ a.title }}</span>
                <button type="button" class="text-[13px] text-ink-700 underline" @click="setArchived(a, false)">{{ t('Restore', 'Recuperar') }}</button>
              </li>
            </ul>
          </details>
        </div>
      </div>
    </div>
  </div>
</template>
