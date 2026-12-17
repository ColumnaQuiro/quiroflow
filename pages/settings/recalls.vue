<script setup lang="ts">
import type { Tables } from '~/types/database.types'
import { moveItem } from '~/utils/appointmentTypes'

// Settings › Captación › Recuperaciones, in rows that save as they change
// (canvas «Ajustes 9 · Captación», 17 Dec 2026).
//
// Who a new recall is assigned to (SettingsRecallAssignee, 20261022185125),
// then the reasons a patient can be recorded as having stopped care for
// (20261022171626). Those are offered when someone is dismissed from Recalls
// and on the patient's record, in the order of this list, which is changed by
// dragging. How often each one is used is Informes › Retención's business,
// not this page's.
//
// Seeded with six defaults per account. Deleting one is allowed: the stops
// recorded with it stay counted, under "No reason" -- said in the dialog
// before it happens, with how many there are.

type Reason = Tables<'care_stop_reasons'>

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const reasons = ref<Reason[]>([])
const loading = ref(true)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')

async function load() {
  const { data } = await supabase.from('care_stop_reasons').select('*').order('sort_order').order('name')
  reasons.value = data ?? []
  loading.value = false
}
onMounted(load)

const nameTaken = (name: string, except?: string) => reasons.value.some((r) => r.id !== except && r.name.toLowerCase() === name.toLowerCase())
const duplicateMessage = () => t('There is already a reason with that name.', 'Ya hay un motivo con ese nombre.')

// --- adding, from «Nuevo motivo» at the top ------------------------------------------
const addingNew = ref(false)
const newReason = ref('')
const adding = ref(false)
const reasonError = ref('')
function startAdd() {
  addingNew.value = true
  newReason.value = ''
  reasonError.value = ''
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="stop-reason-new-name"]')?.focus())
}
async function addReason() {
  reasonError.value = ''
  const name = newReason.value.trim()
  if (!name) return
  if (nameTaken(name)) {
    reasonError.value = duplicateMessage()
    return
  }
  adding.value = true
  // At the end of the list: it can be dragged up from there.
  const sortOrder = Math.max(0, ...reasons.value.map((r) => r.sort_order)) + 10
  const { error } = await supabase.from('care_stop_reasons').insert({ account_id: store.accountId!, name, sort_order: sortOrder })
  adding.value = false
  if (error) {
    reasonError.value = error.message
    return
  }
  addingNew.value = false
  newReason.value = ''
  await load()
}

