<script setup lang="ts">
import { formatMoney } from '~/utils/money'
import { CALENDAR_PALETTE } from '~/utils/calendarPalette'
import { DURATION_MAX, DURATION_MIN, moveItem, nameKey, orderTypes, parseEurosToCents, parseMinutes, typeProblems } from '~/utils/appointmentTypes'

// Settings -> Appointment Types: what can be booked, in the order the
// calendar and online booking offer it, each opening onto its own page
// (/settings/appointment-types/<id>) where everything about it is edited with
// one Guardar. Archived types sit apart at the bottom.
//
// «Lujo y simplicidad» (9 Dec 2026): one hairline row per type -- colour,
// name, duration, price, whether it is booked online -- and nothing else.
// The stage, the per-practitioner prices and how many appointments use it
// are on the type's own page. The order is changed by dragging the handle,
// or with the arrows that appear on the row under hover or keyboard focus.
//
// This used to be one wide table that saved every cell on blur and ignored
// the result -- a refused save looked exactly like a good one -- and whose ✕
// deleted a type from every appointment that had ever used it.

const supabase = useSupabaseClient()
// This screen changes the clinic's appointment types: whatever it did, the
// shared list is read again the next time a screen needs it.
onBeforeUnmount(invalidateAppointmentTypeDirectory)
const store = useAccountStore()
const route = useRoute()
const router = useRouter()
const t = useT()
const { showToast } = useToast()

interface TypeRow {
  id: string
  name: string
  duration_minutes: number
  default_price_cents: number
  color: string
  online_booking_enabled: boolean
  sort_order: number | null
  archived_at: string | null
}
interface Usage { id: string; appointments: number; upcoming: number; waitlist: number }

const types = ref<TypeRow[]>([])
const usage = ref<Record<string, Usage>>({})
const ready = ref(false)
const query = ref('')

const active = computed(() => orderTypes(types.value.filter((x) => !x.archived_at)))
const archived = computed(() => types.value.filter((x) => x.archived_at).sort((a, b) => a.name.localeCompare(b.name, 'es')))
const shown = computed(() => {
  const q = nameKey(query.value)
  return q ? active.value.filter((x) => nameKey(x.name).includes(q)) : active.value
})
// Reordering a filtered list would move a type relative to ones you cannot
// see, so the handles only work on the whole list.
const canReorder = computed(() => !query.value.trim() && active.value.length > 1)

async function load() {
  const [{ data, error }, { data: use }] = await Promise.all([
    supabase
      .from('appointment_types')
      .select('id, name, duration_minutes, default_price_cents, color, online_booking_enabled, sort_order, archived_at'),
    // Only the archived rows say how many appointments still carry them.
    supabase.rpc('get_appointment_type_usage', { p_account_id: store.accountId! }),
  ])
  if (error) {
    showToast(error.message, 'error')
    return
  }
  types.value = (data ?? []) as TypeRow[]
  usage.value = Object.fromEntries(((use as Usage[] | null) ?? []).map((u) => [u.id, u]))
}

onMounted(async () => {
  if (!store.accountId) await store.load()
  await load()
  ready.value = true
  // ?new=1: the dashboard's first steps send a new clinic straight to the
  // form rather than to an empty list with a button on it.
  if (route.query.new) {
    openAdd()
    navigateTo({ query: { ...route.query, new: undefined } }, { replace: true })
  }
})

function formatDay(iso: string) {
  return new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', year: 'numeric' })
}

// --- Order -------------------------------------------------------------------------
// Saved as soon as it changes, as one statement (reorder_appointment_types),
// and put back if the database refuses it.
const reordering = ref(false)
async function applyOrder(next: TypeRow[]) {
  const before = types.value.map((x) => ({ ...x }))
  next.forEach((x, i) => {
    const row = types.value.find((r) => r.id === x.id)
    if (row) row.sort_order = i + 1
  })
  reordering.value = true
  const { error } = await supabase.rpc('reorder_appointment_types', { p_ids: next.map((x) => x.id) })
  reordering.value = false
  if (error) {
    types.value = before
    showToast(t(`The new order was not saved: ${error.message}`, `No se ha guardado el nuevo orden: ${error.message}`), 'error', 8000)
  }
}
function move(index: number, delta: number) {
  const to = index + delta
  if (to < 0 || to >= active.value.length || reordering.value) return
  applyOrder(moveItem(active.value, index, to))
}

