<script setup lang="ts">
import { PATIENT_TYPE_COLORS, PATIENT_TYPE_DOT, type PatientType, type PatientTypeColor } from '~/composables/usePatientTypes'

// Settings › Ficha del paciente › Tipos de paciente: the categories a clinic
// groups its patients by (Joven, Mayor de 65, Deportista...). Each patient
// can have several, given on their record or many at once from the Patients
// list. What a type brings -- its exercises -- is chosen in Exercises; the
// automations that start on one are in Automations.
//
// Unlike tags, which are free text, a type is a row: renaming it renames it
// everywhere. A tag already used this way can be turned into a type, with
// everyone who has it, from «Desde una etiqueta».
//
// «Lujo y simplicidad» (canvas «Ajustes 6», 11 Dec 2026): one colour dot per
// row and the palette only while editing it, no patient counts (those are
// Informes), and the tag conversion in a dialog of its own instead of a box
// on the page.
const t = useT()
const supabase = useSupabaseClient()
const store = useAccountStore()
const { showToast } = useToast()
const { types, active, loading, load, create, update, remove, convertTag } = usePatientTypes()
onMounted(load)

const archived = computed(() => types.value.filter((x) => x.archived_at))
const duplicate = (err: string) => /unique|duplicate/i.test(err)

// --- one row being edited: a new type (id 'new') or an existing one ---
const editingId = ref<string | null>(null)
const editName = ref('')
const editColor = ref<PatientTypeColor>('indigo')
const editError = ref('')
const saving = ref(false)

function focusName() {
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="type-name-input"]')?.focus())
}
function startAdd() {
  editingId.value = 'new'
  editName.value = ''
  editColor.value = PATIENT_TYPE_COLORS[active.value.length % PATIENT_TYPE_COLORS.length]!
  editError.value = ''
  focusName()
}
function startEdit(ty: PatientType) {
  editingId.value = ty.id
  editName.value = ty.name
  editColor.value = ty.color
  editError.value = ''
  focusName()
}
function cancelEdit() {
  editingId.value = null
}
async function saveEdit() {
  const name = editName.value.trim()
  if (!name || saving.value) return
  editError.value = ''
  saving.value = true
  let err: string | null = null
  if (editingId.value === 'new') {
    const r = await create(name, editColor.value)
    if ('error' in r) err = r.error
  } else {
    const ty = types.value.find((x) => x.id === editingId.value)
    if (ty && (name !== ty.name || editColor.value !== ty.color)) err = await update(ty.id, { name, color: editColor.value })
  }
  saving.value = false
  if (err) {
    editError.value = duplicate(err) ? t('There is already a type with that name.', 'Ya hay un tipo con ese nombre.') : err
    return
  }
  editingId.value = null
}

async function setArchived(ty: PatientType, on: boolean) {
  const err = await update(ty.id, { archived_at: on ? new Date().toISOString() : null })
  if (err) showToast(duplicate(err) ? t('There is already an active type with that name.', 'Ya hay un tipo activo con ese nombre.') : err, 'error')
}
const deleting = ref<PatientType | null>(null)
async function confirmDelete() {
  const ty = deleting.value
  if (!ty) return
  const err = await remove(ty.id)
  deleting.value = null
  if (err) showToast(err, 'error')
}

// --- «Desde una etiqueta»: a tag into a type, with everyone who has it ---
const tags = ref<{ tag: string; count: number }[]>([])
const convertOpen = ref(false)
const tag = ref('')
const tagColor = ref<PatientTypeColor>('indigo')
const converting = ref(false)
async function openConvert() {
  tag.value = ''
  tagColor.value = PATIENT_TYPE_COLORS[active.value.length % PATIENT_TYPE_COLORS.length]!
  convertOpen.value = true
  if (!store.accountId) return
  const { data } = await supabase.rpc('account_patient_tags', { p_account_id: store.accountId })
  tags.value = (data ?? []).map((r) => ({ tag: r.tag, count: Number(r.patient_count) }))
}
const tagCount = computed(() => tags.value.find((x) => x.tag === tag.value)?.count ?? 0)
const patientsLabel = (n: number) => (n === 1 ? t('1 patient', '1 paciente') : t(`${n} patients`, `${n} pacientes`))
async function convert() {
  if (!tag.value || converting.value) return
  const existed = new Set(types.value.map((x) => x.id))
  converting.value = true
  const r = await convertTag(tag.value)
  converting.value = false
  if ('error' in r) return showToast(r.error, 'error')
  // A type made just now takes the colour chosen here; one that already had
  // the tag's name keeps its own.
  if (!existed.has(r.id)) await update(r.id, { color: tagColor.value })
  const ty = types.value.find((x) => x.id === r.id)
  showToast(t(`“${tag.value}” is now a type, with ${ty?.members ?? 0} patients`, `«${tag.value}» ya es un tipo, con ${ty?.members ?? 0} pacientes`))
  convertOpen.value = false
}

