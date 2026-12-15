<script setup lang="ts">
// Rooms, grouped under the clinic they belong to rather than a table with a
// Clinic column -- a room only ever exists inside one clinic, and a clinic
// with none is worth saying out loud (its appointments are booked without a
// room), which a flat table cannot show.
//
// «Lujo y simplicidad» (9 Dec 2026): a hairline row per room with its
// pencil and bin as plain icons; renaming and adding happen in the row, with
// ✓ and ✕ (Enter and Esc). The "appointments this week" count is gone -- it
// cost a query per room to say something the calendar already shows.

interface RoomRow {
  id: string
  name: string
  clinic_id: string
}

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

const rooms = ref<RoomRow[]>([])
const loading = ref(true)

async function load() {
  const { data } = await supabase.from('calendar_resources').select('id, name, clinic_id').order('name')
  rooms.value = data ?? []
  loading.value = false
}
onMounted(load)

const groups = computed(() => store.clinics.map((c) => ({ clinic: c, rooms: rooms.value.filter((r) => r.clinic_id === c.id) })))
// One clinic needs no heading of its own: the page is already its rooms.
const multiClinic = computed(() => store.clinics.length > 1)

function roomsHeading(name: string, n: number) {
  if (n === 0) return t(`${name} · no rooms`, `${name} · sin salas`)
  return n === 1 ? t(`${name} · 1 room`, `${name} · 1 sala`) : t(`${name} · ${n} rooms`, `${name} · ${n} salas`)
}

// --- adding, inline under the clinic it is for ---

const addingFor = ref<string | null>(null)
const newName = ref('')
const saving = ref(false)
const addError = ref('')

function startAdd(clinicId: string) {
  addingFor.value = clinicId
  newName.value = ''
  addError.value = ''
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="room-new-name"]')?.focus())
}

// The header's "New room" adds to the clinic being worked in.
function startAddCurrent() {
  const id = store.currentClinicId ?? store.clinics[0]?.id
  if (id) startAdd(id)
}

async function addRoom() {
  addError.value = ''
  const name = newName.value.trim()
  if (!name || !addingFor.value) return
  saving.value = true
  const { error } = await supabase.from('calendar_resources').insert({ account_id: store.accountId!, clinic_id: addingFor.value, name })
  saving.value = false
  if (error) {
    addError.value = error.message
    return
  }
  addingFor.value = null
  await load()
}

// --- renaming in place ---

const renamingId = ref<string | null>(null)
const renameValue = ref('')

function startRename(r: RoomRow) {
  renamingId.value = r.id
  renameValue.value = r.name
  nextTick(() => document.querySelector<HTMLInputElement>('[data-cy="room-rename"]')?.focus())
}