// A row only becomes draggable while the mouse is down on its handle, so
// selecting a name or dragging the link does not pick the row up.
const armedId = ref<string | null>(null)
function disarm() {
  armedId.value = null
}
// A press on the handle released anywhere without a drag puts it down again.
onMounted(() => window.addEventListener('mouseup', disarm))
onBeforeUnmount(() => window.removeEventListener('mouseup', disarm))
const dragIndex = ref<number | null>(null)
const overIndex = ref<number | null>(null)
function onDragStart(index: number, e: DragEvent) {
  if (!canReorder.value || armedId.value === null) {
    e.preventDefault()
    return
  }
  dragIndex.value = index
  e.dataTransfer?.setData('text/plain', String(index))
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}
function onDragOver(index: number, e: DragEvent) {
  if (dragIndex.value === null) return
  e.preventDefault()
  overIndex.value = index
}
function onDrop(index: number) {
  const from = dragIndex.value
  dragIndex.value = null
  overIndex.value = null
  armedId.value = null
  if (from === null || from === index) return
  applyOrder(moveItem(active.value, from, index))
}
function onDragEnd() {
  dragIndex.value = null
  overIndex.value = null
  armedId.value = null
}

// --- New type ----------------------------------------------------------------------
const addOpen = ref(false)
const newName = ref('')
// string | number: a number input's v-model hands back a number once typed.
const newDuration = ref<string | number>('30')
const newPrice = ref('')
const newOnline = ref(false)
const adding = ref(false)
const addTried = ref(false)
const addError = ref('')

function openAdd() {
  newName.value = ''
  newDuration.value = '30'
  newPrice.value = ''
  newOnline.value = false
  addTried.value = false
  addError.value = ''
  addOpen.value = true
}

const addProblems = computed(() =>
  typeProblems({ name: newName.value, duration: newDuration.value, price: newPrice.value, paymentRequired: false, deposit: '', maxDaysAhead: '' }, active.value),
)

async function addType() {
  addTried.value = true
  addError.value = ''
  if (adding.value || Object.keys(addProblems.value).length > 0) return
  adding.value = true
  const { data, error } = await supabase
    .from('appointment_types')
    .insert({
      account_id: store.accountId!,
      name: newName.value.trim(),
      duration_minutes: parseMinutes(newDuration.value)!,
      default_price_cents: parseEurosToCents(newPrice.value) ?? 0,
      // Explicit, though it is also the column's default now: a type made to
      // try something out must not appear on the public booking page.
      online_booking_enabled: newOnline.value,
      color: CALENDAR_PALETTE[types.value.length % CALENDAR_PALETTE.length]!.hex,
    })
    .select('id')
    .single()
  adding.value = false
  if (error) {
    addError.value = error.code === '23505' ? t('There is already a type with that name.', 'Ya hay un tipo con ese nombre.') : error.message
    return
  }
  addOpen.value = false
  router.push(`/settings/appointment-types/${data!.id}`)
}

// --- Reactivate --------------------------------------------------------------------
const reactivating = ref<string | null>(null)
async function reactivate(x: TypeRow) {
  reactivating.value = x.id
  const { error } = await supabase.from('appointment_types').update({ archived_at: null }).eq('id', x.id).select('id').single()
  reactivating.value = null
  if (error) {
    showToast(
      error.code === '23505'
        ? t(`There is already an active type called ${x.name}. Rename one of the two first.`, `Ya hay un tipo activo llamado ${x.name}. Cambia antes el nombre de uno de los dos.`)
        : error.message,
      'error',
      8000,
    )
    return
  }
  showToast(t(`${x.name} is offered again.`, `${x.name} vuelve a ofrecerse.`))
  await load()
}

const inputClass = 'h-9 touch:h-11 rounded-ctl border bg-surface px-3 text-[15px] font-normal text-ink-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand'
</script>