const grid = 'grid grid-cols-[20px_minmax(0,1fr)_76px] items-center gap-x-3 sm:gap-x-4'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40'
const ghostBtn = 'inline-flex h-[34px] items-center rounded-ctl px-2.5 text-[14px] text-ink-500 hover:bg-surface-subtle hover:text-ink-900 touch:h-11'
const input = 'h-9 touch:h-11 min-w-0 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const colourName = (c: PatientTypeColor) =>
  ({
    indigo: t('Indigo', 'Índigo'),
    green: t('Green', 'Verde'),
    amber: t('Amber', 'Ámbar'),
    rose: t('Pink', 'Rosa'),
    violet: t('Violet', 'Violeta'),
    sky: t('Sky blue', 'Celeste'),
    orange: t('Orange', 'Naranja'),
    slate: t('Grey', 'Gris'),
  })[c]
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Patient types', 'Tipos de paciente')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[780px] flex-1 flex-col" data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
          <header class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Patient types', 'Tipos de paciente') }}</h2>
              <SettingsHelpIcon
                :text="t(
                  'Groups you put patients in, such as Young, Over 65 or Athlete. A patient can have several. Each type can bring exercises with it and start automations.',
                  'Grupos en los que pones a tus pacientes, como Joven, Mayor de 65 o Deportista. Un paciente puede tener varios. Cada tipo puede traer ejercicios y disparar automatizaciones.',
                )"
              />
            </div>
            <button type="button" :class="ghostBtn" data-cy="type-from-tag" @click="openConvert">{{ t('From a tag', 'Desde una etiqueta') }}</button>
            <UiBtn variant="primary" data-cy="type-add" @click="startAdd">{{ t('New type', 'Nuevo tipo') }}</UiBtn>
          </header>

          <section :aria-label="t('Patient types', 'Tipos de paciente')" class="mt-6">
            <div :class="grid" class="pb-2.5 text-[13px] text-ink-500">
              <span />
              <span>{{ t('Name', 'Nombre') }}</span>
              <span />
            </div>

            <template v-if="loading">
              <div v-for="i in 3" :key="i" class="flex min-h-[56px] items-center gap-4 border-t border-line-row" aria-hidden="true">
                <UiSkeleton class="ml-8 h-4 w-40 rounded-ctlSm" />
              </div>
            </template>
            <p v-else-if="types.length === 0 && editingId !== 'new'" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted" data-cy="types-empty">
              {{ t('No types yet.', 'Aún no hay tipos.') }}
            </p>

            <template v-for="row in loading ? [] : [...(editingId === 'new' ? [null] : []), ...active]" :key="row?.id ?? 'new'">
              <!-- Editing: the name, and the palette only now. -->
              <form v-if="(row?.id ?? 'new') === editingId" :class="grid" class="min-h-[60px] border-t border-line-row py-2" data-cy="type-edit" @submit.prevent="saveEdit">
                <span class="h-3 w-3 rounded-full" :style="{ background: PATIENT_TYPE_DOT[editColor] }" aria-hidden="true" />
                <span class="flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-2">
                  <input
                    v-model="editName"
                    data-cy="type-name-input"
                    maxlength="40"
                    :placeholder="t('E.g. Over 65', 'Ej. Mayor de 65')"
                    :aria-label="t('Name', 'Nombre')"
                    :class="[input, 'w-full sm:w-[220px]']"
                    @keydown.esc="cancelEdit"
                  />
                  <span class="flex items-center gap-1" role="radiogroup" :aria-label="t('Colour', 'Color')">
                    <button
                      v-for="c in PATIENT_TYPE_COLORS"
                      :key="c"
                      type="button"
                      role="radio"
                      :aria-checked="editColor === c"
                      :aria-label="colourName(c)"
                      :title="colourName(c)"
                      :data-cy="`type-colour-${c}`"
                      class="flex h-6 w-6 items-center justify-center rounded-full touch:h-9 touch:w-9"
                      @click="editColor = c"
                    >
                      <span class="h-3.5 w-3.5 rounded-full" :class="editColor === c ? 'ring-[1.5px] ring-ink-900 ring-offset-2 ring-offset-surface' : ''" :style="{ background: PATIENT_TYPE_DOT[c] }" />
                    </button>
                  </span>
                </span>
                <span class="flex justify-end">
                  <button type="submit" data-cy="type-save" :class="iconBtn" :disabled="saving || !editName.trim()" :aria-label="t('Save', 'Guardar')" :title="t('Save', 'Guardar')">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                  </button>
                  <button type="button" data-cy="type-cancel" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="cancelEdit">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                  </button>
                </span>
                <p v-if="editError" class="col-span-full pt-1 text-[12.5px] text-danger-text" data-cy="type-error">{{ editError }}</p>
              </form>
              <div v-else-if="row" :class="grid" class="min-h-[56px] border-t border-line-row py-1.5" data-cy="type-row" :data-name="row.name">
                <span class="h-3 w-3 rounded-full" :style="{ background: PATIENT_TYPE_DOT[row.color] }" aria-hidden="true" />
                <span class="truncate text-[14.5px] text-ink-900" data-cy="type-name">{{ row.name }}</span>
                <span class="flex justify-end">
                  <button type="button" :class="iconBtn" :aria-label="t(`Edit ${row.name}`, `Editar ${row.name}`)" :title="t('Edit', 'Editar')" data-cy="type-edit-start" @click="startEdit(row)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                  </button>
                  <button type="button" :class="iconBtn" :aria-label="t(`Archive ${row.name}`, `Archivar ${row.name}`)" :title="t('Archive', 'Archivar')" data-cy="type-archive" @click="setArchived(row, true)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v11h14V8M10 12h4" /></svg>
                  </button>
                </span>
              </div>
            </template>

            <!-- Archived: no longer offered on records; whoever had one keeps it until it is taken away. -->
            <div v-for="ty in loading ? [] : archived" :key="ty.id" :class="grid" class="min-h-[56px] border-t border-line-row py-1.5" data-cy="type-archived-row" :data-name="ty.name">
              <span class="h-3 w-3 rounded-full opacity-40" :style="{ background: PATIENT_TYPE_DOT[ty.color] }" aria-hidden="true" />
              <span class="truncate text-[14.5px] text-ink-500">{{ ty.name }} <span class="text-[13px]">· {{ t('Archived', 'Archivado') }}</span></span>
              <span class="flex justify-end">
                <button type="button" :class="iconBtn" :aria-label="t(`Restore ${ty.name}`, `Recuperar ${ty.name}`)" :title="t('Restore', 'Recuperar')" data-cy="type-restore" @click="setArchived(ty, false)">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" /></svg>
                </button>
                <button type="button" :class="iconBtn" :aria-label="t(`Delete ${ty.name}`, `Eliminar ${ty.name}`)" :title="t('Delete', 'Eliminar')" data-cy="type-delete" @click="deleting = ty">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                </button>
              </span>
            </div>
            <div class="border-t border-line-row" />
          </section>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="convertOpen"
      :title="t('Turn a tag into a type', 'Convertir una etiqueta en tipo')"
      :confirm-label="converting ? t('Creating…', 'Creando…') : tag ? t(`Create type for ${patientsLabel(tagCount)}`, `Crear tipo para ${patientsLabel(tagCount)}`) : t('Create type', 'Crear tipo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="converting"
      :disabled="!tag"
      @confirm="convert"
      @cancel="convertOpen = false"
    >
      <p class="text-[13.5px] leading-snug text-ink-500">
        {{ t('Makes a type with the tag\'s name and gives it to everyone who has the tag. The tag itself stays.', 'Crea un tipo con el nombre de la etiqueta y se lo pone a todos los que la tienen. La etiqueta se queda.') }}
      </p>
      <label class="flex flex-col gap-1.5 text-[13px] text-ink-500">
        {{ t('Tag', 'Etiqueta') }}
        <select v-model="tag" :class="input" data-cy="type-convert-tag">
          <option value="">{{ tags.length ? t('Choose a tag…', 'Elige una etiqueta…') : t('No patient has a tag yet', 'Ningún paciente tiene etiquetas todavía') }}</option>
          <option v-for="x in tags" :key="x.tag" :value="x.tag">{{ x.tag }} · {{ patientsLabel(x.count) }}</option>
        </select>
      </label>
      <div class="flex flex-col gap-1.5 text-[13px] text-ink-500">
        <span id="convert-colour">{{ t('Colour of the type', 'Color del tipo') }}</span>
        <span class="flex items-center gap-1" role="radiogroup" aria-labelledby="convert-colour">
          <button
            v-for="c in PATIENT_TYPE_COLORS"
            :key="c"
            type="button"
            role="radio"
            :aria-checked="tagColor === c"
            :aria-label="colourName(c)"
            :title="colourName(c)"
            class="flex h-6 w-6 items-center justify-center rounded-full touch:h-9 touch:w-9"
            @click="tagColor = c"
          >
            <span class="h-3.5 w-3.5 rounded-full" :class="tagColor === c ? 'ring-[1.5px] ring-ink-900 ring-offset-2 ring-offset-surface' : ''" :style="{ background: PATIENT_TYPE_DOT[c] }" />
          </button>
        </span>
      </div>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-if="deleting"
      :title="t(`Delete “${deleting.name}”?`, `¿Eliminar «${deleting.name}»?`)"
      :confirm-label="t('Delete', 'Eliminar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      tone="danger"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[13px] text-ink-700">
        {{ t(`It is taken off the ${deleting.members} patients who have it. Their exercises stay.`, `Se quita a los ${deleting.members} pacientes que lo tienen. Sus ejercicios se quedan.`) }}
      </p>
    </UiConfirmDialog>
  </div>
</template>
