<script setup lang="ts">
// "Bloquear horario", short, as PracticeHub's "Create Availability": what it
// is (Tipo), a note, the times, a colour, whether it covers every column,
// and one repeat choice. The day and the column it is for are not fields
// when the grid already said them -- a stretch dragged on a column -- or
// when editing a block: they are one grey line under the title, with
// "Cambiar" to change them. Opened from the toolbar, with nothing to go on,
// they are asked for up front.
//
// Tipo › "Franja" is not a block: a named, coloured stretch painted behind
// the visits ("Especial", "Ajustes"), PracticeHub's availability, that
// blocks nothing. It is saved in calendar_bands, never availability_blocks,
// so nothing that decides whether a time is free ever sees it
// (20261206154927_calendar_bands.sql says why).
import { BLOCK_COLORS } from '~/utils/calendarPalette'
import { BLOCK_KINDS, blockKindOf, type BlockKind } from '~/utils/blockKinds'
import { BLOCK_REPEAT_MAX, blockAddDays, blockDayDiff, blockRepeatDays, type BlockRepeatRule, type BlockRepeatUnit } from '~/utils/blockRepeat'

interface RoomOption { id: string; name: string }
interface TeamMemberOption { id: string; full_name: string }
interface EditingBlock { id: string; room_id: string | null; practitioner_id: string | null; starts_at: string; ends_at: string; note: string | null; color?: string | null; series_id?: string | null; kind?: string | null; band?: boolean }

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
  /** The day, column and times came from the grid: show them, don't ask. */
  fromGrid?: boolean
  /** The clinic it is for (the column's, with all clinics on screen); the sidebar's when not given. */
  clinicId?: string | null
}>()

const emit = defineEmits<{ close: []; saved: [] }>()

const supabase = useSupabaseClient()
const store = useAccountStore()
const t = useT()
const { formatShortDateYear } = useDates()
const { ask } = useConfirm()