<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Appointment Types', 'Tipos de cita')" />
    <div class="flex-1 overflow-y-auto bg-surface">
      <div class="flex flex-col gap-6 p-4 pb-24 sm:px-6 sm:pt-6 lg:pb-6">
        <SettingsNav />
        <div class="flex min-w-0 max-w-[820px] flex-1 flex-col" data-cy="types-page" :data-ready="ready ? 'true' : undefined">
          <div class="flex items-center gap-3">
            <h2 class="hidden flex-1 text-[18px] font-semibold tracking-tightTitle text-ink-900 lg:block">{{ t('Appointment Types', 'Tipos de cita') }}</h2>
            <UiBtn variant="primary" class="ml-auto" data-cy="type-add" @click="openAdd">
              {{ t('New type', 'Nuevo tipo') }}
            </UiBtn>
          </div>
          <p class="mt-1.5 text-[13.5px] text-ink-muted">
            {{ t('What gets booked. This is the order the calendar and online booking use: drag to change it.', 'Lo que se reserva. Este orden es el del calendario y la reserva online: arrastra para cambiarlo.') }}
          </p>

          <label v-if="active.length > 0" class="relative mt-5 block w-full sm:w-60">
            <span class="sr-only">{{ t('Search appointment type', 'Buscar tipo de cita') }}</span>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"><circle cx="6" cy="6" r="4.2" /><path d="M9.2 9.2L12 12" /></svg>
            <input
              v-model="query"
              type="search"
              autocomplete="off"
              name="search"
              data-1p-ignore
              data-lpignore="true"
              data-cy="types-search"
              :placeholder="t('Search type', 'Buscar tipo')"
              class="h-9 w-full rounded-ctl border border-line-control bg-surface pl-[34px] pr-3 text-[13px] text-ink-900 focus:border-ink-500 focus:outline-none touch:h-11"
            />
          </label>

          <section aria-labelledby="h-types" class="mt-4">
            <h3 id="h-types" class="sr-only">{{ t(`Appointment types · ${active.length}`, `Tipos de cita · ${active.length}`) }}</h3>

            <div v-if="!ready" aria-hidden="true">
              <div v-for="i in 4" :key="i" class="flex h-[46px] items-center gap-3 border-b border-line-row pl-7">
                <UiSkeleton class="h-2.5 w-2.5 rounded-full" />
                <UiSkeleton class="h-3.5 w-48 rounded-ctlSm" />
              </div>
            </div>
            <p v-else-if="active.length === 0" class="border-t border-line-row py-6 text-[13.5px] text-ink-muted">
              {{ t('No appointment types yet. Create the first one to start booking.', 'Todavía no hay tipos de cita. Crea el primero para empezar a reservar.') }}
            </p>
            <p v-else-if="shown.length === 0" class="border-t border-line-row py-6 text-[13.5px] text-ink-muted">
              {{ t('No type matches.', 'Ningún tipo coincide.') }}
            </p>

            <template v-if="ready && shown.length > 0">
              <!-- Column names, in the text's own case: the rows read in the
              same order to a screen reader, so this is for the eye only. -->
              <div class="grid grid-cols-[minmax(0,1fr)_56px_72px_92px] items-end border-b border-line pb-2 text-[12.5px] text-ink-muted sm:grid-cols-[28px_minmax(0,1fr)_80px_96px_64px_92px]" aria-hidden="true">
                <span class="hidden sm:block" />
                <span>{{ t('Name', 'Nombre') }}</span>
                <span>{{ t('Duration', 'Duración') }}</span>
                <span class="text-right">{{ t('Price', 'Precio') }}</span>
                <span class="hidden text-center sm:block">{{ t('Online', 'Online') }}</span>
                <span />
              </div>
              <ol :aria-label="t('Appointment types, in order', 'Tipos de cita, en orden')">
                <li
                  v-for="(x, i) in shown"
                  :key="x.id"
                  data-cy="type-row"
                  :data-type-id="x.id"
                  class="group relative grid min-h-[46px] grid-cols-[minmax(0,1fr)_56px_72px_92px] items-center border-b border-line-row text-[13.5px] transition-colors hover:bg-surface-subtle focus-within:bg-surface-subtle sm:grid-cols-[28px_minmax(0,1fr)_80px_96px_64px_92px]"
                  :class="dragIndex === i ? 'opacity-40' : ''"
                  :draggable="canReorder && armedId === x.id"
                  @dragstart="onDragStart(i, $event)"
                  @dragover="onDragOver(i, $event)"
                  @drop.prevent="onDrop(i)"
                  @dragend="onDragEnd"
                >
                  <!-- Where it will land: above this row when moving up, below it when moving down. -->
                  <span
                    v-if="overIndex === i && dragIndex !== null && dragIndex !== i"
                    class="pointer-events-none absolute inset-x-0 h-0.5 bg-ink-900"
                    :class="dragIndex < i ? '-bottom-px' : '-top-px'"
                    aria-hidden="true"
                  />
                  <span
                    v-if="canReorder"
                    data-cy="type-drag-handle"
                    class="relative z-10 hidden h-[46px] w-7 cursor-grab sm:flex items-center justify-center text-ink-faint opacity-0 transition-opacity active:cursor-grabbing group-hover:opacity-100 group-focus-within:opacity-100"
                    :title="t('Drag to reorder', 'Arrastra para cambiar el orden')"
                    aria-hidden="true"
                    @mousedown="armedId = x.id"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
                  </span>
                  <span v-else class="hidden sm:block" />

                  <!-- The name is the link; its ::after stretches over the
                  whole row, so anywhere on it opens the type. The handle and
                  the arrows sit above it. -->
                  <span class="flex min-w-0 items-center gap-2.5 pr-3">
                    <span class="h-2.5 w-2.5 shrink-0 rounded-full" :style="{ background: x.color }" aria-hidden="true" />
                    <NuxtLink
                      :to="`/settings/appointment-types/${x.id}`"
                      data-cy="type-link"
                      class="truncate text-ink-900 after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-ctlSm focus-visible:after:ring-2 focus-visible:after:ring-ink-900"
                      draggable="false"
                    >
                      <span data-cy="type-name">{{ x.name }}</span>
                    </NuxtLink>
                  </span>
                  <span class="tabular-nums text-ink-700">{{ x.duration_minutes }} min</span>
                  <span class="text-right tabular-nums text-ink-700">{{ formatMoney(x.default_price_cents) }}</span>
                  <span class="hidden text-center text-ink-700 sm:block" data-cy="type-row-online">
                    <span aria-hidden="true">{{ x.online_booking_enabled ? '✓' : '—' }}</span>
                    <span class="sr-only">{{ x.online_booking_enabled ? t('Online booking', 'Reserva online') : t('Not booked online', 'No se reserva online') }}</span>
                  </span>
                  <span class="flex items-center justify-end gap-0.5">
                    <template v-if="canReorder">
                      <button
                        type="button"
                        data-cy="type-move-up"
                        :disabled="i === 0 || reordering"
                        :aria-label="t(`Move ${x.name} up`, `Subir ${x.name}`)"
                        :title="t(`Move ${x.name} up`, `Subir ${x.name}`)"
                        class="relative z-10 flex h-[34px] w-[34px] items-center justify-center rounded-ctl text-ink-muted opacity-0 transition-opacity hover:bg-surface-subtle hover:text-ink-900 focus-visible:opacity-100 disabled:!opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100"
                        @click="move(i, -1)"
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
                      </button>
                      <button
                        type="button"
                        data-cy="type-move-down"
                        :disabled="i === shown.length - 1 || reordering"
                        :aria-label="t(`Move ${x.name} down`, `Bajar ${x.name}`)"
                        :title="t(`Move ${x.name} down`, `Bajar ${x.name}`)"
                        class="relative z-10 flex h-[34px] w-[34px] items-center justify-center rounded-ctl text-ink-muted opacity-0 transition-opacity hover:bg-surface-subtle hover:text-ink-900 focus-visible:opacity-100 disabled:!opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100"
                        @click="move(i, 1)"
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                      </button>
                    </template>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="mr-1 shrink-0 text-ink-faint" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                  </span>
                </li>
              </ol>
            </template>

            <details v-if="archived.length > 0" class="group/arch mt-6" data-cy="types-archived">
              <summary class="flex min-h-[40px] cursor-pointer list-none items-center gap-1.5 text-[13.5px] text-ink-muted hover:text-ink-900 [&::-webkit-details-marker]:hidden">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="transition-transform group-open/arch:rotate-90" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                {{ t(`Archived · ${archived.length}`, `Archivados · ${archived.length}`) }}
              </summary>
              <div v-for="x in archived" :key="x.id" class="flex min-h-[52px] items-center gap-3 border-b border-line-row py-2 pl-7" data-cy="type-archived-row" :data-type-id="x.id">
                <span class="h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-ink-faint" aria-hidden="true" />
                <NuxtLink :to="`/settings/appointment-types/${x.id}`" class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-[13.5px] text-ink-700">{{ x.name }}</span>
                  <span class="text-[12.5px] text-ink-muted">
                    {{ t(`Archived ${formatDay(x.archived_at!)} · still on its ${usage[x.id]?.appointments ?? 0} appointments and in reports`, `Archivado el ${formatDay(x.archived_at!)} · sigue en sus ${usage[x.id]?.appointments ?? 0} citas y en los informes`) }}
                  </span>
                </NuxtLink>
                <UiBtn variant="ghost" class="shrink-0" data-cy="type-reactivate" :disabled="reactivating === x.id" @click="reactivate(x)">
                  {{ t('Reactivate', 'Reactivar') }}
                </UiBtn>
              </div>
            </details>
          </section>
        </div>
      </div>
    </div>

    <UiConfirmDialog
      v-if="addOpen"
      :title="t('New appointment type', 'Nuevo tipo de cita')"
      :confirm-label="adding ? t('Creating…', 'Creando…') : t('Create and complete', 'Crear y completar')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="adding"
      @confirm="addType"
      @cancel="addOpen = false"
    >
      <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
        {{ t('Name', 'Nombre') }}
        <input
          v-model="newName"
          data-cy="type-new-name"
          type="text"
          :placeholder="t('E.g. Follow-up adjustment', 'Ej. Ajuste de seguimiento')"
          :class="[inputClass, addTried && addProblems.name ? 'border-danger-text' : 'border-line-control']"
          @keydown.enter.prevent="addType"
        />
        <span v-if="addTried && addProblems.name === 'name_missing'" class="text-[12.5px] font-normal text-danger-text">{{ t('A type needs a name.', 'El tipo necesita un nombre.') }}</span>
        <span v-else-if="addTried && addProblems.name === 'name_taken'" class="text-[12.5px] font-normal text-danger-text" data-cy="type-new-name-taken">{{ t('There is already a type with that name.', 'Ya hay un tipo con ese nombre.') }}</span>
      </label>
      <div class="grid grid-cols-2 gap-3">
        <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
          {{ t('Duration (min)', 'Duración (min)') }}
          <input v-model="newDuration" data-cy="type-new-duration" type="number" :min="DURATION_MIN" :max="DURATION_MAX" step="5" inputmode="numeric" :class="[inputClass, addTried && addProblems.duration ? 'border-danger-text' : 'border-line-control']" />
          <span v-if="addTried && addProblems.duration" class="text-[12.5px] font-normal text-danger-text">{{ t(`Between ${DURATION_MIN} and ${DURATION_MAX}.`, `Entre ${DURATION_MIN} y ${DURATION_MAX}.`) }}</span>
        </label>
        <label class="flex flex-col gap-1.5 text-[13px] font-normal text-ink-700">
          {{ withCurrencySymbol(t('Price (€)', 'Precio (€)')) }}
          <input v-model="newPrice" data-cy="type-new-price" type="text" inputmode="decimal" placeholder="40,00" :class="[inputClass, addTried && addProblems.price ? 'border-danger-text' : 'border-line-control']" />
          <span v-if="addTried && addProblems.price" class="text-[12.5px] font-normal text-danger-text">{{ t('Not an amount.', 'No es un importe.') }}</span>
        </label>
      </div>
      <SettingsSwitchRow
        v-model="newOnline"
        tone="ink"
        data-cy="type-new-online"
        :title="t('Bookable online from now', 'Reservable online desde ya')"
        :description="t('If you leave it off, you turn it on when it is ready.', 'Si lo dejas apagado, lo activas cuando esté listo.')"
      />
      <p v-if="addError" class="text-[13px] font-normal text-danger-text" data-cy="type-new-error">{{ addError }}</p>
    </UiConfirmDialog>
  </div>
</template>
