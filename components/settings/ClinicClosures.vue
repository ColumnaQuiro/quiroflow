<script setup lang="ts">
import { nextDate, startOfLocalDate } from '~/utils/clinicClock'

// Days the whole location is shut: a bank holiday, the August fortnight.
// Stored as availability blocks with no practitioner and no room, which is
// what the calendar already draws as "Bloqueado (toda la clínica)", and what
// online booking and the public API already treat as closed for everyone --
// so this is a way to add them in days, from where the hours are, rather
// than a second kind of closure.
const props = defineProps<{ clinicId: string; timezone: string }>()
const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { showToast } = useToast()

interface Closure {
  id: string
  starts_at: string
  ends_at: string
  note: string | null
  public_holiday: string | null
}
const closures = ref<Closure[]>([])
async function load() {
  const { data } = await supabase
    .from('availability_blocks')
    .select('id, starts_at, ends_at, note, public_holiday')
    .eq('clinic_id', props.clinicId)
    .is('practitioner_id', null)
    .is('room_id', null)
    .gt('ends_at', new Date().toISOString())
    .order('starts_at')
  closures.value = data ?? []
}
onMounted(load)

function fmt(iso: string) {
  return new Date(iso).toLocaleDateString(t('en-GB', 'es-ES'), { timeZone: props.timezone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}
function clock(iso: string) {
  return new Date(iso).toLocaleTimeString('es-ES', { timeZone: props.timezone, hour: '2-digit', minute: '2-digit' })
}
// Midnight at the clinic, both ends: a closure added here in days. A block
// drawn on the calendar for part of a day (a two-hour meeting for the whole
// location) is listed with its hours, not as a closed day.
function wholeDays(c: Closure) {
  return clock(c.starts_at) === '00:00' && clock(c.ends_at) === '00:00'
}
function range(c: Closure) {
  if (!wholeDays(c)) {
    const a = fmt(c.starts_at)
    const b = fmt(c.ends_at)
    return a === b ? `${a}, ${clock(c.starts_at)}–${clock(c.ends_at)}` : `${a} ${clock(c.starts_at)} – ${b} ${clock(c.ends_at)}`
  }
  // ends_at is the midnight after the last day, so the last day is a moment before it.
  const last = new Date(new Date(c.ends_at).getTime() - 1).toISOString()
  const a = fmt(c.starts_at)
  const b = fmt(last)
  return a === b ? a : `${a} – ${b}`
}

const adding = ref(false)
const from = ref('')
const to = ref('')
const note = ref('')
const saving = ref(false)
const bookedInside = ref(0)
const toBeforeFrom = computed(() => !!from.value && !!to.value && to.value < from.value)

// Appointments already booked in the chosen days: a closure hides the slots
// but moves nobody, so say so before it is saved.
// Numbered, so an answer that arrives after a newer question is dropped
// rather than showing the count for days no longer chosen.
let asked = 0
watch([from, to], async () => {
  const mine = ++asked
  bookedInside.value = 0
  if (!from.value || toBeforeFrom.value) return
  const start = startOfLocalDate(from.value, props.timezone)
  const end = startOfLocalDate(nextDate(to.value || from.value), props.timezone)
  const { count } = await supabase
    .from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('clinic_id', props.clinicId)
    .is('deleted_at', null)
    .not('status', 'in', '(cancelled,no_show)')
    .gte('starts_at', start.toISOString())
    .lt('starts_at', end.toISOString())
  if (mine === asked) bookedInside.value = count ?? 0
})

async function add() {
  if (!from.value || toBeforeFrom.value || !store.accountId) return
  saving.value = true
  const { error } = await supabase.from('availability_blocks').insert({
    account_id: store.accountId,
    clinic_id: props.clinicId,
    starts_at: startOfLocalDate(from.value, props.timezone).toISOString(),
    ends_at: startOfLocalDate(nextDate(to.value || from.value), props.timezone).toISOString(),
    note: note.value.trim() || null,
    created_by: store.teamMember?.id ?? null,
  })
  saving.value = false
  if (error) {
    showToast(error.message, 'error')
    return
  }
  adding.value = false
  from.value = ''
  to.value = ''
  note.value = ''
  await load()
}

// The section's own «Añadir cierre» sits in its heading, on the page.
function startAdding() {
  adding.value = true
}
defineExpose({ startAdding })

const inputClass = 'h-9 rounded-ctl border border-line-control bg-surface px-3 text-[14px] text-ink-900 focus:border-ink-500 focus:outline-none touch:h-11'

// Asked first: removing reopens those days for booking at once.
const removing = ref<Closure | null>(null)
async function confirmRemove() {
  const c = removing.value
  if (!c) return
  removing.value = null
  const { error } = await supabase.from('availability_blocks').delete().eq('id', c.id)
  if (error) {
    showToast(error.message, 'error')
    return
  }
  await load()
}
</script>

<template>
  <div class="flex flex-col" data-cy="clinic-closures">
    <div v-if="adding" class="flex flex-col gap-3 border-t border-line-row py-3.5">
      <div class="flex flex-wrap items-end gap-3">
        <label class="flex flex-col gap-1.5 text-[13.5px] text-ink-700">
          {{ t('From', 'Desde') }}
          <input v-model="from" type="date" data-cy="closure-from" :class="inputClass" />
        </label>
        <label class="flex flex-col gap-1.5 text-[13.5px] text-ink-700">
          {{ t('To (included)', 'Hasta (incluido)') }}
          <input v-model="to" type="date" data-cy="closure-to" :min="from || undefined" :class="inputClass" />
        </label>
        <label class="flex min-w-[200px] flex-1 flex-col gap-1.5 text-[13.5px] text-ink-700">
          {{ t('Reason (optional)', 'Motivo (opcional)') }}
          <input v-model="note" type="text" data-cy="closure-note" :placeholder="t('Bank holiday, holidays…', 'Festivo local, vacaciones…')" :class="inputClass" />
        </label>
      </div>
      <p v-if="toBeforeFrom" class="text-[13px] text-danger-text">{{ t('The last day is before the first.', 'El último día es anterior al primero.') }}</p>
      <p v-else-if="bookedInside > 0" class="text-[13px] text-warning-text" data-cy="closure-booked">
        {{ t(`${bookedInside} appointments are already booked in these days. Closing hides the free slots but moves nobody.`, `Ya hay ${bookedInside} citas en esos días. Cerrar oculta los huecos libres, pero no mueve a nadie.`) }}
      </p>
      <div class="flex gap-2">
        <UiBtn variant="primary" data-cy="closure-save" :disabled="saving || !from || toBeforeFrom" @click="add">{{ t('Add closure', 'Añadir cierre') }}</UiBtn>
        <UiBtn variant="ghost" @click="adding = false">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      </div>
    </div>

    <div class="flex min-h-[52px] items-start gap-4 border-y border-line-row py-3">
      <span class="w-[160px] shrink-0 pt-px text-[14.5px] text-ink-900">{{ t('Coming up', 'Próximos cierres') }}</span>
      <p v-if="closures.length === 0" class="flex-1 text-[14px] text-ink-500">{{ t('No closures coming up.', 'No hay cierres próximos.') }}</p>
      <ul v-else class="flex min-w-0 flex-1 flex-col">
        <li v-for="c in closures" :key="c.id" class="group flex min-h-[32px] items-center gap-3 text-[14px]" data-cy="clinic-closure">
          <span class="min-w-0 flex-1 text-ink-900">{{ range(c) }}<span v-if="c.note" class="text-ink-500"> · {{ c.note }}</span></span>
          <span v-if="c.public_holiday" class="text-[13px] text-ink-500" data-cy="clinic-closure-official">{{ t('official', 'oficial') }}</span>
          <span v-else class="text-[13px] text-ink-500">{{ t('added by hand', 'añadido a mano') }}</span>
          <button
            type="button"
            data-cy="clinic-closure-remove"
            class="flex h-8 w-8 items-center justify-center rounded-ctl text-ink-faint3 hover:bg-surface-subtle hover:text-ink-700 touch:h-11 touch:w-11"
            :aria-label="t(`Remove the closure ${range(c)}`, `Quitar el cierre ${range(c)}`)"
            :title="t('Remove', 'Quitar')"
            @click="removing = c"
          ><UiCloseIcon class="!h-3.5 !w-3.5" /></button>
        </li>
      </ul>
    </div>

    <UiConfirmDialog
      v-if="removing"
      :title="t(`Reopen ${range(removing)}?`, `¿Reabrir ${range(removing)}?`)"
      :confirm-label="t('Remove closure', 'Quitar cierre')"
      :cancel-label="t('Cancel', 'Cancelar')"
      @confirm="confirmRemove"
      @cancel="removing = null"
    >
      <p class="text-[14px] leading-snug text-ink-700">{{ t('Its free slots can be booked again straight away, online included.', 'Sus huecos libres se pueden reservar de nuevo al momento, también online.') }}</p>
    </UiConfirmDialog>
  </div>
</template>
