<script setup lang="ts">
// Settings › Ficha del paciente › Etiquetas: every tag the clinic's patients
// carry, each renamed or deleted from its own row.
//
// «Lujo y simplicidad» (canvas «Ajustes 6», 11 Dec 2026): a clean list with
// search and sort, no patient counts on it (how many carry a tag is a
// report) and no merging for now -- no checkboxes, no merge bar. Renaming a
// tag onto one that already exists still joins the two, and the dialog says
// so before it happens.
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
}
onMounted(load)
watch(() => store.accountId, load)

// Taking a tag off a patient needs patients_tags_remove; renaming and
// deleting both do that. The database refuses without it -- this only saves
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
const patientsLabel = (n: number) => (n === 1 ? t('1 patient', '1 paciente') : t(`${n} patients`, `${n} pacientes`))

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

const countOf = (tag: string) => rows.value.find((r) => r.tag === tag)?.count ?? 0

// --- delete ---

const deleting = ref<string | null>(null)
function openDelete(tag: string) {
  deleting.value = tag
}
async function confirmDelete() {
  const tag = deleting.value
  if (!tag) return
  const n = await rewrite([tag], null)
  if (n === null) return
  deleting.value = null
  showToast(t(`“${tag}” deleted from ${patientsLabel(n)}`, `«${tag}» eliminada de ${patientsLabel(n)}`))
  await load()
}

const helpText = computed(() => {
  const base = t(
    'Every tag your patients carry. Tags are added on the patient record or from the Patients list. Each change is recorded in the Activity log. Saved segments follow a renamed tag; automations keep the name they were written with.',
    'Todas las etiquetas que llevan tus pacientes. Se ponen en la ficha del paciente o desde la lista de Pacientes. Cada cambio queda en el Registro de actividad. Los segmentos guardados siguen a una etiqueta renombrada; las automatizaciones mantienen el nombre con el que se crearon.',
  )
  return canChange.value ? base : `${base} ${t('Your role cannot remove tags from patients, so renaming and deleting are off.', 'Tu rol no puede quitar etiquetas a los pacientes, así que renombrar y eliminar no están disponibles.')}`
})

const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40'
const input = 'h-9 touch:h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Tags', 'Etiquetas')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[780px] flex-1 flex-col" data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-1">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Tags', 'Etiquetas') }}</h2>
            <SettingsHelpIcon :text="helpText" />
          </header>

          <div class="mt-5 flex flex-wrap items-center gap-2.5">
            <input v-model="search" data-cy="tags-search" type="search" :class="[input, 'flex-1 sm:max-w-[320px]']" :placeholder="t('Search tags', 'Buscar etiquetas')" :aria-label="t('Search tags', 'Buscar etiquetas')" />
            <span class="flex-1" />
            <select v-model="sort" data-cy="tags-sort" :class="[input, 'pr-8']" :aria-label="t('Sort by', 'Ordenar por')">
              <option value="count">{{ t('Most used', 'Más usadas') }}</option>
              <option value="name">{{ t('Name', 'Nombre') }}</option>
            </select>
          </div>

          <section :aria-label="t('Tags', 'Etiquetas')" class="mt-5">
            <div class="flex items-center pb-2.5 text-[13px] text-ink-500">
              <span class="flex-1" data-cy="tags-heading">{{ t(`Tag · ${rows.length}`, `Etiqueta · ${rows.length}`) }}</span>
            </div>

            <template v-if="loading">
              <div v-for="i in 5" :key="i" class="flex min-h-[52px] items-center border-t border-line-row" aria-hidden="true">
                <UiSkeleton class="h-4 w-40 rounded-ctlSm" />
              </div>
            </template>
            <p v-else-if="loadError" class="border-t border-line-row py-4 text-[13.5px] text-danger-text">{{ loadError }}</p>
            <p v-else-if="rows.length === 0" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted" data-cy="tags-empty">
              {{ t('No patient has a tag yet.', 'Ningún paciente tiene etiquetas todavía.') }}
            </p>
            <p v-else-if="shown.length === 0" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted">
              {{ t('No tag matches that search.', 'Ninguna etiqueta coincide con la búsqueda.') }}
            </p>

            <div v-for="r in shown" :key="r.tag" data-cy="tag-row" :data-tag="r.tag" class="flex min-h-[52px] items-center gap-2 border-t border-line-row py-1.5">
              <span class="min-w-0 flex-1 truncate text-[14.5px] text-ink-900" data-cy="tag-name" :title="r.tag">{{ r.tag }}</span>
              <template v-if="canChange">
                <button type="button" data-cy="tag-rename" :class="iconBtn" :disabled="busy" :aria-label="t(`Rename ${r.tag}`, `Renombrar ${r.tag}`)" :title="t('Rename', 'Renombrar')" @click="openRename(r.tag)">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                </button>
                <button type="button" data-cy="tag-delete" :class="iconBtn" :disabled="busy" :aria-label="t(`Delete ${r.tag}`, `Eliminar ${r.tag}`)" :title="t('Delete', 'Eliminar')" @click="openDelete(r.tag)">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                </button>
              </template>
            </div>
            <div class="border-t border-line-row" />
          </section>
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
      v-if="deleting"
      tone="danger"
      :title="t(`Delete “${deleting}”?`, `¿Eliminar «${deleting}»?`)"
      :confirm-label="t('Delete', 'Eliminar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="busy"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[13.5px] text-ink-700" data-cy="tags-delete-affected">
        {{ t(`Removes it from ${patientsLabel(countOf(deleting))}. Nothing else on their record changes.`, `Se quita a ${patientsLabel(countOf(deleting))}. Nada más cambia en su ficha.`) }}
      </p>
    </UiConfirmDialog>
  </div>
</template>