async function saveRename(r: RoomRow) {
  const name = renameValue.value.trim()
  if (!name || name === r.name) {
    renamingId.value = null
    return
  }
  const { error } = await supabase.from('calendar_resources').update({ name }).eq('id', r.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  r.name = name
  renamingId.value = null
}

// --- deleting, with what it does to the calendar said first ---

const deleting = ref<RoomRow | null>(null)
const deletingBusy = ref(false)

async function confirmDelete() {
  if (!deleting.value) return
  deletingBusy.value = true
  const { error } = await supabase.from('calendar_resources').delete().eq('id', deleting.value.id)
  deletingBusy.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  deleting.value = null
  await load()
}

const inputClass = 'h-9 touch:h-11 min-w-0 flex-1 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none'
const iconBtn = 'flex h-[34px] w-[34px] touch:h-11 touch:w-11 shrink-0 items-center justify-center rounded-ctl bg-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink-900 disabled:opacity-40'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Rooms', 'Salas')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col" data-cy="settings-list" :data-ready="loading ? undefined : 'true'">
          <div class="flex items-center gap-3">
            <h2 class="hidden flex-1 text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Rooms', 'Salas') }}</h2>
            <UiBtn variant="primary" class="ml-auto" data-cy="room-add" @click="startAddCurrent">{{ t('New room', 'Nueva sala') }}</UiBtn>
          </div>
          <p class="mt-1.5 text-[13.5px] text-ink-muted">
            {{ t('The rooms appointments are booked into, grouped by clinic. A clinic with no rooms books without one.', 'Las salas en las que se reservan las citas, agrupadas por clínica. Una clínica sin salas reserva sin sala.') }}
          </p>

          <div v-if="loading" class="mt-5" aria-hidden="true">
            <div v-for="i in 3" :key="i" class="flex h-[46px] items-center border-b border-line-row">
              <UiSkeleton class="h-3.5 w-40 rounded-ctlSm" />
            </div>
          </div>

          <section
            v-for="g in groups"
            v-else
            :key="g.clinic.id"
            :aria-labelledby="`h-clinic-${g.clinic.id}`"
            data-cy="room-clinic"
            :data-clinic-id="g.clinic.id"
            class="mt-5"
            :class="multiClinic ? '' : 'border-t border-line-row'"
          >
            <div class="flex min-h-[34px] items-center gap-2 border-b border-line pb-1.5" :class="multiClinic ? '' : 'sr-only'">
              <h3 :id="`h-clinic-${g.clinic.id}`" class="flex-1 text-[13.5px] font-medium text-ink-900">{{ roomsHeading(g.clinic.name, g.rooms.length) }}</h3>
              <button
                v-if="multiClinic"
                type="button"
                data-cy="room-clinic-add"
                :class="iconBtn"
                :aria-label="t(`Add room to ${g.clinic.name}`, `Añadir sala a ${g.clinic.name}`)"
                :title="t(`Add room to ${g.clinic.name}`, `Añadir sala a ${g.clinic.name}`)"
                @click="startAdd(g.clinic.id)"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
              </button>
            </div>

            <div v-for="r in g.rooms" :key="r.id" data-cy="room-row" class="flex min-h-[46px] items-center gap-2 border-b border-line-row py-1.5">
              <form v-if="renamingId === r.id" class="flex min-w-0 flex-1 items-center gap-1" @submit.prevent="saveRename(r)">
                <input v-model="renameValue" data-cy="room-rename" type="text" :aria-label="t('Room name', 'Nombre de la sala')" :class="[inputClass, 'mr-1']" @keydown.esc="renamingId = null" />
                <button type="submit" data-cy="room-rename-save" :class="iconBtn" :aria-label="t('Save', 'Guardar')" :title="t('Save', 'Guardar')">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                </button>
                <button type="button" data-cy="room-rename-cancel" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="renamingId = null">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                </button>
              </form>
              <template v-else>
                <span class="min-w-0 flex-1 truncate text-[13.5px] text-ink-900" data-cy="room-name">{{ r.name }}</span>
                <button type="button" data-cy="room-rename-start" :class="iconBtn" :aria-label="t(`Rename ${r.name}`, `Renombrar ${r.name}`)" :title="t(`Rename ${r.name}`, `Renombrar ${r.name}`)" @click="startRename(r)">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>
                </button>
                <button type="button" data-cy="room-delete" :class="iconBtn" :aria-label="t(`Delete ${r.name}`, `Eliminar ${r.name}`)" :title="t(`Delete ${r.name}`, `Eliminar ${r.name}`)" @click="deleting = r">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                </button>
              </template>
            </div>

            <p v-if="g.rooms.length === 0 && addingFor !== g.clinic.id" class="border-b border-line-row py-3 text-[13.5px] text-ink-muted">
              {{ t('No rooms yet. Appointments at this clinic are booked without a room.', 'Aún no hay salas. Las citas de esta clínica se reservan sin sala.') }}
            </p>

            <form v-if="addingFor === g.clinic.id" class="flex flex-wrap items-center gap-1 border-b border-line-row py-1.5" @submit.prevent="addRoom">
              <input v-model="newName" data-cy="room-new-name" type="text" required :placeholder="t('E.g. Sala 2', 'Ej. Sala 2')" :aria-label="t('New room name', 'Nombre de la nueva sala')" :class="[inputClass, 'mr-1']" @keydown.esc="addingFor = null" />
              <button type="submit" data-cy="room-new-save" :class="iconBtn" :disabled="saving || !newName.trim()" :aria-label="t('Add room', 'Añadir sala')" :title="t('Add room', 'Añadir sala')">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
              </button>
              <button type="button" data-cy="room-new-cancel" :class="iconBtn" :aria-label="t('Cancel', 'Cancelar')" :title="t('Cancel', 'Cancelar')" @click="addingFor = null">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
              </button>
              <p v-if="addError" class="w-full text-[12.5px] font-normal text-danger-text">{{ addError }}</p>
            </form>
          </section>

          <p class="mt-5 text-[12.5px] leading-snug text-ink-muted">
            {{ t('Deleting a room keeps its past appointments; they simply show no room. Time blocked on that room is removed with it.', 'Al eliminar una sala se conservan sus citas pasadas, que simplemente quedan sin sala. El tiempo bloqueado en esa sala se elimina con ella.') }}
          </p>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="deleting"
      tone="danger"
      :title="t(`Delete ${deleting.name}?`, `¿Eliminar ${deleting.name}?`)"
      :confirm-label="deletingBusy ? t('Deleting…', 'Eliminando…') : t('Delete room', 'Eliminar sala')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="deletingBusy"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">
        {{ t('Its appointments stay on the calendar without a room, and any time blocked on this room is removed.', 'Sus citas siguen en el calendario sin sala, y se elimina el tiempo bloqueado en esta sala.') }}
      </p>
    </UiConfirmDialog>
  </div>
</template>