// --- renaming in place -------------------------------------------------------------
const renamingId = ref<string | null>(null)
const renameValue = ref('')
function startRename(r: Reason) {
  renamingId.value = r.id
  renameValue.value = r.name
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="stop-reason-rename"]')?.focus())
}
async function saveRename(r: Reason) {
  const name = renameValue.value.trim()
  if (!name || name === r.name) {
    renamingId.value = null
    return
  }
  if (nameTaken(name, r.id)) {
    showToast(duplicateMessage(), 'error')
    return
  }
  const { error } = await supabase.from('care_stop_reasons').update({ name }).eq('id', r.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  r.name = name
  renamingId.value = null
}

// --- order, by dragging ----------------------------------------------------------------
// Renumbered 10, 20, 30...: only the rows whose number changes are written.
// Saves go one after another, so two quick moves cannot commit out of order.
let orderSaves: Promise<unknown> = Promise.resolve()
async function applyOrder(list: Reason[]) {
  const changed = list.flatMap((r, i) => (r.sort_order === (i + 1) * 10 ? [] : [{ id: r.id, sort_order: (i + 1) * 10 }]))
  reasons.value = list.map((r, i) => ({ ...r, sort_order: (i + 1) * 10 }))
  if (!changed.length) return
  saveState.value = 'saving'
  const save = orderSaves.then(() => Promise.all(changed.map((u) => supabase.from('care_stop_reasons').update({ sort_order: u.sort_order }).eq('id', u.id))))
  orderSaves = save.catch(() => undefined)
  const failed = (await save).find((r) => r.error)
  if (failed?.error) {
    saveState.value = 'error'
    showToast(t(`The new order was not saved: ${failed.error.message}`, `No se ha guardado el nuevo orden: ${failed.error.message}`), 'error', 8000)
    await load()
    return
  }
  saveState.value = 'saved'
}
const drag = useDragReorder({ onMove: (from, to) => applyOrder(moveItem(reasons.value, from, to)) })

// --- deleting, after saying how many have it -----------------------------------------------
const deleting = ref<Reason | null>(null)
const deletingUses = ref<number | null>(null)
async function askDelete(r: Reason) {
  deleting.value = r
  deletingUses.value = null
  const { count } = await supabase.from('patient_care_stops').select('id', { count: 'exact', head: true }).eq('reason_id', r.id)
  if (deleting.value?.id === r.id) deletingUses.value = count ?? 0
}
async function confirmDelete() {
  if (!deleting.value) return
  const { error } = await supabase.from('care_stop_reasons').delete().eq('id', deleting.value.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  deleting.value = null
  await load()
}

const inputClass = `${UI_CONTROL_CLASS} w-full min-w-0`
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40'
const rowClass = 'relative flex min-h-[52px] items-center gap-3 border-t border-line-row py-1.5'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Recalls', 'Recuperaciones')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col gap-9" data-cy="care-stop-settings" :data-ready="loading ? undefined : 'true'">
          <header class="flex items-center gap-1">
            <h2 class="hidden text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Recalls', 'Recuperaciones') }}</h2>
            <UiInfoTip :text="t('The patients who have stopped coming, in Patients › Recalls. Saved as you change it.', 'Los pacientes que han dejado de venir, en Pacientes › Recuperaciones. Se guarda solo.')" />
          </header>

          <SettingsRecallAssignee @state="saveState = $event" />

          <section aria-labelledby="h-stop-reasons">
            <div class="flex items-center justify-between gap-3 pb-2">
              <h3 id="h-stop-reasons" class="flex items-center gap-1 text-[13px] text-ink-500">
                {{ t('Reasons for stopping care', 'Motivos de baja') }}
                <UiInfoTip
                  :text="
                    t(
                      'Picked when you dismiss someone in Recalls or on their record, and counted in Reports › Retention. Record one only when the patient has told you. The order here is the order they are offered in: drag to change it.',
                      'Se elige al descartar a alguien en Recuperaciones o en su ficha, y Informes › Retención los cuenta. Regístralo solo cuando el paciente te lo haya dicho. El orden de aquí es el orden en que se ofrecen: arrastra para cambiarlo.',
                    )
                  "
                />
              </h3>
              <UiBtn variant="ghost" data-cy="stop-reason-add" @click="startAdd">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                {{ t('New reason', 'Nuevo motivo') }}
              </UiBtn>
            </div>

            <!-- A new one, typed at the top; it lands at the end of the list. -->
            <form v-if="addingNew" :class="rowClass" class="flex-wrap py-2" data-cy="stop-reason-new" @submit.prevent="addReason">
              <span class="w-7 shrink-0" />
              <input
                v-model="newReason"
                data-cy="stop-reason-new-name"
                type="text"
                maxlength="60"
                :placeholder="t('E.g. Pregnancy', 'Ej. Embarazo')"
                :aria-label="t('New reason', 'Nuevo motivo')"
                :class="[inputClass, 'flex-1']"
                @keydown.esc="addingNew = false"
              />
              <span class="flex">
                <button type="submit" data-cy="stop-reason-new-save" :class="iconBtn" :disabled="adding || !newReason.trim()" :aria-label="t('Add reason', 'Añadir motivo')" :title="t('Add reason', 'Añadir motivo')">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                </button>
                <button type="button" data-cy="stop-reason-new-cancel" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="addingNew = false">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                </button>
              </span>
              <p v-if="reasonError" class="w-full pl-10 text-[12.5px] text-danger-text">{{ reasonError }}</p>
            </form>

            <template v-if="loading">
              <div v-for="i in 4" :key="i" :class="rowClass" aria-hidden="true"><UiSkeleton class="ml-10 h-4 w-40 rounded-ctlSm" /></div>
            </template>
            <p v-else-if="reasons.length === 0 && !addingNew" class="border-t border-line-row py-4 text-[13.5px] text-ink-muted">
              {{ t('No reasons yet.', 'Aún no hay motivos.') }}
            </p>

            <ol :aria-label="t('Reasons, in order', 'Motivos, en orden')">
              <li
                v-for="(r, i) in reasons"
                :key="r.id"
                data-cy="stop-reason-row"
                :data-name="r.name"
                :class="[rowClass, drag.dragIndex.value === i ? 'opacity-40' : '']"
                v-bind="drag.rowBindings(r.id, i)"
              >
                <span v-if="drag.dropLine(i)" class="pointer-events-none absolute inset-x-0 h-0.5 bg-ink-900" :class="drag.dropLine(i) === 'below' ? '-bottom-px' : '-top-px'" aria-hidden="true" />
                <button
                  type="button"
                  data-cy="stop-reason-drag-handle"
                  class="flex h-[34px] w-7 shrink-0 cursor-grab items-center justify-center rounded-ctl text-ink-faint active:cursor-grabbing hover:text-ink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-900"
                  :title="t('Drag to reorder', 'Arrastra para cambiar el orden')"
                  :aria-label="t(`Move ${r.name} (↑ ↓)`, `Mover ${r.name} (↑ ↓)`)"
                  v-bind="drag.handleBindings(r.id, i, reasons.length)"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
                </button>
                <form v-if="renamingId === r.id" class="flex min-w-0 flex-1 items-center gap-1" @submit.prevent="saveRename(r)">
                  <input v-model="renameValue" data-cy="stop-reason-rename" type="text" maxlength="60" :aria-label="t('Reason', 'Motivo')" :class="[inputClass, 'mr-1 flex-1']" @keydown.esc="renamingId = null" />
                  <button type="submit" data-cy="stop-reason-rename-save" :class="iconBtn" :aria-label="t('Save', 'Guardar')" :title="t('Save', 'Guardar')">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                  </button>
                  <button type="button" data-cy="stop-reason-rename-cancel" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="renamingId = null">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                  </button>
                </form>
                <template v-else>
                  <span class="min-w-0 flex-1 truncate text-[14.5px] text-ink-900" data-cy="stop-reason-name">{{ r.name }}</span>
                  <button type="button" data-cy="stop-reason-rename-start" :class="iconBtn" :aria-label="t(`Rename ${r.name}`, `Renombrar ${r.name}`)" :title="t('Rename', 'Renombrar')" @click="startRename(r)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                  </button>
                  <button type="button" data-cy="stop-reason-delete" :class="iconBtn" :aria-label="t(`Delete ${r.name}`, `Eliminar ${r.name}`)" :title="t('Delete', 'Eliminar')" @click="askDelete(r)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                  </button>
                </template>
              </li>
            </ol>
            <div class="border-t border-line-row" />
          </section>
        </div>
      </div>
    </div>
    <SettingsSaveState :state="saveState" />

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete “${deleting.name}”?`, `¿Eliminar «${deleting.name}»?`)"
      :confirm-label="t('Delete reason', 'Eliminar motivo')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="deletingUses === null"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        <template v-if="deletingUses === null">{{ t('Checking…', 'Comprobando…') }}</template>
        <template v-else-if="deletingUses">{{ t(`${deletingUses} recorded with it stay in the reports, as "No reason". It stops being offered from now on.`, `Los ${deletingUses} registrados con él siguen en los informes, como «Sin motivo». Deja de ofrecerse a partir de ahora.`) }}</template>
        <template v-else>{{ t('Nobody has been recorded with it. It stops being offered from now on.', 'Nadie tiene este motivo. Deja de ofrecerse a partir de ahora.') }}</template>
      </p>
    </UiConfirmDialog>
  </div>
</template>
