<script setup lang="ts">
import type { Tables } from '~/types/database.types'
import { moveItem } from '~/utils/appointmentTypes'

// Settings › Ficha del paciente › Origen: the options of a patient's
// «Origen» field, and what reports group new patients by. Called «Fuentes de
// referencia» until canvas «Ajustes 6» (11 Dec 2026); the address stays.
//
// patients.referral_source stores the option's NAME, not an id. So:
//   - every option is switched off the same way, with the eye: status
//     'inactive' takes it out of Añadir paciente and the record's dropdown,
//     and whoever already has it keeps it, so reports still add up. There
//     is no delete. An inactive one sits at the end and the same eye brings
//     it back.
//   - renaming goes through rename_referral_source, which moves everyone on
//     the old name to the new one in the same transaction.
//   - the order here is the order of the dropdown, changed by dragging
//     (sort_order, 20261211181031_referral_sources_order_and_rename.sql).
//
// No patient counts and no bars: how many came from where is a report.
//
// The Private/Public "visibility" column is not shown: nothing in the app has
// ever read it. It stays in the schema, at its default, so nothing deployed
// breaks.

type Source = Tables<'referral_sources'>

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const sources = ref<Source[]>([])
const loading = ref(true)

// Nulls last, then by name: what an importer or an older release inserts
// without an order lands at the end, alphabetically.
const byOrder = (a: Source, b: Source) => (a.sort_order ?? Number.POSITIVE_INFINITY) - (b.sort_order ?? Number.POSITIVE_INFINITY) || a.name.localeCompare(b.name, 'es')

async function load() {
  const { data } = await supabase.from('referral_sources').select('*')
  sources.value = (data ?? []).sort(byOrder)
  loading.value = false
}
onMounted(load)

const active = computed(() => sources.value.filter((s) => s.status === 'active'))
const inactive = computed(() => sources.value.filter((s) => s.status !== 'active'))
const nextOrder = () => Math.max(0, ...sources.value.map((s) => s.sort_order ?? 0)) + 1
const sameName = (name: string, except?: string) => sources.value.some((s) => s.id !== except && s.name.toLowerCase() === name.toLowerCase())
const duplicateMessage = () => t('There is already an option with that name.', 'Ya hay una opción con ese nombre.')

// --- order -------------------------------------------------------------------
// The active options, as one statement, put back if the database refuses it.
// Saves go one after another: two quick moves sent together could commit in
// the wrong order and leave the first move's order in the database.
let orderSaves: Promise<unknown> = Promise.resolve()
async function applyOrder(next: Source[]) {
  const before = sources.value.map((s) => ({ ...s }))
  next.forEach((s, i) => {
    const row = sources.value.find((r) => r.id === s.id)
    if (row) row.sort_order = i + 1
  })
  // Inactive ones go after every active one, keeping their own order.
  inactive.value.forEach((s, i) => (s.sort_order = next.length + i + 1))
  sources.value = [...sources.value].sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || byOrder(a, b))
  const ids = [...next, ...inactive.value].map((s) => s.id)
  const save = orderSaves.then(() => supabase.rpc('reorder_referral_sources', { p_ids: ids }))
  orderSaves = save.catch(() => undefined)
  const { error } = await save
  if (error) {
    sources.value = before
    showToast(t(`The new order was not saved: ${error.message}`, `No se ha guardado el nuevo orden: ${error.message}`), 'error', 8000)
  }
}
const drag = useDragReorder({ onMove: (from, to) => applyOrder(moveItem(active.value, from, to)) })

// --- adding, in a row of its own after the active ones -------------------------
const addingNew = ref(false)
const newName = ref('')
const saving = ref(false)
const addError = ref('')

function startAdd() {
  addingNew.value = true
  newName.value = ''
  addError.value = ''
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="source-new-name"]')?.focus())
}

async function addSource() {
  addError.value = ''
  const value = newName.value.trim()
  if (!value) return
  if (sameName(value)) {
    addError.value = duplicateMessage()
    return
  }
  saving.value = true
  const { data, error } = await supabase.from('referral_sources').insert({ account_id: store.accountId!, name: value, sort_order: nextOrder() }).select('id').single()
  saving.value = false
  if (error || !data) {
    addError.value = error?.message ?? t('Not saved.', 'No se ha guardado.')
    return
  }
  addingNew.value = false
  await placeLast(data.id)
}

// A new or reactivated option goes at the end of the active ones, with the
// inactive ones after it; the whole list is renumbered only if it is not
// already 1..n (options imported without an order have none).
async function placeLast(id: string) {
  await load()
  const list = active.value.filter((s) => s.id !== id)
  const added = active.value.find((s) => s.id === id)
  if (added) list.push(added)
  if ([...list, ...inactive.value].some((s, i) => s.sort_order !== i + 1)) await applyOrder(list)
}