const formId = useId()
function toDateInput(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function toTimeInput(iso: string) {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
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

// -- Where and when: the column and day ------------------------------------
// The column is a practitioner and/or a room; "Aplicar a todas las columnas"
// widens it to the whole clinic (both null), what "Todos los profesionales"
// and "Toda la clínica" did before.
const roomId = ref(props.block?.room_id ?? props.prefillRoomId ?? '')
const practitionerId = ref(props.block?.practitioner_id ?? props.prefillPractitionerId ?? '')
// Same late-prefill race as NewAppointmentPanel: the calendar only knows its
// practitioners after mount, so a dialog opened before that is handed '' --
// which reads as "everyone", quietly widening a block the user meant for the
// practitioner whose tab they were looking at. Adopt the prefill when it
// arrives, unless they've already picked or we're editing a block that has
// its own.
const practitionerChosen = ref(false)
watch(
  () => props.prefillPractitionerId,
  (id) => {
    if (id && !practitionerChosen.value && !props.block) practitionerId.value = id
  },
)
// Off by default, as in PracticeHub; an existing block that already covers
// the whole clinic opens with it on.
const applyAll = ref(!!props.block && props.block.room_id === null && props.block.practitioner_id === null)
// No practitioner and no room is no column to narrow to: it is the whole
// clinic whatever the switch says, so the switch says so and is locked.
const noColumn = computed(() => !roomId.value && !practitionerId.value)
const allColumns = computed(() => applyAll.value || noColumn.value)
function pickColumn() {
  practitionerChosen.value = true
  // Choosing a column is choosing that column, not the whole clinic.
  if (!noColumn.value) applyAll.value = false
}

const wholeDay = ref(inferredWholeDay)
const startDate = ref(props.block ? toDateInput(props.block.starts_at) : (props.prefillDate ?? toDateInput(new Date().toISOString())))
const endDate = ref(
  props.block
    ? toDateInput(inferredWholeDay ? addDays(endsAtDate!, -1).toISOString() : props.block.ends_at)
    : (props.prefillDate ?? toDateInput(new Date().toISOString())),
)
// A day picked later than the end date drags the end along: a one-day block
// stays one day rather than turning into "ends before it starts".
watch(startDate, (d) => {
  if (d && endDate.value < d) endDate.value = d
})
const startTime = ref(props.block ? toTimeInput(props.block.starts_at) : (props.prefillTime ?? '09:00'))
const endTime = ref(props.block ? toTimeInput(props.block.ends_at) : (props.prefillEndTime ?? '10:00'))

// The day and column are asked for only when nothing gave them, or on
// "Cambiar"; a whole-day block keeps them open, since its dates are what it is.
const contextOpen = ref(!props.block && !props.fromGrid)
const showContextFields = computed(() => contextOpen.value || wholeDay.value)

const locale = computed(() => regionalLocale(t('en-GB', 'es-ES')))
function longDate(key: string) {
  const d = new Date(`${key}T12:00`)
  if (Number.isNaN(d.getTime())) return ''
  // "jueves 10 dic 2026": no comma after the weekday, no dot after the month.
  const weekday = d.toLocaleDateString(locale.value, { weekday: 'long' })
  const month = d.toLocaleDateString(locale.value, { month: 'short' }).replace(/\.$/, '')
  return `${weekday} ${d.getDate()} ${month} ${d.getFullYear()}`
}
const contextLine = computed(() => {
  const who = [
    practitionerId.value ? props.teamMembers.find((m) => m.id === practitionerId.value)?.full_name : null,
    roomId.value ? props.rooms.find((r) => r.id === roomId.value)?.name : null,
  ].filter(Boolean) as string[]
  const where = who.length ? who.join(' · ') : t('Whole clinic', 'Toda la clínica')
  const when = endDate.value && endDate.value !== startDate.value ? `${longDate(startDate.value)} – ${longDate(endDate.value)}` : longDate(startDate.value)
  return `${where} · ${when}`
})

// -- What it is -------------------------------------------------------------
type Kind = BlockKind | 'band'
const KINDS: { value: Kind; en: string; es: string }[] = [...BLOCK_KINDS, { value: 'band', en: 'Band (does not block)', es: 'Franja (no bloquea)' }]
const kind = ref<Kind>(props.block?.band ? 'band' : blockKindOf(props.block?.kind))
const isBand = computed(() => kind.value === 'band')
// Where it is kept, and where the one being edited was kept: changing Tipo
// between a block and a band moves it from one table to the other.
type BlockTable = 'availability_blocks' | 'calendar_bands'
const table = computed<BlockTable>(() => (isBand.value ? 'calendar_bands' : 'availability_blocks'))
const originalTable: BlockTable = props.block?.band ? 'calendar_bands' : 'availability_blocks'
// The two tables share every column this dialog writes but `kind`, so one
// set of calls serves both; typed as the wider one.
const from = (name: BlockTable) => supabase.from(name as 'availability_blocks')
const note = ref(props.block?.note ?? '')
// '' is no colour: the grey stripes every block had before colours.
const color = ref(props.block?.color ?? '')
const chosenColor = computed(() => BLOCK_COLORS.find((c) => c.hex === color.value) ?? null)
const { isCustom, pickerValue, input: colorInput, onPick, code, codeErrorId, codeError, onCodeInput, onCodeLeave, pickPreset, warnings: colorWarnings, rainbow } = useColorCode(color, {
  presets: () => BLOCK_COLORS.map((c) => c.hex),
  set: (hex) => (color.value = hex),
})

// -- Repeat (PracticeHub's "Repeat Rules") ----------------------------------
// One select whose labels are read off the chosen day ("Cada semana, el
// jueves"), plus "Personalizado…" for anything else. Only when creating: a
// repeated block is saved as one row per day it falls on, sharing a
// series_id (utils/blockRepeat.ts says why), so what an existing series can
// be asked is "this one or all of them", below.
type RepeatChoice = 'none' | 'day' | 'week' | 'week2' | 'month' | 'custom'
const repeat = ref<RepeatChoice>('none')
const customUnit = ref<BlockRepeatUnit>('week')
const repeatEvery = ref(1)
const repeatWeekdays = ref<number[]>([])
const repeatUntil = ref('')
// "Sin fecha de fin" still has to stop somewhere, since every day is a row:
// a year ahead, and never more than BLOCK_REPEAT_MAX rows.
const repeatNoEnd = ref(false)
const startWeekday = computed(() => new Date(`${startDate.value}T12:00`).getDay())
const startWeekdayName = computed(() => new Date(`${startDate.value}T12:00`).toLocaleDateString(locale.value, { weekday: 'long' }))
const startDayOfMonth = computed(() => new Date(`${startDate.value}T12:00`).getDate())
const repeatOptions = computed<{ value: RepeatChoice; label: string }[]>(() => [
  { value: 'none', label: t('Does not repeat', 'No se repite') },
  { value: 'day', label: t('Every day', 'Cada día') },
  { value: 'week', label: t(`Every week, on ${startWeekdayName.value}`, `Cada semana, el ${startWeekdayName.value}`) },
  { value: 'week2', label: t(`Every 2 weeks, on ${startWeekdayName.value}`, `Cada 2 semanas, el ${startWeekdayName.value}`) },
  { value: 'month', label: t(`Every month, on day ${startDayOfMonth.value}`, `Cada mes, el día ${startDayOfMonth.value}`) },
  { value: 'custom', label: t('Custom…', 'Personalizado…') },
])
watch(repeat, (choice, previous) => {
  if (choice === 'none') return
  if (choice === 'custom') {
    // Start from what was chosen, so "Personalizado" is a tweak of it.
    customUnit.value = previous === 'day' ? 'day' : previous === 'month' ? 'month' : 'week'
    repeatEvery.value = previous === 'week2' ? 2 : 1
  }
  if (!repeatWeekdays.value.length) repeatWeekdays.value = [startWeekday.value]
  const monthly = choice === 'month' || (choice === 'custom' && customUnit.value === 'month')
  if (!repeatUntil.value || repeatUntil.value < startDate.value) repeatUntil.value = blockAddDays(startDate.value, monthly ? 182 : 28)
})
// Monday first, as the calendar draws the week. 5 Jan 2026 was a Monday.
const weekdayOptions = computed(() =>
  [1, 2, 3, 4, 5, 6, 0].map((w) => {
    const d = new Date(2026, 0, 4 + (w === 0 ? 7 : w), 12)
    return { value: w, short: d.toLocaleDateString(locale.value, { weekday: 'narrow' }), long: d.toLocaleDateString(locale.value, { weekday: 'long' }) }
  }),
)
function toggleWeekday(w: number) {
  repeatWeekdays.value = repeatWeekdays.value.includes(w) ? repeatWeekdays.value.filter((x) => x !== w) : [...repeatWeekdays.value, w]
}
const untilKey = computed(() => (repeatNoEnd.value ? blockAddDays(startDate.value, 365) : repeatUntil.value))
const repeatRule = computed<BlockRepeatRule | null>(() => {
  const until = untilKey.value
  switch (repeat.value) {
    case 'none':
      return null
    case 'day':
      return { unit: 'day', every: 1, until }
    case 'week':
      return { unit: 'week', every: 1, weekdays: [startWeekday.value], until }
    case 'week2':
      return { unit: 'week', every: 2, weekdays: [startWeekday.value], until }
    case 'month':
      return { unit: 'month', every: 1, until }
    case 'custom':
      return { unit: customUnit.value, every: repeatEvery.value, weekdays: customUnit.value === 'week' ? repeatWeekdays.value : undefined, until }
  }
  return null
})
const repeatDays = computed(() => (repeatRule.value ? blockRepeatDays(startDate.value, repeatRule.value) : [startDate.value]))
const repeatSummary = computed(() => {
  const days = repeatDays.value
  if (!repeatRule.value || !days.length) return ''
  const n = days.length
  if (n === 1) return isBand.value ? t('1 band, on the first day only.', '1 franja, solo el primer día.') : t('1 block, on the first day only.', '1 bloqueo, solo el primer día.')
  const capped = n >= BLOCK_REPEAT_MAX ? ` ${t('That is the most one series can hold.', 'Es el máximo de una serie.')}` : ''
  const noEnd = repeatNoEnd.value && n < BLOCK_REPEAT_MAX ? ` ${t('With no end date, a year of them is created.', 'Sin fecha de fin se crea un año.')}` : ''
  const span = isBand.value
    ? t(`${n} bands, from ${formatShortDateYear(days[0]!)} to ${formatShortDateYear(days[n - 1]!)}.`, `${n} franjas, del ${formatShortDateYear(days[0]!)} al ${formatShortDateYear(days[n - 1]!)}.`)
    : t(`${n} blocks, from ${formatShortDateYear(days[0]!)} to ${formatShortDateYear(days[n - 1]!)}.`, `${n} bloqueos, del ${formatShortDateYear(days[0]!)} al ${formatShortDateYear(days[n - 1]!)}.`)
  return span + capped + noEnd
})

// -- An existing series: this block, all of them, or a stretch of them -------
// "Entre dos fechas" is a campaign: four weeks with other hours or another
// colour. Only the ones inside it change, so after it the rest are as they were.
const seriesId = props.block?.series_id ?? null
const seriesScope = ref<'one' | 'all' | 'between'>('one')
const seriesDays = ref<string[]>([])
const seriesCount = computed(() => seriesDays.value.length)
const rangeFrom = ref(startDate.value)
const rangeTo = ref(blockAddDays(startDate.value, 28))
watch(rangeFrom, (d) => {
  if (d && rangeTo.value < d) rangeTo.value = d
})
if (seriesId) {
  from(originalTable)
    .select('starts_at')
    .eq('series_id', seriesId)
    .then(({ data }) => (seriesDays.value = (data ?? []).map((r) => toDateInput(r.starts_at))))
}
const scopeCount = computed(() => {
  if (seriesScope.value === 'one') return 1
  return seriesScope.value === 'all' ? seriesCount.value : seriesDays.value.filter((d) => d >= rangeFrom.value && d <= rangeTo.value).length
})
/** Narrows a read or a delete of the series to the ones chosen. */
function inScope<Q extends { gte: (column: 'starts_at', value: string) => Q; lt: (column: 'starts_at', value: string) => Q }>(query: Q): Q {
  if (seriesScope.value !== 'between') return query
  return query.gte('starts_at', new Date(`${rangeFrom.value}T00:00`).toISOString()).lt('starts_at', new Date(`${blockAddDays(rangeTo.value, 1)}T00:00`).toISOString())
}
function scopeProblem() {
  if (!inSeries.value || seriesScope.value !== 'between') return ''
  if (!rangeFrom.value || !rangeTo.value) return t('Choose both dates.', 'Elige las dos fechas.')
  if (rangeTo.value < rangeFrom.value) return t('The second date must be on or after the first.', 'La segunda fecha tiene que ser la primera o posterior.')
  return scopeCount.value ? '' : t('None in this series falls between those dates.', 'No hay ninguno de esta serie entre esas fechas.')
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
const savedRoomId = computed(() => (allColumns.value ? null : roomId.value || null))
const savedPractitionerId = computed(() => (allColumns.value ? null : practitionerId.value || null))

async function save() {
  error.value = ''

  const startsAt = startsAtOf()
  const endsAt = endsAtOf()

  if (endsAt <= startsAt) {
    error.value = t('End must be after start.', 'La hora de fin debe ser posterior a la de inicio.')
    return
  }
  if (!props.block && repeat.value === 'custom' && customUnit.value === 'week' && !repeatWeekdays.value.length) {
    error.value = t('Choose at least one day of the week.', 'Elige al menos un día de la semana.')
    return
  }
  if (!props.block && repeat.value !== 'none' && !repeatNoEnd.value && (!repeatUntil.value || repeatUntil.value < startDate.value)) {
    error.value = t('The repeat must end on or after the first day.', 'La repetición debe terminar el primer día o después.')
    return
  }
  error.value = scopeProblem()
  if (error.value) return
  // A code left half-written would save the colour before it.
  onCodeLeave()
  if (codeError.value) return
  saving.value = true

  const fields = {
    account_id: store.accountId!,
    clinic_id: (props.clinicId ?? store.currentClinicId)!,
    room_id: savedRoomId.value,
    practitioner_id: savedPractitionerId.value,
    ...(isBand.value ? {} : { kind: kind.value as BlockKind }),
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
  const moved = !!props.block && table.value !== originalTable
  if (props.block && seriesId && inSeries.value && seriesScope.value !== 'one') {
    // Every one chosen takes the new details and times, each on its
    // own day -- moved by as many days as this one's date was moved.
    const { data: rows, error: readError } = await inScope(from(originalTable).select('id, starts_at').eq('series_id', seriesId))
    if (readError || !rows) {
      result = { error: readError ?? { message: t('Could not read the series.', 'No se pudo leer la serie.') } }
    } else {
      const shift = blockDayDiff(toDateInput(props.block.starts_at), startDate.value)
      const next = rows.map((r) => ({ id: r.id, ...fields, series_id: seriesId, ...rangeOn(blockAddDays(toDateInput(r.starts_at), shift)) }))
      result = moved ? await moveRows(next, () => inScope(from(originalTable).delete().eq('series_id', seriesId))) : await from(table.value).upsert(next, { onConflict: 'id' })
    }
  } else if (props.block) {
    const next = { ...fields, starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString() }
    const id = props.block.id
    if (moved) result = await moveRows([{ id, ...next }], () => from(originalTable).delete().eq('id', id))
    else {
      // Removed on another screen meanwhile: no rows and no error, which used to read as saved.
      const written = await from(table.value).update(next).eq('id', id).select('id')
      result = written.error || written.data.length ? written : { error: { message: t('It was removed on another screen, so nothing was saved.', 'Se ha eliminado en otra pantalla, así que no se ha guardado nada.') } }
    }
  } else if (repeatRule.value && repeatDays.value.length > 1) {
    const newSeries = crypto.randomUUID()
    result = await from(table.value).insert(repeatDays.value.map((day) => ({ ...fields, series_id: newSeries, ...rangeOn(day) })))
  } else {
    result = await from(table.value).insert({ ...fields, starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString() })
  }

  saving.value = false
  if (result.error) {
    error.value = result.error.message
    return
  }
  emit('saved')
}

// A block turned into a band (or back): written to its new table first, then
// taken from the old one, so a refused write loses nothing. Same ids.
async function moveRows(rows: Record<string, unknown>[], removeOld: () => PromiseLike<{ error: { message: string } | null }>) {
  const { error: insertError } = await from(table.value).insert(rows as never)
  if (insertError) return { error: insertError }
  return await removeOld()
}

async function remove() {
  if (!props.block) return
  error.value = scopeProblem()
  if (error.value) return
  const several = inSeries.value && seriesScope.value !== 'one'
  const n = scopeCount.value
  const question = several && seriesScope.value === 'between'
    ? isBand.value
      ? n === 1 ? t('Remove the 1 band between those dates?', '¿Eliminar la única franja entre esas fechas?') : t(`Remove the ${n} bands between those dates?`, `¿Eliminar las ${n} franjas entre esas fechas?`)
      : n === 1 ? t('Remove the 1 block between those dates?', '¿Eliminar el único bloqueo entre esas fechas?') : t(`Remove the ${n} blocks between those dates?`, `¿Eliminar los ${n} bloqueos entre esas fechas?`)
    : several
    ? isBand.value
      ? t(`Remove all ${seriesCount.value} bands in this series?`, `¿Eliminar las ${seriesCount.value} franjas de esta serie?`)
      : t(`Remove all ${seriesCount.value} blocks in this series?`, `¿Eliminar los ${seriesCount.value} bloqueos de esta serie?`)
    : isBand.value
      ? t('Remove this band?', '¿Eliminar esta franja?')
      : t('Remove this block?', '¿Eliminar este bloqueo?')
  if (!(await ask({ title: question, confirmLabel: t('Remove', 'Eliminar'), danger: true }))) return
  saving.value = true
  const { error: deleteError } = several
    ? await inScope(from(originalTable).delete().eq('series_id', seriesId!))
    : await from(originalTable).delete().eq('id', props.block.id)
  saving.value = false
  if (deleteError) {
    error.value = deleteError.message
    return
  }
  emit('saved')
}

// Ties the controls that sit in a sentence ("Cada 2 semanas") to their label.
const fieldId = useId()
</script>

<template>
  <UiModal
    :title="block ? (isBand ? t('Edit band', 'Editar franja') : t('Edit block', 'Editar bloqueo')) : isBand ? t('New band', 'Nueva franja') : t('Block time', 'Bloquear horario')"
    size="sm"
    :busy="saving"
    cy="block-dialog"
    @close="emit('close')"
  >
    <p v-if="!showContextFields" class="-mt-2 mb-4 text-[13px] text-ink-muted" data-cy="block-context">
      <span>{{ contextLine }}</span>
      <UiBtn variant="link" class="ml-1.5" data-cy="block-context-change" @click="contextOpen = true">{{ t('Change', 'Cambiar') }}</UiBtn>
    </p>

    <form :id="formId" class="space-y-4" @submit.prevent="save">
      <fieldset v-if="inSeries" class="rounded-ctl border border-line bg-surface-subtle px-3 py-2.5" data-cy="block-series-scope">
        <legend class="sr-only">{{ t('Apply to', 'Aplicar a') }}</legend>
        <p class="text-[12.5px] text-ink-600">{{ isBand ? t(`This band repeats: it is one of ${seriesCount}.`, `Esta franja se repite: es una de ${seriesCount}.`) : t(`This block repeats: it is one of ${seriesCount}.`, `Este bloqueo se repite: es uno de ${seriesCount}.`) }}</p>
        <div class="mt-1.5 flex flex-col">
          <label class="flex min-h-[34px] items-center gap-2 text-[13px] text-ink-700">
            <input v-model="seriesScope" type="radio" value="one" class="h-4 w-4 border-line-control text-brand focus:ring-brand" data-cy="block-scope-one" />
            {{ t('Only this one', 'Solo este') }}
          </label>
          <label class="flex min-h-[34px] items-center gap-2 text-[13px] text-ink-700">
            <input v-model="seriesScope" type="radio" value="all" class="h-4 w-4 border-line-control text-brand focus:ring-brand" data-cy="block-scope-all" />
            {{ t('The whole series', 'Toda la serie') }}
          </label>
          <label class="flex min-h-[34px] items-center gap-2 text-[13px] text-ink-700">
            <input v-model="seriesScope" type="radio" value="between" class="h-4 w-4 border-line-control text-brand focus:ring-brand" data-cy="block-scope-between" />
            {{ t('Between two dates', 'Entre dos fechas') }}
          </label>
        </div>
        <div v-if="seriesScope === 'between'" class="mt-1.5" data-cy="block-scope-dates">
          <div class="flex gap-2.5">
            <UiField class="min-w-0 flex-1" :label="t('From', 'Desde')"><UiDateInput v-model="rangeFrom" required data-cy="block-scope-from" /></UiField>
            <UiField class="min-w-0 flex-1" :label="t('To', 'Hasta')"><UiDateInput v-model="rangeTo" required :min="rangeFrom" data-cy="block-scope-to" /></UiField>
          </div>
          <p class="mt-2.5 text-[13px] text-ink-600">{{ t('After that it goes back to how it was.', 'Después vuelve sola a como estaba.') }}</p>
        </div>
      </fieldset>

      <!-- The day and column, when nothing on the grid gave them. -->
      <div v-if="showContextFields" class="space-y-3 rounded-ctl border border-line bg-surface-subtle p-3" data-cy="block-context-fields">
        <div class="flex gap-3">
          <UiField class="flex-1" :label="t('Start date', 'Fecha de inicio')">
            <UiDateInput v-model="startDate" required />
          </UiField>
          <UiField class="flex-1" :label="t('End date', 'Fecha de fin')">
            <UiDateInput v-model="endDate" required :min="startDate" />
          </UiField>
        </div>
        <label class="flex items-center gap-2 text-[13px] text-ink-600">
          <input v-model="wholeDay" type="checkbox" class="h-4 w-4 rounded border-line-control text-brand focus:ring-brand" data-cy="block-whole-day" />
          {{ t('Whole day', 'Todo el día') }}
        </label>
        <div class="flex gap-3">
          <UiField class="min-w-0 flex-1" :label="t('Practitioner', 'Profesional')">
            <UiSelect v-model="practitionerId" @change="pickColumn">
              <option value="">{{ t('All practitioners', 'Todos los profesionales') }}</option>
              <option v-for="m in teamMembers" :key="m.id" :value="m.id">{{ m.full_name }}</option>
            </UiSelect>
          </UiField>
          <UiField v-if="rooms.length" class="min-w-0 flex-1" :label="t('Room', 'Sala')">
            <UiSelect v-model="roomId" @change="pickColumn">
              <option value="">{{ t('Whole clinic', 'Toda la clínica') }}</option>
              <option v-for="room in rooms" :key="room.id" :value="room.id">{{ room.name }}</option>
            </UiSelect>
          </UiField>
        </div>
      </div>

      <UiField :label="t('Type', 'Tipo')">
        <UiSelect v-model="kind" data-cy="block-kind">
          <option v-for="k in KINDS" :key="k.value" :value="k.value">{{ t(k.en, k.es) }}</option>
        </UiSelect>
        <p v-if="isBand" class="mt-1 text-[12px] text-ink-muted" data-cy="block-band-hint">{{ t('Painted behind the visits with its name. Visits can still be booked on it.', 'Se pinta detrás de las citas con su nombre. Se puede seguir reservando encima.') }}</p>
      </UiField>

      <UiField :label="isBand ? t('Name', 'Nombre') : t('Note', 'Nota')">
        <UiInput v-model="note" type="text" :placeholder="isBand ? t('e.g. Special', 'p. ej. Especial') : t('e.g. Lunch break', 'p. ej. Comida')" data-cy="block-note" />
      </UiField>

      <div v-if="!wholeDay" class="flex gap-3">
        <UiField class="flex-1" :label="t('Start time', 'Inicio')">
          <UiTimeInput v-model="startTime" required />
        </UiField>
        <UiField class="flex-1" :label="t('End time', 'Fin')">
          <UiTimeInput v-model="endTime" required />
        </UiField>
      </div>

      <!-- No red among them: on the agenda red means money owed. One row, and
           beside the code the system's own picker for any other. -->
      <div>
        <div role="radiogroup" :aria-labelledby="`${fieldId}-color`">
          <div class="flex items-baseline justify-between">
            <span :id="`${fieldId}-color`" class="text-[14px] text-ink-900">{{ t('Colour', 'Color') }}</span>
            <button
              type="button"
              role="radio"
              :aria-checked="color === ''"
              data-cy="block-color-none"
              class="rounded-ctlSm text-[13px] outline-none focus-visible:shadow-focus"
              :class="color === '' ? 'text-ink-900' : 'text-ink-muted hover:text-ink-900 hover:underline'"
              @click="pickPreset('')"
            >{{ t('No colour', 'Sin color') }}</button>
          </div>
          <div class="mt-2 grid grid-cols-9 justify-items-start">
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
              class="flex h-[34px] w-[34px] items-center justify-center rounded-full border-2 outline-none focus-visible:shadow-focus"
              :class="color === c.hex ? 'border-ink-900' : 'border-transparent hover:border-line-controlHover'"
              @click="pickPreset(c.hex)"
            >
              <span class="h-[26px] w-[26px] rounded-full" :style="{ background: c.hex }" />
            </button>
          </div>
        </div>
        <div class="mt-2.5 flex gap-2">
          <label
            class="relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-ctl focus-within:shadow-focus"
            :class="isCustom ? 'border-2 border-ink-900' : 'border border-line-control hover:border-line-controlHover'"
            :title="t('Choose any colour', 'Elige cualquier color')"
          >
            <span class="h-[26px] w-[26px] rounded-full" :style="{ background: rainbow }" aria-hidden="true" />
            <input ref="colorInput" type="color" :value="pickerValue" :aria-label="t('Choose any colour', 'Elige cualquier color')" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" data-cy="block-color-any" @input="onPick" />
          </label>
          <label
            class="flex h-10 min-w-0 flex-1 items-center gap-1.5 rounded-ctl border px-3 text-[13px] text-ink-muted focus-within:border-brand"
            :class="codeError ? 'border-danger-text' : 'border-line-control hover:border-line-controlHover'"
          >
            {{ t('Code', 'Código') }}
            <span aria-hidden="true">#</span>
            <input
              :value="code"
              type="text"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              :aria-invalid="codeError ? true : undefined"
              :aria-describedby="codeError ? codeErrorId : undefined"
              class="w-0 min-w-0 flex-1 bg-transparent text-[14px] uppercase tabular-nums text-ink-900 outline-none touch:text-[16px]"
              data-cy="block-color-code"
              @input="onCodeInput"
              @focus="($event.target as HTMLInputElement).select()"
              @blur="onCodeLeave"
              @keydown.enter.prevent="onCodeLeave"
            />
          </label>
          <span
            class="h-10 w-10 shrink-0 rounded-ctl"
            :class="color ? '' : 'cal-block-swatch-none border border-line'"
            :style="color ? { background: color } : undefined"
            :title="chosenColor ? t(chosenColor.en, chosenColor.es) : color || t('No colour', 'Sin color')"
            data-cy="block-color-preview"
            aria-hidden="true"
          />
        </div>
        <p v-if="codeError" :id="codeErrorId" role="alert" class="mt-1.5 text-[12.5px] text-danger-text" data-cy="block-color-error">{{ codeError }}</p>
        <p v-for="w in colorWarnings" :key="w" class="mt-1.5 text-[12.5px] text-warning-text">{{ w }}</p>
      </div>

      <!-- -my-2: the row's own padding is sized for a settings page, not a dialog. -->
      <div class="-my-2">
        <SettingsSwitchRow
          :model-value="allColumns"
          :title="t('Apply to all columns', 'Aplicar a todas las columnas')"
          :description="t('Every practitioner and room in the clinic', 'Todos los profesionales y salas de la clínica')"
          :disabled="noColumn"
          :divided="false"
          data-cy="block-apply-all"
          @update:model-value="applyAll = $event"
        />
      </div>

      <div v-if="!block" class="space-y-2">
        <UiField :label="t('Repeat', 'Repetir')">
          <UiSelect v-model="repeat" data-cy="block-repeat">
            <option v-for="o in repeatOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </UiSelect>
        </UiField>
        <template v-if="repeat !== 'none'">
          <div v-if="repeat === 'custom'" class="space-y-2 rounded-ctl border border-line bg-surface-subtle p-3" data-cy="block-repeat-custom">
            <div class="flex items-center gap-2 text-[13px] text-ink-600">
              <label :for="`${fieldId}-every`">{{ t('Every', 'Cada') }}</label>
              <UiInput :id="`${fieldId}-every`" v-model.number="repeatEvery" type="number" min="1" max="52" data-cy="block-repeat-every" class="w-20" />
              <UiSelect v-model="customUnit" :aria-label="t('Repeat unit', 'Unidad de repetición')" data-cy="block-repeat-unit">
                <option value="day">{{ repeatEvery === 1 ? t('day', 'día') : t('days', 'días') }}</option>
                <option value="week">{{ repeatEvery === 1 ? t('week', 'semana') : t('weeks', 'semanas') }}</option>
                <option value="month">{{ repeatEvery === 1 ? t('month', 'mes') : t('months', 'meses') }}</option>
              </UiSelect>
            </div>
            <div v-if="customUnit === 'week'" class="flex gap-1" role="group" :aria-label="t('Days of the week', 'Días de la semana')">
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
          </div>
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-600">
            <label :for="`${fieldId}-until`">{{ t('Until', 'Hasta') }}:</label>
            <UiDateInput v-if="!repeatNoEnd" :id="`${fieldId}-until`" v-model="repeatUntil" required :min="startDate" data-cy="block-repeat-until" />
            <span v-else :id="`${fieldId}-until`" class="text-ink-700" data-cy="block-repeat-no-end-label">{{ t('no end date', 'sin fecha de fin') }}</span>
            <UiBtn variant="link" data-cy="block-repeat-no-end" @click="repeatNoEnd = !repeatNoEnd">
              {{ repeatNoEnd ? t('Set an end date', 'Poner fecha de fin') : t('No end date', 'Sin fecha de fin') }}
            </UiBtn>
          </div>
          <p class="text-[12px] text-ink-muted" data-cy="block-repeat-summary">{{ repeatSummary }}</p>
        </template>
      </div>

      <CalendarBlockClashes v-if="!isBand" v-model:count="clashCount" :starts-at="clashStartsAt" :ends-at="clashEndsAt" :practitioner-id="savedPractitionerId" :room-id="savedRoomId" :clinic-id="clinicId" />

      <p v-if="error" role="alert" class="text-[13px] text-danger-text">{{ error }}</p>
    </form>
    <template #footer>
      <UiBtn v-if="block" variant="link" tone="danger" class="mr-auto" :disabled="saving" data-cy="block-remove" @click="remove">{{ inSeries && seriesScope === 'all' ? t('Remove series', 'Eliminar serie') : inSeries && seriesScope === 'between' ? t('Remove between dates', 'Eliminar entre fechas') : isBand ? t('Remove band', 'Eliminar franja') : t('Remove block', 'Eliminar bloqueo') }}</UiBtn>
      <UiBtn variant="secondary" :disabled="saving" @click="emit('close')">{{ t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn type="submit" :form="formId" variant="primary" :loading="saving" data-cy="block-save">{{ saving ? t('Saving…', 'Guardando…') : clashCount && !isBand ? t('Block anyway', 'Bloquear igualmente') : t('Save', 'Guardar') }}</UiBtn>
    </template>
  </UiModal>
</template>

<style scoped>
/* "No colour" is the block as it has always looked: grey stripes. */
.cal-block-swatch-none {
  background: repeating-linear-gradient(135deg, rgb(var(--color-cal-block-stripe)) 0 3px, rgb(var(--color-surface)) 3px 7px);
}
</style>
