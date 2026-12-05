<script setup lang="ts">
import { BLOCK_COLORS } from '~/utils/calendarPalette'
import { BLOCK_REPEAT_MAX, blockAddDays, blockDayDiff, blockRepeatDays, type BlockRepeatUnit } from '~/utils/blockRepeat'

interface RoomOption { id: string; name: string }
interface TeamMemberOption { id: string; full_name: string }
interface EditingBlock { id: string; room_id: string | null; practitioner_id: string | null; starts_at: string; ends_at: string; note: string | null; color?: string | null; series_id?: string | null }

const props = defineProps<{
  rooms: RoomOption[]
  teamMembers: TeamMemberOption[]
  block?: EditingBlock
  prefillDate?: string
  prefillTime?: string
  /** A stretch selected on the grid ends here. */
  prefillEndTime?: string
  prefillRoomId?: string
  prefillPractitionerId?: string
}>()

const emit = defineEmits<{ close: []; saved: [] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()

// A modal dialog: focus stays inside it, Escape closes it, and focus goes
// back to whatever opened it (useFocusTrap).
const dialogPanel = ref<HTMLElement | null>(null)
const dialogTitleId = useId()
useFocusTrap(dialogPanel, () => emit('close'))

function toDateInput(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function toTimeInput(iso: string) {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
function addDays(d: Date, n: number) {
  const c = new Date(d)
  c.setDate(c.getDate() + n)
  return c
}

// A whole-day block was saved as [day 00:00, next day 00:00) -- detect that
// shape on edit so re-opening it shows "Whole day" checked instead of a
// start/end time of "00:00"/"00:00" on two different days.
const startsAtDate = props.block ? new Date(props.block.starts_at) : null
const endsAtDate = props.block ? new Date(props.block.ends_at) : null
const inferredWholeDay = !!(
  startsAtDate &&
  endsAtDate &&
  startsAtDate.getHours() === 0 &&
  startsAtDate.getMinutes() === 0 &&
  endsAtDate.getHours() === 0 &&
  endsAtDate.getMinutes() === 0
)

const roomId = ref(props.block?.room_id ?? props.prefillRoomId ?? '')
const practitionerId = ref(props.block?.practitioner_id ?? props.prefillPractitionerId ?? '')
// Same late-prefill race as NewAppointmentPanel: the calendar only knows its
// practitioners after mount, so a modal opened before that is handed '' --
// which here reads as "All practitioners", quietly widening a block the user
// meant for the practitioner whose tab they were looking at. Adopt the
// prefill when it arrives, unless they've already picked (choosing "All
// practitioners" is also '') or we're editing a block that has its own.
const practitionerChosen = ref(false)
watch(
  () => props.prefillPractitionerId,
  (id) => {
    if (id && !practitionerChosen.value && !props.block) practitionerId.value = id
  },
)
const wholeDay = ref(inferredWholeDay)
const startDate = ref(props.block ? toDateInput(props.block.starts_at) : (props.prefillDate ?? toDateInput(new Date().toISOString())))
const endDate = ref(
  props.block
    ? toDateInput(inferredWholeDay ? addDays(endsAtDate!, -1).toISOString() : props.block.ends_at)
    : (props.prefillDate ?? toDateInput(new Date().toISOString())),
)
const startTime = ref(props.block ? toTimeInput(props.block.starts_at) : (props.prefillTime ?? '09:00'))
const endTime = ref(props.block ? toTimeInput(props.block.ends_at) : (props.prefillEndTime ?? '10:00'))
const note = ref(props.block?.note ?? '')
// '' is no colour: the grey stripes every block had before colours.
const color = ref(props.block?.color ?? '')

// -- Repeat (PracticeHub's "Repeat Rules") ----------------------------------
// Only when creating: a repeated block is saved as one row per day it falls
// on, sharing a series_id (utils/blockRepeat.ts says why), so what an
// existing series can be asked is "this one or all of them", below.
const repeat = ref<'none' | BlockRepeatUnit>('none')
const repeatEvery = ref(1)
const repeatWeekdays = ref<number[]>([])
const repeatUntil = ref('')
watch(repeat, (unit) => {
  if (unit === 'none') return
  if (!repeatWeekdays.value.length) repeatWeekdays.value = [new Date(`${startDate.value}T12:00`).getDay()]
  if (!repeatUntil.value || repeatUntil.value < startDate.value) repeatUntil.value = blockAddDays(startDate.value, unit === 'month' ? 182 : 28)
})
// Monday first, as the calendar draws the week. 5 Jan 2026 was a Monday.
const weekdayOptions = computed(() =>
  [1, 2, 3, 4, 5, 6, 0].map((w) => {
    const d = new Date(2026, 0, 4 + (w === 0 ? 7 : w), 12)
    return { value: w, short: d.toLocaleDateString(t('en-GB', 'es-ES'), { weekday: 'narrow' }), long: d.toLocaleDateString(t('en-GB', 'es-ES'), { weekday: 'long' }) }
  }),
)
function toggleWeekday(w: number) {
  repeatWeekdays.value = repeatWeekdays.value.includes(w) ? repeatWeekdays.value.filter((x) => x !== w) : [...repeatWeekdays.value, w]
}
const repeatDays = computed(() =>
  repeat.value === 'none' ? [startDate.value] : blockRepeatDays(startDate.value, { unit: repeat.value, every: repeatEvery.value, weekdays: repeatWeekdays.value, until: repeatUntil.value }),
)
const repeatSummary = computed(() => {
  const days = repeatDays.value
  if (repeat.value === 'none' || !days.length) return ''
  const fmt = (key: string) => new Date(`${key}T12:00`).toLocaleDateString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'short', year: 'numeric' })
  const n = days.length
  if (n === 1) return t('1 block, on the first day only.', '1 bloqueo, solo el primer día.')
  const capped = n >= BLOCK_REPEAT_MAX ? ` ${t('That is the most one series can hold.', 'Es el máximo de una serie.')}` : ''
  return t(`${n} blocks, from ${fmt(days[0]!)} to ${fmt(days[n - 1]!)}.`, `${n} bloqueos, del ${fmt(days[0]!)} al ${fmt(days[n - 1]!)}.`) + capped
})

// -- An existing series: this block or all of them --------------------------
const seriesId = props.block?.series_id ?? null
const seriesScope = ref<'one' | 'all'>('one')
const seriesCount = ref(0)
if (seriesId) {
  supabase
    .from('availability_blocks')
    .select('id', { count: 'exact', head: true })
    .eq('series_id', seriesId)
    .then(({ count }) => (seriesCount.value = count ?? 0))
}
const inSeries = computed(() => !!seriesId && seriesCount.value > 1)
const error = ref('')
const saving = ref(false)

const startsAtOf = () => (wholeDay.value ? new Date(`${startDate.value}T00:00`) : new Date(`${startDate.value}T${startTime.value}`))
const endsAtOf = () => (wholeDay.value ? addDays(new Date(`${endDate.value}T00:00`), 1) : new Date(`${endDate.value}T${endTime.value}`))
// For the visits it would sit on (BlockClashes): null while half-typed.
const isoOrNull = (d: Date) => (Number.isNaN(d.getTime()) ? null : d.toISOString())
const clashStartsAt = computed(() => isoOrNull(startsAtOf()))
const clashEndsAt = computed(() => isoOrNull(endsAtOf()))
const clashCount = ref(0)

async function save() {
  error.value = ''

  const startsAt = startsAtOf()
  const endsAt = endsAtOf()

  if (endsAt <= startsAt) {
    error.value = t('End must be after start.', 'La hora de fin debe ser posterior a la de inicio.')
    return
  }
  if (!props.block && repeat.value === 'week' && !repeatWeekdays.value.length) {
    error.value = t('Choose at least one day of the week.', 'Elige al menos un día de la semana.')
    return
  }
  if (!props.block && repeat.value !== 'none' && (!repeatUntil.value || repeatUntil.value < startDate.value)) {
    error.value = t('The repeat must end on or after the first day.', 'La repetición debe terminar el primer día o después.')
    return
  }
  saving.value = true

  const fields = {
    account_id: store.accountId!,
    clinic_id: store.currentClinicId!,
    room_id: roomId.value || null,
    practitioner_id: practitionerId.value || null,
    note: note.value.trim() || null,
    color: color.value || null,
    created_by: store.teamMember?.id,
  }
  // Start and end of the block falling on `day`, typed times on that day's
  // own clock, so a clock change in the series moves nothing.
  const spanDays = blockDayDiff(startDate.value, endDate.value)
  const rangeOn = (day: string) => {
    const end = blockAddDays(day, spanDays)
    return {
      starts_at: (wholeDay.value ? new Date(`${day}T00:00`) : new Date(`${day}T${startTime.value}`)).toISOString(),
      ends_at: (wholeDay.value ? new Date(`${blockAddDays(end, 1)}T00:00`) : new Date(`${end}T${endTime.value}`)).toISOString(),
    }
  }

  let result: { error: { message: string } | null }
  if (props.block && seriesId && inSeries.value && seriesScope.value === 'all') {
    // Every block in the series takes the new details and times, each on its
    // own day -- moved by as many days as this one's date was moved.
    const { data: rows, error: readError } = await supabase.from('availability_blocks').select('id, starts_at').eq('series_id', seriesId)
    if (readError || !rows) {
      result = { error: readError ?? { message: t('Could not read the series.', 'No se pudo leer la serie.') } }
    } else {
      const shift = blockDayDiff(toDateInput(props.block.starts_at), startDate.value)
      result = await supabase.from('availability_blocks').upsert(
        rows.map((r) => ({ id: r.id, ...fields, series_id: seriesId, ...rangeOn(blockAddDays(toDateInput(r.starts_at), shift)) })),
        { onConflict: 'id' },
      )
    }
  } else if (props.block) {
    result = await supabase.from('availability_blocks').update({ ...fields, starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString() }).eq('id', props.block.id)
  } else if (repeat.value !== 'none' && repeatDays.value.length > 1) {
    const newSeries = crypto.randomUUID()
    result = await supabase.from('availability_blocks').insert(repeatDays.value.map((day) => ({ ...fields, series_id: newSeries, ...rangeOn(day) })))
  } else {
    result = await supabase.from('availability_blocks').insert({ ...fields, starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString() })
  }

  saving.value = false
  if (result.error) {
    error.value = result.error.message
    return
  }
  emit('saved')
}

async function remove() {
  if (!props.block) return
  const all = inSeries.value && seriesScope.value === 'all'
  const question = all
    ? t(`Remove all ${seriesCount.value} blocks in this series?`, `¿Eliminar los ${seriesCount.value} bloqueos de esta serie?`)
    : t('Remove this block?', '¿Eliminar este bloqueo?')
  if (!confirm(question)) return
  saving.value = true
  const { error: deleteError } = all
    ? await supabase.from('availability_blocks').delete().eq('series_id', seriesId!)
    : await supabase.from('availability_blocks').delete().eq('id', props.block.id)
  saving.value = false
  if (deleteError) {
    error.value = deleteError.message
    return
  }
  emit('saved')
}

// Ties each visible <label> to the field under it (for/id), so a screen
// reader announces the field by its name.
const fieldId = useId()
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-scrim/30 p-4" v-backdrop-close="() => emit('close')">
    <div ref="dialogPanel" role="dialog" aria-modal="true" :aria-labelledby="dialogTitleId" class="max-h-full w-full overflow-y-auto max-w-sm rounded-card border border-line bg-surface p-6 shadow-popover">
      <div class="flex items-center justify-between">
        <h2 :id="dialogTitleId" class="text-[16px] font-semibold text-ink-900">{{ block ? t('Edit block', 'Editar bloqueo') : t('Block time', 'Bloquear horario') }}</h2>
        <button type="button" :aria-label="t('Close', 'Cerrar')" class="flex items-center justify-center rounded-ctlSm text-ink-faint hover:text-ink-600 -m-2 p-2 touch:-m-3 touch:p-3" @click="emit('close')"><UiCloseIcon /></button>
      </div>

      <form class="mt-4 space-y-4" @submit.prevent="save">
        <fieldset v-if="inSeries" class="rounded-ctl border border-line bg-surface-subtle px-3 py-2.5" data-cy="block-series-scope">
          <legend class="sr-only">{{ t('Apply to', 'Aplicar a') }}</legend>
          <p class="text-[12.5px] text-ink-600">{{ t(`This block repeats: it is one of ${seriesCount}.`, `Este bloqueo se repite: es uno de ${seriesCount}.`) }}</p>
          <div class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            <label class="flex items-center gap-2 text-[13px] text-ink-700">
              <input v-model="seriesScope" type="radio" value="one" class="h-4 w-4 border-line-control text-brand focus:ring-brand" data-cy="block-scope-one" />
              {{ t('Only this one', 'Solo este') }}
            </label>
            <label class="flex items-center gap-2 text-[13px] text-ink-700">
              <input v-model="seriesScope" type="radio" value="all" class="h-4 w-4 border-line-control text-brand focus:ring-brand" data-cy="block-scope-all" />
              {{ t('The whole series', 'Toda la serie') }}
            </label>
          </div>
        </fieldset>
        <div>
          <label :for="`${fieldId}-practitionerId`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Practitioner', 'Profesional') }}</label>
          <select :id="`${fieldId}-practitionerId`" v-model="practitionerId" class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none" @change="practitionerChosen = true">
            <option value="">{{ t('All practitioners', 'Todos los profesionales') }}</option>
            <option v-for="m in teamMembers" :key="m.id" :value="m.id">{{ m.full_name }}</option>
          </select>
        </div>
        <div>
          <label :for="`${fieldId}-roomId`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Room', 'Sala') }}</label>
          <select :id="`${fieldId}-roomId`" v-model="roomId" class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none">
            <option value="">{{ t('Whole clinic', 'Toda la clínica') }}</option>
            <option v-for="room in rooms" :key="room.id" :value="room.id">{{ room.name }}</option>
          </select>
        </div>
        <div class="flex gap-3">
          <div class="flex-1">
            <label :for="`${fieldId}-startDate`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Start date', 'Fecha de inicio') }}</label>
            <input :id="`${fieldId}-startDate`" v-model="startDate" type="date" required class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none" />
          </div>
          <div class="flex-1">
            <label :for="`${fieldId}-endDate`" class="block text-[12.5px] font-normal text-ink-600">{{ t('End date', 'Fecha de fin') }}</label>
            <input :id="`${fieldId}-endDate`" v-model="endDate" type="date" required :min="startDate" class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none" />
          </div>
        </div>
        <label class="flex items-center gap-2 text-[13px] text-ink-600">
          <input v-model="wholeDay" type="checkbox" class="h-4 w-4 rounded border-line-control text-brand focus:ring-brand" />
          {{ t('Whole day', 'Todo el día') }}
        </label>
        <div v-if="!wholeDay" class="flex gap-3">
          <div class="flex-1">
            <label :for="`${fieldId}-startTime`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Start time', 'Hora de inicio') }}</label>
            <input :id="`${fieldId}-startTime`" v-model="startTime" type="time" required class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none" />
          </div>
          <div class="flex-1">
            <label :for="`${fieldId}-endTime`" class="block text-[12.5px] font-normal text-ink-600">{{ t('End time', 'Hora de fin') }}</label>
            <input :id="`${fieldId}-endTime`" v-model="endTime" type="time" required class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none" />
          </div>
        </div>
        <div>
          <label :for="`${fieldId}-note`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Note', 'Nota') }}</label>
          <input :id="`${fieldId}-note`" v-model="note" type="text" :placeholder="t('e.g. maintenance, holiday', 'p. ej. mantenimiento, festivo')" class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none" />
        </div>

        <div role="radiogroup" :aria-label="t('Colour', 'Color')">
          <span class="block text-[12.5px] font-normal text-ink-600">{{ t('Colour', 'Color') }}</span>
          <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              role="radio"
              :aria-checked="color === ''"
              :title="t('No colour', 'Sin color')"
              :aria-label="t('No colour', 'Sin color')"
              data-cy="block-color-none"
              class="cal-block-swatch-none h-7 w-7 rounded-full border border-line-control"
              :class="color === '' ? 'ring-2 ring-brand ring-offset-2 ring-offset-surface' : ''"
              @click="color = ''"
            />
            <button
              v-for="c in BLOCK_COLORS"
              :key="c.hex"
              type="button"
              role="radio"
              :aria-checked="color === c.hex"
              :title="t(c.en, c.es)"
              :aria-label="t(c.en, c.es)"
              data-cy="block-color"
              :data-color="c.hex"
              class="h-7 w-7 rounded-full border border-line"
              :class="color === c.hex ? 'ring-2 ring-brand ring-offset-2 ring-offset-surface' : ''"
              :style="{ background: c.hex }"
              @click="color = c.hex"
            />
          </div>
        </div>

        <div v-if="!block" class="space-y-2">
          <div>
            <label :for="`${fieldId}-repeat`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Repeat', 'Repetir') }}</label>
            <select :id="`${fieldId}-repeat`" v-model="repeat" data-cy="block-repeat" class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none">
              <option value="none">{{ t('Does not repeat', 'No se repite') }}</option>
              <option value="day">{{ t('Daily', 'Cada día') }}</option>
              <option value="week">{{ t('Weekly', 'Cada semana') }}</option>
              <option value="month">{{ t('Monthly', 'Cada mes') }}</option>
            </select>
          </div>
          <template v-if="repeat !== 'none'">
            <div class="flex items-center gap-2 text-[13px] text-ink-600">
              <label :for="`${fieldId}-every`">{{ t('Every', 'Cada') }}</label>
              <input :id="`${fieldId}-every`" v-model.number="repeatEvery" type="number" min="1" max="52" data-cy="block-repeat-every" class="w-16 rounded-ctl border border-line-control bg-surface px-2 py-1.5 text-[13px] text-ink-700 focus:border-brand focus:outline-none" />
              <span>{{ repeat === 'day' ? (repeatEvery === 1 ? t('day', 'día') : t('days', 'días')) : repeat === 'week' ? (repeatEvery === 1 ? t('week', 'semana') : t('weeks', 'semanas')) : repeatEvery === 1 ? t('month', 'mes') : t('months', 'meses') }}</span>
            </div>
            <div v-if="repeat === 'week'" class="flex gap-1" role="group" :aria-label="t('Days of the week', 'Días de la semana')">
              <button
                v-for="w in weekdayOptions"
                :key="w.value"
                type="button"
                :aria-pressed="repeatWeekdays.includes(w.value)"
                :aria-label="w.long"
                :title="w.long"
                data-cy="block-repeat-weekday"
                :data-weekday="w.value"
                class="h-8 w-8 rounded-full border text-[12px] font-semibold uppercase"
                :class="repeatWeekdays.includes(w.value) ? 'border-brand bg-brand text-brand-on' : 'border-line-control bg-surface text-ink-600 hover:border-line-controlHover'"
                @click="toggleWeekday(w.value)"
              >{{ w.short }}</button>
            </div>
            <div>
              <label :for="`${fieldId}-until`" class="block text-[12.5px] font-normal text-ink-600">{{ t('Until', 'Hasta') }}</label>
              <input :id="`${fieldId}-until`" v-model="repeatUntil" type="date" required :min="startDate" data-cy="block-repeat-until" class="mt-1 w-full rounded-ctl border border-line-control bg-surface px-3 py-2 text-[13px] text-ink-700 focus:border-brand focus:outline-none" />
            </div>
            <p class="text-[12px] text-ink-muted2" data-cy="block-repeat-summary">{{ repeatSummary }}</p>
          </template>
        </div>

        <CalendarBlockClashes v-model:count="clashCount" :starts-at="clashStartsAt" :ends-at="clashEndsAt" :practitioner-id="practitionerId || null" :room-id="roomId || null" />

        <p v-if="error" class="text-[13px] text-danger-text">{{ error }}</p>

        <div class="flex items-center justify-between pt-2">
          <button v-if="block" type="button" class="text-[13px] text-danger-text hover:opacity-80" data-cy="block-remove" @click="remove">{{ inSeries && seriesScope === 'all' ? t('Remove series', 'Eliminar serie') : t('Remove block', 'Eliminar bloqueo') }}</button>
          <div class="ml-auto flex gap-2">
            <UiBtn variant="secondary" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
            <UiBtn variant="primary" :disabled="saving" @click="save">{{ saving ? t('Saving…', 'Guardando…') : clashCount ? t('Block anyway', 'Bloquear igualmente') : t('Save', 'Guardar') }}</UiBtn>
          </div>
        </div>
      </form>
    </div>
  </div>
</template>

<style scoped>
/* "No colour" is the block as it has always looked: grey stripes. */
.cal-block-swatch-none {
  background: repeating-linear-gradient(135deg, rgb(var(--color-cal-block-stripe)) 0 3px, rgb(var(--color-surface)) 3px 7px);
}
</style>
