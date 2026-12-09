<script setup lang="ts">
// Settings > Tags: every tag the clinic's patients carry, how many carry each,
// and tidying them -- rename, merge several into one, delete several at once.
//
// Tags are free text in patients.tags; there is no table of them, so this list
// is read from the patients themselves (account_patient_tags). Every change is
// one call to rewrite_patient_tags, a single UPDATE in the database, never a
// request per patient: it goes through the same RLS, tag-removal permission and
// audit trigger as editing one record, so the Activity log shows each patient
// whose tags changed. See 20261204180349_patient_tags_settings.sql.

interface TagRow {
  tag: string
  count: number
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const { can } = usePermission()
const t = useT()
const { showToast } = useToast()

const rows = ref<TagRow[]>([])
const loading = ref(true)
const loadError = ref('')

async function load() {
  if (!store.accountId) return
  const { data, error } = await supabase.rpc('account_patient_tags', { p_account_id: store.accountId })
  loading.value = false
  if (error) {
    loadError.value = error.message
    return
  }
  loadError.value = ''
  rows.value = (data ?? []).map((r) => ({ tag: r.tag, count: Number(r.patient_count) }))
  const still = new Set(rows.value.map((r) => r.tag))
  selected.value = new Set([...selected.value].filter((x) => still.has(x)))
}
onMounted(load)
watch(() => store.accountId, load)

// Taking a tag off a patient needs patients_tags_remove; renaming, merging and
// deleting all do that. The database refuses without it -- this only saves
// someone the round trip of finding out.
const canChange = computed(() => can('patients_tags_remove'))

// --- search and sort ---

const search = ref('')
const sort = ref<'count' | 'name'>('count')
const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
const shown = computed(() => {
  const q = fold(search.value.trim())
  const list = q ? rows.value.filter((r) => fold(r.tag).includes(q)) : [...rows.value]
  const byName = (a: TagRow, b: TagRow) => a.tag.localeCompare(b.tag, 'es', { sensitivity: 'base' }) || a.tag.localeCompare(b.tag)
  return list.sort(sort.value === 'name' ? byName : (a, b) => b.count - a.count || byName(a, b))
})
const totalPatientsTagged = computed(() => rows.value.reduce((n, r) => n + r.count, 0))

function patientsLink(tag: string) {
  // status=any: the count includes archived patients, so the list should too.
  return { path: '/patients', query: filtersToQuery({ tags: [tag], status: 'any' }) }
}
const patientsLabel = (n: number) => (n === 1 ? t('1 patient', '1 paciente') : t(`${n} patients`, `${n} pacientes`))

// --- selection ---

const selected = ref(new Set<string>())
function toggle(tag: string, on: boolean) {
  const next = new Set(selected.value)
  if (on) next.add(tag)
  else next.delete(tag)
  selected.value = next
}
const allShownSelected = computed(() => shown.value.length > 0 && shown.value.every((r) => selected.value.has(r.tag)))
function toggleAllShown(on: boolean) {
  const next = new Set(selected.value)
  for (const r of shown.value) {
    if (on) next.add(r.tag)
    else next.delete(r.tag)
  }
  selected.value = next
}

// --- the one write ---

const busy = ref(false)
async function rewrite(tags: string[], into: string | null): Promise<number | null> {
  if (!store.accountId) return null
  busy.value = true
  const { data, error } = await supabase.rpc('rewrite_patient_tags', { p_account_id: store.accountId, p_tags: tags, p_into: into })
  busy.value = false
  if (error) {
    showToast(error.code === '42501' ? t('Your role cannot change patient tags.', 'Tu rol no puede cambiar las etiquetas de los pacientes.') : error.message, 'error')
    return null
  }
  return data ?? 0
}

// --- rename ---

const renaming = ref<string | null>(null)
const renameTo = ref('')
function openRename(tag: string) {
  renaming.value = tag
  renameTo.value = tag
}
const renameClean = computed(() => renameTo.value.trim())
// Renaming onto a tag that already exists joins the two; say so before it happens.
const renameJoins = computed(() => (renameClean.value && renameClean.value !== renaming.value ? rows.value.find((r) => r.tag === renameClean.value) : undefined))
const renamingCount = computed(() => rows.value.find((r) => r.tag === renaming.value)?.count ?? 0)
async function confirmRename() {
  const from = renaming.value
  const to = renameClean.value
  if (!from || !to || to === from) return
  const n = await rewrite([from], to)
  if (n === null) return
  renaming.value = null
  showToast(t(`“${from}” is now “${to}” on ${patientsLabel(n)}`, `«${from}» ahora es «${to}» en ${patientsLabel(n)}`))
  await load()
}

// --- merge ---

const merging = ref<string[] | null>(null)
const mergeInto = ref('')
const countOf = (tag: string) => rows.value.find((r) => r.tag === tag)?.count ?? 0
function openMerge(tags: string[]) {
  merging.value = tags
  // From several: the most used of them is the likeliest spelling to keep.
  // From one row: the person is about to say which tag it joins.
  mergeInto.value = tags.length > 1 ? ([...tags].sort((a, b) => countOf(b) - countOf(a))[0] ?? '') : ''
}
const mergeClean = computed(() => mergeInto.value.trim())
const mergeValid = computed(() => !!merging.value && !!mergeClean.value && !(merging.value.length === 1 && merging.value[0] === mergeClean.value))
async function confirmMerge() {
  const tags = merging.value
  const into = mergeClean.value
  if (!tags || !mergeValid.value) return
  const n = await rewrite(tags, into)
  if (n === null) return
  merging.value = null
  selected.value = new Set()
  showToast(t(`Merged into “${into}” · ${patientsLabel(n)}`, `Unidas en «${into}» · ${patientsLabel(n)}`))
  await load()
}

// --- delete ---

const deleting = ref<string[] | null>(null)
// Patients who lose at least one of them: one head count, because a patient
// with two of the selected tags is one patient, not two.
const deleteAffected = ref<number | null>(null)
let deleteAsk = 0
// A Postgres array literal with every element quoted: supabase-js's
// overlaps() joins the values bare, so a tag holding a comma, a brace or a
// quote would split or break the filter.
const pgArray = (values: string[]) => `{${values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`
async function openDelete(tags: string[]) {
  const ask = ++deleteAsk
  deleting.value = tags
  deleteAffected.value = tags.length === 1 ? countOf(tags[0]) : null
  if (tags.length > 1 && store.accountId) {
    const { count, error } = await supabase.from('patients').select('id', { count: 'exact', head: true }).eq('account_id', store.accountId).filter('tags', 'ov', pgArray(tags))
    // Compared by request, not by array: deleting.value holds Vue's proxy of
    // `tags`, which is never === the array itself.
    if (ask !== deleteAsk) return
    // Unreadable: the sum is an upper bound, and still says what is at stake.
    deleteAffected.value = error || count === null ? tags.reduce((n, x) => n + countOf(x), 0) : count
  }
}
async function confirmDelete() {
  const tags = deleting.value
  if (!tags) return
  const n = await rewrite(tags, null)
  if (n === null) return
  deleting.value = null
  selected.value = new Set()
  showToast(
    tags.length === 1
      ? t(`“${tags[0]}” deleted from ${patientsLabel(n)}`, `«${tags[0]}» eliminada de ${patientsLabel(n)}`)
      : t(`${tags.length} tags deleted from ${patientsLabel(n)}`, `${tags.length} etiquetas eliminadas de ${patientsLabel(n)}`),
  )
  await load()
}

const iconBtn = 'flex h-9 w-9 touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl text-ink-muted hover:bg-surface-subtle hover:text-ink-700 disabled:cursor-not-allowed disabled:opacity-40'
const input = 'h-9 touch:h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Tags', 'Etiquetas')" />
    <div class="flex-1 overflow-y-auto">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-4" data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
          <p class="text-[13.5px] text-ink-muted">
            {{ t('Every tag your patients carry, and how many carry it. Rename one, merge spellings of the same thing into one, or delete the ones you no longer use. Tags are added on the patient record or from the Patients list.', 'Todas las etiquetas que llevan tus pacientes, y cuántos llevan cada una. Renombra una, une las distintas formas de escribir lo mismo, o elimina las que ya no usas. Las etiquetas se añaden en la ficha del paciente o desde la lista de Pacientes.') }}
          </p>

          <div class="flex flex-wrap items-center gap-2.5">
            <input v-model="search" data-cy="tags-search" type="search" :class="[input, 'flex-1 sm:max-w-[320px]']" :placeholder="t('Search tags', 'Buscar etiquetas')" :aria-label="t('Search tags', 'Buscar etiquetas')" />
            <label class="flex items-center gap-2 text-[13px] text-ink-muted">
              {{ t('Sort by', 'Ordenar por') }}
              <select v-model="sort" data-cy="tags-sort" :class="[input, 'pr-8']">
                <option value="count">{{ t('Most used', 'Más usadas') }}</option>
                <option value="name">{{ t('Name', 'Nombre') }}</option>
              </select>
            </label>
          </div>

          <p v-if="!canChange" class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-700">
            {{ t('Your role cannot remove tags from patients, so renaming, merging and deleting are off.', 'Tu rol no puede quitar etiquetas a los pacientes, así que renombrar, unir y eliminar no están disponibles.') }}
          </p>

          <section aria-labelledby="h-tags" class="overflow-hidden rounded-card border border-line bg-surface">
            <div class="flex min-h-[52px] flex-wrap items-center gap-3 px-[18px] py-2.5">
              <input
                v-if="canChange && shown.length > 0"
                type="checkbox"
                data-cy="tags-select-all"
                class="h-4 w-4 cursor-pointer accent-brand"
                :checked="allShownSelected"
                :aria-label="t('Select every tag shown', 'Seleccionar todas las etiquetas mostradas')"
                @change="toggleAllShown(($event.target as HTMLInputElement).checked)"
              />
              <template v-if="selected.size > 0">
                <h2 id="h-tags" class="flex-1 text-[15px] font-semibold text-ink-900" data-cy="tags-selected">{{ selected.size === 1 ? t('1 selected', '1 seleccionada') : t(`${selected.size} selected`, `${selected.size} seleccionadas`) }}</h2>
                <UiBtn size="sm" data-cy="tags-bulk-merge" :disabled="busy" @click="openMerge([...selected])">{{ t('Merge', 'Unir') }}</UiBtn>
                <UiBtn size="sm" data-cy="tags-bulk-delete" :disabled="busy" @click="openDelete([...selected])">{{ t('Delete', 'Eliminar') }}</UiBtn>
              </template>
              <template v-else>
                <h2 id="h-tags" class="flex-1 text-[16px] font-semibold text-ink-900">{{ t(`Tags · ${rows.length}`, `Etiquetas · ${rows.length}`) }}</h2>
                <span class="text-[13px] text-ink-muted">{{ t('Patients', 'Pacientes') }}</span>
              </template>
            </div>

            <template v-if="loading">
              <div v-for="i in 5" :key="i" class="flex items-center gap-4 border-t border-line-row px-[18px] py-4">
                <UiSkeleton class="h-4 w-40 rounded-ctlSm" />
                <span class="flex-1" />
                <UiSkeleton class="h-4 w-20 rounded-ctlSm" />
              </div>
            </template>
            <p v-else-if="loadError" class="border-t border-line-row px-[18px] py-6 text-center text-[14px] text-danger-text">{{ loadError }}</p>
            <p v-else-if="rows.length === 0" class="border-t border-line-row px-[18px] py-6 text-center text-[14px] text-ink-muted" data-cy="tags-empty">
              {{ t('No patient has a tag yet.', 'Ningún paciente tiene etiquetas todavía.') }}
            </p>
            <p v-else-if="shown.length === 0" class="border-t border-line-row px-[18px] py-6 text-center text-[14px] text-ink-muted">
              {{ t('No tag matches that search.', 'Ninguna etiqueta coincide con la búsqueda.') }}
            </p>

            <div v-for="r in shown" :key="r.tag" data-cy="tag-row" :data-tag="r.tag" class="flex min-h-[52px] items-center gap-3 border-t border-line-row py-1.5 pl-[18px] pr-3">
              <input
                v-if="canChange"
                type="checkbox"
                data-cy="tag-select"
                class="h-4 w-4 shrink-0 cursor-pointer accent-brand"
                :checked="selected.has(r.tag)"
                :aria-label="t(`Select ${r.tag}`, `Seleccionar ${r.tag}`)"
                @change="toggle(r.tag, ($event.target as HTMLInputElement).checked)"
              />
              <strong class="min-w-0 flex-1 truncate text-[14.5px] font-normal text-ink-900" data-cy="tag-name" :title="r.tag">{{ r.tag }}</strong>
              <NuxtLink :to="patientsLink(r.tag)" data-cy="tag-count" class="shrink-0 text-right text-[13.5px] text-brand-text hover:underline">{{ patientsLabel(r.count) }}</NuxtLink>
              <template v-if="canChange">
                <button type="button" data-cy="tag-rename" :class="iconBtn" :disabled="busy" :aria-label="t(`Rename ${r.tag}`, `Renombrar ${r.tag}`)" :title="t('Rename', 'Renombrar')" @click="openRename(r.tag)">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
                </button>
                <button type="button" data-cy="tag-merge" :class="iconBtn" :disabled="busy" :aria-label="t(`Merge ${r.tag} into another tag`, `Unir ${r.tag} con otra etiqueta`)" :title="t('Merge into…', 'Unir con…')" @click="openMerge([r.tag])">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3v6a6 6 0 0 0 6 6h6M6 21v-6M15 12l3 3-3 3" /></svg>
                </button>
                <button type="button" data-cy="tag-delete" :class="iconBtn" :disabled="busy" :aria-label="t(`Delete ${r.tag}`, `Eliminar ${r.tag}`)" :title="t('Delete', 'Eliminar')" @click="openDelete([r.tag])">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                </button>
              </template>
            </div>
          </section>

          <p v-if="rows.length > 0" class="rounded-ctl border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] leading-snug text-ink-700">
            {{ t(`Tags given in all: ${totalPatientsTagged}. Each change is recorded in the Activity log, patient by patient. Saved segments follow a renamed or merged tag; automations that add or check a tag keep the name they were written with.`, `Etiquetas puestas en total: ${totalPatientsTagged}. Cada cambio queda en el Registro de actividad, paciente por paciente. Los segmentos guardados siguen a una etiqueta renombrada o unida; las automatizaciones que añaden o comprueban una etiqueta mantienen el nombre con el que se crearon.`) }}
          </p>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="renaming"
      :title="t(`Rename “${renaming}”`, `Renombrar «${renaming}»`)"
      :confirm-label="renameJoins ? t('Rename and merge', 'Renombrar y unir') : t('Rename', 'Renombrar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="busy"
      :disabled="!renameClean || renameClean === renaming"
      @confirm="confirmRename"
      @cancel="renaming = null"
    >
      <label class="flex flex-col gap-1.5 text-[13px] text-ink-muted">
        {{ t('New name', 'Nombre nuevo') }}
        <input v-model="renameTo" data-cy="tag-rename-input" type="text" :class="input" @keydown.enter.prevent="confirmRename" />
      </label>
      <p class="text-[13.5px] text-ink-700">
        {{ t(`Changes it on ${patientsLabel(renamingCount)}.`, `Se cambia en ${patientsLabel(renamingCount)}.`) }}
        <template v-if="renameJoins">{{ t(`“${renameJoins.tag}” already exists (${patientsLabel(renameJoins.count)}), so the two become one.`, `«${renameJoins.tag}» ya existe (${patientsLabel(renameJoins.count)}), así que las dos pasan a ser una.`) }}</template>
      </p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="merging"
      :title="merging.length === 1 ? t(`Merge “${merging[0]}” into…`, `Unir «${merging[0]}» con…`) : t(`Merge ${merging.length} tags`, `Unir ${merging.length} etiquetas`)"
      :confirm-label="t('Merge', 'Unir')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="busy"
      :disabled="!mergeValid"
      @confirm="confirmMerge"
      @cancel="merging = null"
    >
      <p v-if="merging.length > 1" class="text-[13.5px] text-ink-700">{{ merging.join(' · ') }}</p>
      <label class="flex flex-col gap-1.5 text-[13px] text-ink-muted">
        {{ t('Keep this tag', 'Quedarse con esta etiqueta') }}
        <input v-model="mergeInto" data-cy="tag-merge-into" type="text" list="tag-merge-targets" :class="input" :placeholder="t('Pick a tag or type a new name', 'Elige una etiqueta o escribe un nombre nuevo')" @keydown.enter.prevent="confirmMerge" />
        <datalist id="tag-merge-targets">
          <option v-for="r in rows" :key="r.tag" :value="r.tag" />
        </datalist>
      </label>
      <p class="text-[13.5px] text-ink-700">{{ t('Every patient with any of them ends up with this one, once.', 'Cada paciente con cualquiera de ellas se queda con esta, una sola vez.') }}</p>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="deleting.length === 1 ? t(`Delete “${deleting[0]}”?`, `¿Eliminar «${deleting[0]}»?`) : t(`Delete ${deleting.length} tags?`, `¿Eliminar ${deleting.length} etiquetas?`)"
      :confirm-label="t('Delete', 'Eliminar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="busy"
      :disabled="deleteAffected === null"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p v-if="deleting.length > 1" class="text-[13.5px] text-ink-700">{{ deleting.join(' · ') }}</p>
      <p class="text-[13.5px] text-ink-700" data-cy="tags-delete-affected">
        <template v-if="deleteAffected === null">{{ t('Counting patients…', 'Contando pacientes…') }}</template>
        <template v-else-if="deleting.length === 1">{{ t(`Removes it from ${patientsLabel(deleteAffected)}. Nothing else on their record changes.`, `Se quita a ${patientsLabel(deleteAffected)}. Nada más cambia en su ficha.`) }}</template>
        <template v-else>{{ t(`Removes at least one of them from ${patientsLabel(deleteAffected)}. Nothing else on their record changes.`, `Se quita al menos una a ${patientsLabel(deleteAffected)}. Nada más cambia en su ficha.`) }}</template>
      </p>
    </UiConfirmDialog>
  </div>
</template>