// --- renaming in place ---------------------------------------------------------
const renamingId = ref<string | null>(null)
const renameValue = ref('')

function startRename(s: Source) {
  renamingId.value = s.id
  renameValue.value = s.name
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="source-rename"]')?.focus())
}

async function saveRename(s: Source) {
  const name = renameValue.value.trim()
  if (!name || name === s.name) {
    renamingId.value = null
    return
  }
  if (sameName(name, s.id)) {
    showToast(duplicateMessage(), 'error')
    return
  }
  const { error } = await supabase.rpc('rename_referral_source', { p_id: s.id, p_name: name })
  if (error) {
    showToast(error.code === '23505' ? duplicateMessage() : error.message, 'error')
    return
  }
  s.name = name
  renamingId.value = null
}

// --- on and off, with the eye ----------------------------------------------------
async function setStatus(s: Source, status: 'active' | 'inactive') {
  const { error } = await supabase.from('referral_sources').update({ status }).eq('id', s.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  // Brought back: at the end of the active ones, where it can be dragged from.
  // Switched off: to the end of the list, among the inactive ones.
  if (status === 'active') await placeLast(s.id)
  else {
    await load()
    if ([...active.value, ...inactive.value].some((x, i) => x.sort_order !== i + 1)) await applyOrder(active.value)
  }
}

const grid = 'grid grid-cols-[28px_minmax(0,1fr)_112px_76px] items-center gap-x-3 sm:gap-x-4'
const inputClass = `${UI_CONTROL_CLASS} w-full min-w-0`
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40'
</script>

<template>
  <div class="flex h-full flex-col">
    <PageHeader :title="t('Origin', 'Origen')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[780px] flex-1 flex-col" data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-3">
            <div class="flex flex-1 items-center gap-1">
              <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Origin', 'Origen') }}</h2>
              <SettingsHelpIcon
                :text="t(
                  'The options of a patient’s «Origin» field, and what reports group new patients by. Switching an option off takes it out of Add patient and the record; whoever already has it keeps it, and reports still add up. Inactive ones sit at the end and come back with the eye. The order of the list is the order of the record’s dropdown: drag to change it.',
                  'Las opciones del campo «Origen» de un paciente, y por lo que los informes agrupan a los pacientes nuevos. Desactivar una opción la quita del alta y de la ficha; quien ya la tiene la conserva y los informes siguen cuadrando. Las inactivas quedan al final y se vuelven a activar con el ojo. El orden de la lista es el del desplegable de la ficha: se cambia arrastrando.',
                )"
              />
            </div>
            <UiBtn variant="primary" data-cy="source-add" @click="startAdd">{{ t('New option', 'Nueva opción') }}</UiBtn>
          </header>

          <section :aria-label="t('Origin options', 'Opciones de origen')" class="mt-6">
            <div :class="grid" class="pb-2.5 text-[13px] text-ink-500">
              <span />
              <span>{{ t('Name', 'Nombre') }}</span>
              <span>{{ t('Status', 'Estado') }}</span>
              <span />
            </div>

            <template v-if="loading">
              <div v-for="i in 4" :key="i" class="flex min-h-[52px] items-center gap-4 border-t border-line-row" aria-hidden="true">
                <UiSkeleton class="ml-11 h-4 w-40 rounded-ctlSm" />
              </div>
            </template>
            <p v-else-if="sources.length === 0 && !addingNew" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted" data-cy="sources-empty">
              {{ t('No options yet.', 'Aún no hay opciones.') }}
            </p>

            <ol :aria-label="t('Active options, in order', 'Opciones activas, en orden')">
              <li
                v-for="(s, i) in active"
                :key="s.id"
                data-cy="source-row"
                :data-name="s.name"
                data-status="active"
                class="group relative min-h-[52px] border-t border-line-row py-1.5"
                :class="[grid, drag.dragIndex.value === i ? 'opacity-40' : '']"
                v-bind="drag.rowBindings(s.id, i)"
              >
                <span v-if="drag.dropLine(i)" class="pointer-events-none absolute inset-x-0 h-0.5 bg-ink-900" :class="drag.dropLine(i) === 'below' ? '-bottom-px' : '-top-px'" aria-hidden="true" />
                <button
                  type="button"
                  data-cy="source-drag-handle"
                  class="flex h-[34px] w-7 cursor-grab items-center justify-center rounded-ctl text-ink-faint active:cursor-grabbing hover:text-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-900"
                  :title="t('Drag to reorder', 'Arrastra para cambiar el orden')"
                  :aria-label="t(`Move ${s.name} (↑ ↓)`, `Mover ${s.name} (↑ ↓)`)"
                  v-bind="drag.handleBindings(s.id, i, active.length)"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
                </button>
                <form v-if="renamingId === s.id" class="col-span-3 flex min-w-0 items-center gap-1" @submit.prevent="saveRename(s)">
                  <input v-model="renameValue" data-cy="source-rename" type="text" maxlength="80" :aria-label="t('Option name', 'Nombre de la opción')" :class="[inputClass, 'mr-1 flex-1']" @keydown.esc="renamingId = null" />
                  <button type="submit" data-cy="source-rename-save" :class="iconBtn" :aria-label="t('Save', 'Guardar')" :title="t('Save', 'Guardar')">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                  </button>
                  <button type="button" data-cy="source-rename-cancel" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="renamingId = null">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                  </button>
                </form>
                <template v-else>
                  <span class="truncate text-[14.5px] text-ink-900" data-cy="source-name">{{ s.name }}</span>
                  <!-- The account's patient option (is_patient_referral): choosing it
                       asks which patient recommended them, so it stays on. It can be
                       renamed and moved; the database refuses switching it off. -->
                  <span v-if="s.is_patient_referral" class="text-[13.5px] text-ink-700" data-cy="source-status" :title="t('Choosing it asks which patient recommended them, for Reports › Referrals. It can be renamed, not switched off.', 'Al elegirla se pregunta qué paciente lo recomendó, para Informes › Recomendaciones. Se puede renombrar, no desactivar.')">{{ t('Always on', 'Siempre activa') }}</span>
                  <span v-else class="text-[13.5px] text-ink-700" data-cy="source-status">{{ t('Active', 'Activa') }}</span>
                  <span class="flex justify-end">
                    <button type="button" data-cy="source-rename-start" :class="iconBtn" :aria-label="t(`Rename ${s.name}`, `Renombrar ${s.name}`)" :title="t('Rename', 'Renombrar')" @click="startRename(s)">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                    </button>
                    <button v-if="!s.is_patient_referral" type="button" data-cy="source-toggle" :class="iconBtn" :aria-label="t(`Deactivate ${s.name}`, `Desactivar ${s.name}`)" :title="t('Deactivate', 'Desactivar')" @click="setStatus(s, 'inactive')">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-2.8 3.6M6.6 6.6C3.9 8.3 2.5 12 2.5 12S6 19 12 19a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>
                    </button>
                  </span>
                </template>
              </li>
            </ol>

            <!-- A new one, where it will go: after the active ones. -->
            <form v-if="addingNew" :class="grid" class="min-h-[56px] border-t border-line-row py-2" data-cy="source-new" @submit.prevent="addSource">
              <span />
              <input
                v-model="newName"
                data-cy="source-new-name"
                type="text"
                maxlength="80"
                :placeholder="t('E.g. TikTok', 'Ej. TikTok')"
                :aria-label="t('New option name', 'Nombre de la nueva opción')"
                :class="[inputClass, 'col-span-2']"
                @keydown.esc="addingNew = false"
              />
              <span class="flex justify-end">
                <button type="submit" data-cy="source-new-save" :class="iconBtn" :disabled="saving || !newName.trim()" :aria-label="t('Add option', 'Añadir opción')" :title="t('Add option', 'Añadir opción')">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                </button>
                <button type="button" data-cy="source-new-cancel" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="addingNew = false">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                </button>
              </span>
              <p v-if="addError" class="col-span-full pt-1 text-[12.5px] text-danger-text" data-cy="source-new-error">{{ addError }}</p>
            </form>

            <div v-for="s in inactive" :key="s.id" data-cy="source-row" :data-name="s.name" data-status="inactive" :class="grid" class="min-h-[52px] border-t border-line-row py-1.5">
              <span />
              <span class="truncate text-[14.5px] text-ink-500" data-cy="source-name">{{ s.name }}</span>
              <span class="text-[13.5px] text-ink-500" data-cy="source-status">{{ t('Inactive', 'Inactiva') }}</span>
              <span class="flex justify-end">
                <button type="button" data-cy="source-toggle" :class="iconBtn" :aria-label="t(`Activate ${s.name}`, `Activar ${s.name}`)" :title="t('Activate', 'Activar')" @click="setStatus(s, 'active')">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z" /><circle cx="12" cy="12" r="3" /></svg>
                </button>
              </span>
            </div>
            <div class="border-t border-line-row" />
          </section>
        </div>
      </div>
    </div>
  </div>
</template>
